#!/usr/bin/env node
/**
 * ingest-communes.js : communes de métropole pour les plafonds de ressources.
 * ------------------------------------------------------------------
 * Exécution   : node site/ingest/ingest-communes.js [--force]   (hors de ingest.js, à relancer quand le zonage change)
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Sources     : API Géo (noms et codes), zonage ABC du ministère (data.gouv.fr), et le nombre de logements
 *               sociaux des jeux RPLS déjà ingérés, qui ne sert qu'à ranger les homonymes.
 * Sortie      : site/data/open/communes-metropole.json, une ligne par département : [nom, zone, logements sociaux].
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { communesFrance, DEPARTEMENTS } = require('./lib');

const OUVERT = path.join(__dirname, '..', 'data', 'open');
const ZONES = ['Abis', 'A', 'B1', 'B2', 'C'];
const parc = new Map();
for (const f of ['logement-social-communes.json', 'france/logement-social-communes.json']) {
  for (const r of JSON.parse(fs.readFileSync(path.join(OUVERT, f), 'utf8')).records) parc.set(r.code, r.nbLogementsSociaux || 0);
}

(async () => {
  const { communes, zonageDu } = await communesFrance();
  const parDep = {};
  for (const c of communes.values()) {
    if (!c.zone) throw new Error(`${c.nom} (${c.code}) : sans zone`);
    (parDep[c.dep] = parDep[c.dep] || []).push(parc.get(c.code) ? [c.nom, ZONES.indexOf(c.zone), parc.get(c.code)] : [c.nom, ZONES.indexOf(c.zone)]);
  }
  const deps = DEPARTEMENTS.map((d) => d.code);
  for (const d of deps) {
    if (!parDep[d]) throw new Error(`département ${d} sans commune`);
    if (new Set(parDep[d].map((x) => x[0])).size !== parDep[d].length) console.log(`  à regarder : deux communes du même nom dans le ${d}`);
    parDep[d].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
  }
  const meta = {
    dataset: 'communes-metropole', collectedAt: new Date().toISOString(), recordCount: communes.size, zones: ZONES, zonageDu,
    source: 'API Géo ; zonage ABC des communes, ministère chargé du logement', license: 'Licence Ouverte / Open Licence v2.0 (Etalab)',
    sourceUrl: 'https://geo.api.gouv.fr/communes | https://www.data.gouv.fr/api/1/datasets/r/13f7282b-8a25-43ab-9713-8bb4e476df55',
  };
  const lignes = deps.map((d) => `${JSON.stringify(d)}:${JSON.stringify(parDep[d])}`);
  const sortie = `{"_meta":${JSON.stringify(meta)},\n"communes":{\n${lignes.join(',\n')}\n}}\n`;
  JSON.parse(sortie);
  fs.writeFileSync(path.join(OUVERT, 'communes-metropole.json'), sortie);
  console.log(`  ✓ communes-metropole.json : ${communes.size} communes, zonage du ${zonageDu} (${Math.round(sortie.length / 1024)} Ko)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
