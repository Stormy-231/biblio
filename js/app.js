// Écrans et interactions.
import * as D from './donnees.js';
import { h, sansAccents, lireIsbn, duree, horloge, heure, jourRelatif, jourIso, dateLongue, dateHeureLocale, pluriel } from './outils.js';
import { parIsbn, parTexte, telechargerCouverture, reduireImage, tailleMoyenne, petiteCouverture, complement } from './catalogue.js';
import { scanPossible, demarrerScan } from './scan.js';
import { bilan, calendrier, comparaison, estimation, periodes, pile, series } from './stats.js';

const $ = (s, r = document) => r.querySelector(s);
const vue = $('#vue');
const dlg = $('#dialogue');

/* ---------- Messages et fenêtres ---------- */
let finMessage;
function message(texte, action) {
  const m = $('#message');
  m.replaceChildren(texte);
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.texte;
    b.onclick = () => { m.classList.remove('visible'); action.faire(); };
    m.append(b);
  }
  m.classList.add('visible');
  clearTimeout(finMessage);
  if (!action?.reste) finMessage = setTimeout(() => m.classList.remove('visible'), 4500);
}

// Ouvre une fenêtre contenant un formulaire. Renvoie ses valeurs, ou null si elle est fermée.
function demander(contenu, { valider } = {}) {
  return new Promise((ok) => {
    dlg.innerHTML = h`<form novalidate>${contenu}<p class="erreur" role="alert" hidden></p></form>`;
    let resultat = null;
    const form = $('form', dlg);
    form.onsubmit = (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form, e.submitter));
      const erreur = valider?.(d);
      if (erreur) {
        const p = $('.erreur', form);
        p.textContent = erreur;
        p.hidden = false;
        return;
      }
      resultat = d;
      dlg.close();
    };
    dlg.onclick = (e) => { if (e.target === dlg || e.target.closest('[data-fermer]')) dlg.close(); };
    dlg.onclose = () => { dlg.replaceChildren(); ok(resultat); };
    dlg.showModal();
  });
}
const confirmer = (titre, texte, bouton, danger = true) => demander(h`
  <h2>${titre}</h2><p>${texte}</p>
  <div class="actions"><button type="button" class="discret" data-fermer>Annuler</button>
  <button class="${danger ? 'danger' : 'principal'}" name="ok" value="1">${bouton}</button></div>`);

/* ---------- Morceaux d'écran ---------- */
const auteurs = (l) => l.auteurs.join(', ') || 'Auteur inconnu';
const avancement = (l) => (l.pages ? Math.min(100, Math.round((l.pageActuelle / l.pages) * 100)) : 0);

function couverture(l, src = D.couvertures.get(l.id) || l.couvertureUrl) {
  const teinte = [...l.titre].reduce((t, c) => (t * 31 + c.codePointAt(0)) % 5, 0);
  return h`<span class="couv t${teinte}">
    <span class="couv-texte" aria-hidden="true"><b>${l.titre}</b><i>${l.auteurs[0] ?? ''}</i></span>
    ${src && h`<img src="${src}" alt="" loading="lazy">`}
    ${l.statut === 'en_cours' && h`<span class="ruban" style="--p:${avancement(l)}"></span>`}
  </span>`;
}
// Image introuvable : on laisse apparaître la couverture dessinée.
document.addEventListener('error', (e) => {
  if (!e.target.matches?.('.couv img')) return;
  const moyenne = tailleMoyenne(e.target.src);
  if (moyenne) e.target.src = moyenne; else e.target.remove();
}, true);

const etoiles = (n) => h`<span class="etoiles" style="--n:${n}" role="img" aria-label="Note : ${String(n).replace('.', ',')} sur 5"></span>`;

const progression = (l) => (l.pages
  ? h`<div class="barre" role="progressbar" aria-label="Avancement" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${avancement(l)}"><span style="width:${avancement(l)}%"></span></div>
    <p class="petit">Page ${l.pageActuelle} sur ${l.pages}, soit ${avancement(l)} %</p>`
  : h`<p class="petit">Page ${l.pageActuelle}. Nombre de pages du livre non renseigné.</p>`);

const retour = (titre, lien = '', droite = null) => h`<header class="haut"><button class="icone" data-action="retour" data-lien="${lien}" aria-label="Retour">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><h1>${titre}</h1>${droite}</header>`;

const ligneSeance = (s, avecTitre) => {
  const l = D.livres.get(s.livreId);
  return h`<li><button class="seance" data-action="modifier-seance" data-id="${s.id}">
    ${avecTitre && l && couverture({ ...l, statut: '' })}
    <span class="seance-texte"><b>${avecTitre ? l?.titre : jourRelatif(s.debut)}</b>
    <span class="petit">${heure(s.debut)}, de la page ${s.pageDebut} à ${s.pageFin}</span></span>
    <span class="seance-chiffres"><b>${s.duree ? duree(s.duree) : pluriel(s.pageFin - s.pageDebut, 'page')}</b><span class="petit">${s.duree ? pluriel(s.pageFin - s.pageDebut, 'page') : 'durée inconnue'}</span></span>
  </button></li>`;
};

/* ---------- Bibliothèque ---------- */
const filtres = { texte: '', statut: '', etagere: '', genre: '', possede: '', tri: 'ajout' };
const TRIS = { ajout: 'Ajout récent', titre: 'Titre', auteur: 'Auteur', note: 'Meilleure note' };

function livresFiltres(ignorerStatut) {
  const mots = sansAccents(filtres.texte).split(/\s+/).filter(Boolean);
  const nomFamille = (l) => (l.auteurs[0] ?? 'zzz').split(' ').at(-1);
  const tris = {
    ajout: (a, b) => b.dateAjout - a.dateAjout,
    titre: (a, b) => a.titre.localeCompare(b.titre, 'fr'),
    auteur: (a, b) => nomFamille(a).localeCompare(nomFamille(b), 'fr') || a.titre.localeCompare(b.titre, 'fr'),
    note: (a, b) => b.note - a.note || a.titre.localeCompare(b.titre, 'fr'),
  };
  return [...D.livres.values()].filter((l) =>
    (ignorerStatut || !filtres.statut || l.statut === filtres.statut)
    && (!filtres.etagere || l.etageres.includes(filtres.etagere))
    && (!filtres.genre || l.genres.includes(filtres.genre))
    && (!filtres.possede || l.possede === (filtres.possede === 'oui'))
    && mots.every((m) => sansAccents(`${l.titre} ${l.auteurs.join(' ')} ${l.isbn}`).includes(m)))
    .sort(tris[filtres.tri]);
}

function filtresActifs() {
  return [
    filtres.etagere && ['etagere', D.etageres.get(filtres.etagere)?.nom],
    filtres.genre && ['genre', filtres.genre],
    filtres.possede && ['possede', filtres.possede === 'oui' ? 'Possédés' : 'Non possédés'],
  ].filter(Boolean);
}

// Livres répartis par genre ou par étagère ; null pour une simple grille.
function rangees(choisis) {
  const par = D.reglages.rangement;
  if (!par || filtres[par]) return null;
  const groupes = par === 'genre'
    ? D.tousLesGenres().filter(D.genreVisible).map((g) => [g, g]).sort((a, b) => a[1].localeCompare(b[1], 'fr'))
    : D.etageresVisibles().map((e) => [e.id, e.nom]);
  const champ = par === 'genre' ? 'genres' : 'etageres';
  const r = groupes.map(([id, nom]) => [id, nom, choisis.filter((l) => l[champ].includes(id))]).filter(([, , ls]) => ls.length);
  const places = new Set(r.flatMap(([, , ls]) => ls));
  const reste = choisis.filter((l) => !places.has(l));
  if (reste.length) r.push(['', par === 'genre' ? 'Sans genre affiché' : 'Sans étagère affichée', reste]);
  return r;
}

function grille() {
  const base = livresFiltres(true);
  const compte = (s) => base.filter((l) => l.statut === s).length;
  const choisis = livresFiltres();
  const carte = (l) => h`<li><a href="#/livre/${l.id}">${couverture(l)}
        <span class="g-titre">${l.titre}</span><span class="petit">${auteurs(l)}</span>${l.note > 0 && etoiles(l.note)}</a></li>`;
  return h`<div class="puces" role="group" aria-label="Statut">
    ${[['', 'Tous', base.length], ...Object.entries(D.STATUTS).map(([k, v]) => [k, v, compte(k)])].map(([k, v, n]) =>
      h`<button class="puce" data-action="filtre-statut" data-id="${k}" aria-pressed="${filtres.statut === k}">${v} <small>${n}</small></button>`)}
  </div>
  ${filtresActifs().length > 0 && h`<div class="puces libre">${filtresActifs().map(([k, t]) =>
    h`<button class="puce" data-action="retirer-filtre" data-id="${k}" aria-label="Retirer le filtre ${t}">${t} <span aria-hidden="true">✕</span></button>`)}</div>`}
  ${choisis.length
    ? (rangees(choisis)?.map(([id, nom, ls]) => h`<section class="rangee"><h2>${id
      ? h`<button data-action="ouvrir-rangee" data-id="${id}">${nom} <small>${pluriel(ls.length, 'livre')}</small><span aria-hidden="true">›</span></button>`
      : h`<span>${nom} <small>${pluriel(ls.length, 'livre')}</small></span>`}</h2>
      <ul class="etal">${ls.map(carte)}</ul></section>`) ?? h`<ul class="grille">${choisis.map(carte)}</ul>`)
    : h`<div class="vide"><p>Aucun livre ne correspond.</p><button class="discret" data-action="effacer-filtres">Effacer les filtres</button></div>`}`;
}

function vueBibliotheque() {
  if (!D.livres.size) {
    return h`<header class="haut"><h1>Ma bibliothèque</h1></header>
      <div class="vide"><p>Ton premier livre t'attend. Scanne son code-barres ou cherche-le par son titre.</p>
      <a class="bouton principal" href="#/ajouter">Ajouter un livre</a>
      <a class="bouton discret" href="#/reglages">Reprendre une sauvegarde</a></div>`;
  }
  return h`<header class="haut"><h1>Ma bibliothèque</h1></header>
    <div class="recherche"><input type="search" id="filtre-texte" value="${filtres.texte}" placeholder="Titre ou auteur" aria-label="Rechercher dans ma bibliothèque">
    <button class="discret" data-action="filtrer">Filtrer</button></div>
    <div class="puces segment" role="group" aria-label="Ranger les livres">${[['', 'Grille'], ['genre', 'Par genre'], ['etagere', 'Par étagère']].map(([k, v]) =>
      h`<button class="puce" data-action="ranger" data-id="${k}" aria-pressed="${D.reglages.rangement === k}">${v}</button>`)}</div>
    <div id="grille">${grille()}</div>`;
}

async function ouvrirFiltres() {
  const genres = [...new Set([...D.livres.values()].flatMap((l) => l.genres))].filter(D.genreVisible).sort((a, b) => a.localeCompare(b, 'fr'));
  const choix = (nom, titre, options) => h`<label>${titre}<select name="${nom}">${options.map(([v, t]) =>
    h`<option value="${v}" ${filtres[nom] === v && 'selected'}>${t}</option>`)}</select></label>`;
  const d = await demander(h`<h2>Filtrer et trier</h2>
    ${choix('etagere', 'Étagère', [['', 'Toutes'], ...D.etageresVisibles().map((e) => [e.id, e.nom])])}
    ${choix('genre', 'Genre', [['', 'Tous'], ...genres.map((g) => [g, g])])}
    ${choix('possede', 'Possession', [['', 'Tous les livres'], ['oui', 'Que je possède'], ['non', 'Que je ne possède pas']])}
    ${choix('tri', 'Trier par', Object.entries(TRIS))}
    <div class="actions"><button type="button" class="discret" data-fermer>Annuler</button><button class="principal">Appliquer</button></div>`);
  if (d) { Object.assign(filtres, d); afficher(); }
}

/* ---------- Fiche d'un livre ---------- */
function vueLivre(id) {
  const l = D.livres.get(id);
  if (!l) return introuvable();
  const ses = D.seances.filter((s) => s.livreId === id);
  const total = ses.reduce((t, s) => t + s.duree, 0);
  const actif = D.chrono?.livreId === id;
  const infos = [l.editeur, l.annee, l.pages && `${l.pages} pages`].filter(Boolean).join(', ');
  return h`${retour('', '#/', h`<a class="bouton discret" href="#/livre/${id}/modifier">Modifier</a>`)}
    <section class="fiche-haut">${couverture(l)}<div>
      <h1 class="titre-livre">${l.titre}</h1><p>${auteurs(l)}</p>
      <p class="petit">${infos}</p>${l.isbn && h`<p class="petit">ISBN ${l.isbn}</p>`}</div></section>
    ${l.statut !== 'a_lire' && progression(l)}
    ${l.statut === 'en_cours' && h`<p>${texteEstimation(l)}</p>`}
    <div class="duo">
      ${actif ? h`<a class="bouton principal" href="#/seance">Voir la séance en cours</a>`
    : h`<button class="principal" data-action="demarrer" data-id="${id}">${l.statut === 'lu' ? 'Relire ce livre' : 'Commencer une séance'}</button>`}
    </div>
    <div class="puces segment" role="group" aria-label="Statut du livre">${Object.entries(D.STATUTS).map(([k, v]) =>
      h`<button class="puce" data-action="statut" data-id="${id}" data-statut="${k}" aria-pressed="${l.statut === k}">${v}</button>`)}</div>
    <div class="ligne"><span>Ma note</span><span class="noter" style="--n:${l.note}">
      <input type="range" min="0" max="5" step="0.5" value="${l.note}" data-note="${id}" aria-label="Ma note sur 5"></span></div>
    <label class="ligne"><span>Je possède ce livre</span><input type="checkbox" class="bascule" data-possede="${id}" ${l.possede && 'checked'}></label>
    ${(l.genres.length > 0 || l.etageres.length > 0) && h`<dl class="details">
      ${l.genres.length > 0 && h`<dt>Genres</dt><dd>${l.genres.join(', ')}</dd>`}
      ${l.etageres.length > 0 && h`<dt>Étagères</dt><dd>${l.etageres.map((e) => D.etageres.get(e)?.nom).filter(Boolean).join(', ')}</dd>`}</dl>`}
    ${(l.dateDebut || l.dateFin) && h`<p class="petit">${[l.dateDebut && `Commencé le ${dateLongue(l.dateDebut)}`,
      l.dateFin && `${l.statut === 'abandonne' ? 'abandonné' : 'terminé'} le ${dateLongue(l.dateFin)}`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}.</p>`}
    ${l.lecturesPassees.length > 0 && h`<p class="petit">Déjà lu ${l.lecturesPassees.length} fois auparavant.</p>`}
    ${l.avis && h`<h2>Mon avis</h2><p class="avis">${l.avis}</p>`}
    <h2>Séances${total > 0 && h` <small>${duree(total)} au total</small>`}</h2>
    ${ses.length ? h`<ul class="liste">${ses.map((s) => ligneSeance(s))}</ul>` : h`<p class="petit">Aucune séance pour ce livre.</p>`}
    <button class="discret large" data-action="seance-oubliee" data-id="${id}">Ajouter une séance sans chrono</button>
    <div class="duo bas">
    <button class="danger" data-action="supprimer-livre" data-id="${id}">Supprimer</button></div>`;
}
const introuvable = () => h`${retour('Introuvable', '#/')}<div class="vide"><p>Ce livre n'est plus dans ta bibliothèque.</p><a class="bouton principal" href="#/">Voir mes livres</a></div>`;

/* ---------- Ajout : recherche et scan ---------- */
const rech = { texte: '', liste: null, etat: '', enCours: 0 };
let brouillon = null; // livre trouvé, en attente d'enregistrement

function resultats() {
  return h`${rech.etat && h`<p class="petit etat">${rech.etat}</p>`}
    ${rech.liste?.length > 0 && h`<ul class="liste">${rech.liste.map((l, i) => h`<li><button class="resultat" data-action="choisir" data-i="${i}">
      ${couverture(l, petiteCouverture(l.couvertureUrl))}<span><b>${l.titre}</b><span>${auteurs(l)}</span>
      <span class="petit">${[l.editeur, l.annee, l.pages && `${l.pages} p.`].filter(Boolean).join(', ')}</span>
      ${D.doublon(l) && h`<span class="etiquette">Déjà dans ta bibliothèque</span>`}</span></button></li>`)}</ul>`}`;
}
function vueAjouter() {
  return h`<header class="haut"><h1>Ajouter un livre</h1></header>
    <a class="bouton principal large" href="#/scan">Scanner le code-barres</a>
    <form class="recherche" data-form="chercher"><input type="search" name="q" value="${rech.texte}" placeholder="Titre, auteur ou ISBN" aria-label="Titre, auteur ou ISBN" enterkeyhint="search">
    <button class="discret">Chercher</button></form>
    <div id="resultats" aria-live="polite">${resultats()}</div>
    <button class="discret large" data-action="saisie">Saisir le livre à la main</button>`;
}
const majResultats = () => { const r = $('#resultats'); if (r) r.innerHTML = resultats(); };

async function chercher(texte) {
  rech.texte = texte.trim();
  if (!rech.texte) return;
  const isbn = lireIsbn(rech.texte);
  if (isbn) { chercherIsbn(isbn); return; }
  if (!navigator.onLine) {
    Object.assign(rech, { liste: null, etat: 'Tu es hors ligne. Tu peux saisir le livre à la main.' });
    majResultats();
    return;
  }
  const n = ++rech.enCours;
  Object.assign(rech, { liste: null, etat: 'Recherche en cours…' });
  majResultats();
  const { liste, pannes } = await parTexte(rech.texte, D.reglages.cleGoogle, (l) => {
    if (n === rech.enCours) { rech.liste = l; majResultats(); }
  });
  if (n !== rech.enCours) return;
  rech.liste = liste;
  const panne = pannes.length ? ` ${pannes.join(' et ')} ne ${pannes.length > 1 ? 'répondent' : 'répond'} pas pour le moment.` : '';
  rech.etat = (liste.length ? pluriel(liste.length, 'résultat') + '.' : 'Aucun résultat. Essaie avec le nom de l\'auteur, ou saisis le livre à la main.') + panne;
  majResultats();
}

async function chercherIsbn(isbn) {
  const deja = [...D.livres.values()].find((l) => l.isbn === isbn);
  if (deja) { message('Ce livre est déjà dans ta bibliothèque.'); location.hash = `#/livre/${deja.id}`; return; }
  const n = ++rech.enCours;
  Object.assign(rech, { texte: '', liste: null, etat: '' });
  brouillon = null;
  rechercheIsbn = true;
  depuisScan = location.hash === '#/scan';
  if (depuisScan) location.replace('#/rapide'); else location.hash = '#/rapide';
  const { livre, panne, suite } = navigator.onLine ? await parIsbn(isbn, D.reglages.cleGoogle) : { livre: null, panne: true };
  if (n === rech.enCours) rechercheIsbn = false;
  if (n !== rech.enCours || location.hash !== '#/rapide') return;
  brouillon = livre ?? { isbn };
  ficheIncomplete = true;
  if (!livre) {
    message(panne ? 'Catalogues injoignables. Complète la fiche à la main, l\'ISBN est gardé.' : 'Livre inconnu des catalogues. Complète la fiche à la main.');
    location.replace('#/nouveau');
    return;
  }
  afficher(true);
  completerPlusTard(isbn, livre, suite);
}

// Les catalogues lents complètent la fiche après coup, même si le livre est déjà enregistré.
async function completerPlusTard(isbn, initial, suite) {
  const complet = await suite;
  if (!complet) return;
  if (brouillon === initial) {
    ficheIncomplete = false;
    const ajout = complement(initial, complet);
    Object.assign(initial, ajout);
    if ((Object.keys(ajout).length || !initial.auteurs.length) && location.hash === '#/rapide') afficher(true);
    return;
  }
  const l = [...D.livres.values()].find((x) => x.isbn === isbn);
  if (!l) return;
  const ajout = complement(l, complet);
  if (ajout.genres) ajout.genres = ajout.genres.filter(D.genreVisible);
  if (!Object.keys(ajout).length) return;
  await D.enregistrerLivre({ ...l, ...ajout });
  if (location.hash === `#/livre/${l.id}` && !dlg.open) afficher(true);
  garderCouverture(D.livres.get(l.id));
}

/* Ajout rapide : l'essentiel sur un écran, avec les derniers choix déjà cochés. */
let depuisScan = false;
let rechercheIsbn = false;
let ficheIncomplete = false; // des catalogues n'ont pas encore répondu
function vueRapide() {
  const l = brouillon;
  if (!l) {
    return h`${retour('Recherche du livre', '#/ajouter')}<div class="fiche-haut attente" role="status"><span class="couv"></span><div><p>Je cherche ce livre dans les catalogues…</p></div></div>`;
  }
  const deja = D.doublon(l);
  const choix = D.reglages.ajout;
  const suivant = h`<button class="${depuisScan ? 'principal' : 'discret'} large" name="suite" value="scan">Ajouter et scanner le suivant</button>`;
  const simple = h`<button class="${depuisScan ? 'discret' : 'principal'} large" name="suite" value="fiche">Ajouter</button>`;
  return h`${retour('Livre trouvé', '#/ajouter')}
    ${deja && h`<p class="avertissement">Ce livre semble déjà dans ta bibliothèque. <a href="#/livre/${deja.id}">Voir sa fiche</a></p>`}
    <section class="fiche-haut">${couverture({ ...l, statut: '' }, petiteCouverture(l.couvertureUrl))}<div>
      <h2 class="titre-livre">${l.titre}</h2><p>${!l.auteurs.length && ficheIncomplete ? 'Recherche de l\'auteur…' : auteurs(l)}</p>
      <p class="petit">${[l.editeur, l.annee, l.pages && `${l.pages} pages`].filter(Boolean).join(', ')}</p>
      <p class="petit">${l.genres.filter(D.genreVisible).join(', ')}</p></div></section>
    <form data-form="rapide">
      <div class="puces libre" role="group" aria-label="Statut">${Object.entries(D.STATUTS).map(([k, v]) =>
        h`<label class="puce"><input type="radio" name="statut" value="${k}" data-choix ${choix.statut === k && 'checked'}>${v}</label>`)}</div>
      <label class="ligne"><span>Je possède ce livre</span><input type="checkbox" class="bascule" name="possede" data-choix ${choix.possede && 'checked'}></label>
      ${depuisScan ? [suivant, simple] : [simple, suivant]}
      <a class="bouton lien large" href="#/nouveau">Compléter ou corriger la fiche</a></form>`;
}
async function ajouterRapide(form, bouton) {
  if (!brouillon) return;
  const l = brouillon;
  brouillon = null; // évite un double ajout
  const { statut, possede } = D.reglages.ajout;
  let livre;
  try {
    livre = await D.enregistrerLivre({
      ...l, statut, possede, genres: l.genres.filter(D.genreVisible), pageActuelle: statut === 'lu' ? l.pages : 0,
    });
  } catch (e) {
    brouillon = l;
    throw e;
  }
  navigator.storage?.persist?.();
  message(`« ${livre.titre} » est ajouté.`);
  location.replace(bouton?.value === 'scan' ? '#/scan' : `#/livre/${livre.id}`);
  garderCouverture(livre);
}

// Ouvre à l'avance la connexion aux catalogues, pour gagner du temps à la recherche.
let connexionsPretes = false;
function preparerConnexions() {
  if (connexionsPretes) return;
  connexionsPretes = true;
  for (const site of ['https://openlibrary.org', 'https://catalogue.bnf.fr']) {
    const lien = document.createElement('link');
    Object.assign(lien, { rel: 'preconnect', href: site, crossOrigin: 'anonymous' });
    document.head.append(lien);
  }
}
function vueScan() {
  return h`${retour('Scanner', '#/ajouter')}
    <div class="camera"><video playsinline muted></video><span class="viseur" aria-hidden="true"></span></div>
    <p id="aide-scan" role="status">Place le code-barres au dos du livre dans le cadre.</p>
    <button class="discret large" id="lampe" hidden>Allumer la lampe</button>
    <form class="recherche" data-form="chercher"><input name="q" inputmode="numeric" placeholder="Ou tape l'ISBN" aria-label="ISBN"><button class="discret">Chercher</button></form>`;
}
let arreterScan = null;
async function lancerScan() {
  const aide = $('#aide-scan');
  const ecran = aide;
  if (!await scanPossible()) {
    aide.textContent = 'Le scan n\'est pas disponible dans ce navigateur. Utilise Chrome sur ton téléphone, ou tape le numéro ISBN ci-dessous.';
    $('.camera')?.remove();
    return;
  }
  try {
    const s = await demarrerScan($('.camera video'), chercherIsbn, () => {
      aide.textContent = 'Ce code n\'est pas celui d\'un livre. Cherche celui qui commence par 978 ou 979.';
    });
    if (!ecran.isConnected) { s.arreter(); return; }
    arreterScan = s.arreter;
    if (s.lampe) {
      const b = $('#lampe');
      b.hidden = false;
      b.onclick = async () => { b.textContent = await s.lampe() ? 'Éteindre la lampe' : 'Allumer la lampe'; };
    }
  } catch (e) {
    if (!ecran.isConnected) return;
    aide.textContent = e.name === 'NotAllowedError'
      ? 'L\'accès à la caméra est refusé. Autorise-la dans les paramètres du site, ou tape le numéro ISBN ci-dessous.'
      : 'La caméra ne démarre pas. Tape le numéro ISBN ci-dessous.';
    $('.camera')?.remove();
  }
}

/* ---------- Formulaire d'un livre ---------- */
let nouvelleCouverture; // undefined : inchangée, null : retirée, Blob : remplacée
function vueFormulaire(id) {
  const ancien = id && D.livres.get(id);
  if (id && !ancien) return introuvable();
  nouvelleCouverture = undefined;
  const l = { titre: '', auteurs: [], genres: [], etageres: [], statut: 'a_lire', possede: true, pageActuelle: 0, ...(ancien || brouillon) };
  const deja = !id && l.titre && D.doublon(l);
  const puces = (nom, options, choisis) => options.map(([v, t]) =>
    h`<label class="puce"><input type="checkbox" name="${nom}" value="${v}" ${choisis.includes(v) && 'checked'}>${t}</label>`);
  if (!id) l.genres = l.genres.filter(D.genreVisible);
  // En tête : les genres du livre, puis les plus utilisés. Le reste est rangé par famille.
  const usage = new Map();
  for (const g of [...D.livres.values()].flatMap((x) => x.genres)) usage.set(g, (usage.get(g) ?? 0) + 1);
  const frequents = [...usage].sort((a, b) => b[1] - a[1]).map(([g]) => g).filter(D.genreVisible);
  const tete = [...new Set([...l.genres, ...frequents.slice(0, 8)])];
  const familles = D.famillesDeGenres().map(([f, gs]) => [f, gs.filter((g) => D.genreVisible(g) && !tete.includes(g))]).filter(([, gs]) => gs.length);
  const rayons = [...D.etageres.values()].filter((e) => !e.exclue || l.etageres.includes(e.id));
  return h`${retour(id ? 'Modifier le livre' : 'Nouveau livre', id ? `#/livre/${id}` : '#/ajouter')}
    ${deja && h`<p class="avertissement">Ce livre semble déjà dans ta bibliothèque. <a href="#/livre/${deja.id}">Voir sa fiche</a></p>`}
    <form class="formulaire" data-form="livre" data-id="${id ?? ''}" novalidate>
      <div class="fiche-haut"><span id="apercu">${couverture({ ...l, statut: '' })}</span><div>
        <label class="bouton discret">Photo de la couverture<input type="file" accept="image/*" data-photo hidden></label>
        ${(l.couvertureUrl || D.couvertures.has(id)) && h`<button type="button" class="lien" data-action="retirer-couverture">Retirer l'image</button>`}</div></div>
      <label>Titre<input name="titre" value="${l.titre}" required></label>
      <label>Auteurs <small>séparés par des virgules</small><input name="auteurs" value="${l.auteurs.join(', ')}"></label>
      <label>Nombre de pages<input name="pages" type="number" inputmode="numeric" min="1" value="${l.pages}"></label>
      <label class="ligne"><span>Je possède ce livre</span><input type="checkbox" class="bascule" name="possede" ${l.possede && 'checked'}></label>
      ${!id && h`<fieldset><legend>Statut</legend><div class="puces libre">${Object.entries(D.STATUTS).map(([k, v]) =>
        h`<label class="puce"><input type="radio" name="statut" value="${k}" ${l.statut === k && 'checked'}>${v}</label>`)}</div></fieldset>`}
      <fieldset><legend>Genres</legend><div class="puces libre">${puces('genres', tete.map((g) => [g, g]), l.genres)}</div>
        <details class="choix-genres"><summary>Choisir parmi tous les genres</summary>
          <input type="search" data-cherche-genre placeholder="Chercher un genre" aria-label="Chercher un genre">
          ${familles.map(([f, gs]) => h`<div data-famille><h3>${f}</h3><div class="puces libre">${puces('genres', gs.map((g) => [g, g]), [])}</div></div>`)}</details>
        <input name="autreGenre" placeholder="Autre genre" aria-label="Autre genre"></fieldset>
      <fieldset><legend>Étagères</legend><div class="puces libre">${puces('etageres', rayons.map((e) => [e.id, e.nom]), l.etageres)}</div>
        <input name="nouvelleEtagere" placeholder="Nouvelle étagère, par exemple « Vacances »" aria-label="Nouvelle étagère"></fieldset>
      <details id="plus" ${(id || l.statut === 'lu') && 'open'}><summary>Dates, avancement et édition</summary>
        <label>Page actuelle<input name="pageActuelle" type="number" inputmode="numeric" min="0" value="${l.pageActuelle}"></label>
        <label>Commencé le<input name="dateDebut" type="date" max="${jourIso()}" value="${l.dateDebut}"></label>
        <label>Terminé le <small>à laisser vide si tu ne sais plus</small><input name="dateFin" type="date" max="${jourIso()}" value="${l.dateFin}"></label>
        <label>Éditeur<input name="editeur" value="${l.editeur}"></label>
        <label>Année<input name="annee" inputmode="numeric" maxlength="4" value="${l.annee}"></label>
        <label>ISBN<input name="isbn" inputmode="numeric" value="${l.isbn}"></label></details>
      <label>Mon avis<textarea name="avis" rows="4">${l.avis}</textarea></label>
      <p class="erreur" role="alert" hidden></p>
      <button class="principal large">Enregistrer</button></form>`;
}

async function enregistrerFormulaire(form) {
  const f = new FormData(form);
  const v = (n) => (f.get(n) ?? '').trim();
  const id = form.dataset.id;
  const echec = (t) => { const p = $('.erreur', form); p.textContent = t; p.hidden = false; p.scrollIntoView({ block: 'center' }); };
  if (!v('titre')) return echec('Il manque le titre du livre.');
  const pages = +v('pages') || null;
  if (pages && +v('pageActuelle') > pages) return echec('La page actuelle dépasse le nombre de pages du livre.');
  if (v('dateDebut') && v('dateFin') && v('dateFin') < v('dateDebut')) return echec('La date de fin est avant la date de début.');
  const bouton = $('button.principal', form);
  bouton.disabled = true;
  try {
    const etagere = await D.creerEtagere(v('nouvelleEtagere'));
    const genre = await D.creerGenre(v('autreGenre'));
    const base = id ? D.livres.get(id) : { ...brouillon, statut: v('statut') };
    const livre = {
      ...base,
      titre: v('titre'), auteurs: v('auteurs').split(',').map((a) => a.trim()), pages,
      possede: f.has('possede'),
      genres: [...f.getAll('genres'), genre],
      etageres: [...f.getAll('etageres'), etagere?.id],
      pageActuelle: v('pageActuelle'), dateDebut: v('dateDebut'), dateFin: v('dateFin'),
      editeur: v('editeur'), annee: v('annee'), isbn: lireIsbn(v('isbn')) ?? v('isbn'), avis: v('avis'),
    };
    if (!id && livre.statut === 'lu' && pages) livre.pageActuelle = pages;
    if (nouvelleCouverture === null) livre.couvertureUrl = '';
    const l = await D.enregistrerLivre(livre, nouvelleCouverture);
    navigator.storage?.persist?.();
    brouillon = null;
    message(id ? 'Modifications enregistrées.' : 'Livre ajouté.', id ? null : { texte: 'En ajouter un autre', faire: () => { location.hash = '#/ajouter'; } });
    location.replace(`#/livre/${l.id}`);
    if (!nouvelleCouverture) garderCouverture(l);
  } catch (e) {
    console.error(e);
    bouton.disabled = false;
    echec('L\'enregistrement a échoué. Vérifie qu\'il reste de la place sur le téléphone, puis réessaie.');
  }
}

// Copie la couverture sur le téléphone pour l'avoir hors ligne.
async function garderCouverture(l) {
  if (!l.couvertureUrl || D.couvertures.has(l.id)) return;
  const blob = await telechargerCouverture(l.couvertureUrl);
  const actuel = D.livres.get(l.id);
  if (!blob || !actuel || D.couvertures.has(l.id) || actuel.couvertureUrl !== l.couvertureUrl) return;
  await D.enregistrerCouverture(l.id, blob);
  if (location.hash === `#/livre/${l.id}` && !dlg.open) afficher(true);
}
function completerCouvertures() {
  if (!navigator.onLine) return;
  [...D.livres.values()].filter((l) => l.couvertureUrl && !D.couvertures.has(l.id)).slice(0, 10)
    .reduce((p, l) => p.then(() => garderCouverture(l)), Promise.resolve());
}

/* ---------- Séances ---------- */
function vueLecture() {
  const enCours = [...D.livres.values()].filter((l) => l.statut === 'en_cours');
  const date = (l) => D.seances.find((s) => s.livreId === l.id)?.debut ?? l.dateAjout;
  enCours.sort((a, b) => date(b) - date(a));
  const jours = Map.groupBy
    ? Map.groupBy(D.seances.slice(0, nbSeances), (s) => jourRelatif(s.debut))
    : D.seances.slice(0, nbSeances).reduce((m, s) => { const j = jourRelatif(s.debut); m.set(j, [...(m.get(j) ?? []), s]); return m; }, new Map());
  return h`<header class="haut"><h1>Séances</h1></header>
    ${enCours.length ? h`<ul class="liste">${enCours.map((l) => h`<li class="en-cours"><a href="#/livre/${l.id}">${couverture(l)}</a>
      <div><a href="#/livre/${l.id}"><b class="g-titre">${l.titre}</b></a>${progression(l)}
      ${D.chrono?.livreId === l.id ? h`<a class="bouton principal" href="#/seance">Séance en cours</a>`
        : h`<button class="principal" data-action="demarrer" data-id="${l.id}">Lire</button>`}</div></li>`)}</ul>`
    : h`<div class="vide"><p>Aucun livre en cours. Ouvre un livre et commence une séance.</p><a class="bouton principal" href="#/">Choisir un livre</a></div>`}
    ${D.seances.length > 0 && h`<h2>Journal</h2>${[...jours].map(([j, ses]) => h`<h3>${j} <small>${ses.some((s) => s.duree) && `${duree(ses.reduce((t, s) => t + s.duree, 0))}, `}${pluriel(ses.reduce((t, s) => t + s.pageFin - s.pageDebut, 0), 'page')}</small></h3>
      <ul class="liste">${ses.map((s) => ligneSeance(s, true))}</ul>`)}
      ${D.seances.length > nbSeances && h`<button class="discret large" data-action="plus-seances">Voir les séances plus anciennes</button>`}`}`;
}
let nbSeances = 30;

function vueSeance() {
  const l = D.chrono && D.livres.get(D.chrono.livreId);
  if (!l) return h`${retour('Séance', '#/lecture')}<div class="vide"><p>Aucune séance en cours.</p><a class="bouton principal" href="#/lecture">Voir mes lectures</a></div>`;
  return h`${retour('Séance en cours', '#/lecture')}
    <section class="chrono ${!D.chrono.repris && 'pause'}">${couverture(l)}
      <h2 class="titre-livre">${l.titre}</h2><p class="petit">Commencée à ${heure(D.chrono.debut)}, page ${D.chrono.pageDebut}</p>
      <p class="temps" data-temps role="timer">${horloge(D.tempsChrono())}</p>
      <p class="petit etat-chrono">${D.chrono.repris ? 'Tu peux éteindre l\'écran, le chrono continue.' : 'En pause'}</p>
      <div class="duo"><button class="discret" data-action="pause">${D.chrono.repris ? 'Pause' : 'Reprendre'}</button>
      <button class="principal" data-action="terminer">Terminer</button></div>
      <button class="lien" data-action="annuler-chrono">Annuler cette séance</button></section>`;
}

// Fenêtre commune : fin de chrono, séance sans chrono, modification.
async function dialogueSeance(l, s, { titre, chrono = false, existante = false }) {
  const min = !s.duree ? '' : Math.max(1, Math.round(s.duree / 60));
  const d = await demander(h`<h2>${titre}</h2><p class="petit">${l.titre}</p>
    ${!chrono && h`<label>Début de la séance<input type="datetime-local" name="debut" value="${dateHeureLocale(s.debut)}" max="${dateHeureLocale(Date.now())}"></label>`}
    <div class="duo"><label>De la page<input type="number" inputmode="numeric" min="0" name="pageDebut" value="${s.pageDebut}"></label>
    <label>À la page<input type="number" inputmode="numeric" min="0" name="pageFin" value="${s.pageFin}" ${!existante && 'autofocus'}></label></div>
    <div class="duo"><label>Minutes ${!chrono && h`<small>facultatif</small>`}<input type="number" inputmode="numeric" min="1" name="minutes" value="${min}"></label>
    <label>Pages du livre<input type="number" inputmode="numeric" min="1" name="pages" value="${l.pages}"></label></div>
    <div class="actions">${existante ? h`<button class="danger" name="supprimer" value="1" formnovalidate>Supprimer</button>`
      : h`<button type="button" class="discret" data-fermer>${chrono ? 'Continuer à lire' : 'Annuler'}</button>`}
    <button class="principal">Enregistrer</button></div>`, {
    valider(x) {
      if (x.supprimer) return null;
      if (x.pageFin === '') return 'Indique la page où tu t\'arrêtes.';
      if (+x.pageFin < +x.pageDebut) return 'La page de fin est avant la page de début.';
      if (x.pages && +x.pageFin > +x.pages) return `Ce livre a ${x.pages} pages. Corrige la page de fin ou le nombre de pages du livre.`;
      if (x.minutes === '' ? chrono : !(+x.minutes >= 1 && +x.minutes <= 1440)) return `Indique une durée entre 1 et 1440 minutes${chrono ? '' : ', ou laisse la case vide'}.`;
      if (!chrono && !(new Date(x.debut) <= new Date())) return 'Indique une date de début déjà passée.';
      return null;
    },
  });
  if (!d) return;
  if (d.supprimer) {
    await D.supprimerSeance(s.id);
    message('Séance supprimée.');
    afficher(true);
    return;
  }
  const minutes = d.minutes === '' ? 0 : Math.round(+d.minutes); // 0 : durée inconnue
  const termine = await D.enregistrerSeance({
    ...s,
    debut: chrono || d.debut === dateHeureLocale(s.debut) ? s.debut : new Date(d.debut).getTime(),
    duree: minutes === min ? s.duree : minutes * 60,
    pageDebut: d.pageDebut,
    pageFin: d.pageFin,
  }, { pages: +d.pages || null, finChrono: chrono });
  message(termine ? 'Livre terminé, bravo ! Tu peux lui donner une note.' : `Séance enregistrée : ${pluriel(d.pageFin - d.pageDebut, 'page')}${minutes ? ` en ${duree(minutes * 60)}` : ''}.`);
  if (termine || chrono) location.replace(termine ? `#/livre/${l.id}` : '#/lecture');
  else afficher(true);
}

/* ---------- Sauvegarde et réglages ---------- */
function vueReglages() {
  const s = D.reglages.derniereSauvegarde;
  const jours = s ? Math.floor((Date.now() - s) / 864e5) : null;
  return h`<header class="haut"><h1>Réglages</h1></header>
    <section><h2>Sauvegarde</h2><p>Tes ${pluriel(D.livres.size, 'livre')} et ${pluriel(D.seances.length, 'séance')} sont uniquement sur ce téléphone. Envoie régulièrement une copie sur ton Drive.</p>
      <p class="petit">${s ? `Dernière sauvegarde : ${jourRelatif(s).toLowerCase()}${jours > 1 ? `, il y a ${jours} jours` : ''}.` : 'Aucune sauvegarde pour le moment.'}</p>
      <button class="principal large" data-action="partager">Envoyer vers mon Drive</button>
      <button class="discret large" data-action="telecharger">Télécharger le fichier</button>
      <label class="bouton discret large">Importer une sauvegarde<input type="file" data-import hidden></label></section>
    <section><h2>Genres et étagères</h2><ul class="liste">
      <li><a class="rang" href="#/genres"><span>Genres</span><span class="petit">${D.tousLesGenres().filter(D.genreVisible).length} affichés sur ${D.tousLesGenres().length} ›</span></a></li>
      <li><a class="rang" href="#/etageres"><span>Étagères</span><span class="petit">${D.etageres.size ? `${D.etageresVisibles().length} affichées sur ${D.etageres.size}` : 'Aucune'} ›</span></a></li></ul></section>
    <section><h2>Google Books <small>facultatif</small></h2><p class="petit">Open Library et la BnF fonctionnent sans réglage. Google Books demande une clé gratuite, qui reste sur ce téléphone et n'est pas incluse dans les sauvegardes.</p>
      <form class="recherche" data-form="cle"><input name="cle" value="${D.reglages.cleGoogle}" autocomplete="off" spellcheck="false" placeholder="Clé d'API" aria-label="Clé d'API Google Books"><button class="discret">Enregistrer</button></form></section>`;
}

function vueGenres() {
  return h`${retour('Genres', '#/reglages')}
    <p class="petit">Les genres en vert sont proposés à l'ajout d'un livre et affichés dans la bibliothèque. Touche un genre pour l'exclure ou le reprendre. Tes livres ne changent pas.</p>
    <form class="recherche" data-form="genre"><input name="nom" maxlength="60" placeholder="Ajouter un genre" aria-label="Nom du nouveau genre"><button class="discret">Ajouter</button></form>
    <input type="search" data-cherche-genre placeholder="Chercher dans la liste" aria-label="Chercher dans la liste">
    <div class="duo"><button class="discret" data-action="famille" data-visible="1">Tout afficher</button><button class="discret" data-action="famille">Tout exclure</button></div>
    ${D.famillesDeGenres().map(([f, gs], i) => {
      const tous = gs.every(D.genreVisible);
      return h`<section data-famille><div class="ligne"><h2>${f}</h2><button class="lien" data-action="famille" data-id="${i}" data-visible="${tous ? '' : '1'}">${tous ? 'Tout exclure' : 'Tout afficher'}</button></div>
      <div class="puces libre">${gs.map((g) => h`<button class="puce" data-action="genre" data-id="${g}" aria-pressed="${D.genreVisible(g)}">${g}</button>`)}</div>
      ${f === 'Mes genres' && h`<button class="lien" data-action="supprimer-genre">Supprimer un de mes genres</button>`}</section>`;
    })}`;
}
function vueEtageres() {
  const nb = (e) => [...D.livres.values()].filter((l) => l.etageres.includes(e.id)).length;
  return h`${retour('Étagères', '#/reglages')}
    <p class="petit">Une étagère exclue n'apparaît plus dans la bibliothèque ni à l'ajout d'un livre. Ses livres y restent rangés.</p>
    <form class="recherche" data-form="etagere"><input name="nom" maxlength="60" placeholder="Nouvelle étagère" aria-label="Nom de la nouvelle étagère"><button class="discret">Créer</button></form>
    <ul class="liste">${[...D.etageres.values()].map((e) => h`<li class="ligne"><button data-action="etagere" data-id="${e.id}"><span>${e.nom}<span class="petit"> ${pluriel(nb(e), 'livre')}, modifier</span></span></button>
      <input type="checkbox" class="bascule" data-etagere="${e.id}" aria-label="Afficher ${e.nom}" ${!e.exclue && 'checked'}></li>`)}</ul>`;
}

/* ---------- Statistiques ---------- */
const nombre = (n) => Math.round(n).toLocaleString('fr-FR');
const enteteStats = (titre, actif) => h`<header class="haut"><h1>${titre}</h1></header>
  <nav class="puces segment" aria-label="Statistiques et défis">${[['#/stats', 'En cours'], ['#/bilan', 'Bilan'], ['#/habitudes', 'Habitudes'], ['#/defis', 'Défis']].map(([lien, t]) =>
    h`<a class="puce" href="${lien}" ${lien === actif && h`aria-current="page"`}>${t}</a>`)}</nav>`;

function texteEstimation(l) {
  const e = estimation(l);
  if (e.reste === null) return 'Ajoute le nombre de pages du livre pour estimer la date de fin.';
  if (!e.vitesse) return 'La date de fin sera estimée après ta première séance.';
  const temps = `Encore environ ${duree(e.secondes)} de lecture`;
  const affiner = e.provisoire && ' Estimation à affiner avec quelques jours de lecture de plus.';
  if (e.lointaine) return h`À ce rythme, tu le finiras <b>dans plus d'un an</b>. ${temps}.${affiner}`;
  if (e.auPlusTot) return h`Fin estimée <b>${entreDates(e.auPlusTot, e.auPlusTard)}</b>. ${temps}.${affiner}`;
  return `${temps}. ${e.inactif ? 'Pas de séance depuis deux semaines, donc pas de date estimée.' : 'La date de fin sera estimée après une séance sur ce livre.'}`;
}
// « entre le 12 et le 18 janvier 2027 », sans répéter le mois ni l'année.
function entreDates(a, b) {
  if (a === b) return `vers le ${dateLongue(a)}`;
  const mots = dateLongue(a).split(' ');
  const debut = a.slice(0, 7) === b.slice(0, 7) ? mots[0] : a.slice(0, 4) === b.slice(0, 4) ? mots.slice(0, 2).join(' ') : mots.join(' ');
  return `entre le ${debut} et le ${dateLongue(b)}`;
}
// Graduations rondes : 3 ou 4 lignes au plus.
function graduations(max) {
  const brut = Math.max(max, 1) / 3;
  const p = 10 ** Math.floor(Math.log10(brut));
  const pas = Math.max(1, [1, 2, 5, 10].map((k) => k * p).find((x) => x >= brut));
  return Array.from({ length: Math.ceil(Math.max(max, 1) / pas) + 1 }, (_, i) => i * pas);
}

// Graphique par mois ou par an. Toucher ou survoler une colonne affiche son détail.
function graphe(tranches, champ, { ligne = false, detail }) {
  const n = tranches.length;
  const valeurs = tranches.map((t) => t[champ]);
  const grads = graduations(Math.max(...valeurs.map((v) => v ?? 0)));
  const haut = grads.at(-1);
  const y = (v) => (v / haut) * 100;
  const iMax = valeurs.indexOf(Math.max(...valeurs.map((v) => v ?? 0)));
  const saut = Math.ceil(n / 6);
  const traits = tranches.slice(1).map((_, i) => [i, valeurs[i], valeurs[i + 1]]).filter(([, a, b]) => a != null && b != null);
  return h`<div class="graphe"><div class="g-zone">
    ${grads.map((g) => h`<span class="g-trait" style="bottom:${y(g)}%"><i>${nombre(g)}</i></span>`)}
    <div class="g-plan">${ligne && h`<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${traits.map(([i, a, b]) =>
      h`<line x1="${((i + 0.5) / n) * 100}" y1="${100 - y(a)}" x2="${((i + 1.5) / n) * 100}" y2="${100 - y(b)}"/>`)}</svg>`}
    ${tranches.map((t, i) => h`<button type="button" class="g-col ${i < n / 3 ? 'debut' : i >= (2 * n) / 3 ? 'fin' : ''}" aria-label="${t.long} : ${detail(t)}">
      ${t[champ] > 0 && (ligne ? h`<span class="g-point" style="bottom:${y(t[champ])}%"></span>` : h`<span class="g-barre ${t.partielle && 'partielle'}" style="height:${y(t[champ])}%"></span>`)}
      ${i === iMax && t[champ] > 0 && h`<span class="g-max" style="bottom:${y(t[champ])}%">${nombre(t[champ])}</span>`}
      <span class="g-bulle" aria-hidden="true"><b>${detail(t)}</b>${t.long}${t.partielle && ', en cours'}</span></button>`)}</div></div>
    <div class="g-noms" aria-hidden="true">${tranches.map((t, i) => h`<span>${(n - 1 - i) % saut === 0 && t.court}</span>`)}</div></div>`;
}

const MESURES = {
  livres: ['Livres', 'lectures terminées', nombre],
  pages: ['Pages', 'pages lues', nombre],
  temps: ['Temps', 'temps de lecture', duree],
};
const lignesClassement = (liste, max, format) => liste.map(({ nom, n }) => h`<li><span class="c-nom">${nom}</span><span class="c-nombre">${format(n)}</span>
  <span class="c-piste"><span style="width:${(n / max) * 100}%"></span></span></li>`);
function classement(titre, liste) {
  const [, unite, format] = MESURES[mesureStats];
  return h`<section><h3>${titre} <small>${unite}</small></h3>
    ${liste.length ? h`<ul class="classement">${lignesClassement(liste.slice(0, 6), liste[0].n, format)}</ul>
      ${liste.length > 6 && h`<details><summary>Voir les ${liste.length - 6} autres</summary><ul class="classement">${lignesClassement(liste.slice(6), liste[0].n, format)}</ul></details>`}`
      : h`<p class="petit">Rien à classer sur cette période.</p>`}</section>`;
}

let periodeStats = '12m';
let mesureStats = 'livres';

function vueStats() {
  const enCours = [...D.livres.values()].filter((l) => l.statut === 'en_cours');
  const p = pile();
  const mois = p.jours / 30.4;
  const delai = mois < 1.5 ? pluriel(Math.max(1, Math.round(p.jours)), 'jour') : mois < 24 ? `${Math.round(mois)} mois` : `${Math.round(mois / 12)} ans`;
  return h`${enteteStats('Statistiques', '#/stats')}
    <section><h2>Lectures en cours</h2>${enCours.length ? h`<ul class="liste">${enCours.map((l) => h`<li class="en-cours"><a href="#/livre/${l.id}">${couverture(l)}</a>
      <div><a href="#/livre/${l.id}"><b class="g-titre">${l.titre}</b></a>${progression(l)}<p class="estimation">${texteEstimation(l)}</p></div></li>`)}</ul>`
    : h`<p class="petit">Aucun livre en cours.</p>`}</section>
    <section><h2>Ma pile à lire</h2>${p.livres ? h`<dl class="tuiles">
      <div><dt>${p.livres > 1 ? 'Livres' : 'Livre'} à lire</dt><dd>${nombre(p.livres)}</dd></div>
      <div><dt>Pages</dt><dd>${nombre(p.pages)}</dd></div></dl>
      ${p.pages > 0 && h`<p>${p.secondes ? `Il te faudrait environ ${duree(p.secondes)} de lecture pour tout finir${p.jours ? `, soit ${delai} à ton rythme des 30 derniers jours` : ''}.` : 'Le temps nécessaire s\'affichera après ta première séance chronométrée.'}</p>`}
      ${p.secondes && !p.jours && h`<p class="petit">La durée à ton rythme s'affichera après une semaine de séances.</p>`}
      ${p.sansPages > 0 && h`<p class="petit">${p.sansPages > 1 ? `${p.sansPages} livres sans nombre de pages ne sont pas comptés` : 'Un livre sans nombre de pages n\'est pas compté'} dans ce calcul.</p>`}`
    : h`<p class="petit">Aucun livre « À lire » pour le moment.</p>`}</section>`;
}

function texteComparaison(c) {
  if (!c) return null;
  const e = c.pages - c.avant;
  const ecart = e === 0 ? 'autant' : `${pluriel(Math.abs(e), 'page')} de ${e > 0 ? 'plus' : 'moins'}`;
  const [quand, repere] = {
    mois: ['Ce mois-ci', 'à la même date le mois dernier'],
    annee: ['Cette année', `à la même date en ${c.annee - 1}`],
    anneePassee: [`En ${c.annee}`, `en ${c.annee - 1}`],
  }[c.type];
  return h`<p class="comparaison">${quand} : <b>${pluriel(c.pages, 'page')}</b>, soit ${ecart} qu'${repere}.</p>`;
}

function vueBilan() {
  const choix = periodes();
  if (!choix.some(([k]) => k === periodeStats)) periodeStats = '12m';
  const b = bilan(periodeStats, mesureStats);
  const avecVitesse = b.tranches.filter((t) => t.vitesse).length;
  const unite = b.parAn ? 'an' : 'mois';
  return h`${enteteStats('Statistiques', '#/bilan')}
    <div class="puces" role="group" aria-label="Période">${choix.map(([k, t]) => h`<button class="puce" data-action="periode" data-id="${k}" aria-pressed="${k === periodeStats}">${t}</button>`)}</div>
    <dl class="tuiles">
      <div><dt>Lectures terminées</dt><dd>${nombre(b.lectures)}</dd></div>
      <div><dt>Pages lues</dt><dd>${nombre(b.pages)}</dd></div>
      <div><dt>Temps de lecture</dt><dd>${b.secondes ? duree(b.secondes) : '0 min'}</dd></div>
      <div><dt>Vitesse moyenne</dt><dd>${b.vitesse ? h`${nombre(b.vitesse)} <small>pages/h</small>` : '–'}</dd></div></dl>
    ${texteComparaison(comparaison(periodeStats))}
    ${b.pages > 0 ? h`<section><h2>Pages par ${unite}</h2>${graphe(b.tranches, 'pages', { detail: (t) => pluriel(t.pages, 'page') })}
      ${b.tranches.some((t) => t.partielle && t.pages) && h`<p class="petit">La barre claire est ${b.parAn ? 'l\'année' : 'le mois'} en cours.</p>`}</section>
      ${avecVitesse > 1 && h`<section><h2>Vitesse par ${unite} <small>pages par heure</small></h2>${graphe(b.tranches, 'vitesse', { ligne: true, detail: (t) => (t.vitesse ? `${nombre(t.vitesse)} pages/h` : 'Vitesse inconnue') })}</section>`}
      <details><summary>Voir les chiffres en tableau</summary><table><thead><tr><th>${b.parAn ? 'Année' : 'Mois'}</th><th>Pages</th><th>Temps</th><th>Pages/h</th><th>Lus</th></tr></thead>
        <tbody>${b.tranches.map((t) => h`<tr><th>${t.long}</th><td>${nombre(t.pages)}</td><td>${t.secondes ? duree(t.secondes) : '–'}</td><td>${t.vitesse ? nombre(t.vitesse) : '–'}</td><td>${t.lectures}</td></tr>`)}</tbody></table></details>`
    : h`<p class="petit">Les pages et la vitesse s'afficheront ici dès ta première séance sur cette période.</p>`}
    <h2>Genres et auteurs</h2>
    <div class="puces segment" role="group" aria-label="Classer par">${Object.entries(MESURES).map(([k, [t]]) => h`<button class="puce" data-action="mesure" data-id="${k}" aria-pressed="${k === mesureStats}">${t}</button>`)}</div>
    <p class="petit">${mesureStats === 'livres' ? 'Livres terminés, même sans séance enregistrée.' : 'D\'après tes séances, lectures en cours comprises.'} Un livre qui a plusieurs genres compte dans chacun.</p>
    ${classement('Genres', b.genres)}${classement('Auteurs', b.auteurs)}
    ${b.sansDate > 0 && periodeStats !== 'tout' && h`<p class="petit">${b.sansDate > 1 ? `${b.sansDate} livres lus sans date de fin ne sont comptés` : 'Un livre lu sans date de fin n\'est compté'} que dans « Tout ». <a href="#/defis">Ajouter les dates</a></p>`}`;
}

let moisCalendrier = null; // premier jour du mois affiché
let jourChoisi = null;
const fMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
function vueHabitudes() {
  const auj = new Date();
  moisCalendrier ??= new Date(auj.getFullYear(), auj.getMonth(), 1);
  const [a, m] = [moisCalendrier.getFullYear(), moisCalendrier.getMonth()];
  const c = calendrier(a, m);
  const s = series();
  const premier = D.seances.at(-1);
  const choisi = c.jours.find((j) => j.cle === jourChoisi);
  const lus = c.jours.filter((j) => j.seances);
  const dit = (j) => (j.seances ? `${pluriel(j.pages, 'page')}${j.secondes ? ` en ${duree(j.secondes)}` : ''}` : 'pas de lecture');
  const fleche = (sens, nom, trace, actif) => h`<button class="icone" data-action="mois" data-sens="${sens}" aria-label="${nom}" ${!actif && 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${trace}"/></svg></button>`;
  return h`${enteteStats('Statistiques', '#/habitudes')}
    <dl class="tuiles">
      <div><dt>Série en cours</dt><dd>${pluriel(s.enCours, 'jour')}</dd></div>
      <div><dt>Plus longue série</dt><dd>${pluriel(s.record, 'jour')}</dd></div></dl>
    <p class="petit">Une série compte les jours d'affilée avec au moins une séance. Elle se poursuit si tu lis avant la fin de la journée.</p>
    <section><div class="cal-tete">${fleche(-1, 'Mois précédent', 'M15 5l-7 7 7 7', premier && premier.debut < +moisCalendrier)}<h2>${fMois.format(moisCalendrier)}</h2>${fleche(1, 'Mois suivant', 'M9 5l7 7-7 7', a * 12 + m < auj.getFullYear() * 12 + auj.getMonth())}</div>
      <div class="cal-grille cal-noms" aria-hidden="true">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => h`<span>${x}</span>`)}</div>
      <div class="cal-grille">${c.jours.map((j, i) => h`<button class="cal-jour n${j.niveau} ${j.cle === jourIso() && 'auj'}" ${i === 0 && h`style="grid-column-start:${c.decalage + 1}"`}
        data-action="jour" data-id="${j.cle}" aria-pressed="${j.cle === jourChoisi}" aria-label="${dateLongue(j.cle)} : ${dit(j)}" ${j.cle > jourIso() && 'disabled'}>${j.numero}</button>`)}</div>
      <p class="cal-legende petit"><span>Moins de pages</span>${[1, 2, 3, 4].map((n) => h`<i class="cal-jour n${n}"></i>`)}<span>Plus de pages</span></p>
      <p role="status">${choisi ? h`<b>${dateLongue(choisi.cle)}</b> : ${dit(choisi)}.` : lus.length ? `${pluriel(lus.length, 'jour')} de lecture et ${pluriel(lus.reduce((t, j) => t + j.pages, 0), 'page')} ce mois-là. Touche un jour pour le détail.` : 'Pas de lecture enregistrée ce mois-là.'}</p></section>`;
}
/* ---------- Défis ---------- */
function etatDefi({ annee, cible }, n) {
  const auj = new Date();
  const an = auj.getFullYear();
  if (n >= cible) return n > cible ? `Défi réussi, avec ${pluriel(n - cible, 'lecture')} de plus !` : 'Défi réussi !';
  if (annee < an) return `Année terminée, à ${pluriel(cible - n, 'lecture')} de l'objectif.`;
  if (annee > an) return 'Ce défi commencera le 1er janvier.';
  const jour = (a, m, j) => Date.UTC(a, m, j) / 864e5;
  const total = jour(an + 1, 0, 1) - jour(an, 0, 1);
  const ecoules = jour(an, auj.getMonth(), auj.getDate()) - jour(an, 0, 1);
  const reste = cible - n;
  const rythme = (total - ecoules) / reste; // jours par lecture
  const ecart = n - Math.floor((cible * ecoules) / total);
  const avance = ecart > 0 ? `Tu as ${pluriel(ecart, 'lecture')} d'avance.` : ecart < 0 ? `Tu as ${pluriel(-ecart, 'lecture')} de retard.` : 'Tu es dans les temps.';
  return `${avance} Encore ${pluriel(reste, 'lecture')}, soit environ ${rythme >= 7 ? `une tous les ${Math.floor(rythme)} jours` : `${Math.ceil(7 / rythme)} par semaine`}.`;
}
function carteDefi(d) {
  const lectures = D.lecturesDe(d.annee);
  const n = lectures.length;
  const p = Math.min(100, Math.round((n / d.cible) * 100));
  return h`<section class="defi"><div class="ligne"><h2>Défi ${d.annee}</h2><button class="lien" data-action="defi" data-id="${d.id}">Modifier</button></div>
    <p class="defi-compte"><b>${n}</b> sur ${pluriel(d.cible, 'lecture')}</p>
    <div class="barre" role="progressbar" aria-label="Défi ${d.annee}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><span style="width:${p}%"></span></div>
    <p>${etatDefi(d, n)}</p>
    <ul class="defi-livres">${lectures.map(({ livre, fin }) => h`<li><a href="#/livre/${livre.id}" aria-label="${livre.titre}, terminé le ${dateLongue(fin)}">${couverture({ ...livre, statut: '' })}</a></li>`)}
      ${d.cible <= 60 && Array.from({ length: Math.max(0, d.cible - n) }, () => h`<li class="place" aria-hidden="true"></li>`)}</ul></section>`;
}
function vueDefis() {
  const an = new Date().getFullYear();
  const sansDate = [...D.livres.values()].filter((l) => l.statut === 'lu' && !l.dateFin);
  return h`${enteteStats('Défis de lecture', '#/defis')}
    ${!D.defis.some((d) => d.annee === an) && h`<section class="defi"><h2>Ton défi ${an}</h2>
      <form data-form="defi"><label>Combien de lectures veux-tu terminer cette année ?
      <input name="cible" type="number" inputmode="numeric" min="1" max="9999" placeholder="Par exemple 24"></label><p class="erreur" role="alert" hidden></p>
      <button class="principal large">Lancer le défi</button></form></section>`}
    ${D.defis.map(carteDefi)}
    <p class="petit">Un livre compte pour l'année où tu l'as terminé. Les relectures comptent aussi.</p>
    ${sansDate.length > 0 && h`<h2>Lus sans date de fin</h2><p class="petit">Ils ne comptent dans aucun défi. Ajoute la date si tu t'en souviens.</p>
      <ul class="liste">${sansDate.map((l) => h`<li><a class="rang" href="#/livre/${l.id}/modifier"><span>${l.titre}</span><span class="petit">Ajouter la date ›</span></a></li>`)}</ul>`}
    <button class="discret large" data-action="defi">Ajouter un défi pour une autre année</button>`;
}
const cibleValide = (v) => Number.isInteger(+v) && +v >= 1 && +v <= 9999;

const nomFichier = (ext) => `ma-bibliotheque-${jourIso()}.${ext}`;
async function telecharger() {
  const url = URL.createObjectURL(new Blob([await D.exporter()], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nomFichier('json');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await D.reglerMeta('derniereSauvegarde', Date.now());
  message('Sauvegarde enregistrée dans tes téléchargements.');
  afficher(true);
}
async function partager() {
  // Android n'accepte pas le partage de fichiers .json : même contenu, en .txt.
  const fichier = new File([await D.exporter()], nomFichier('txt'), { type: 'text/plain' });
  if (!navigator.canShare?.({ files: [fichier] })) { await telecharger(); return; }
  try {
    await navigator.share({ files: [fichier], title: 'Sauvegarde de ma bibliothèque' });
  } catch (e) {
    if (e.name !== 'AbortError') await telecharger();
    return;
  }
  await D.reglerMeta('derniereSauvegarde', Date.now());
  message('Sauvegarde envoyée.');
  afficher(true);
}
async function importerFichier(fichier) {
  let s;
  try { s = D.lireSauvegarde(await fichier.text()); } catch (e) { message(e.message); return; }
  const d = await demander(h`<h2>Importer cette sauvegarde ?</h2>
    <p>Elle contient ${pluriel(s.livres.length, 'livre')} et ${pluriel(s.seances.length, 'séance')}${s.date && `, et date du ${dateLongue(jourIso(new Date(s.date)))}`}.</p>
    ${D.livres.size > 0 && h`<p class="petit">Fusionner garde tes livres actuels et ajoute ceux du fichier. Tout remplacer efface d'abord ce qui est sur ce téléphone.</p>`}
    <div class="actions empile"><button class="principal" name="mode" value="fusion">${D.livres.size ? 'Fusionner' : 'Importer'}</button>
    ${D.livres.size > 0 && h`<button class="danger" name="mode" value="remplacer">Tout remplacer</button>`}
    <button type="button" class="discret" data-fermer>Annuler</button></div>`);
  if (!d) return;
  await D.importer(s, d.mode === 'remplacer');
  message('Sauvegarde importée.');
  afficher(true);
}

/* ---------- Actions ---------- */
const actions = {
  retour(b) { if (profondeur > 0) history.back(); else location.replace(b.dataset.lien || '#/'); },
  'filtre-statut'(b) { filtres.statut = b.dataset.id; $('#grille').innerHTML = grille(); },
  'effacer-filtres'() { Object.assign(filtres, { texte: '', statut: '', etagere: '', genre: '', possede: '' }); afficher(); },
  filtrer: ouvrirFiltres,
  'retirer-filtre'(b) { filtres[b.dataset.id] = ''; $('#grille').innerHTML = grille(); },
  async ranger(b) {
    await D.reglerMeta('rangement', b.dataset.id);
    filtres.genre = ''; filtres.etagere = '';
    afficher(true);
  },
  periode(b) { periodeStats = b.dataset.id; afficher(true); },
  mesure(b) { mesureStats = b.dataset.id; afficher(true); },
  mois(b) {
    moisCalendrier = new Date(moisCalendrier.getFullYear(), moisCalendrier.getMonth() + +b.dataset.sens, 1);
    jourChoisi = null;
    afficher(true);
  },
  jour(b) { jourChoisi = jourChoisi === b.dataset.id ? null : b.dataset.id; afficher(true); },
  'ouvrir-rangee'(b) { filtres[D.reglages.rangement] = b.dataset.id; afficher(); },
  async genre(b) {
    const visible = b.getAttribute('aria-pressed') !== 'true';
    await D.afficherGenres([b.dataset.id], visible);
    b.setAttribute('aria-pressed', visible);
    if (!visible && filtres.genre === b.dataset.id) filtres.genre = '';
  },
  async famille(b) {
    const noms = b.dataset.id ? D.famillesDeGenres()[+b.dataset.id][1] : D.tousLesGenres();
    await D.afficherGenres(noms, Boolean(b.dataset.visible));
    if (filtres.genre && !D.genreVisible(filtres.genre)) filtres.genre = '';
    afficher(true);
  },
  async 'supprimer-genre'() {
    const d = await demander(h`<h2>Supprimer un genre</h2><label>Genre<select name="nom">${D.famillesDeGenres()[0][1].map((g) => h`<option>${g}</option>`)}</select></label>
      <p class="petit">Il sera aussi retiré des livres qui le portent.</p>
      <div class="actions"><button type="button" class="discret" data-fermer>Annuler</button><button class="danger">Supprimer</button></div>`);
    if (!d) return;
    await D.supprimerGenre(d.nom);
    if (filtres.genre === d.nom) filtres.genre = '';
    afficher(true);
  },
  async defi(b) {
    const ancien = D.defis.find((x) => x.id === b.dataset.id);
    const d = await demander(h`<h2>${ancien ? `Défi ${ancien.annee}` : 'Nouveau défi'}</h2>
      ${!ancien && h`<label>Année<input name="annee" type="number" inputmode="numeric" value="${new Date().getFullYear() + 1}"></label>`}
      <label>Nombre de lectures<input name="cible" type="number" inputmode="numeric" min="1" value="${ancien?.cible}"></label>
      <div class="actions">${ancien ? h`<button class="danger" name="supprimer" value="1">Supprimer</button>` : h`<button type="button" class="discret" data-fermer>Annuler</button>`}
      <button class="principal">Enregistrer</button></div>`, {
      valider(x) {
        if (x.supprimer) return null;
        if (!ancien && !(Number.isInteger(+x.annee) && +x.annee >= 1900 && +x.annee <= 2200)) return 'Indique une année valide.';
        if (!ancien && D.defis.some((y) => y.annee === +x.annee)) return `Tu as déjà un défi pour ${x.annee}.`;
        return cibleValide(x.cible) ? null : 'Indique un nombre de lectures entre 1 et 9999.';
      },
    });
    if (!d) return;
    if (d.supprimer) await D.supprimerDefi(ancien.id);
    else await D.enregistrerDefi(ancien?.annee ?? +d.annee, +d.cible);
    afficher(true);
  },
  choisir(b) { brouillon = { ...rech.liste[+b.dataset.i] }; depuisScan = false; ficheIncomplete = false; location.hash = '#/rapide'; },
  saisie() { brouillon = null; location.hash = '#/nouveau'; },
  async statut(b) {
    await D.changerStatut(b.dataset.id, b.dataset.statut);
    afficher(true);
  },
  async 'supprimer-livre'(b) {
    const l = D.livres.get(b.dataset.id);
    const n = D.seances.filter((s) => s.livreId === l.id).length;
    if (!await confirmer('Supprimer ce livre ?', `« ${l.titre} »${n ? ` et ses ${pluriel(n, 'séance')}` : ''} seront effacés définitivement.`, 'Supprimer')) return;
    await D.supprimerLivre(l.id);
    message('Livre supprimé.');
    location.replace('#/');
  },
  async demarrer(b) {
    const l = D.livres.get(b.dataset.id);
    if (D.chrono) {
      message('Une séance est déjà en cours. Termine-la d\'abord.');
      location.hash = '#/seance';
      return;
    }
    if (l.statut === 'lu' && !await confirmer('Relire ce livre ?', 'La lecture précédente est conservée et tu repars de la page 0.', 'Commencer', false)) return;
    await D.demarrerChrono(l.id);
    location.hash = '#/seance';
  },
  async pause() { await D.basculerChrono(); afficher(true); },
  terminer() {
    const c = D.chrono;
    return dialogueSeance(D.livres.get(c.livreId), {
      livreId: c.livreId, debut: c.debut, duree: Math.round(D.tempsChrono() / 1000), pageDebut: c.pageDebut,
    }, { titre: 'Où en es-tu ?', chrono: true });
  },
  async 'annuler-chrono'() {
    if (!await confirmer('Annuler cette séance ?', 'Le temps chronométré ne sera pas enregistré.', 'Annuler la séance')) return;
    await D.abandonnerChrono();
    location.replace('#/lecture');
  },
  'seance-oubliee'(b) {
    const l = D.livres.get(b.dataset.id);
    return dialogueSeance(l, { livreId: l.id, debut: Date.now() - 18e5, pageDebut: l.statut === 'lu' ? 0 : l.pageActuelle }, { titre: 'Ajouter une séance' });
  },
  'modifier-seance'(b) {
    const s = D.seances.find((x) => x.id === b.dataset.id);
    return dialogueSeance(D.livres.get(s.livreId), s, { titre: 'Modifier la séance', existante: true });
  },
  'plus-seances'() { nbSeances += 50; afficher(true); },
  'retirer-couverture'(b) {
    nouvelleCouverture = null;
    $('#apercu img')?.remove();
    b.remove();
  },
  async etagere(b) {
    const e = D.etageres.get(b.dataset.id);
    const d = await demander(h`<h2>Modifier l'étagère</h2><label>Nom<input name="nom" maxlength="60" value="${e.nom}"></label>
      <p class="petit">La supprimer ne supprime pas ses livres.</p>
      <div class="actions"><button class="danger" name="supprimer" value="1">Supprimer</button><button class="principal">Enregistrer</button></div>`,
    { valider: (x) => (!x.supprimer && !x.nom.trim() ? 'Donne un nom à l\'étagère.' : null) });
    if (!d) return;
    if (d.supprimer) {
      await D.supprimerEtagere(e.id);
      if (filtres.etagere === e.id) filtres.etagere = '';
    } else await D.renommerEtagere(e.id, d.nom);
    afficher(true);
  },
  partager, telecharger,
};
const formulaires = {
  chercher: (f) => { $('input', f).blur(); return chercher(new FormData(f).get('q')); },
  livre: enregistrerFormulaire,
  rapide: ajouterRapide,
  async etagere(f) { if (await D.creerEtagere(new FormData(f).get('nom'))) afficher(true); },
  async genre(f) {
    const g = await D.creerGenre(new FormData(f).get('nom'));
    if (g) { message(`« ${g} » est dans tes genres.`); afficher(true); }
  },
  async defi(f) {
    const cible = new FormData(f).get('cible');
    if (!cibleValide(cible)) {
      const p = $('.erreur', f);
      p.textContent = 'Indique un nombre de lectures entre 1 et 9999.';
      p.hidden = false;
      return;
    }
    await D.enregistrerDefi(new Date().getFullYear(), +cible);
    afficher();
  },
  async cle(f) {
    await D.reglerMeta('cleGoogle', new FormData(f).get('cle').trim());
    message(D.reglages.cleGoogle ? 'Clé enregistrée.' : 'Clé retirée.');
  },
};

const surveiller = async (f) => {
  try { await f(); } catch (e) { console.error(e); message('Une erreur est survenue. Rien n\'a été perdu, réessaie.'); }
};
let occupe = false; // évite les doubles appuis
vue.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b || occupe) return;
  occupe = true;
  await surveiller(() => actions[b.dataset.action](b));
  occupe = false;
});
vue.addEventListener('submit', (e) => {
  e.preventDefault();
  surveiller(() => formulaires[e.target.dataset.form](e.target, e.submitter));
});
vue.addEventListener('input', (e) => {
  const c = e.target;
  if (c.id === 'filtre-texte') { filtres.texte = c.value; $('#grille').innerHTML = grille(); }
  if ('chercheGenre' in c.dataset) {
    const q = sansAccents(c.value.trim());
    vue.querySelectorAll('[data-famille]').forEach((f) => {
      const puces = [...f.querySelectorAll('.puce')];
      puces.forEach((p) => { p.hidden = !sansAccents(p.textContent).includes(q); });
      f.hidden = puces.every((p) => p.hidden);
    });
  }
  if (c.dataset.note) c.parentElement.style.setProperty('--n', c.value);
});
vue.addEventListener('change', (e) => surveiller(async () => {
  const c = e.target;
  if (c.dataset.note) await D.enregistrerLivre({ ...D.livres.get(c.dataset.note), note: c.value });
  if (c.dataset.possede) await D.enregistrerLivre({ ...D.livres.get(c.dataset.possede), possede: c.checked });
  if ('choix' in c.dataset) {
    const f = new FormData(c.form);
    await D.reglerMeta('ajout', { statut: f.get('statut'), possede: f.has('possede') });
  }
  if (c.dataset.etagere) {
    await D.afficherEtagere(c.dataset.etagere, c.checked);
    if (!c.checked && filtres.etagere === c.dataset.etagere) filtres.etagere = '';
  }
  if (c.name === 'statut' && c.value === 'lu' && $('#plus')) $('#plus').open = true;
  if (c.matches('[data-import]') && c.files[0]) { const f = c.files[0]; c.value = ''; await importerFichier(f); }
  if (c.matches('[data-photo]') && c.files[0]) {
    const blob = await reduireImage(c.files[0]).catch(() => null);
    if (!blob) { message('Cette image ne peut pas être lue.'); return; }
    nouvelleCouverture = blob;
    const url = URL.createObjectURL(blob);
    $('#apercu').innerHTML = couverture({ titre: '', auteurs: [] }, url);
  }
}));

/* ---------- Navigation ---------- */
const routes = [
  [/^#\/livre\/([\w-]+)\/modifier$/, vueFormulaire, 'bibliotheque'],
  [/^#\/livre\/([\w-]+)$/, vueLivre, 'bibliotheque'],
  [/^#\/ajouter$/, vueAjouter, 'ajouter'],
  [/^#\/nouveau$/, () => vueFormulaire(), 'ajouter'],
  [/^#\/rapide$/, vueRapide, 'ajouter'],
  [/^#\/scan$/, vueScan, 'ajouter'],
  [/^#\/lecture$/, vueLecture, 'lecture'],
  [/^#\/seance$/, vueSeance, 'lecture'],
  [/^#\/defis$/, vueDefis, 'stats'],
  [/^#\/stats$/, vueStats, 'stats'],
  [/^#\/bilan$/, vueBilan, 'stats'],
  [/^#\/habitudes$/, vueHabitudes, 'stats'],
  [/^#\/genres$/, vueGenres, 'reglages'],
  [/^#\/etageres$/, vueEtageres, 'reglages'],
  [/^#\/reglages$/, vueReglages, 'reglages'],
];
let profondeur = -1;
const positions = new Map();
let hashAffiche = null;

function afficher(surPlace = false) {
  arreterScan?.();
  arreterScan = null;
  const hash = location.hash || '#/';
  if (hash === '#/rapide' && !brouillon && !rechercheIsbn) { location.replace('#/ajouter'); return; } // retour arrière après un ajout
  const [re, rendu, onglet] = routes.find(([r]) => r.test(hash)) ?? [/^/, vueBibliotheque, 'bibliotheque'];
  const y = scrollY;
  vue.innerHTML = rendu(hash.match(re)[1]);
  document.querySelectorAll('#nav a').forEach((a) => {
    if (a.dataset.onglet === onglet) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (surPlace === true) scrollTo(0, y);
  else {
    scrollTo(0, hash === '#/' || hash === '#/ajouter' ? positions.get(hash) ?? 0 : 0);
    if (hashAffiche !== null) vue.focus({ preventScroll: true });
  }
  hashAffiche = hash;
  tic();
  if (hash === '#/scan' || hash === '#/ajouter') preparerConnexions();
  if (hash === '#/scan') lancerScan();
}
addEventListener('scroll', () => { if (hashAffiche === (location.hash || '#/')) positions.set(hashAffiche, scrollY); }, { passive: true });
addEventListener('hashchange', () => {
  profondeur = history.state?.p ?? profondeur + 1;
  history.replaceState({ p: profondeur }, '');
  if (dlg.open) dlg.close();
  afficher();
});

function tic() {
  const barre = $('#barre-chrono');
  const l = D.chrono && D.livres.get(D.chrono.livreId);
  barre.hidden = !l || location.hash === '#/seance';
  if (!l) return;
  const t = horloge(D.tempsChrono());
  if (!barre.hidden) barre.innerHTML = h`<span>${l.titre}</span><b>${D.chrono.repris ? t : `${t} en pause`}</b>`;
  const grand = $('[data-temps]');
  if (grand) grand.textContent = t;
}
setInterval(tic, 1000);
document.addEventListener('visibilitychange', () => {
  tic();
  if (document.hidden && arreterScan) { arreterScan(); arreterScan = null; } else if (!document.hidden && location.hash === '#/scan') afficher();
});

/* ---------- Démarrage ---------- */
async function suivreMisesAJour() {
  if (!('serviceWorker' in navigator)) return;
  const dejaInstalle = Boolean(navigator.serviceWorker.controller);
  const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  const proposer = (w) => message('Une nouvelle version est prête.', { texte: 'Mettre à jour', reste: true, faire: () => w.postMessage('mettre-a-jour') });
  if (reg.waiting && dejaInstalle) proposer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) proposer(w); });
  });
  if (dejaInstalle) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
}

try {
  await D.charger();
  profondeur = history.state?.p ?? 0;
  history.replaceState({ p: profondeur }, '');
  afficher();
  D.surChangementAilleurs(async () => {
    await D.charger();
    if (!dlg.open && !$('[data-form="livre"]')) afficher(true);
  });
  completerCouvertures();
} catch (e) {
  console.error(e);
  vue.innerHTML = h`<div class="vide"><h1>La bibliothèque ne s'ouvre pas</h1><p>Le stockage du navigateur est inaccessible. Vérifie que tu n'es pas en navigation privée, puis recharge la page.</p></div>`;
}
suivreMisesAJour().catch(console.error);
