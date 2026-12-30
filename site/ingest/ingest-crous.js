#!/usr/bin/env node
/**
 * ingest-crous.js : résidences universitaires CROUS.
 * ------------------------------------------------------------------
 * Exécution   : node ingest-crous.js [--zone=idf|france]   (idf par défaut)
 * Runtime     : Node.js >= 14 · Dépendances : AUCUNE
 * Source      : CNOUS via data.enseignementsup-recherche.gouv.fr,
 *               dataset fr_crous_logement_france_entiere (flux officiel
 *               qui alimente trouverunlogement.lescrous.fr).
 * Licence     : Licence Ouverte / Open Licence (Etalab), citer le CNOUS.
 * Sortie      : site/data/open/crous-residences.json, ou
 *               site/data/open/france/crous-residences.json (hors Île-de-France)
 * ------------------------------------------------------------------
 */
'use strict';

const { getJson, writeDataset, stripHtml, frenchTitleCase, httpsify, cleanCedex, zoneDemandee, depDeCp, ZONES, DEPARTEMENTS } = require('./lib');

const ZONE = zoneDemandee();
const URL_EXPORT = 'https://data.enseignementsup-recherche.gouv.fr/api/explore/v2.1/catalog/datasets/fr_crous_logement_france_entiere/exports/json'
  + (ZONE === ZONES.idf ? '?where=regions%3D%22%C3%8Ele-de-France%22' : '');

/* Secours pour les adresses sans code postal exploitable : zone CROUS → département. */
const ZONE_DEP = {
  ESSONNE: '91', YVELINES: '78', 'SEINE-ET-MARNE': '77', 'VAL D\'OISE': '95', 'VAL-D\'OISE': '95',
};

function parseAddress(address) {
  // Code postal, y compris avec espace interne (« 78 990 Élancourt »). Ailleurs qu'en
  // Île-de-France, le dernier de l'adresse : un numéro de voie peut avoir cinq chiffres.
  const s = String(address || '');
  const m = ZONE === ZONES.idf ? s.match(/\b(7[58]|77|9[12345])\s?(\d{3})\b/) : [...s.matchAll(/\b(\d{2})\s?(\d{3})\b/g)].pop();
  if (!m) return null;
  const reste = String(address).slice(m.index + m[0].length).replace(/^[\s,.-]+/, '').trim();
  // CEDEX : suffixe retiré de la commune, CP non géographique annulé.
  const { cp, commune } = cleanCedex(m[1] + m[2], frenchTitleCase(reste));
  return { cp, dep: depDeCp(m[1] + m[2]), commune };
}

/* Compléments manuels pour les adresses CNOUS inexploitables (id → champs). */
const COMPLEMENTS = {
  1293: { cp: '91440', commune: 'Bures-sur-Yvette' }, // « Rives de l'Yvette » : adresse sans ville ni CP
  1267: { commune: 'Paris' },                          // « Alésia » : adresse finissant par « 75014 » sans ville
  /* Reuilly : le point CNOUS tombe à 1,2 km de l'adresse (mesuré le 10/09/2026 : la Base
     Adresse Nationale place « 2 Passage Marie Rogissart 75012 Paris » à 48.847989, 2.385458,
     score 0,81, et la fiche Google « Résidence Crous Reuilly » y est aussi). L'adresse est
     juste, ce sont les coordonnées qui ne le sont pas : remplacées par celles de la BAN. */
  1268: { lat: 48.847989, lon: 2.385458 },
  /* Adresses mail mal saisies à la source (« lourcine@crous-paris.f », « croisset@paris-crous.fr ») : la forme
     juste est celle que portent les autres résidences gérées par la même équipe (30/12/2026). */
  1388: { mail: 'lourcine@crous-paris.fr' },
  1149: { mail: 'croisset@crous-paris.fr' },
};

const REF = require('../data/departements.json');
const REGION_DE = new Map(DEPARTEMENTS.map((d) => [d.code, REF.regions[d.region]]));
const HORS_ZONE = new Set(['Île-de-France', 'Guadeloupe', 'Martinique', 'Guyane', 'La Réunion', 'Mayotte']);

(async () => {
  console.log(`CROUS : résidences universitaires, ${ZONE.nom}`);
  const raw = await getJson(URL_EXPORT);

  const records = [];
  const rejected = [];
  let situees = 0;
  for (const r of raw) {
    let addr = parseAddress(r.address);
    let adresse = stripHtml(r.address);
    const zoneDep = ZONE_DEP[String(r.zone || '').toUpperCase().trim()];
    /* Hors Île-de-France, une quarantaine d'adresses n'ont pas de code postal (« 3 rue Notre-Dame de
     * Lourdes, Nancy ») : la commune se lit alors aux coordonnées de la source, par l'API Géo. En
     * Île-de-France, seulement quand la zone ne dit pas le département : « 113 avenue du Maréchal Foch »,
     * zone « Créteil », était écartée alors que la résidence venait d'ouvrir (30/12/2026). Une adresse qui porte un code
     * postal d'ailleurs reste écartée : la source donne à celle d'Avignon des coordonnées de Paris. */
    const aSituer = ZONE === ZONES.idf ? (!addr && !zoneDep && !/\b\d{2}\s?\d{3}\b/.test(String(r.address))) : (!HORS_ZONE.has(r.regions) && (!addr || REGION_DE.get(addr.dep) !== r.regions));
    if (aSituer && r.geocalisation) {
      const [c] = await getJson(`https://geo.api.gouv.fr/communes?lat=${r.geocalisation.lat}&lon=${r.geocalisation.lon}&fields=nom,codeDepartement,codesPostaux`);
      if (c) {
        addr = { cp: c.codesPostaux.length === 1 ? c.codesPostaux[0] : null, dep: c.codeDepartement, commune: c.nom };
        situees++;
        /* Sans sa commune, l'adresse affichée ouvrirait la même rue dans une autre ville sur Google Maps. */
        if (!adresse.toLowerCase().includes(c.nom.toLowerCase())) adresse += `, ${[addr.cp, c.nom].filter(Boolean).join(' ')}`;
      }
    }
    const dep = addr ? addr.dep : zoneDep;
    if (!dep || !ZONE.deps.includes(dep)) { if (ZONE === ZONES.idf || !HORS_ZONE.has(r.regions)) rejected.push(`${r.id} ${r.title} (${r.address})`); continue; }
    /* Le code postal donne le département, la source donne la région : un désaccord est une adresse mal lue. */
    if (REGION_DE.get(dep) !== r.regions) rejected.push(`${r.id} ${r.title} : ${dep} lu, région ${r.regions}`);

    let services = [];
    try {
      const hs = typeof r.house_services === 'string' ? JSON.parse(r.house_services) : r.house_services;
      const list = hs && hs.house_service;
      if (Array.isArray(list)) services = list.map((s) => stripHtml(typeof s === 'string' ? s : (s.label || s.title || ''))).filter(Boolean).map((s) => s[0].toUpperCase() + s.slice(1));
    } catch { /* house_services malformé : tant pis, champ optionnel */ }

    const fix = COMPLEMENTS[r.id] || {};
    records.push({
      id: r.id,
      nom: stripHtml(r.title),
      adresse,
      cp: (addr && addr.cp) || fix.cp || null,
      commune: (addr && addr.commune) || fix.commune || null,
      dep,
      zone: r.zone || null,
      lat: fix.lat != null ? fix.lat : (r.geocalisation ? r.geocalisation.lat : null),
      lon: fix.lon != null ? fix.lon : (r.geocalisation ? r.geocalisation.lon : null),
      tel: r.phone ? String(r.phone).replace(/^0\d{9}$/, (n) => n.replace(/(\d\d)(?=\d)/g, '$1 ')) : null,
      mail: fix.mail || r.mail || null,
      url: httpsify(r.interneturl || r.crousandgourl),
      bookingUrl: httpsify(r.bookingurl),
      services: services.slice(0, 8),
    });
  }
  records.sort((a, b) => a.dep.localeCompare(b.dep) || (a.cp || '').localeCompare(b.cp || '') || a.nom.localeCompare(b.nom, 'fr'));

  if (situees) console.log(`  ${situees} résidences situées par leurs coordonnées`);
  if (rejected.length) console.log(`  ! ${rejected.length} à regarder (hors zone, ou adresse en désaccord avec sa région) : ${rejected.join(' · ')}`);
  writeDataset('crous-residences', records, {
    source: 'CNOUS : Logements CROUS (fr_crous_logement_france_entiere)',
    sourceUrl: URL_EXPORT,
    portal: 'data.enseignementsup-recherche.gouv.fr',
    license: 'Licence Ouverte / Open Licence v2.0 (Etalab)',
    attribution: 'Source : CNOUS, data.enseignementsup-recherche.gouv.fr (Licence Ouverte)',
  }, ZONE);
})().catch((e) => { console.error('ÉCHEC ingest-crous :', e.message); process.exit(1); });
