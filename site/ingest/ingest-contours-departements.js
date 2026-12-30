#!/usr/bin/env node
/**
 * ingest-contours-departements.js : contours des 96 départements de métropole.
 * ------------------------------------------------------------------
 * Exécution   : node ingest-contours-departements.js [--force]
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Source      : « Contours administratifs », Etalab, via data.gouv.fr, fichier
 *               déjà généralisé à 1 000 m.
 * Licence     : Open Database License. La mention de la source accompagne la carte.
 * Sortie      : site/data/open/france/contours-departements.json
 *
 * Fond de carte seulement (page des délais par département) : contours
 * simplifiés, impropres à tout calcul de surface ou de voisinage. À relancer
 * si un département change de limites, donc presque jamais : hors de ingest.js.
 * ------------------------------------------------------------------
 */
'use strict';

const { getCached, writeDataset, DEPARTEMENTS, ZONES } = require('./lib');

const URL = 'https://contours-administratifs.s3.rbx.io.cloud.ovh.net/2026/geojson/departements-1000m.geojson';
/* 0,012° : un peu plus d'un pixel sur une carte de France large de 1 000 px. */
const TOLERANCE = 0.012;

function ecart(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function simplifier(pts) {
  if (pts.length <= 2) return pts;
  let max = 0, k = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = ecart(pts[i], pts[0], pts[pts.length - 1]); if (d > max) { max = d; k = i; } }
  return max <= TOLERANCE ? [pts[0], pts[pts.length - 1]] : simplifier(pts.slice(0, k + 1)).slice(0, -1).concat(simplifier(pts.slice(k)));
}
const surface = (a) => Math.abs(a.reduce((s, p, i) => { const q = a[(i + 1) % a.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

(async () => {
  console.log('Contours des départements (Etalab)');
  const brut = JSON.parse(await getCached(URL, 'departements-1000m-2026.geojson'));
  const parCode = new Map(brut.features.map((f) => [f.properties.code, f]));
  const records = DEPARTEMENTS.map(({ code, nom }) => {
    const f = parCode.get(code);
    if (!f) throw new Error(`département ${code} absent du fichier`);
    const polygones = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    /* Anneau coupé en deux moitiés : les deux bouts d'un anneau fermé se touchent, la simplification s'y perdrait. */
    const rings = polygones.map((p) => p[0].slice(0, -1)).filter((a) => surface(a) > 0.0008)
      .map((a) => { const m = Math.floor(a.length / 2); return simplifier(a.slice(0, m + 1)).slice(0, -1).concat(simplifier(a.slice(m).concat([a[0]])).slice(0, -1)); })
      .filter((a) => a.length > 2).map((a) => a.map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]));
    if (!rings.length) throw new Error(`${nom} : contour vide`);
    return { code, nom, rings };
  });
  console.log(`  ${records.length} départements, ${records.reduce((s, r) => s + r.rings.reduce((t, a) => t + a.length, 0), 0)} points`);
  writeDataset('contours-departements', records, {
    source: 'Contours administratifs, départements généralisés à 1 000 m, millésime 2026 (Etalab)',
    sourceUrl: URL,
    portal: 'data.gouv.fr',
    license: 'Open Database License (ODbL)',
    attribution: 'Fond de carte : contours administratifs, Etalab et contributeurs OpenStreetMap (ODbL)',
    simplification: `Douglas-Peucker ${TOLERANCE}°, petites îles retirées : fond de carte uniquement`,
  }, ZONES.france);
})().catch((e) => { console.error('ÉCHEC contours des départements :', e.message); process.exit(1); });
