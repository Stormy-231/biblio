// État de l'application et règles : livres, étagères, séances, chrono, sauvegarde.
import { toutLire, ecrire } from './db.js';
import { jourIso, nouvelId, sansAccents } from './outils.js';
import { FAMILLES, GENRES } from './genres.js';

export const STATUTS = { a_lire: 'À lire', en_cours: 'En cours', lu: 'Lu', abandonne: 'Abandonné' };

export const livres = new Map();
export const etageres = new Map();
export const couvertures = new Map(); // id du livre -> adresse locale de l'image
export let seances = [];
export let chrono = null; // { livreId, pageDebut, debut, cumul, repris }
export let defis = []; // { id, annee, cible } : nombre de lectures visé dans l'année
const REGLAGES_DEFAUT = () => ({
  cleGoogle: '', derniereSauvegarde: null, rangement: '', genresPerso: [], genresExclus: [],
  ajout: { statut: 'a_lire', possede: true }, // derniers choix faits à l'ajout rapide
});
export const reglages = REGLAGES_DEFAUT();
const canal = new BroadcastChannel('biblio');
export const surChangementAilleurs = (f) => { canal.onmessage = f; };

function oublierCouverture(id) {
  if (couvertures.has(id)) URL.revokeObjectURL(couvertures.get(id));
  couvertures.delete(id);
}
const parId = (liste) => new Map(liste.map((x) => [x.id, x]));

// Reporte en mémoire des opérations écrites dans la base, sans tout relire.
function integrer(operations) {
  const tables = { livres, etageres, seances: parId(seances), defis: parId(defis) };
  const touchees = new Set();
  for (const [nom, action, v] of operations) {
    touchees.add(nom);
    if (nom === 'meta') {
      const id = action === 'put' ? v.id : v;
      const valeur = action === 'put' ? v.valeur : undefined;
      if (id === 'chrono') chrono = valeur ?? null;
      else if (Object.hasOwn(reglages, id)) reglages[id] = valeur ?? REGLAGES_DEFAUT()[id];
    } else if (nom === 'couvertures') {
      if (action === 'clear') [...couvertures.keys()].forEach(oublierCouverture);
      else {
        oublierCouverture(v.id ?? v);
        if (action === 'put') couvertures.set(v.id, URL.createObjectURL(v.blob));
      }
    } else if (action === 'put') tables[nom].set(v.id, v);
    else if (action === 'delete') tables[nom].delete(v);
    else tables[nom].clear();
  }
  if (touchees.has('seances')) seances = [...tables.seances.values()].sort((a, b) => b.debut - a.debut);
  if (touchees.has('defis')) defis = [...tables.defis.values()].sort((a, b) => b.annee - a.annee);
  if (touchees.has('etageres')) {
    const triees = [...etageres.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    etageres.clear();
    triees.forEach((e) => etageres.set(e.id, e));
  }
}

export async function charger() {
  const t = await toutLire();
  chrono = null;
  Object.assign(reglages, REGLAGES_DEFAUT());
  integrer(Object.entries(t).flatMap(([nom, lignes]) => [
    ...(nom === 'meta' ? [] : [[nom, 'clear']]), ...lignes.map((x) => [nom, 'put', x])]));
}

async function appliquer(operations) {
  await ecrire(operations);
  integrer(operations);
  canal.postMessage('maj');
}
const meta = (id, valeur) => ['meta', 'put', { id, valeur }];
export const reglerMeta = (id, valeur) => appliquer([meta(id, valeur)]);

/* ---------- Livres ---------- */
const texte = (v, max = 500) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const entier = (v) => (v !== '' && v != null && Number.isFinite(+v) && +v >= 0 ? Math.round(+v) : null);
const liste = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => texte(x, 200)).filter(Boolean))] : []);
const jour = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

export function normaliserLivre(l) {
  const pages = entier(l.pages) || null;
  const page = entier(l.pageActuelle) ?? 0;
  return {
    id: texte(l.id) || nouvelId(),
    titre: texte(l.titre) || 'Sans titre',
    auteurs: liste(l.auteurs),
    isbn: texte(l.isbn, 20),
    editeur: texte(l.editeur),
    annee: texte(l.annee, 4),
    pages,
    pageActuelle: pages ? Math.min(page, pages) : page,
    genres: liste(l.genres),
    etageres: liste(l.etageres),
    possede: Boolean(l.possede),
    statut: Object.hasOwn(STATUTS, l.statut) ? l.statut : 'a_lire',
    note: Math.min(5, Math.max(0, Math.round((+l.note || 0) * 2) / 2)),
    avis: texte(l.avis, 20000),
    couvertureUrl: /^https:\/\//.test(l.couvertureUrl) ? texte(l.couvertureUrl, 2000) : '',
    dateDebut: jour(l.dateDebut),
    dateFin: jour(l.dateFin),
    lecturesPassees: (Array.isArray(l.lecturesPassees) ? l.lecturesPassees : [])
      .map((x) => ({ debut: jour(x?.debut), fin: jour(x?.fin) })),
    dateAjout: entier(l.dateAjout) ?? Date.now(),
    modifie: entier(l.modifie) ?? Date.now(),
  };
}

// couverture : Blob pour la remplacer, null pour la retirer, undefined pour ne rien changer.
export async function enregistrerLivre(livre, couverture) {
  const l = normaliserLivre({ ...livre, modifie: Date.now() });
  const ops = [['livres', 'put', l]];
  if (couverture) ops.push(['couvertures', 'put', { id: l.id, blob: couverture }]);
  else if (couverture === null) ops.push(['couvertures', 'delete', l.id]);
  await appliquer(ops);
  return l;
}

export const enregistrerCouverture = (id, blob) => appliquer([['couvertures', 'put', { id, blob }]]);

export async function supprimerLivre(id) {
  const ops = [['livres', 'delete', id], ['couvertures', 'delete', id]];
  seances.filter((s) => s.livreId === id).forEach((s) => ops.push(['seances', 'delete', s.id]));
  if (chrono?.livreId === id) ops.push(['meta', 'delete', 'chrono']);
  await appliquer(ops);
}

const derniereSeance = (id) => seances.find((s) => s.livreId === id);

function avecStatut(l, statut, relecture = false) {
  const n = { ...l, statut };
  const auj = jourIso();
  if (l.statut === 'lu' && statut !== 'lu') {
    if (l.dateFin === auj && !relecture) {
      // « Lu » touché par erreur aujourd'hui : on revient simplement où on en était.
      n.pageActuelle = derniereSeance(l.id)?.pageFin ?? 0;
    } else {
      n.lecturesPassees = [...l.lecturesPassees, { debut: l.dateDebut, fin: l.dateFin }];
      n.pageActuelle = 0;
      n.dateDebut = null;
    }
  }
  n.dateFin = statut === 'lu' || statut === 'abandonne' ? auj : null;
  if (statut === 'en_cours') n.dateDebut ??= auj;
  if (statut === 'lu' && n.pages) n.pageActuelle = n.pages;
  return n;
}
export async function changerStatut(id, statut) {
  const l = livres.get(id);
  if (l.statut !== statut) await enregistrerLivre(avecStatut(l, statut));
}

export function doublon({ id, isbn, titre, auteurs = [] }) {
  const cle = (l) => sansAccents(`${l.titre}|${l.auteurs[0] ?? ''}`);
  return [...livres.values()].find((l) => l.id !== id
    && ((isbn && l.isbn === isbn) || cle(l) === cle({ titre, auteurs })));
}

/* ---------- Étagères ---------- */
export async function creerEtagere(nom) {
  const propre = texte(nom, 60);
  if (!propre) return null;
  const existe = [...etageres.values()].find((e) => sansAccents(e.nom) === sansAccents(propre));
  if (existe) return existe;
  const e = { id: nouvelId(), nom: propre };
  await appliquer([['etageres', 'put', e]]);
  return e;
}
export const renommerEtagere = (id, nom) => appliquer([['etageres', 'put', { ...etageres.get(id), nom: texte(nom, 60) }]]);
export const afficherEtagere = (id, visible) => appliquer([['etageres', 'put', { ...etageres.get(id), exclue: !visible }]]);
export const etageresVisibles = () => [...etageres.values()].filter((e) => !e.exclue);
export async function supprimerEtagere(id) {
  const ops = [['etageres', 'delete', id]];
  for (const l of livres.values()) {
    if (l.etageres.includes(id)) {
      ops.push(['livres', 'put', { ...l, etageres: l.etageres.filter((x) => x !== id), modifie: Date.now() }]);
    }
  }
  await appliquer(ops);
}

/* ---------- Genres ---------- */
// Familles par défaut, précédées des genres personnels (ajoutés, ou présents sur un livre).
export function famillesDeGenres() {
  const connus = new Set(GENRES);
  const perso = [...new Set([...reglages.genresPerso, ...[...livres.values()].flatMap((l) => l.genres)])]
    .filter((g) => !connus.has(g)).sort((a, b) => a.localeCompare(b, 'fr'));
  return [...(perso.length ? [['Mes genres', perso]] : []), ...Object.entries(FAMILLES)];
}
export const tousLesGenres = () => famillesDeGenres().flatMap(([, g]) => g);
export const genreVisible = (g) => !reglages.genresExclus.includes(g);

export async function creerGenre(nom) {
  const propre = texte(nom, 60);
  if (!propre) return null;
  const existe = tousLesGenres().find((g) => sansAccents(g) === sansAccents(propre));
  if (!existe) await reglerMeta('genresPerso', [...reglages.genresPerso, propre]);
  else if (!genreVisible(existe)) await afficherGenres([existe], true);
  return existe ?? propre;
}
export const afficherGenres = (noms, visible) => reglerMeta('genresExclus',
  visible ? reglages.genresExclus.filter((g) => !noms.includes(g)) : [...new Set([...reglages.genresExclus, ...noms])]);
export async function supprimerGenre(nom) {
  const ops = [meta('genresPerso', reglages.genresPerso.filter((g) => g !== nom)),
    meta('genresExclus', reglages.genresExclus.filter((g) => g !== nom))];
  for (const l of livres.values()) {
    if (l.genres.includes(nom)) ops.push(['livres', 'put', { ...l, genres: l.genres.filter((g) => g !== nom), modifie: Date.now() }]);
  }
  await appliquer(ops);
}

/* ---------- Défis ---------- */
function normaliserDefi(x) {
  const annee = entier(x.annee);
  const cible = entier(x.cible);
  return annee >= 1900 && annee <= 2200 && cible >= 1 && cible <= 9999
    ? { id: `livres-${annee}`, annee, cible, modifie: entier(x.modifie) ?? Date.now() } : null;
}
export const enregistrerDefi = (annee, cible) => appliquer([['defis', 'put', normaliserDefi({ annee, cible })]]);
export const supprimerDefi = (id) => appliquer([['defis', 'delete', id]]);

// Lectures terminées dans l'année, relectures comprises.
export const lecturesDe = (annee) => [...livres.values()].flatMap((livre) => [
  ...livre.lecturesPassees.map((x) => x.fin), ...(livre.statut === 'lu' ? [livre.dateFin] : []),
].filter((fin) => fin?.startsWith(`${annee}-`)).map((fin) => ({ livre, fin }))).sort((a, b) => a.fin.localeCompare(b.fin));

/* ---------- Chrono : basé sur l'heure, il continue même si l'application est fermée ---------- */
export const tempsChrono = () => (chrono ? chrono.cumul + (chrono.repris ? Math.max(0, Date.now() - chrono.repris) : 0) : 0);

export async function demarrerChrono(livreId) {
  let l = livres.get(livreId);
  const ops = [];
  if (l.statut !== 'en_cours') {
    l = { ...avecStatut(l, 'en_cours', true), modifie: Date.now() };
    ops.push(['livres', 'put', l]);
  }
  const t = Date.now();
  ops.push(meta('chrono', { livreId, pageDebut: l.pageActuelle, debut: t, cumul: 0, repris: t }));
  await appliquer(ops);
}
export const basculerChrono = () => reglerMeta('chrono', {
  ...chrono, cumul: tempsChrono(), repris: chrono.repris ? null : Date.now(),
});
export const abandonnerChrono = () => appliquer([['meta', 'delete', 'chrono']]);

/* ---------- Séances ---------- */
export function normaliserSeance(s) {
  const pageDebut = entier(s.pageDebut) ?? 0;
  return {
    id: texte(s.id) || nouvelId(),
    livreId: texte(s.livreId),
    debut: entier(s.debut) ?? Date.now(),
    duree: entier(s.duree) ?? 0, // en secondes ; 0 si elle est inconnue
    pageDebut,
    pageFin: Math.max(pageDebut, entier(s.pageFin) ?? 0),
    modifie: entier(s.modifie) ?? Date.now(),
  };
}

// Enregistre une séance (nouvelle ou modifiée). Renvoie true si elle termine le livre.
export async function enregistrerSeance(donnees, { pages, finChrono = false } = {}) {
  const s = normaliserSeance({ ...donnees, modifie: Date.now() });
  let l = { ...livres.get(s.livreId) };
  if (pages) l.pages = pages;
  const autres = seances.filter((x) => x.livreId === s.livreId && x.id !== s.id);
  const derniere = autres.every((x) => x.debut <= s.debut);
  let termine = false;
  if (derniere && l.statut !== 'lu') {
    if (l.statut !== 'en_cours') l = avecStatut(l, 'en_cours');
    const jourSeance = jourIso(new Date(s.debut));
    if (!l.dateDebut || (jourSeance < l.dateDebut && !autres.length)) l.dateDebut = jourSeance;
    l.pageActuelle = s.pageFin;
    if (l.pages && s.pageFin >= l.pages) {
      l = { ...avecStatut(l, 'lu'), dateFin: jourIso(new Date(s.debut + s.duree * 1000)) };
      termine = true;
    }
  }
  l = normaliserLivre({ ...l, modifie: Date.now() });
  const ops = [['seances', 'put', s], ['livres', 'put', l]];
  if (finChrono) ops.push(['meta', 'delete', 'chrono']);
  await appliquer(ops);
  return termine;
}

export async function supprimerSeance(id) {
  const s = seances.find((x) => x.id === id);
  const l = livres.get(s.livreId);
  const ops = [['seances', 'delete', id]];
  // Si c'était la dernière séance, la page en cours revient à celle d'avant.
  if (l && l.statut !== 'lu' && derniereSeance(l.id)?.id === id && l.pageActuelle === s.pageFin) {
    ops.push(['livres', 'put', { ...l, pageActuelle: s.pageDebut, modifie: Date.now() }]);
  }
  await appliquer(ops);
}

/* ---------- Sauvegarde ---------- */
const enBase64 = (blob) => new Promise((ok, echec) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => echec(r.error);
  r.readAsDataURL(blob);
});
function depuisBase64(url) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url ?? '');
  if (!m) return null;
  try { return new Blob([Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))], { type: m[1] }); } catch { return null; }
}

export async function exporter() {
  const t = await toutLire();
  return JSON.stringify({
    application: 'ma-bibliotheque',
    version: 1,
    date: new Date().toISOString(),
    livres: t.livres,
    etageres: t.etageres,
    seances: t.seances,
    defis: t.defis,
    genresPerso: reglages.genresPerso,
    genresExclus: reglages.genresExclus,
    couvertures: await Promise.all(t.couvertures.map(async (c) => ({ id: c.id, image: await enBase64(c.blob) }))),
  });
}

export function lireSauvegarde(contenu) {
  let d;
  try { d = JSON.parse(contenu); } catch { throw new Error("Ce fichier n'est pas une sauvegarde lisible."); }
  if (d?.application !== 'ma-bibliotheque' || !Array.isArray(d.livres)) {
    throw new Error("Ce fichier n'est pas une sauvegarde de Ma bibliothèque.");
  }
  if (d.version > 1) throw new Error("Cette sauvegarde vient d'une version plus récente de l'application.");
  const objets = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && x.id) : []);
  const lus = objets(d.livres).map(normaliserLivre);
  const ids = new Set(lus.map((l) => l.id));
  return {
    date: Date.parse(d.date) || null,
    livres: lus,
    etageres: objets(d.etageres).map((e) => ({ id: texte(e.id), nom: texte(e.nom, 60) || 'Étagère', exclue: Boolean(e.exclue) })),
    defis: objets(d.defis).map(normaliserDefi).filter(Boolean),
    genresPerso: liste(d.genresPerso),
    genresExclus: liste(d.genresExclus),
    seances: objets(d.seances).map(normaliserSeance).filter((s) => ids.has(s.livreId)),
    couvertures: objets(d.couvertures).filter((c) => ids.has(c.id))
      .map((c) => ({ id: c.id, blob: depuisBase64(c.image) })).filter((c) => c.blob),
  };
}

// remplacer : efface tout d'abord. Sinon fusionne en gardant la version la plus récente de chaque élément.
export async function importer(s, remplacer) {
  const ops = [];
  if (remplacer) {
    for (const m of ['livres', 'etageres', 'seances', 'couvertures', 'defis']) ops.push([m, 'clear']);
    if (chrono && !s.livres.some((l) => l.id === chrono.livreId)) ops.push(['meta', 'delete', 'chrono']);
  }
  const seancesIci = new Map(seances.map((x) => [x.id, x]));
  const plusRecent = (ici, x) => remplacer || !ici || x.modifie > (ici.modifie ?? 0);
  const repris = new Set();
  for (const l of s.livres) {
    if (plusRecent(livres.get(l.id), l)) { ops.push(['livres', 'put', l]); repris.add(l.id); }
  }
  for (const x of s.seances) if (plusRecent(seancesIci.get(x.id), x)) ops.push(['seances', 'put', x]);
  for (const e of s.etageres) if (remplacer || !etageres.has(e.id)) ops.push(['etageres', 'put', e]);
  for (const x of s.defis) if (plusRecent(defis.find((y) => y.id === x.id), x)) ops.push(['defis', 'put', x]);
  ops.push(meta('genresPerso', remplacer ? s.genresPerso : [...new Set([...reglages.genresPerso, ...s.genresPerso])]));
  if (remplacer) ops.push(meta('genresExclus', s.genresExclus));
  for (const c of s.couvertures) {
    if (repris.has(c.id) || !couvertures.has(c.id)) ops.push(['couvertures', 'put', c]);
  }
  await appliquer(ops);
}
