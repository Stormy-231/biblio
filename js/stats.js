// Calculs des statistiques, à partir des séances et des livres.
import * as D from './donnees.js';
import { jourIso } from './outils.js';

const pagesDe = (ses) => ses.reduce((t, s) => t + s.pageFin - s.pageDebut, 0);
const dureeDe = (ses) => ses.reduce((t, s) => t + s.duree, 0);
const jourDe = (s) => numeroJour(new Date(s.debut));
const dansNJours = (d, n) => jourIso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
const numeroJour = (d) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

// Pages par heure. Les séances sans page lue sont ignorées ; null s'il y a moins d'une minute de lecture.
export function vitesse(ses) {
  const utiles = ses.filter((s) => s.pageFin > s.pageDebut && s.duree > 0);
  const secondes = dureeDe(utiles);
  return secondes >= 60 ? (pagesDe(utiles) / secondes) * 3600 : null;
}

const FENETRE = 14; // jours pris en compte pour le rythme récent

// Temps restant et date de fin d'un livre en cours.
// Temps : pages restantes / vitesse sur ce livre (à défaut, vitesse générale).
// Date : pages restantes / pages lues par jour sur ce livre depuis 14 jours, jours sans lecture compris.
// Fourchette : plus les pages varient d'un jour à l'autre, plus elle est large.
export function estimation(l, maintenant = new Date()) {
  const ses = D.seances.filter((s) => s.livreId === l.id && (!l.dateDebut || jourIso(new Date(s.debut)) >= l.dateDebut));
  const v = vitesse(ses) ?? vitesse(D.seances);
  const r = { reste: l.pages ? Math.max(0, l.pages - l.pageActuelle) : null, vitesse: v, secondes: null, auPlusTot: null, auPlusTard: null, lointaine: false, provisoire: false, inactif: false };
  if (!r.reste) return r;
  if (v) r.secondes = (r.reste / v) * 3600;
  const auj = numeroJour(maintenant);
  const recentes = ses.filter((s) => jourDe(s) > auj - FENETRE && jourDe(s) <= auj);
  if (!pagesDe(recentes)) { r.inactif = ses.length > 0; return r; }
  const premier = Math.max(auj - FENETRE + 1, Math.min(...ses.map(jourDe)));
  const luAujourdhui = recentes.some((s) => jourDe(s) === auj);
  const jours = Math.max(1, auj - premier + (luAujourdhui ? 1 : 0)); // la journée en cours ne compte que si on a lu
  const parJour = Array(jours).fill(0);
  for (const s of recentes) parJour[jourDe(s) - premier] += s.pageFin - s.pageDebut;
  const moyenne = pagesDe(recentes) / jours;
  const variance = jours > 1 ? parJour.reduce((t, p) => t + (p - moyenne) ** 2, 0) / (jours - 1) : 0;
  const n = r.reste / moyenne; // jours nécessaires
  r.provisoire = new Set(recentes.map(jourDe)).size < 3;
  const ecart = Math.max(Math.sqrt(variance * (n + n * n / jours)) / moyenne, n * (r.provisoire ? 0.5 : 0.1));
  r.auPlusTot = dansNJours(maintenant, Math.max(0, Math.round(n - ecart)));
  r.auPlusTard = dansNJours(maintenant, Math.max(1, Math.ceil(n + ecart)));
  r.lointaine = n + ecart > 365;
  return r;
}

// Pages lues à ce jour, comparées à la même date de la période précédente. Null s'il n'y a rien à comparer.
export function comparaison(periode, maintenant = new Date()) {
  const [a, m, j] = [maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate()];
  const entre = (d1, d2) => pagesDe(D.seances.filter((s) => s.debut >= +d1 && s.debut < +d2)); // d2 exclue
  const demain = new Date(a, m, j + 1);
  if (periode === 'tout') return null;
  if (periode === '12m') {
    const dernier = new Date(a, m, 0).getDate(); // longueur du mois précédent
    const debut = new Date(a, m - 1, 1);
    if (!entre(debut, new Date(a, m, 1))) return null;
    return { type: 'mois', pages: entre(new Date(a, m, 1), demain), avant: entre(debut, new Date(a, m - 1, Math.min(j, dernier) + 1)) };
  }
  const an = +periode;
  if (!entre(new Date(an - 1, 0, 1), new Date(an, 0, 1))) return null;
  const enCours = an === a;
  const finAvant = enCours ? new Date(an - 1, m, Math.min(j, new Date(an - 1, m + 1, 0).getDate()) + 1) : new Date(an, 0, 1);
  return { type: enCours ? 'annee' : 'anneePassee', annee: an, pages: entre(new Date(an, 0, 1), enCours ? demain : new Date(an + 1, 0, 1)), avant: entre(new Date(an - 1, 0, 1), finAvant) };
}

// Livres « À lire » : pages, temps nécessaire, et durée au rythme des 30 derniers jours.
export function pile(maintenant = new Date()) {
  const ls = [...D.livres.values()].filter((l) => l.statut === 'a_lire');
  const pages = ls.reduce((t, l) => t + Math.max(0, (l.pages ?? 0) - l.pageActuelle), 0);
  const v = vitesse(D.seances);
  const auj = numeroJour(maintenant);
  const debut = D.seances.length ? Math.max(auj - 29, Math.min(...D.seances.map(jourDe))) : auj;
  const jours = auj - debut + 1;
  const lues = pagesDe(D.seances.filter((s) => jourDe(s) >= debut && jourDe(s) <= auj));
  return { livres: ls.length, sansPages: ls.filter((l) => !l.pages).length, pages, secondes: v ? (pages / v) * 3600 : null, jours: jours >= 7 && lues ? pages / (lues / jours) : null };
}

/* ---------- Habitudes ---------- */
// Séries de jours consécutifs avec au moins une séance. La série en cours tient jusqu'à la fin de la journée.
export function series(maintenant = new Date()) {
  const jours = [...new Set(D.seances.map(jourDe))].sort((a, b) => a - b);
  let record = 0;
  let suite = 0;
  jours.forEach((j, i) => { suite = jours[i - 1] === j - 1 ? suite + 1 : 1; record = Math.max(record, suite); });
  return { enCours: jours.length && jours.at(-1) >= numeroJour(maintenant) - 1 ? suite : 0, record, total: jours.length };
}

// Jours d'un mois, avec une intensité de 0 à 4 fixée par rapport à toutes tes journées de lecture.
export function calendrier(annee, mois) {
  const parJour = new Map();
  for (const s of D.seances) {
    const k = jourIso(new Date(s.debut));
    parJour.set(k, [...(parJour.get(k) ?? []), s]);
  }
  const tri = [...parJour.values()].map(pagesDe).sort((a, b) => a - b);
  const seuils = [0.25, 0.5, 0.75].map((q) => tri[Math.floor(q * (tri.length - 1))]);
  const nb = new Date(annee, mois + 1, 0).getDate();
  return {
    decalage: (new Date(annee, mois, 1).getDay() + 6) % 7, // la semaine commence le lundi
    jours: Array.from({ length: nb }, (_, i) => {
      const cle = jourIso(new Date(annee, mois, i + 1));
      const ses = parJour.get(cle) ?? [];
      const pages = pagesDe(ses);
      return { cle, numero: i + 1, pages, secondes: dureeDe(ses), seances: ses.length, niveau: ses.length ? 1 + seuils.filter((x) => pages > x).length : 0 };
    }),
  };
}
// Toutes les lectures terminées ; fin vaut null si la date est inconnue.
const terminees = () => [...D.livres.values()].flatMap((livre) => [
  ...livre.lecturesPassees.map((x) => x.fin), ...(livre.statut === 'lu' ? [livre.dateFin] : []),
].map((fin) => ({ livre, fin })));

export function periodes() {
  const an = new Date().getFullYear();
  const annees = new Set([an, ...D.seances.map((s) => new Date(s.debut).getFullYear()),
    ...terminees().filter((x) => x.fin).map((x) => +x.fin.slice(0, 4))]);
  return [['12m', '12 derniers mois'], ...[...annees].sort((a, b) => b - a).map((a) => [String(a), String(a)]), ['tout', 'Tout']];
}

const fCourt = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const fLong = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

// Découpe la période en mois, ou en années pour « Tout » quand il y en a plusieurs.
function tranches(periode) {
  const auj = new Date();
  const an = auj.getFullYear();
  if (periode === 'tout') {
    const annees = periodes().map(([k]) => +k).filter(Boolean);
    const debut = Math.min(...annees);
    if (debut < an) return { parAn: true, liste: Array.from({ length: an - debut + 1 }, (_, i) => ({ cle: String(debut + i), court: String(debut + i), long: String(debut + i) })) };
  }
  const premier = periode === '12m' ? new Date(an, auj.getMonth() - 11, 1) : new Date(periode === 'tout' ? an : +periode, 0, 1);
  return { parAn: false, liste: Array.from({ length: 12 }, (_, i) => {
    const d = new Date(premier.getFullYear(), premier.getMonth() + i, 1);
    return { cle: jourIso(d).slice(0, 7), court: fCourt.format(d), long: fLong.format(d) };
  }) };
}

// entrees : [livre, valeur] ; champ donne les genres ou les auteurs du livre.
function classement(entrees, champ) {
  const m = new Map();
  for (const [livre, v] of entrees) if (livre && v) for (const x of champ(livre)) m.set(x, (m.get(x) ?? 0) + v);
  return [...m].map(([nom, n]) => ({ nom, n })).sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom, 'fr'));
}

// mesure des classements : 'livres' terminés, 'pages' ou 'temps' des séances.
export function bilan(periode, mesure = 'livres') {
  const { parAn, liste } = tranches(periode);
  const longueur = parAn ? 4 : 7;
  const parCle = new Map(liste.map((t) => [t.cle, { ...t, seances: [], lectures: 0 }]));
  const ses = D.seances.filter((s) => {
    const t = parCle.get(jourIso(new Date(s.debut)).slice(0, longueur));
    t?.seances.push(s);
    return t;
  });
  const lectures = terminees().filter((x) => {
    if (!x.fin) return periode === 'tout';
    const t = parCle.get(x.fin.slice(0, longueur));
    if (t) t.lectures += 1;
    return t;
  });
  const entrees = mesure === 'livres' ? lectures.map((x) => [x.livre, 1])
    : ses.map((s) => [D.livres.get(s.livreId), mesure === 'pages' ? s.pageFin - s.pageDebut : s.duree]);
  const actuelle = jourIso().slice(0, longueur);
  return {
    parAn,
    pages: pagesDe(ses),
    secondes: dureeDe(ses),
    vitesse: vitesse(ses),
    lectures: lectures.length,
    sansDate: terminees().filter((x) => !x.fin).length,
    tranches: [...parCle.values()].map(({ seances, ...t }) => ({
      ...t, partielle: t.cle === actuelle, pages: pagesDe(seances), secondes: dureeDe(seances), vitesse: vitesse(seances),
    })),
    genres: classement(entrees, (l) => l.genres.filter(D.genreVisible)),
    auteurs: classement(entrees, (l) => l.auteurs),
  };
}
