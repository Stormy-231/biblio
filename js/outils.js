// Petits outils communs : HTML sûr, dates, durées, ISBN.
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }

const echapper = (v) => String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function valeur(v) {
  if (v == null || v === false) return '';
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map(valeur).join('');
  return echapper(v);
}

// Gabarit HTML : toute valeur insérée est échappée, sauf un autre h`...`.
export const h = (parties, ...vals) =>
  new Html(parties.reduce((s, p, i) => s + valeur(vals[i - 1]) + p));

export const nouvelId = () => crypto.randomUUID();

export const sansAccents = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/’/g, "'");

const deux = (n) => String(n).padStart(2, '0');
export const jourIso = (d = new Date()) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
export const dateHeureLocale = (ms) => {
  const d = new Date(ms);
  return `${jourIso(d)}T${deux(d.getHours())}:${deux(d.getMinutes())}`;
};

const fJour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const fJourAnnee = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fHeure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const heure = (ms) => fHeure.format(ms);
const premier = (t) => t.replace(/\b1 (?=\p{L})/u, '1er '); // « 1er janvier »
export const dateLongue = (iso) => premier(fJourAnnee.format(new Date(`${iso}T12:00`)));
export function jourRelatif(ms) {
  const jour = jourIso(new Date(ms));
  const hier = new Date();
  hier.setDate(hier.getDate() - 1);
  if (jour === jourIso()) return "Aujourd'hui";
  if (jour === jourIso(hier)) return 'Hier';
  const d = new Date(ms);
  return premier((d.getFullYear() === new Date().getFullYear() ? fJour : fJourAnnee).format(d));
}

export function duree(s) {
  const min = Math.round(s / 60);
  if (min < 1) return "moins d'une minute";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60 ? deux(min % 60) : ''}`.trim();
}
export function horloge(ms) {
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  return `${hh ? `${hh}:` : ''}${deux(Math.floor(s / 60) % 60)}:${deux(s % 60)}`;
}
export const pluriel = (n, mot, mots = `${mot}s`) => `${n.toLocaleString('fr-FR')} ${n > 1 ? mots : mot}`;

// Renvoie un ISBN-13 valide, ou null.
export function lireIsbn(texte) {
  const s = String(texte ?? '').replace(/[\s-]/g, '').toUpperCase();
  const cle13 = (d) => (10 - ([...d].reduce((t, c, i) => t + c * (i % 2 ? 3 : 1), 0) % 10)) % 10;
  if (/^97[89]\d{10}$/.test(s)) return cle13(s.slice(0, 12)) === +s[12] ? s : null;
  if (/^\d{9}[\dX]$/.test(s)) {
    const somme = [...s].reduce((t, c, i) => t + (c === 'X' ? 10 : +c) * (10 - i), 0);
    if (somme % 11) return null;
    const d = `978${s.slice(0, 9)}`;
    return d + cle13(d);
  }
  return null;
}
export function isbn10(isbn) {
  if (!isbn?.startsWith('978')) return null;
  const d = isbn.slice(3, 12);
  const r = (11 - ([...d].reduce((t, c, i) => t + c * (10 - i), 0) % 11)) % 11;
  return d + (r === 10 ? 'X' : r);
}
