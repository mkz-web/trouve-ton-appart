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
  CHEM: 'chemin', TRA: 'traverse', VEN: 'venelle', BCLE: 'boucle', MTE: 'montée', GAL: 'galerie', LD: 'lieu-dit', BRG: 'bourg', CTR: 'contour', VLA: 'villa', CLOS: 'clos',
};
/** Type de voie, puis nom. « QUA » suivi d'un numéro est un quai, sans numéro un quartier (vérifié sur
 *  la Base Adresse Nationale le 30/12/2026, alors que la source écrit « quartier » partout). Quand la source met le type dans le nom (« RUE PASTEUR »), il n'est écrit qu'une fois, en minuscules. */
/* La source perd l'apostrophe : « RUE D ALSACE », « L AGE D OR ». Un L ou un D seul devant une voyelle ou un H. */
const apostrophes = (s) => String(s || '').replace(/(^|[ -])([LD]) (?=[AEIOUYHÀ-Ý])/gi, "$1$2'");
function voie(type, nom, numero) {
  const t = type === 'QUA' ? (numero ? 'quai' : 'quartier') : TYPVOIE[type] || (type || '').toLowerCase(), n = frenchTitleCase(apostrophes(nom), false);
  const dansNom = n.match(/^(rue|avenue|boulevard|place|route|chemin|allee|impasse|quai|square)(?=\s)/i);
  if (!dansNom) return [t, n].filter(Boolean).join(' ');
  return dansNom[0].toLowerCase().replace('allee', 'allée') + n.slice(dansNom[0].length);
}

/* Sigles à conserver en capitales après mise en casse française. */
const SIGLES = new Set(['fjt', 'ftm', 'chrs', 'aljt', 'adef', 'arpej', 'cllaj', 'urhaj', 'alfi', 'snl', 'oph', 'hlm', 'cpcv', 'mgel', 'ccas', 'apf', 'arfo', 'arefo', 'clous']);
/* FINESS est en capitales NON accentuées : on restaure les accents des mots fréquents. */
const ACCENTS = { residence: 'résidence', etablissement: 'établissement', hopital: 'hôpital', aines: 'aînés', age: 'âge', agees: 'âgées' };
function nomPropre(s) {
  /* Apostrophe courbe et tiret demi-cadratin de la source ramenés aux signes du clavier. */
  const net = s.replace(new RegExp(String.fromCharCode(0x2019), 'g'), "'").replace(new RegExp(String.fromCharCode(0x2013), 'g'), '-');
  return frenchTitleCase(apostrophes(net)).replace(/[A-Za-zà-ÿ]+/g, (w) => {
    const lo = w.toLowerCase();
    if (SIGLES.has(lo) || /^i{2,3}$/.test(lo)) return w.toUpperCase();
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
  '910011568': { adresse: '50 rue J Rongière' },     // accents perdus par le fichier de décembre 2026
  '780801072': { adresse: '28 bis quai des Martyrs de la Résistance' }, // nom coupé à la source
  '780825493': { adresse: "12 chemin de l'Aumône" },
  /* Foyers de L'Appart', en liquidation judiciaire depuis le 2 mars 2026 et repris par FREHA : FINESS
     porte le nouveau gestionnaire, mais encore l'ancien téléphone. Numéro lu sur freha.fr le 30/12/2026. */
  '920025996': { tel: '01 55 46 55 46' },
  '920029824': { tel: '01 55 46 55 46' },
  '920029840': { tel: '01 55 46 55 46' },
  '920026002': { tel: '01 55 46 55 46' },
};

/* Fiches ouvertes dans FINESS où personne ne peut loger, écartées sur preuve (30/12/2026). Le fichier
   garde aussi les autorisations jamais suivies d'ouverture et des sièges administratifs : vérifier
   toute fiche nouvelle avant de la publier. */
const ECARTES = {
  '750805137': 'La Vigie, Paris 4e : fermée pour travaux depuis le 15/12/2025 (Conseil de Paris, 2026 DJS 182) ; à remettre à la réouverture',
  '920029832': "Colombes, boulevard des Oiseaux : gestionnaire L'Appart' liquidé, foyer non repris par FREHA, absent de la carte de la Caf 92 d'avril 2026",
  '750061434': 'Paris 19e, rue Petit : siège national de la Fédération des Compagnons du Tour de France',
  '750056822': 'Cité de la Chapelle, Paris 18e : jamais ouverte, projet déplacé rue des Meuniers (arrêté de la Ville du 30/12/2020)',
  '910023332': "Savigny-sur-Orge, avenue Charles de Gaulle : centre communal d'action sociale ; ses trois résidences ont chacune leur fiche",
};

/** « 13 » et « B » dans deux champs : FINESS place alors l'adresse au numéro 13, jusqu'à 148 m trop loin.
 *  La position du 13 bis vient de la Base Adresse Nationale, si elle connaît ce numéro à moins de 300 m. */
const INDICES = { B: 'bis', T: 'ter', Q: 'quater' };
async function positionBan(adresse, numero, indice, cog, lat, lon) {
  const { features } = await getJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(adresse)}&citycode=${cog}&limit=1`);
  const p = features[0];
  if (!p || !p.properties.housenumber || !p.properties.housenumber.toUpperCase().replace(/\s/g, '').startsWith(numero + indice)) return null;
  const [x, y] = p.geometry.coordinates;
  const m = Math.hypot((y - lat) * 111320, (x - lon) * 111320 * Math.cos((lat * Math.PI) / 180));
  return m < 300 ? { lat: y, lon: x } : null;
}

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
  let fermes = 0, places = 0;
  const ecartes = new Set();
  for (const e of etablissements(brut)) {
    /* Deux adresses pour certains : seule celle d'usage 03 porte la ville et la position. */
    const g = e.informationsGeneralesEGE, l = e.adresse || [], a = l.find((x) => x.usageAdresse === '03') || l[0] || {};
    if (!ZONE.deps.includes(depDeCommune(a.cogCommune))) continue;
    if (e.etatObjet !== 'A' || g.dateFermeture) { fermes++; continue; }
    if (ECARTES[g.numFinessEge]) { ecartes.add(g.numFinessEge); continue; }
    const { cp, commune } = cleanCedex(/^\d{5}$/.test(a.codePostal || '') ? a.codePostal : null, a.ligneAcheminement);
    const c = (a.complementVoie || '').trim().toUpperCase(), indice = a.numeroVoie && /^[A-Z]$/.test(c) ? c : null;
    const adresse = [a.numeroVoie, indice && (INDICES[indice] || indice), voie(a.typeVoie, a.libelleVoie, a.numeroVoie)].filter(Boolean).join(' ').trim();
    /* La latitude manque pour un quart des fiches, jamais les coordonnées Lambert-93. */
    const xy = a.coordonneesGeographique || {};
    let { lat, lon } = xy.directionLatitude ? { lat: Number(xy.directionLatitude), lon: Number(xy.directionLongitude) }
      : Number(xy.coordonneeX) > 0 ? lambert93ToWgs84(Number(xy.coordonneeX), Number(xy.coordonneeY)) : {};
    const precis = indice && lat ? await positionBan(adresse, a.numeroVoie, indice, a.cogCommune, lat, lon) : null;
    if (precis) { places++; ({ lat, lon } = precis); }
    const situe = lat > 41 && lat < 51.5 && lon > -5.5 && lon < 10;
    const fix = CORRECTIONS[g.numFinessEge] || {};
    records.push({
      categorie: e.categorieentiteGeographiqueExercice,
      finess: g.numFinessEge,
      nom: nomPropre(g.nomEgeCourt || g.nomEgeLong),
      adresse: fix.adresse || adresse || null,
      cp,
      /* Nom officiel accentué ; à Paris, Lyon et Marseille le code désigne un arrondissement, d'où le repli. */
      commune: (communes.get(a.cogCommune) || {}).nom || (commune ? frenchTitleCase(commune.replace(/\s+\d+.*$/, '')) : null),
      dep: depDeCommune(a.cogCommune),
      tel: fix.tel || telFr((((e.contact || [])[0] || {}).telecom || {}).telephone),
      ouverture: (g.dateOuverture || '').slice(0, 4) || null,
      lat: situe ? +lat.toFixed(6) : null, lon: situe ? +lon.toFixed(6) : null,
    });
  }
  console.log(`  ${fermes} établissements fermés écartés, ${places} adresses bis ou ter replacées`);
  for (const id of ecartes) console.log(`  écartée : ${id}, ${ECARTES[id]}`);

  for (const [cat, { dataset, label }] of Object.entries(CATEGORIES)) {
    const l = records.filter((r) => r.categorie === cat).map(({ categorie, ...r }) => r)
      .sort((a, b) => a.dep.localeCompare(b.dep) || (a.cp || '').localeCompare(b.cp || '') || a.nom.localeCompare(b.nom, 'fr'));
    console.log(`  ${label} : ${l.length} (${l.filter((r) => r.lat != null).length} géolocalisés)`);
    writeDataset(dataset, l, {
      source: `FINESS : établissements ouverts, catégorie ${cat} (${label})`,
      sourceUrl: mensuel.url,
      portal: 'data.gouv.fr',
      license: 'Licence Ouverte / Open Licence v2.0 (Etalab)',
      attribution: 'Source : FINESS, Agence du numérique en santé, via data.gouv.fr (Licence Ouverte)',
      millesime: mensuel.title.replace(/\D+(\d{4})(\d{2}).*/, '$1-$2'),
    }, ZONE);
  }
})().catch((e) => { console.error('ÉCHEC ingest-finess :', e.message); process.exit(1); });
