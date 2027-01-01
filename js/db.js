// Accès à la base IndexedDB du téléphone.
const MAGASINS = ['livres', 'seances', 'etageres', 'couvertures', 'meta', 'defis'];
let base;

function ouvrir() {
  base ??= new Promise((ok, echec) => {
    const r = indexedDB.open('biblio', 2);
    r.onupgradeneeded = () => {
      for (const nom of MAGASINS) {
        if (!r.result.objectStoreNames.contains(nom)) r.result.createObjectStore(nom, { keyPath: 'id' });
      }
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close();
      ok(r.result);
    };
    r.onerror = () => echec(r.error);
  });
  return base;
}

export async function toutLire() {
  const db = await ouvrir();
  return new Promise((ok, echec) => {
    const tx = db.transaction(MAGASINS);
    const resultat = {};
    for (const nom of MAGASINS) {
      tx.objectStore(nom).getAll().onsuccess = (e) => { resultat[nom] = e.target.result; };
    }
    tx.oncomplete = () => ok(resultat);
    tx.onerror = () => echec(tx.error);
  });
}

// operations : [magasin, 'put', objet] | [magasin, 'delete', id] | [magasin, 'clear']
// Tout est écrit d'un bloc, ou rien ne l'est.
export async function ecrire(operations) {
  const db = await ouvrir();
  return new Promise((ok, echec) => {
    const tx = db.transaction(MAGASINS, 'readwrite');
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => echec(tx.error);
    try {
      for (const [nom, action, valeur] of operations) {
        const m = tx.objectStore(nom);
        if (action === 'put') m.put(valeur);
        else if (action === 'delete') m.delete(valeur);
        else m.clear();
      }
    } catch (e) {
      tx.abort();
      echec(e);
    }
  });
}
