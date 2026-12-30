#!/usr/bin/env node
/**
 * ingest-rpls.js : parc locatif social par commune.
 * ------------------------------------------------------------------
 * Exécution   : node ingest-rpls.js [--zone=idf|france] [--force]   (idf par défaut)
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Sources (3, jointes sur le code INSEE commune) :
 *   1. INSEE « RPLS au 1er janvier 2024 » (ZIP → data_RPLS2024_COM.csv) :
 *      parc, vacance, rotation, loyers €/m². ⚠️ ne couvre que les communes
 *      ayant ≥ 1 IRIS ; Paris y figure en double (75056 + arrondissements).
 *   2. data.gouv.fr « Communes et inventaire SRU » (CSV, Windows-1252) :
 *      logements retenus SRU, taux SRU, statut déficitaire/carencé.
 *      ⚠️ décompte SRU ≠ décompte RPLS (assiettes différentes).
 *   3. data.gouv.fr « Liste des communes selon le zonage ABC » (ministère) :
 *      zone Abis/A/B1/B2/C ; noms de communes par l'API Géo (lib.communesFrance).
 *      Remplace depuis le 29/12/2026 le jeu de la Région Île-de-France, resté
 *      au zonage du 5 septembre 2025 (Alfortville est passée d'A à Abis le 26 juin 2026).
 * Licence     : Licence Ouverte v2.0 (Etalab) pour les trois.
 * Sortie      : site/data/open/logement-social-communes.json, ou
 *               site/data/open/france/logement-social-communes.json
 * ------------------------------------------------------------------
 */
'use strict';

const { getCached, unzipEntry, csvToObjects, numFr, writeDataset, zoneDemandee, depDeCommune, communesFrance, URL_ZONAGE_ABC } = require('./lib');
const ZONE = zoneDemandee();

const URL_INSEE = 'https://www.insee.fr/fr/statistiques/fichier/8736658/RPLS_01-01-2024_Iris.zip';
const URL_SRU = 'https://www.data.gouv.fr/fr/datasets/r/59379519-0fa6-4510-be06-a97d02fdef18';

const dansZone = (code) => ZONE.deps.includes(depDeCommune(code));
/* Paris, Lyon et Marseille figurent en double : la ville entière, puis ses arrondissements. */
const VILLES = [['75056', 'Paris', 75100, 20], ['69123', 'Lyon', 69380, 9], ['13055', 'Marseille', 13200, 16]];
/** 75101 → { nom: « Paris 1er », ville: « 75056 » } ; null pour une commune ordinaire. */
const arrondissement = (code) => {
  for (const [ville, nom, base, nb] of VILLES) {
    const n = Number(code) - base;
    if (n >= 1 && n <= nb) return { nom: `${nom} ${n}${n === 1 ? 'er' : 'e'}`, ville };
  }
  return null;
};

/* Communes du RPLS 2024 absentes des référentiels 2025 (fusions de communes) :
 * le zonage ABC et l'inventaire SRU suivent la géographie 2025, le RPLS la
 * géographie 2024. Sans repli, leurs logements disparaîtraient des agrégats. */
const GEO_REPLI = {
  93059: {
    nom: 'Pierrefitte-sur-Seine',
    zoneDe: '93066',
    note: 'Commune fusionnée avec Saint-Denis au 1ᵉʳ janvier 2025 ; chiffres RPLS au 1ᵉʳ janvier 2024, comptés séparément (géographie 2024).',
  },
};

(async () => {
  console.log(`RPLS / SRU / zonage : logement social par commune, ${ZONE.nom}`);

  /* 1. INSEE RPLS agrégé commune (ZIP) */
  const zip = await getCached(URL_INSEE, 'RPLS_01-01-2024_Iris.zip');
  const csv = unzipEntry(zip, /data_RPLS2024_COM\.csv$/i).data.toString('utf8');
  const insee = csvToObjects(csv, ';').filter((r) => dansZone(r.CodGeo));
  console.log(`  INSEE RPLS : ${insee.length} lignes (arrondissements compris)`);

  /* 2. Inventaire SRU (CSV Windows-1252 ≈ latin1, en-têtes irréguliers) */
  const sruBuf = await getCached(URL_SRU, 'inventaire-sru.csv');
  const sruAll = csvToObjects(sruBuf.toString('latin1'), ';');
  // L'en-tête « Nombre_lls_ Inventaire_au_01_01_2024 » contient un espace : on
  // retrouve les colonnes par motif plutôt que par nom exact.
  const keys = Object.keys(sruAll[0]);
  const kLls = keys.find((k) => /Nombre_lls/i.test(k));
  const kTaux = keys.find((k) => /Taux_SRU_au/i.test(k));
  const kPop = keys.find((k) => /Population_municipale/i.test(k));
  /* L'inventaire publié en 2026 est fautif (Palaiseau, Neuilly-sur-Seine) et change de colonnes : écarté le
   * 28/12/2026. L'adresse de téléchargement peut le servir : seul l'inventaire du 1er janvier 2024 passe. */
  if (!kLls || !kTaux || !/01_01_2024/.test(kLls)) throw new Error(`inventaire SRU inattendu (colonne « ${kLls} ») : celui du 1er janvier 2024 est le seul contrôlé`);
  const sru = sruAll.filter((r) => dansZone(r.Code_INSEE_commune));
  console.log(`  SRU : ${sru.length} communes`);

  /* 3. Zonage ABC + noms de communes */
  const { communes: referentiel, anciennes, zones: zoneDe, zonageDu } = await communesFrance();
  const nomDe = new Map([...referentiel.values()].map((c) => [c.code, c.nom]));
  /* Fusions hors Île-de-France : nom et zone pris au référentiel, comme GEO_REPLI le fait à la main pour Pierrefitte. */
  const repliDe = new Map(anciennes.map((a) => [a.code, { nom: a.nom, zoneDe: a.chefLieu, note: `Commune fusionnée avec ${nomDe.get(a.chefLieu)} ; chiffres RPLS au 1ᵉʳ janvier 2024, comptés séparément (géographie 2024).` }]));
  console.log(`  Zonage ABC : en vigueur depuis le ${zonageDu}`);

  /* Jointure : une entrée par commune (codes arrondissements 751xx inclus, marqués) */
  const communes = new Map();
  const entry = (code) => {
    if (!communes.has(code)) {
      const repli = GEO_REPLI[code] || (nomDe.has(code) ? {} : repliDe.get(code)) || {};
      const arr = arrondissement(code);
      communes.set(code, {
        code,
        nom: arr ? arr.nom : (nomDe.get(code) || repli.nom || null),
        dep: depDeCommune(code),
        arrondissement: !!arr,
        zone: zoneDe.get(code) || (arr ? zoneDe.get(arr.ville) : null) || (repli.zoneDe ? zoneDe.get(repli.zoneDe) : null) || null,
        ...(repli.note ? { note: repli.note } : {}),
        nbLogementsSociaux: null, misesEnService: null, txVacance: null, txRotation: null,
        loyerMoyen: null, loyerMedian: null,
        llsSRU: null, tauxSRU: null, population: null, deficitaire: null, carencee: null,
      });
    }
    return communes.get(code);
  };

  for (const r of insee) {
    const e = entry(r.CodGeo);
    e.nbLogementsSociaux = numFr(r.nbLsPls);
    e.misesEnService = numFr(r.nbLsMes);
    e.txVacance = numFr(r.txVac);
    e.txRotation = numFr(r.txRot);
    e.loyerMoyen = numFr(r.moyLoy);
    e.loyerMedian = numFr(r.medLoy);
  }
  for (const r of sru) {
    const e = entry(r.Code_INSEE_commune);
    e.llsSRU = numFr(r[kLls]);
    e.tauxSRU = numFr(r[kTaux]);
    e.population = numFr(r[kPop]);
    e.deficitaire = r.commune_deficitaire === '1';
    e.carencee = r['Commune_carencée'] === '1' || r['Commune_carencee'] === '1';
  }

  const records = [...communes.values()]
    .filter((e) => e.nom) // sans nom = code inconnu du zonage ET du repli (sécurité)
    .sort((a, b) => a.code.localeCompare(b.code));

  const ecartees = [...communes.values()].filter((e) => !e.nom);
  if (ecartees.length) {
    const parcPerdu = ecartees.reduce((s, e) => s + (e.nbLogementsSociaux || 0), 0);
    console.log(`  ! ${ecartees.length} code(s) écarté(s) faute de nom : ${ecartees.map((e) => e.code).join(', ')}, ${parcPerdu} logements RPLS perdus`);
    if (parcPerdu > 0) {
      console.error('  ÉCHEC : perte de parc non nulle, compléter GEO_REPLI (fusion de communes ?)');
      process.exit(1);
    }
  }

  writeDataset('logement-social-communes', records, {
    source: 'INSEE-SDES RPLS 01/01/2024 (parc, vacance, loyers) ; Ministère de la Transition écologique, inventaire SRU au 01/01/2024, fichier publié 2025 (llsSRU, tauxSRU) ; zonage ABC en vigueur depuis le ' + zonageDu,
    sourceUrl: [URL_INSEE, URL_SRU, URL_ZONAGE_ABC].join(' | '),
    license: 'Licence Ouverte / Open Licence v2.0 (Etalab)',
    attribution: `Sources : Insee-SDES, RPLS au 1ᵉʳ janvier 2024 · Ministère de la Transition écologique, inventaire SRU au 1ᵉʳ janvier 2024 · Zonage ABC en vigueur depuis le ${zonageDu}, Licence Ouverte`,
    millesime: `RPLS 01/01/2024 · SRU 01/01/2024 · zonage ${zonageDu}`,
    avertissement: 'nbLogementsSociaux (RPLS) et llsSRU (inventaire SRU) reposent sur des assiettes différentes : ne pas les additionner ni les comparer terme à terme. Paris : la ligne 75056 porte le total communal (sans loyers) ; le détail par arrondissement est porté par les codes 75101-75120 (arrondissement: true).' + (ZONE.dossier ? ' Même principe à Lyon (69123, 69381-69389) et Marseille (13055, 13201-13216).' : ''),
  }, ZONE);
})().catch((e) => { console.error('ÉCHEC ingest-rpls :', e.message); process.exit(1); });
