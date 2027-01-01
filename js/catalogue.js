// Recherche de livres : Open Library, catalogue de la BnF, et Google Books si une clé est renseignée.
import { lireIsbn, isbn10, sansAccents } from './outils.js';

const INDICES = [
  [/manga/, 'Manga'],
  [/graphic novel|comic|bande[s]? dessinee/, 'BD'],
  [/science.?fiction|dystopi/, 'Science-fiction'],
  [/fantasy|magic|wizard/, 'Fantasy'],
  [/horror|horreur|epouvante/, 'Horreur'],
  [/thriller|suspense/, 'Thriller'],
  [/detective|mystery|crime fiction|policier/, 'Policier'],
  [/historical fiction|fiction, historical|roman historique/, 'Roman historique'],
  [/romance fiction|love stories|fiction, romance|romance, contemporary/, 'Romance'],
  [/young adult/, 'Young adult'],
  [/juvenile|children's|jeunesse/, 'Jeunesse'],
  [/short stories|^nouvelles/, 'Nouvelles'],
  [/^(french )?poetry|poesie/, 'Poésie'],
  [/^(french )?drama$|theatre/, 'Théâtre'],
  [/classic/, 'Classique'],
  [/^(auto)?biograph|memoir/, 'Biographie'],
  [/self-help|developpement personnel/, 'Développement personnel'],
  [/cooking|cuisine/, 'Cuisine'],
  [/^philosophy$|^philosophie$/, 'Philosophie'],
  [/^psychology$|^psychologie$/, 'Psychologie'],
  [/^fiction$|fiction, general|^novel|^roman/, 'Roman'],
];
function genresDepuis(sujets = []) {
  const s = sujets.map(sansAccents);
  // Les sujets sont nombreux et bruités : on garde le genre dominant, et un second s'il est bien représenté.
  const scores = INDICES.map(([re, g]) => [g, s.filter((x) => re.test(x)).length]).filter(([, n]) => n)
    .sort((a, b) => b[1] - a[1]);
  const precis = scores.filter(([g, n]) => g !== 'Roman' && (n > 1 || scores.length === 1));
  return (precis.length ? precis : scores.filter(([g]) => g === 'Roman')).slice(0, 2).map(([g]) => g);
}

const annee = (v) => String(v ?? '').match(/\d{4}/)?.[0] ?? '';
const fiche = (x) => ({
  titre: '', auteurs: [], isbn: '', editeur: '', annee: '', pages: null, genres: [], couvertureUrl: '', source: '', ...x,
});

async function json(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Réponse ${r.status}`);
  return r.json();
}

/* ---------- Open Library ---------- */
const couvOL = (id) => (id > 0 ? `https://covers.openlibrary.org/b/id/${id}-L.jpg` : '');
const CHAMPS_OL = 'key,title,author_name,cover_i,number_of_pages_median,subject,first_publish_year,'
  + 'editions,editions.key,editions.title,editions.subtitle,editions.cover_i,editions.isbn,editions.publisher';

async function chercherOL(q, limite = 12) {
  const p = new URLSearchParams({ q, limit: limite, lang: 'fr', fields: CHAMPS_OL });
  const r = await json(`https://openlibrary.org/search.json?${p}`);
  return (r?.docs ?? []).map((d) => {
    const e = d.editions?.docs?.[0] ?? {};
    return fiche({
      titre: e.title || d.title,
      auteurs: d.author_name?.slice(0, 4) ?? [],
      isbn: e.isbn?.map(lireIsbn).find(Boolean) ?? '',
      editeur: e.publisher?.[0] ?? '',
      annee: annee(d.first_publish_year),
      pages: d.number_of_pages_median ?? null,
      genres: genresDepuis(d.subject),
      couvertureUrl: couvOL(e.cover_i) || couvOL(d.cover_i),
      source: 'Open Library',
    });
  });
}

async function isbnOL(isbn) {
  const [edition, oeuvres] = await Promise.all([
    json(`https://openlibrary.org/isbn/${isbn}.json`),
    chercherOL(`isbn:${isbn}`, 1).catch(() => []),
  ]);
  if (!edition && !oeuvres[0]) return null;
  const o = oeuvres[0] ?? fiche({ source: 'Open Library' });
  return {
    ...o,
    isbn,
    titre: edition?.title || o.titre,
    editeur: edition?.publishers?.[0]?.replace(/[[\]]/g, '') ?? o.editeur,
    annee: annee(edition?.publish_date) || o.annee,
    pages: edition?.number_of_pages ?? o.pages,
    couvertureUrl: couvOL(edition?.covers?.find((c) => c > 0)) || o.couvertureUrl,
  };
}

/* ---------- BnF ---------- */
function titreBnf(t) {
  let s = t.replace(/\[[^\]]*\]/g, '');
  if (s.includes(' / ')) s = s.split(' / ')[0];
  else s = s.replace(/\s\(.*$/, '');
  return s.replace(/\s+/g, ' ').replace(/ : roman$/i, '').replace(/\s*[;:.,]\s*$/, '').trim();
}
function personneBnf(p) {
  const nom = p.replace(/\s*\([^)]*\d[^)]*\).*$/, '').replace(/\.\s+[A-ZÉ][a-zéèà]{4,}.*$/, '')
    .replace(/\s*\([^)]*\)/g, '').trim();
  const [famille, prenom] = nom.split(/,\s*/);
  return prenom ? `${prenom} ${famille}` : famille;
}
async function chercherBnf(requete, limite = 10) {
  const p = new URLSearchParams({
    version: '1.2', operation: 'searchRetrieve', query: requete, recordSchema: 'dublincore', maximumRecords: limite,
  });
  const r = await fetch(`https://catalogue.bnf.fr/api/SRU?${p}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Réponse ${r.status}`);
  const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
  const DC = 'http://purl.org/dc/elements/1.1/';
  return [...xml.getElementsByTagNameNS('*', 'recordData')].map((n) => {
    const lire = (c) => [...n.getElementsByTagNameNS(DC, c)].map((x) => x.textContent.trim());
    const isbn = lire('identifier').map((i) => lireIsbn(i.replace(/^ISBN\s*/, ''))).find(Boolean) ?? '';
    return fiche({
      titre: titreBnf(lire('title')[0] ?? ''),
      auteurs: [...new Set(lire('creator').map(personneBnf))].slice(0, 4),
      isbn,
      editeur: (lire('publisher')[0] ?? '').replace(/\s*\([^)]*\)\s*$/, ''),
      annee: annee(lire('date')[0]),
      pages: +(lire('format').join(' ').match(/(\d+)\s*(?:p\.|pages)/)?.[1] ?? 0) || null,
      genres: genresDepuis(lire('subject')),
      couvertureUrl: isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false` : '',
      source: 'BnF',
    });
  }).filter((l) => l.titre);
}

/* ---------- Google Books ---------- */
async function chercherGoogle(q, cle, limite = 12) {
  const p = new URLSearchParams({ q, maxResults: limite, printType: 'books', country: 'FR', key: cle });
  const r = await json(`https://www.googleapis.com/books/v1/volumes?${p}`);
  return (r?.items ?? []).map(({ volumeInfo: v }) => fiche({
    titre: v.subtitle ? `${v.title} : ${v.subtitle}` : v.title,
    auteurs: v.authors ?? [],
    isbn: v.industryIdentifiers?.map((i) => lireIsbn(i.identifier)).find(Boolean) ?? '',
    editeur: v.publisher ?? '',
    annee: annee(v.publishedDate),
    pages: v.pageCount || null,
    genres: genresDepuis(v.categories),
    couvertureUrl: (v.imageLinks?.thumbnail ?? '').replace(/^http:/, 'https:').replace('&edge=curl', ''),
    source: 'Google Books',
  })).filter((l) => l.titre);
}

/* ---------- Fonctions utilisées par l'application ---------- */
function sources(taches) {
  return taches.map(async ([nom, promesse]) => {
    try { return { nom, resultat: await promesse }; } catch { return { nom, erreur: true }; }
  });
}

// Un seul livre, en complétant une source par l'autre.
export async function parIsbn(isbn, cleGoogle) {
  const dix = isbn10(isbn);
  const requete = `bib.isbn adj "${isbn}"${dix ? ` or bib.isbn adj "${dix}"` : ''}`;
  const taches = [['Open Library', isbnOL(isbn)], ['BnF', chercherBnf(requete, 1).then((r) => r[0])]];
  if (cleGoogle) taches.push(['Google Books', chercherGoogle(`isbn:${isbn}`, cleGoogle, 1).then((r) => r[0])]);
  const rep = await Promise.all(sources(taches));
  const trouves = rep.map((r) => r.resultat).filter(Boolean);
  if (!trouves.length) return { livre: null, panne: rep.some((r) => r.erreur) };
  const livre = fiche({ isbn });
  for (const t of trouves) {
    for (const [c, v] of Object.entries(t)) {
      const vide = Array.isArray(livre[c]) ? !livre[c].length : !livre[c];
      if (vide && v) livre[c] = v;
    }
  }
  return { livre, panne: false };
}

// Tous les mots cherchés présents, puis le moins de mots superflus dans le titre.
function pertinence(l, texte) {
  const mots = (t) => sansAccents(t).split(/[^a-z0-9]+/).filter(Boolean);
  const cherches = mots(texte);
  const titre = mots(l.titre);
  const tout = new Set([...titre, ...mots(l.auteurs.join(' '))]);
  const communs = cherches.filter((m) => tout.has(m)).length / (cherches.length || 1);
  const superflus = titre.filter((m) => !cherches.includes(m)).length;
  return communs * 10 - superflus * 0.5 + (l.pages ? 0.3 : 0) + (l.auteurs.length ? 0.3 : 0);
}

// Plusieurs livres ; surResultats(liste) est appelé à chaque réponse d'un catalogue.
export async function parTexte(texte, cleGoogle, surResultats) {
  const propre = texte.replace(/["\\]/g, ' ').trim();
  const taches = [
    ['Open Library', chercherOL(propre)],
    ['BnF', chercherBnf(`bib.anywhere all "${propre}" and bib.doctype any "a"`)],
  ];
  if (cleGoogle) taches.push(['Google Books', chercherGoogle(propre, cleGoogle)]);
  const liste = [];
  const cles = new Set();
  const pannes = [];
  await Promise.all(sources(taches).map(async (s) => {
    const { nom, resultat, erreur } = await s;
    if (erreur) { pannes.push(nom); return; }
    for (const l of resultat) {
      const cle = l.isbn || sansAccents(`${l.titre}|${l.auteurs[0] ?? ''}|${l.editeur}`);
      if (!cles.has(cle)) { cles.add(cle); liste.push(l); }
    }
    liste.sort((a, b) => pertinence(b, propre) - pertinence(a, propre));
    surResultats(liste);
  }));
  return { liste, pannes };
}

// Certaines couvertures anciennes d'Open Library n'existent qu'en taille moyenne.
export const tailleMoyenne = (url) =>
  (/^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg$/.test(url) ? url.replace('-L.jpg', '-M.jpg') : null);

// Télécharge la couverture pour l'avoir hors ligne ; null si c'est impossible.
export async function telechargerCouverture(url) {
  const moyenne = tailleMoyenne(url);
  return await essayerCouverture(url) ?? (moyenne && await essayerCouverture(moyenne));
}
async function essayerCouverture(url) {
  if (!/^https:/.test(url)) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    return await reduireImage(await r.blob());
  } catch { return null; }
}

export async function reduireImage(blob, cote = 600) {
  const img = await createImageBitmap(blob);
  if (img.width < 20) return null;
  const k = Math.min(1, cote / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.82); });
}
