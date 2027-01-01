// Calculs des statistiques, à partir des séances et des livres.
import * as D from './donnees.js';
import { jourIso } from './outils.js';

const pagesDe = (ses) => ses.reduce((t, s) => t + s.pageFin - s.pageDebut, 0);
const dureeDe = (ses) => ses.reduce((t, s) => t + s.duree, 0);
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
export function estimation(l, maintenant = new Date()) {
  const ses = D.seances.filter((s) => s.livreId === l.id && (!l.dateDebut || jourIso(new Date(s.debut)) >= l.dateDebut));
  const v = vitesse(ses) ?? vitesse(D.seances);
  const r = { reste: l.pages ? Math.max(0, l.pages - l.pageActuelle) : null, vitesse: v, secondes: null, date: null, provisoire: false, inactif: false };
  if (!r.reste) return r;
  if (v) r.secondes = (r.reste / v) * 3600;
  const auj = numeroJour(maintenant);
  const jourDe = (s) => numeroJour(new Date(s.debut));
  const recentes = ses.filter((s) => jourDe(s) > auj - FENETRE && jourDe(s) <= auj);
  const pages = pagesDe(recentes);
  if (!pages) { r.inactif = ses.length > 0; return r; }
  const premier = Math.max(auj - FENETRE + 1, Math.min(...ses.map(jourDe)));
  const luAujourdhui = recentes.some((s) => jourDe(s) === auj);
  const jours = Math.max(1, auj - premier + (luAujourdhui ? 1 : 0)); // la journée en cours ne compte que si on a lu
  const fin = new Date(maintenant);
  fin.setDate(fin.getDate() + Math.ceil(r.reste / (pages / jours)));
  r.date = jourIso(fin);
  r.provisoire = new Set(recentes.map(jourDe)).size < 3;
  return r;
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

function classement(lectures, champ) {
  const m = new Map();
  for (const { livre } of lectures) for (const x of champ(livre)) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([nom, n]) => ({ nom, n })).sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom, 'fr'));
}

export function bilan(periode) {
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
  return {
    parAn,
    pages: pagesDe(ses),
    secondes: dureeDe(ses),
    vitesse: vitesse(ses),
    lectures: lectures.length,
    sansDate: terminees().filter((x) => !x.fin).length,
    tranches: [...parCle.values()].map(({ seances, ...t }) => ({
      ...t, pages: pagesDe(seances), secondes: dureeDe(seances), vitesse: vitesse(seances),
    })),
    genres: classement(lectures, (l) => l.genres.filter(D.genreVisible)),
    auteurs: classement(lectures, (l) => l.auteurs),
  };
}
