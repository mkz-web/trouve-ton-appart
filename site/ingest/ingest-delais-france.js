#!/usr/bin/env node
/**
 * ingest-delais-france.js : délais du logement social par commune, France métropolitaine.
 * ------------------------------------------------------------------
 * Exécution   : node ingest-delais-france.js [--millesime=2025] [--force]
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Source      : portail national de la demande de logement social (SNE),
 *               https://www.data.logement.gouv.fr/statistiques/, rapport
 *               « demandes satisfaites par ancienneté, par commune », et
 *               « demandes en cours par ancienneté » à la fin de l'année. Un
 *               formulaire, une ancienne région à la fois : le choix
 *               « Toutes » ne répond pas.
 * Licence     : Licence Ouverte 2.0. Le portail renvoie pour ses mentions
 *               légales à demande-logement-social.gouv.fr, dont la page
 *               /a-propos/MLM (lue le 29/12/2026) place les informations
 *               publiques sous cette licence, à condition de citer le
 *               ministère chargé du Logement et la date de mise à jour.
 * Sortie      : site/data/open/france/delais-communes.json
 *
 * CE N'EST PAS LE CHIFFRE DE LA DRIHL. La source donne des tranches
 * d'ancienneté (moins d'un an, 1 à 2 ans...), pas une médiane : le délai
 * médian est NOTRE calcul, par interpolation dans la tranche du milieu. Contrôlé
 * le 29/12/2026 sur 279 communes franciliennes : 0,7 mois d'écart médian avec
 * la DRIHL, 4,2 au pire. La page qui l'affiche doit le dire, et ne
 * jamais le mêler au chiffre DRIHL dans un classement.
 * La pression (demandes en cours pour une attribution) divise deux comptes de la
 * source : demandes au 31 décembre, rangées dans la commune demandée en premier,
 * et ménages logés dans l'année.
 * Le jeu couvre toute la métropole, Île-de-France comprise, pour garder ce
 * contrôle rejouable ; le site ne s'en sert pas pour l'Île-de-France.
 * ------------------------------------------------------------------
 */
'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const MILLESIME = Number((process.argv.find((a) => a.startsWith('--millesime=')) || '=2025').split('=')[1]);
if (!Number.isInteger(MILLESIME) || MILLESIME < 2024 || MILLESIME > 2100) { console.error('ÉCHEC : millésime invalide'); process.exit(1); }
const HOTE = 'www.data.logement.gouv.fr';
/* Deux rapports par ancienneté, niveau communes : ménages logés, et demandes en cours. */
const LOGES = { id: '21', mesure: 'nombre de ménages logés', cache: 'sne', periode: (m) => [`JANVIER ${m}`, `DÉCEMBRE ${m}`] };
const EN_COURS = { id: '6', mesure: 'nombre de demandes', cache: 'sne-demandes', periode: (m) => [`fin DÉCEMBRE ${m}`] };
const OUTRE_MER = ['Guadeloupe', 'Guyane', 'Martinique', 'Mayotte', 'Réunion'];
const CACHE = path.join(__dirname, '.cache');

/** Une session du portail : il garde la recherche en cours dans un cookie. */
function session() {
  let cookie = '';
  return (methode, chemin, corps) => new Promise((ok, ko) => {
    const entetes = { 'User-Agent': 'TrouveTonAppart-ingest/1.0', Cookie: cookie };
    if (corps) Object.assign(entetes, { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(corps) });
    const r = https.request({ hostname: HOTE, path: chemin, method: methode, timeout: 30000, headers: entetes }, (rep) => {
      const morceaux = [];
      for (const c of rep.headers['set-cookie'] || []) cookie = c.split(';')[0];
      rep.on('data', (m) => morceaux.push(m));
      rep.on('end', () => (rep.statusCode === 200 ? ok(Buffer.concat(morceaux)) : ko(new Error(`HTTP ${rep.statusCode} sur ${chemin}`))));
    });
    r.on('timeout', () => r.destroy(new Error(`délai dépassé sur ${chemin}`)));
    r.on('error', ko);
    r.end(corps);
  });
}
const actionDe = (html, id) => {
  const m = html.match(new RegExp(`<form id="${id}"[^>]*action="([^"]+)"`));
  if (!m) throw new Error(`formulaire « ${id} » absent : le portail a changé`);
  return m[1];
};

async function regionsMetropole() {
  const html = (await session()('GET', '/statistiques/index.action')).toString('utf8');
  const bloc = (html.match(/<select[^>]*name="selsRegion"[\s\S]*?<\/select>/) || [])[0] || '';
  const toutes = [...bloc.matchAll(/<option[^>]*value="(\d+)"[^>]*>([^<]+)</g)].map((m) => ({ id: m[1], nom: m[2].trim() })).filter((r) => r.id !== '0');
  const outreMer = toutes.filter((r) => OUTRE_MER.includes(r.nom));
  if (toutes.length !== 27 && toutes.length !== 26) throw new Error(`${toutes.length} régions lues sur le portail, 26 ou 27 attendues`);
  if (outreMer.length !== OUTRE_MER.length) throw new Error("régions d'outre-mer non reconnues : le portail a changé");
  return toutes.filter((r) => !outreMer.includes(r));
}

async function telecharger(region, rapport) {
  const fichier = path.join(CACHE, `${rapport.cache}-${MILLESIME}-${region.id}.zip`);
  if (fs.existsSync(fichier) && !process.argv.includes('--force')) return fs.readFileSync(fichier);
  const req = session();
  let html = (await req('GET', '/statistiques/index.action')).toString('utf8');
  html = (await req('POST', actionDe(html, 'resultat'), new URLSearchParams({ selsRegion: region.id, selsMutation: '1', selsformatRapport: '1', selsRapport: rapport.id }).toString())).toString('utf8');
  html = (await req('POST', actionDe(html, 'envoyer'), new URLSearchParams({ 'gestionnairePages.taillePages': '100', buttonName: 'changer' }).toString())).toString('utf8');
  const lignes = [...html.matchAll(/<tr\s+class="ligne[\s\S]*?<\/tr>/g)].map((m) => ({
    titre: [...m[0].matchAll(/<td[^>]*title=\s*"([^"]*)"/g)].map((x) => x[1].trim()).join(' | '),
    index: (m[0].match(/name="selectRapports" value="(\d+)"/) || [])[1],
  }));
  const choix = lignes.find((l) => l.titre.includes(String(MILLESIME)) && /prendre en compte/.test(l.titre));
  if (!choix || choix.index == null) throw new Error(`${region.nom} : pas de rapport ${MILLESIME} toutes demandes`);
  const zip = await req('POST', actionDe(html, 'envoyer'), `gestionnairePages.taillePages=100&selectRapports=${choix.index}`);
  if (zip.slice(0, 2).toString() !== 'PK') throw new Error(`${region.nom} : le portail n'a pas rendu un fichier`);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(fichier, zip);
  return zip;
}

/* Tranches dans l'ordre du temps, repérées par leur libellé : l'ordre des colonnes du fichier est autre. */
const TRANCHES = [['< 1 an', 0, 12], ['1 à < 2 ans', 12, 24], ['2 à < 3 ans', 24, 36], ['3 à < 4 ans', 36, 48], ['4 à < 5 ans', 48, 60], ['5 à < 10 ans', 60, 120], ['10 ans ou +', 120, 180]];
const nombre = (x) => { const n = Number(String(x == null || x === '' ? 0 : x).replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(n)) throw new Error(`valeur illisible « ${x} »`); return n; };

/** Délai médian en mois, interpolé dans la tranche du milieu. null dans « 10 ans ou + », tranche sans fin. */
function mediane(t) {
  const total = t.reduce((s, x) => s + x, 0);
  let cumul = 0;
  for (let i = 0; i < t.length; i++) {
    if (total && cumul + t[i] >= total / 2) return i === t.length - 1 ? null : TRANCHES[i][1] + ((TRANCHES[i][2] - TRANCHES[i][1]) * (total / 2 - cumul)) / t[i];
    cumul += t[i];
  }
  return null;
}

/** Lit un rapport régional : { majLe, region, deps: [{ nom, total, t, communes: [{ nom, total, t }] }] }. */
function lireRapport(zip, rapport) {
  const R = lib.parseXlsx(lib.unzipEntry(zip, /\.xlsx$/i).data, 'Rapport 1');
  const texte = R.slice(0, 8).map((r) => r.join(' ')).join(' ');
  if (!rapport.periode(MILLESIME).every((p) => texte.includes(p))) throw new Error(`le rapport ne porte pas sur l'année ${MILLESIME}`);
  const majLe = (texte.match(/Données du (\d\d\/\d\d\/\d\d)/) || [])[1];
  const plat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const entete = R.find((r) => r.some((c) => plat(c) === '< 1 an'));
  if (!entete || !majLe) throw new Error("en-tête ou date du rapport introuvable");
  const col = TRANCHES.map(([l]) => entete.findIndex((c) => plat(c) === l));
  const cTotal = entete.findIndex((c) => plat(c) === 'Total');
  if (col.includes(-1) || cTotal < 0) throw new Error('colonne de tranche absente');
  const out = { majLe, region: null, deps: [] };
  R.forEach((r, i) => {
    if (plat(r[2]) !== rapport.mesure || r[1] === 'France') return;
    const l = { nom: plat(r[1]), total: nombre(r[cTotal]), t: col.map((c) => nombre(r[c])) };
    /* Le niveau se lit sur la ligne de pourcentages qui suit : région, département, intercommunalité, commune. */
    const suite = R.slice(i + 1, i + 4).map((x) => plat(x[2]));
    if (suite.includes('% France')) out.region = l;
    else if (suite.includes('% Région')) out.deps.push(Object.assign(l, { communes: [] }));
    else if (suite.includes('% Département')) return; // intercommunalité : ses communes suivent
    else out.deps[out.deps.length - 1].communes.push(l);
  });
  if (!out.region || !out.deps.length) throw new Error('hiérarchie du rapport non reconnue');
  return out;
}

const cle = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/\bste\b/g, 'sainte').replace(/\bst\b/g, 'saint').replace(/[^a-z0-9]+/g, ' ').trim();

/* Communes que le portail nomme encore autrement que le code officiel géographique. */
const RENOMMEES = [
  ['33', "Saint-Philippe-d'Aiguille", '33461'],
  ['71', "Louhans", '71263'],
  ['27', "Rougemontiers", '27497'],
  ['76', "Oissel", '76484'],
  ['95', "Éragny", '95218'],
];

(async () => {
  console.log(`Délais du logement social, portail national, année ${MILLESIME}`);
  const [regions, { communes, anciennes }] = await Promise.all([regionsMetropole(), lib.communesFrance()]);
  const rapports = [];
  const file = regions.slice();
  await Promise.all([1, 2, 3, 4].map(async () => { for (let r; (r = file.shift());) rapports.push({ r, x: lireRapport(await telecharger(r, LOGES), LOGES), enCours: lireRapport(await telecharger(r, EN_COURS), EN_COURS) }); }));
  console.log(`  ${rapports.length} régions lues`);

  const codeDep = new Map(lib.DEPARTEMENTS.map((d) => [cle(d.nom), d.code]));
  const parNom = new Map();
  for (const a of anciennes) parNom.set(`${a.dep}|${cle(a.nom)}`, a.chefLieu);
  for (const [dep, nom, code] of RENOMMEES) parNom.set(`${dep}|${cle(nom)}`, code);
  for (const c of communes.values()) parNom.set(`${c.dep}|${cle(c.nom)}`, c.code);

  /** Additionne un rapport par département et par commune. */
  function consolider(champ) {
    const cumul = new Map(), deps = new Map(), perdues = [];
    let totalRegions = 0, regroupees = 0;
    for (const { r, [champ]: x } of rapports) {
      totalRegions += x.region.total;
      if (x.deps.reduce((s, d) => s + d.total, 0) !== x.region.total) throw new Error(`${r.nom} : la somme des départements ne fait pas le total régional (${champ})`);
      for (const d of x.deps) {
        const dep = codeDep.get(cle(d.nom));
        if (!dep) throw new Error(`département « ${d.nom} » inconnu`);
        deps.set(dep, d);
        for (const c of d.communes) {
          /* La source fond les communes à très faible effectif dans une ligne « Autres Communes » par intercommunalité. */
          if (/^autres communes$/i.test(c.nom)) { regroupees += c.total; continue; }
          /* Lyon, Marseille et Paris arrivent par arrondissement : additionnés. */
          const ville = c.nom.replace(/\s+\d{1,2}(er|e|ème|eme)\s+arrondissement$/i, '');
          const code = parNom.get(`${dep}|${cle(ville)}`);
          if (!code) { perdues.push(`${c.nom} (${dep}) ${c.total}`); continue; }
          const o = cumul.get(code) || { total: 0, t: TRANCHES.map(() => 0) };
          o.total += c.total; c.t.forEach((v, i) => { o.t[i] += v; });
          cumul.set(code, o);
        }
      }
    }
    if (deps.size !== lib.DEPARTEMENTS.length) throw new Error(`${deps.size} départements lus, ${lib.DEPARTEMENTS.length} attendus (${champ})`);
    const rattachees = [...cumul.values()].reduce((s, c) => s + c.total, 0);
    console.log(`  ${champ === 'x' ? 'ménages logés' : 'demandes en cours'} : ${cumul.size} communes, ${rattachees} rattachés, ${regroupees} regroupés par la source, sur ${totalRegions}`);
    if (perdues.length) console.log(`  ! ${perdues.length} nom(s) sans commune : ${perdues.slice(0, 40).join(' · ')}`);
    if (rattachees / (totalRegions - regroupees) < 0.995) throw new Error(`plus de 0,5 % sans commune (${champ}) : rapprochement à revoir`);
    return { cumul, deps, totalRegions, regroupees };
  }
  const loges = consolider('x'), enCours = consolider('enCours');
  /* Part des demandes en cours déposées il y a cinq ans ou plus : les deux dernières tranches. */
  const mesures = (l, d) => {
    const exact = mediane(l.t);
    return { attributions: l.total, delaiMois: exact == null ? null : Math.round(exact), delaiMoisExact: exact == null ? null : +exact.toFixed(3), demandes: d ? d.total : null, pression: d && d.total && l.total ? +(d.total / l.total).toFixed(2) : null };
  };
  const departements = [...loges.deps].map(([code, l]) => {
    const d = enCours.deps.get(code);
    return { code, nom: lib.DEP_NOMS[code], ...mesures(l, d), partAnc5ans: +((100 * (d.t[5] + d.t[6])) / d.total).toFixed(1) };
  });
  /* Même calcul sur les 96 départements additionnés : le repère national des pages. */
  const somme = (deps) => [...deps.values()].reduce((s, d) => ({ total: s.total + d.total, t: s.t.map((v, i) => v + d.t[i]) }), { total: 0, t: TRANCHES.map(() => 0) });
  const metropole = mesures(somme(loges.deps), somme(enCours.deps));
  const records = [...loges.cumul].map(([code, o]) => ({ code, nom: communes.get(code).nom, dep: communes.get(code).dep, ...mesures(o, enCours.cumul.get(code)) }))
    .sort((a, b) => (a.code < b.code ? -1 : 1));

  const maj = [...new Set(rapports.flatMap(({ x, enCours: e }) => [x.majLe, e.majLe]))].sort();
  if (maj.length !== 1) throw new Error(`rapports de dates différentes : ${maj.join(', ')}`);
  lib.writeDataset('delais-communes', records, {
    source: 'Système national d\'enregistrement de la demande de logement social (SNE), demandes satisfaites et demandes en cours, par ancienneté et par commune',
    sourceUrl: `https://${HOTE}/statistiques/`,
    license: 'Licence Ouverte Etalab 2.0',
    licenceLue: 'https://www.demande-logement-social.gouv.fr/a-propos/MLM',
    attribution: `Ministère chargé du Logement, données originales téléchargées depuis le portail national de la demande de logement social, mise à jour du ${maj[0].replace(/(\d\d)$/, '20$1')}`,
    millesime: MILLESIME,
    methode: "Délai médian calculé par le site : interpolation dans la tranche d'ancienneté où se trouve le ménage du milieu. Ce n'est pas un chiffre publié par la source.",
    attributionsMetropole: loges.totalRegions,
    attributionsRegroupees: loges.regroupees,
    demandesMetropole: enCours.totalRegions,
    metropole,
    departements: departements.sort((a, b) => (a.code < b.code ? -1 : 1)),
  }, lib.ZONES.france);
})().catch((e) => { console.error('ÉCHEC ingest-delais-france :', e.message); process.exit(1); });
