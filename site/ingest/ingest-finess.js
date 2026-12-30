#!/usr/bin/env node
/**
 * ingest-finess.js : FJT et résidences autonomie (FINESS).
 * ------------------------------------------------------------------
 * Exécution   : node ingest-finess.js [--zone=idf|france] [--force]   (idf par défaut)
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Source      : « FINESS - Structures », Agence du numérique en santé, via
 *               data.gouv.fr (dernier fichier mensuel, ~50 Mo compressés,
 *               770 Mo de JSON, gardé dans .cache/ ; --force pour rafraîchir).
 *               Remplace depuis le 29/12/2026 l'« extraction du fichier des
 *               établissements », arrêtée. Elle ne distinguait pas les foyers
 *               fermés : ici, etatObjet vaut « A » pour un établissement ouvert.
 * Licence     : Licence Ouverte 2.0 (Etalab).
 * Sorties     : --zone=idf    : data/open/fjt.json (catégorie 257) et
 *                               data/open/residences-autonomie.json (202)
 *               --zone=france : data/open/france/fjt.json, hors Île-de-France
 *                               (résidences autonomie : pas de page prévue)
 * ------------------------------------------------------------------
 */
'use strict';

const zlib = require('zlib');
const { getJson, getCached, lambert93ToWgs84, frenchTitleCase, cleanCedex, writeDataset, zoneDemandee, depDeCommune, communesFrance } = require('./lib');

const ZONE = zoneDemandee();
const URL_JEU = 'https://www.data.gouv.fr/api/1/datasets/finess-structures-1/';

const CATEGORIES = {
  257: { dataset: 'fjt', label: 'Foyer de jeunes travailleurs' },
  ...(ZONE.dossier ? {} : { 202: { dataset: 'residences-autonomie', label: 'Résidence autonomie' } }),
};

/* Types de voie FINESS (abréviations) → libellés. */
const TYPVOIE = {
  R: 'rue', AV: 'avenue', BD: 'boulevard', PL: 'place', RTE: 'route', CHE: 'chemin',
  IMP: 'impasse', ALL: 'allée', SQ: 'square', CRS: 'cours', QU: 'quai', QUAI: 'quai',
  PROM: 'promenade', CITE: 'cité', RPT: 'rond-point', SEN: 'sente', SENT: 'sentier',
  PAS: 'passage', PSG: 'passage', VOI: 'voie', VOIE: 'voie', RLE: 'ruelle', GR: 'grande rue',
  HAM: 'hameau', CAR: 'carrefour', ESP: 'esplanade', DOM: 'domaine', RES: 'résidence',
  LOT: 'lotissement', FG: 'faubourg', CHS: 'chaussée', MAIL: 'mail', PARC: 'parc', ZAC: 'ZAC',
};

/* Sigles à conserver en capitales après mise en casse française. */
const SIGLES = new Set(['fjt', 'ftm', 'chrs', 'aljt', 'adef', 'arpej', 'cllaj', 'urhaj', 'alfi', 'snl', 'oph', 'hlm', 'cpcv', 'mgel', 'ccas', 'apf', 'arfo', 'arefo', 'clous']);
/* FINESS est en capitales NON accentuées : on restaure les accents des mots fréquents. */
const ACCENTS = { residence: 'résidence', etablissement: 'établissement', hopital: 'hôpital', aines: 'aînés', age: 'âge', agees: 'âgées' };
function nomPropre(s) {
  return frenchTitleCase(s).replace(/[A-Za-zà-ÿ]+/g, (w) => {
    const lo = w.toLowerCase();
    if (SIGLES.has(lo)) return w.toUpperCase();
    if (ACCENTS[lo]) return w[0] === w[0].toUpperCase() ? ACCENTS[lo][0].toUpperCase() + ACCENTS[lo].slice(1) : ACCENTS[lo];
    return w;
  });
}

const telFr = (t) => (t && /^\d{10}$/.test(t) ? t.match(/\d{2}/g).join(' ') : t || null);

/* Adresses FINESS fausses, corrigées sur preuve (10/09/2026) : pour chacune, la Base Adresse
   Nationale résout l'adresse corrigée à 0 m du point FINESS, et l'adresse d'origine n'existe
   pas (Google Maps rendait une liste de résultats ou un « correspondance partielle »). */
const CORRECTIONS = {
  '750064826': { adresse: '8 rue Laure Diebold' },   // « Laurie Liebold » : coquille, BAN score 0,97
  '910018670': { adresse: '1 avenue du Canal' },     // « allée du Canal » : type de voie faux, BAN score 0,65
};

/** Établissements des catégories voulues. Le JSON (770 Mo) dépasse la taille d'une chaîne Node : il est
 *  parcouru en octets, et seuls les blocs utiles sont lus. Un bloc illisible arrête l'import. */
function etablissements(json) {
  const DEBUT = Buffer.from('"informationsGeneralesEGE"'), FIN = Buffer.from('\n    }'), CAT = Buffer.from('"categorieentiteGeographiqueExercice" : "');
  const out = [];
  let lus = 0;
  for (let i = json.indexOf(DEBUT); i >= 0; i = json.indexOf(DEBUT, i + 20)) {
    lus++;
    const c = json.indexOf(CAT, i);
    if (c < 0 || !CATEGORIES[json.toString('latin1', c + CAT.length, c + CAT.length + 3)]) continue;
    out.push(JSON.parse(`{${json.toString('utf8', i, json.indexOf(FIN, i))}}`));
  }
  if (lus < 100000) throw new Error(`${lus} établissements lus, plus de 100 000 attendus : le format a changé`);
  console.log(`  ${lus} établissements nationaux, ${out.length} dans les catégories ${Object.keys(CATEGORIES).join(' et ')}`);
  return out;
}

(async () => {
  console.log(`FINESS : ${Object.values(CATEGORIES).map((c) => c.label).join(', ')}, ${ZONE.nom}`);
  const [jeu, { communes }] = await Promise.all([getJson(URL_JEU), communesFrance()]);
  const mensuel = jeu.resources.filter((r) => /^finess-structures-mensuel-\d{6}\.json\.gz$/.test(r.title)).sort((a, b) => (a.title < b.title ? 1 : -1))[0];
  if (!mensuel) throw new Error('aucun fichier mensuel dans le jeu finess-structures-1');
  const brut = zlib.gunzipSync(await getCached(mensuel.url, mensuel.title), { maxOutputLength: 2 ** 32 });

  const records = [];
  let fermes = 0;
  for (const e of etablissements(brut)) {
    /* Deux adresses pour certains : seule celle d'usage 03 porte la ville et la position. */
    const g = e.informationsGeneralesEGE, l = e.adresse || [], a = l.find((x) => x.usageAdresse === '03') || l[0] || {};
    if (!ZONE.deps.includes(depDeCommune(a.cogCommune))) continue;
    if (e.etatObjet !== 'A' || g.dateFermeture) { fermes++; continue; }
    const { cp, commune } = cleanCedex(/^\d{5}$/.test(a.codePostal || '') ? a.codePostal : null, a.ligneAcheminement);
    const adresse = [a.numeroVoie, TYPVOIE[a.typeVoie] || (a.typeVoie || '').toLowerCase(), frenchTitleCase(a.libelleVoie || '', false)].filter(Boolean).join(' ').trim();
    /* La latitude manque pour un quart des fiches, jamais les coordonnées Lambert-93. */
    const xy = a.coordonneesGeographique || {};
    const { lat, lon } = xy.directionLatitude ? { lat: Number(xy.directionLatitude), lon: Number(xy.directionLongitude) }
      : Number(xy.coordonneeX) > 0 ? lambert93ToWgs84(Number(xy.coordonneeX), Number(xy.coordonneeY)) : {};
    const situe = lat > 41 && lat < 51.5 && lon > -5.5 && lon < 10;
    records.push({
      categorie: e.categorieentiteGeographiqueExercice,
      finess: g.numFinessEge,
      nom: nomPropre(g.nomEgeCourt || g.nomEgeLong),
      adresse: (CORRECTIONS[g.numFinessEge] && CORRECTIONS[g.numFinessEge].adresse) || adresse || null,
      cp,
      /* Nom officiel accentué ; à Paris, Lyon et Marseille le code désigne un arrondissement, d'où le repli. */
      commune: (communes.get(a.cogCommune) || {}).nom || (commune ? frenchTitleCase(commune.replace(/\s+\d+.*$/, '')) : null),
      dep: depDeCommune(a.cogCommune),
      tel: telFr((((e.contact || [])[0] || {}).telecom || {}).telephone),
      ouverture: (g.dateOuverture || '').slice(0, 4) || null,
      lat: situe ? +lat.toFixed(6) : null, lon: situe ? +lon.toFixed(6) : null,
    });
  }
  console.log(`  ${fermes} établissements fermés écartés`);

  for (const [cat, { dataset, label }] of Object.entries(CATEGORIES)) {
    const l = records.filter((r) => r.categorie === cat).map(({ categorie, ...r }) => r)
      .sort((a, b) => a.dep.localeCompare(b.dep) || (a.cp || '').localeCompare(b.cp || '') || a.nom.localeCompare(b.nom, 'fr'));
    console.log(`  ${label} : ${l.length} (${l.filter((r) => r.lat != null).length} géolocalisés)`);
    writeDataset(dataset, l, {
      source: `FINESS : structures, catégorie ${cat} (${label})`,
      sourceUrl: mensuel.url,
      portal: 'data.gouv.fr',
      license: 'Licence Ouverte / Open Licence v2.0 (Etalab)',
      attribution: 'Source : FINESS, Agence du numérique en santé, via data.gouv.fr (Licence Ouverte)',
      millesime: mensuel.title.replace(/\D+(\d{4})(\d{2}).*/, '$1-$2'),
    }, ZONE);
  }
})().catch((e) => { console.error('ÉCHEC ingest-finess :', e.message); process.exit(1); });
