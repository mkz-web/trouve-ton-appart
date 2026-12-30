#!/usr/bin/env node
/**
 * ingest.js : orchestrateur d'ingestion open data (Phase 2).
 * ------------------------------------------------------------------
 * Exécution   : node ingest.js [--zone=idf|france] [--force]
 *               --zone=idf (par défaut) : les jeux franciliens de data/open/
 *               --zone=france : le reste de la métropole, dans data/open/france/
 *               --force : ignore .cache/
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Lance les ingestions de la zone et résume. Les sorties vont dans
 * site/data/open/*.json (committées : le build Cloudflare Pages ne fait
 * AUCUN appel réseau, il régénère depuis ces snapshots).
 * ------------------------------------------------------------------
 */
'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

/* ingest-encadrement.js (open data Ville de Paris) est volontairement HORS de
 * cette liste depuis le 04/09/2026 : son jeu est figé au millésime 2025, et la
 * grille servie vient désormais de l'arrêté préfectoral, lue dans son PDF par
 * ingest-encadrement-arrete.js (URL du PDF non prédictible, donc lancement
 * manuel à chaque nouvel arrêté). */
const SCRIPTS = ['ingest-crous.js', 'ingest-rpls.js', 'ingest-finess.js']
  .concat(require('./lib').zoneDemandee().dossier ? ['ingest-delais-france.js'] : ['ingest-tension.js', 'ingest-contours.js']);

let failed = 0;
for (const s of SCRIPTS) {
  try {
    execFileSync(process.execPath, [path.join(__dirname, s), ...process.argv.slice(2)], { stdio: 'inherit' });
  } catch {
    failed++;
  }
}
console.log(failed ? `\n${failed} ingestion(s) en échec` : '\nIngestion complète OK : données dans site/data/open/');
process.exit(failed ? 1 : 0);
