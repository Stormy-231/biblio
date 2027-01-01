// Lecture du code-barres avec la caméra (détecteur intégré à Chrome sur Android).
import { lireIsbn } from './outils.js';

export async function scanPossible() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    return (await BarcodeDetector.getSupportedFormats()).includes('ean_13');
  } catch { return false; }
}

// Lance la caméra ; renvoie { arreter, lampe } (lampe est null si le téléphone n'en propose pas).
export async function demarrerScan(video, surIsbn, surAutreCode) {
  const flux = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  const piste = flux.getVideoTracks()[0];
  let actif = true;
  const arreter = () => {
    actif = false;
    flux.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    video.srcObject = flux;
    await video.play();
  } catch (e) {
    arreter();
    throw e;
  }
  const detecteur = new BarcodeDetector({ formats: ['ean_13'] });
  (async () => {
    while (actif) {
      let codes = [];
      try { codes = await detecteur.detect(video); } catch { /* image pas encore prête */ }
      if (!actif) return;
      const isbn = codes.map((c) => lireIsbn(c.rawValue)).find(Boolean);
      if (isbn) {
        arreter();
        navigator.vibrate?.(60);
        surIsbn(isbn);
        return;
      }
      if (codes.length) surAutreCode();
      await new Promise((r) => setTimeout(r, 120));
    }
  })();
  let allumee = false;
  const lampe = piste.getCapabilities?.().torch
    ? async () => {
      allumee = !allumee;
      await piste.applyConstraints({ advanced: [{ torch: allumee }] });
      return allumee;
    }
    : null;
  return { arreter, lampe };
}
