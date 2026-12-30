#!/usr/bin/env node
/**
 * build.js : générateur de site statique « Trouve Ton Appart »
 * ------------------------------------------------------------------
 * Exécution   : node build.js
 * Runtime     : Node.js >= 14
 * Dépendances : AUCUNE (modules natifs : fs, path)
 * Entrées     : data/site.json, data/guides.json, data/parcours.json,
 *               data/annuaire.json
 * Sortie      : dist/ (HTML statique + sitemap.xml + robots.txt + CSS)
 * ------------------------------------------------------------------
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));

const SITE = read('site.json');
const GUIDES = read('guides.json');
const PARCOURS = read('parcours.json');
const ANNUAIRE = read('annuaire.json');
const DIAG = read('diagnostic.json');
const EN = read('en.json');
const PARTENAIRES = read('partenaires.json');

/* Dates réelles par guide (voir date-guides.js) : le build REFUSE un guide
 * dont le contenu a changé sans mise à jour de sa date (fail-closed : pas de
 * « Mis à jour le » mensonger). Carte amorcée depuis l'historique git. */
const DATES_GUIDES = require('./date-guides.js').controle(GUIDES, EN.guides);

/* Correspondances FR ↔ EN : alimentent le hreflang bidirectionnel et les
 * liens de bascule de langue. Une paire n'existe que si la page anglaise
 * est une vraie jumelle (adaptation fidèle du même contenu). */
const EN_PAIRS = [{ fr: '/', en: '/en/' }, { fr: '/guides/', en: '/en/guides/' }]
  .concat(EN.guides.map(g => ({ fr: `/guides/${g.frSlug}/`, en: `/en/guides/${g.slug}/` })));
const EN_OF = new Map(EN_PAIRS.map(p => [p.fr, p.en]));
const FR_OF = new Map(EN_PAIRS.map(p => [p.en, p.fr]));

/* ---- Snapshots open data (Phase 2, produits par ingest/ingest.js) ----
 * Optionnels : si un snapshot manque, les pages correspondantes sont
 * simplement omises et le reste du site se construit normalement. */
const readOpen = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'open', `${f}.json`), 'utf8')); }
  catch { return null; }
};
const CROUS = readOpen('crous-residences');
const FJT = readOpen('fjt');
const RES_AUTONOMIE = readOpen('residences-autonomie');
/* Codes de contrôle Windows-1252 restés dans des noms FINESS (0x92 apostrophe,
 * 0x96 tiret) : nettoyés au chargement, pour le HTML comme pour le JSON-LD et
 * les fichiers llms (« FJT [carré] Esperem », vu le 24/11/2026). La donnée source
 * n'est pas réécrite. */
for (const jeu of [FJT, RES_AUTONOMIE]) for (const r of (jeu && jeu.records) || []) {
  for (const k of ['nom', 'adresse']) if (typeof r[k] === 'string') r[k] = r[k].split(String.fromCharCode(0x92)).join(String.fromCharCode(0x2019)).split(String.fromCharCode(0x96)).join('-');
}
const LS_COMMUNES = readOpen('logement-social-communes');
const METROPOLE = readOpen('communes-metropole');
const ENCADREMENT = readOpen('encadrement-loyers-paris');
/* Etat de la grille servie contre l'arrete en vigueur.
 * Depuis le 04/09/2026 la grille servie EST celle de l'arrete en vigueur : elle
 * est lue dans le PDF de l'arrete par ingest/ingest-encadrement-arrete.js, le
 * jeu opendata.paris.fr restant fige au millesime 2025. Deux garde-fous plutot
 * qu'un : le millesime ingere doit rester celui declare ici, sinon le build
 * echoue et force la mise a jour de ce bloc ; et la periode d'application est
 * bornee, donc la phrase servie signale d'elle-meme son echeance au premier
 * build posterieur au dernier jour d'application. */
/* La periode elle-meme (arrete, debut, fin, prorogation) vit depuis le 14/12/2026
 * dans data/encadrement-periode.json : ecrite en dur ici, elle est restee fausse en
 * ligne du 25/11 au 14/12/2026, la veille n'ayant pas le droit de toucher au code
 * (arrete du 23/11/2026 qui proroge la grille jusqu'au 30/06/2027). La forme ISO se
 * CALCULE depuis la date ecrite, pour n'avoir qu'une date a tenir. */
const isoDeDateFr = (d) => {
  const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const m = /^(1er|[1-9]|[12][0-9]|3[01]) ([a-zéû]+) (20[0-9]{2})$/.exec(String(d || ''));
  const n = m ? mois.indexOf(m[2]) + 1 : 0;
  if (!n) throw new Error("encadrement : date illisible dans encadrement-periode.json (" + d + "), forme attendue « 30 juin 2027 ».");
  return m[3] + '-' + String(n).padStart(2, '0') + '-' + String(parseInt(m[1], 10)).padStart(2, '0');
};
const ENCADREMENT_PERIODE = read('encadrement-periode.json');
const ENCADREMENT_VIGUEUR = ENCADREMENT ? {
  ...ENCADREMENT_PERIODE,
  finIso: isoDeDateFr(ENCADREMENT_PERIODE.fin),
  /* Loi qui prolongerait l'experimentation au-dela du 24 novembre 2026 (article 140
   * de la loi ELAN : huit ans a compter de sa publication au JO du 24/11/2018).
   * null tant qu'aucune loi n'est PUBLIEE au Journal officiel : un vote ne suffit
   * pas. Le jour de la publication, poser par exemple
   *   { nom: "loi n° 2026-XXX du JJ mois 2026", url: "https://www.legifrance.gouv.fr/jorf/id/JORFTEXT...", fin: "24 novembre 2028" }
   * (fin = nouveau terme ecrit par la loi, lu dans le texte publie). La phrase
   * d'apres echeance change alors partout, cote build comme cote navigateur. */
  prolongation: { nom: "loi n° 2026-1072 du 21 novembre 2026", url: "https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000055119241", fin: "24 novembre 2028" },
} : null;
if (ENCADREMENT_VIGUEUR && ENCADREMENT_VIGUEUR.prolongation) {
  const p = ENCADREMENT_VIGUEUR.prolongation;
  if (!p.nom || !/^https:\/\/www\.legifrance\.gouv\.fr\//.test(p.url || '') || !/^\d{1,2} \S+ \d{4}$/.test(p.fin || '')) {
    throw new Error("encadrement : prolongation mal renseignee (nom, url Legifrance et fin du type « 24 novembre 2028 » exiges).");
  }
}
if (ENCADREMENT && ENCADREMENT._meta.millesime !== ENCADREMENT_VIGUEUR.grilleMillesime) {
  throw new Error("encadrement : le millesime ingere (" + ENCADREMENT._meta.millesime +
    ") ne correspond plus a ENCADREMENT_VIGUEUR.grilleMillesime (" + ENCADREMENT_VIGUEUR.grilleMillesime +
    "). Mettre a jour data/encadrement-periode.json : arrete, periode d'application et URL du PDF.");
}
if (ENCADREMENT) {
  const v = ENCADREMENT_VIGUEUR, m = ENCADREMENT._meta;
  if (isoDeDateFr(v.debut) >= v.finIso) throw new Error("encadrement : la periode d'application finit avant de commencer (" + v.debut + " au " + v.fin + ").");
  if (m.applicableDu !== v.debut || m.applicableAu !== v.fin) {
    throw new Error("encadrement : le jeu de donnees dit « " + m.applicableDu + " au " + m.applicableAu + " », encadrement-periode.json dit « " + v.debut + " au " + v.fin + " ». Une seule des deux periodes est juste.");
  }
  const p = v.prorogation;
  if (p && (!/^arrêté du /.test(p.nom || '') || !/^https:\/\//.test(p.url || '') || isoDeDateFr(p.finInitiale) >= v.finIso)) {
    throw new Error("encadrement : prorogation mal renseignee (nom, url et finInitiale anterieure a fin exiges).");
  }
}
/* La periode d'application est-elle passee ? Compare des dates ISO, jamais des
 * objets Date : une comparaison de chaines AAAA-MM-JJ est exacte et sans fuseau. */
function encadrementEchue() {
  return ENCADREMENT_VIGUEUR ? isoFrOf(new Date()) > ENCADREMENT_VIGUEUR.finIso : false;
}
/* Phrase unique, reprise partout : page, JSON servi, llms.txt, llms-full.txt.
 * Elle enonce la PERIODE d'application au lieu d'affirmer qu'on est dedans :
 * elle reste donc vraie meme si le site n'est pas reconstruit le jour dit. */
/* Le parametre force la variante (true : apres echeance) : le vérificateur en
 * a besoin cote navigateur, pour basculer le jour dit sans attendre un build.
 * La phrase d'apres echeance reste vraie quelle que soit l'issue du Parlement :
 * elle dit que la prolongation depend d'une loi, jamais qu'aucune n'existe
 * (un build lance par la veille apres une publication au JO, champ
 * prolongation encore vide, ne doit pas pouvoir servir une phrase fausse). */
function encadrementAvertissement(echue = encadrementEchue()) {
  const v = ENCADREMENT_VIGUEUR;
  const base = "Grille de l'" + v.arrete + (v.prorogation ? ", prorogé par l'" + v.prorogation.nom + " : applicable du " : ", applicable du ") + v.debut + " au " + v.fin + ".";
  if (!echue) return base;
  const p = v.prolongation;
  return p
    ? base + " Cette période a pris fin le " + v.fin + ". La " + p.nom + " a prolongé l'expérimentation de l'encadrement des loyers jusqu'au " + p.fin + " : vérifiez l'arrêté qui fixe les loyers de référence en vigueur sur la page officielle de la Ville de Paris avant toute démarche."
    : base + " Cette période a pris fin le " + v.fin + ", terme de l'expérimentation prévue par la loi ELAN, et sa prolongation dépend d'une loi : pour un bail signé après cette date, vérifiez sur la page officielle de la Ville de Paris si un plafond s'applique avant toute démarche.";
}
/* Bloc de periode du vérificateur, dans ses deux etats. L'identifiant
 * enc-periode permet au navigateur de remplacer l'un par l'autre. */
function encadrementPeriodeHtml(echue) {
  const v = ENCADREMENT_VIGUEUR;
  const liens = `<a href="${v.arreteUrl}" rel="noopener" target="_blank">Le texte de l'arrêté (PDF)</a> · ${v.prorogation ? `<a href="${v.prorogation.url}" rel="noopener" target="_blank">sa prorogation (PDF)</a> · ` : ''}<a href="${v.pageUrl}" rel="noopener" target="_blank">page officielle de la Ville de Paris</a>.`;
  return echue
    ? `<div class="rappel avert" id="enc-periode" role="note"><p><strong>${esc(encadrementAvertissement(true))}</strong> ${liens}</p></div>`
    : `<p class="maj" id="enc-periode">${esc(encadrementAvertissement(false))} ${liens}</p>`;
}
/* Barèmes de plafonds de ressources (revalorisés par arrêté chaque 1er janvier :
 * re-vérifier site/data/plafonds.json début janvier). */
const PLAFONDS = read('plafonds.json');
/* Deux barèmes, deux calendriers : le logement social paraît au JO fin décembre,
 * le logement intermédiaire au BOFiP entre janvier et mars. Un millésime commun
 * étiquetait « 2027 » des plafonds LLI de 2026, et bloquait la mise à jour du
 * premier en attendant le second (28/12/2026). Chacun porte donc le sien. */
if (PLAFONDS && !/^20\d\d$/.test(PLAFONDS.lli.millesime || '')) throw new Error('plafonds.json : lli.millesime absent ou illisible');
if (PLAFONDS && +PLAFONDS.lli.millesime > +PLAFONDS._meta.millesime) throw new Error('plafonds.json : le barème LLI ne peut pas être plus récent que celui du logement social');
const BAREMES = !PLAFONDS ? '' : PLAFONDS.lli.millesime === PLAFONDS._meta.millesime
  ? PLAFONDS._meta.millesime
  : `${PLAFONDS._meta.millesime} du logement social et ${PLAFONDS.lli.millesime} du logement intermédiaire`;
const TENSION = readOpen('tension-communes');
/* Index code INSEE → tension/délai (socle DRIHL). Jointure directe : le socle
 * porte le code INSEE natif. Les communes sous secret statistique ont des
 * valeurs null et doivent afficher « n.d. », jamais un ratio recalculé. */
const TENSION_BY_CODE = TENSION ? new Map(TENSION.records.map(r => [r.code, r])) : null;
const tensionOf = (code) => (TENSION_BY_CODE ? TENSION_BY_CODE.get(code) || null : null);
/* Seuil d'attributions des classements : au-dessous, un délai médian n'est pas
 * un signal fiable. Même valeur ici et sur la page /logement-social/delais/. */
const SEUIL_CLASSEMENT = 50;
const TENSION_CLASSABLES = TENSION ? TENSION.records.filter(t =>
  t.delaiMois != null && t.tension != null && t.attributions != null
  && t.attributions >= SEUIL_CLASSEMENT && t.code !== '75056') : [];
/* Contours communaux simplifiés (fond de la carte des délais). Optionnels
 * comme tout snapshot : sans eux, la carte est simplement omise. */
const CONTOURS = readOpen('contours-communes-idf');
const delaisTries = TENSION_CLASSABLES
  .map(t => (t.delaiMoisExact != null ? t.delaiMoisExact : t.delaiMois))
  .sort((a, b) => a - b);
const statsMin = delaisTries.length ? Math.round(delaisTries[0]) : null;
const statsMax = delaisTries.length ? Math.round(delaisTries[delaisTries.length - 1]) : null;

/* ---- Maillage interne : les suites de lecture ----
 * Cibles admises dans le champ `suite` d'un guide en plus des autres guides.
 * `dispo` dit si la page sera réellement construite (snapshot open data
 * présent) : une suite qui pointerait vers une page absente doit faire échouer
 * le build, pas produire un lien mort. */
const SUITES_HORS_GUIDES = {
  '/logement-social/delais/': { titre: "L'Observatoire des délais, commune par commune", resume: "Combien de mois d'attente et combien de demandes pour une attribution, dans chaque commune classable.", icone: 'delais', theme: 'logement-social', dispo: () => !!TENSION },
  '/logement-social/chiffres/': { titre: 'Le logement social en chiffres', resume: 'Parc, loyer médian au m², vacance et taux SRU, commune par commune.', icone: 'logement-social', theme: 'logement-social', dispo: () => !!LS_COMMUNES },
  '/logement-social/delais/france/': { titre: 'Les délais, département par département', resume: "L'attente et le nombre de demandes dans toute la métropole, avec la carte.", icone: 'delais', theme: 'logement-social', dispo: () => read('departements.json').publication.delais.length > 0 },
  '/foyers-jeunes-travailleurs/france/': { titre: 'Les foyers de jeunes travailleurs par ville', resume: 'Lyon, Marseille, Toulouse, Lille… : adresses vérifiées, contacts et candidature.', icone: 'foyer-jeune-travailleur', theme: 'etudiant', dispo: () => read('departements.json').publication.fjt.length > 8 },
  '/diagnostic/': { titre: 'Le diagnostic logement en 2 minutes', resume: 'Sept questions, et votre feuille de route : urgences, démarches, aides et pistes.', icone: 'diagnostic', theme: null, dispo: () => !!DIAG },
  '/outils/': { titre: 'Les trois outils gratuits du site', resume: 'Diagnostic, simulateur de plafonds et vérificateur de loyer, sans inscription.', icone: 'diagnostic', theme: null, dispo: () => true },
  '/residences-crous/': { titre: "L'annuaire des résidences CROUS", resume: 'Adresses, services et lien de candidature des résidences universitaires publiques.', icone: 'etudiant', theme: 'etudiant', dispo: () => !!CROUS },
  '/foyers-jeunes-travailleurs/': { titre: "L'annuaire des foyers de jeunes travailleurs", resume: "Les FJT d'Île-de-France département par département, avec adresses et téléphones.", icone: 'foyer-jeune-travailleur', theme: 'etudiant', dispo: () => !!FJT },
  '/residences-autonomie/': { titre: "L'annuaire des résidences autonomie", resume: 'Les résidences pour seniors autonomes, département par département.', icone: 'logement-social', theme: 'logement-social', dispo: () => !!RES_AUTONOMIE },
};

/* Deux invariants de maillage tenus par le build, pas par la vigilance.
 * (1) Un guide qui déclare un parcours DOIT figurer dans une étape de ce
 *     parcours : sinon le pilier ne lie pas son article, et le guide n'existe
 *     que par le menu. Quatre guides étaient exactement dans ce cas.
 * (2) Un guide DOIT désigner 2 à 4 suites de lecture (champ `suite`), cibles
 *     existantes et jamais lui-même : cela remplace la sélection automatique
 *     par ordre du tableau, qui renvoyait toujours vers les mêmes pages.
 * Fail-closed des deux côtés : on refuse de construire plutôt que de publier
 * un maillage muet, qui ne se voit sur aucune page. */
(function controleMaillage() {
  const SLUGS = new Set(GUIDES.map(g => g.slug));
  const rates = [];
  for (const g of GUIDES) {
    for (const ps of g.parcours || []) {
      const p = PARCOURS.find(x => x.slug === ps);
      if (!p) { rates.push(`${g.slug} : parcours inconnu « ${ps} »`); continue; }
      if (!p.etapes.some(e => (e.guides || []).includes(g.slug))) {
        rates.push(`${g.slug} : déclare le parcours « ${ps} » mais n'est cité dans aucune étape de /${ps}/`);
      }
    }
    const s = g.suite;
    if (!Array.isArray(s) || s.length < 2 || s.length > 4) {
      rates.push(`${g.slug} : champ « suite » attendu, de 2 à 4 entrées (trouvé : ${Array.isArray(s) ? s.length : typeof s})`);
      continue;
    }
    if (new Set(s).size !== s.length) rates.push(`${g.slug} : doublon dans « suite »`);
    for (const c of s) {
      if (c === g.slug) rates.push(`${g.slug} : se cite lui-même en suite de lecture`);
      else if (SLUGS.has(c)) continue;
      else if (!SUITES_HORS_GUIDES[c]) rates.push(`${g.slug} : suite « ${c} » inconnue`);
      else if (!SUITES_HORS_GUIDES[c].dispo()) rates.push(`${g.slug} : suite « ${c} » pointe vers une page non construite (snapshot absent)`);
    }
  }
  for (const p of PARCOURS) {
    for (const e of p.etapes) {
      for (const slug of e.guides || []) {
        if (!SLUGS.has(slug)) rates.push(`parcours ${p.slug} : guide inconnu « ${slug} »`);
      }
    }
  }
  if (rates.length) throw new Error(`Maillage interne incohérent :\n  - ${rates.join('\n  - ')}`);
})();

/* ---- Départements : une seule liste, site/data/departements.json ----
 * `publication` y dit quels départements ont une page, famille par famille :
 * ouvrir un département = ajouter son code à cette liste. L'Île-de-France lit
 * les jeux de data/open/, le reste de la métropole ceux de data/open/france/ :
 * les pages et les totaux franciliens ne changent pas quand un département
 * s'ouvre ailleurs. TTA_ESSAI_DEPS=69:fjt,31:fjt ouvre des départements sur un
 * build d'essai, sans toucher au fichier ; refusé sur la branche publiée. */
const REF_DEPS = read('departements.json');
const DEPS_IDF = REF_DEPS.departements.filter(d => d.region === '11').map(d => d.code);
const parDep = (champ, codes) => Object.fromEntries(REF_DEPS.departements.filter(d => !codes || codes.includes(d.code)).map(d => [d.code, d[champ]]));
const DEP_NOMS = parDep('nom');
const DEP_SLUGS = parDep('slug');
/* « à Paris », « dans les Yvelines »… pour des H1 naturels. */
const DEP_PREP = parDep('prep');
const PUBLICATION = (() => {
  const p = JSON.parse(JSON.stringify(REF_DEPS.publication));
  const essai = process.env.TTA_ESSAI_DEPS;
  if (essai && process.env.CF_PAGES_BRANCH === 'main') throw new Error('TTA_ESSAI_DEPS est réservé aux builds d\'essai');
  for (const x of (essai || '').split(',').filter(Boolean)) {
    const [code, famille] = x.split(':');
    if (!p[famille]) throw new Error(`TTA_ESSAI_DEPS : famille « ${famille} » inconnue`);
    p[famille].push(code);
  }
  for (const f of Object.keys(p)) {
    for (const c of p[f]) if (!DEP_NOMS[c]) throw new Error(`departements.json : ${f} publie le département « ${c} », absent de la liste`);
    if (new Set(p[f]).size !== p[f].length) throw new Error(`departements.json : doublon dans la publication de ${f}`);
    /* Famille « delais » : jamais l'Île-de-France, qui a son Observatoire et les chiffres de la DRIHL. */
    if (f === 'delais') { const idf = p[f].filter(c => DEPS_IDF.includes(c)); if (idf.length) throw new Error(`departements.json : delais publie ${idf.join(', ')}, département francilien.`); continue; }
    const manque = DEPS_IDF.filter(c => !p[f].includes(c));
    if (manque.length) throw new Error(`departements.json : ${f} ne publie plus ${manque.join(', ')}. Une page francilienne ne se retire pas par cette liste.`);
  }
  return p;
})();
/* Un département ouvert hors d'Île-de-France sans gabarit ni donnée doit arrêter le build, jamais sortir une page vide. */
const horsIdf = (famille) => PUBLICATION[famille].filter(c => !DEPS_IDF.includes(c));
for (const f of ['autonomie', 'chiffres']) if (horsIdf(f).length) throw new Error(`departements.json : ${f} n'a pas encore de page hors Île-de-France (${horsIdf(f).join(', ')})`);
/** Jeu hors Île-de-France d'une famille ouverte, sinon null. Une donnée absente arrête le build. */
function jeuFrance(famille, fichier) {
  const deps = horsIdf(famille);
  if (!deps.length) return null;
  const jeu = readOpen(`france/${fichier}`);
  if (!jeu) throw new Error(`${famille} : ${deps.join(', ')} ouverts sans data/open/france/${fichier}.json. Lancer l'import avec --zone=france.`);
  for (const d of deps) if (!jeu.records.some(r => r.dep === d)) throw new Error(`${famille} : aucun enregistrement pour ${d} dans data/open/france/${fichier}.json`);
  return jeu;
}
const CROUS_FRANCE = jeuFrance('crous', 'crous-residences');
const FJT_FRANCE = jeuFrance('fjt', 'fjt');
/* Hors Île-de-France, un foyer n'est publié que s'il a été vérifié sur le site de son gestionnaire
 * (data/foyers-verifies.json) : une fiche « ouverte » dans FINESS ne prouve pas qu'on peut y loger.
 * Une fiche du département sans vérification arrête le build ; une fiche écartée porte son motif. */
const FOYERS_ECARTES = [];
let FOYERS_VERIFIES_LE = '';
if (FJT_FRANCE) {
  const { _meta: mV, foyers: V } = read('foyers-verifies.json');
  FOYERS_VERIFIES_LE = mV.moisFr;
  FJT_FRANCE.records = FJT_FRANCE.records.filter(r => horsIdf('fjt').includes(r.dep)).map(r => {
    const v = V[r.finess];
    if (!v) throw new Error(`foyers-verifies.json : ${r.nom} (${r.finess}, ${r.dep}) n'a pas été vérifié. Une page ne sort pas avec un foyer sans preuve.`);
    if (v.ecarte) { FOYERS_ECARTES.push(r.finess); return null; }
    if (!v.nom || !v.gestionnaire || !/^https?:\/\//.test(v.page || '')) throw new Error(`foyers-verifies.json : ${r.finess} sans nom, gestionnaire ou page`);
    return { ...r, nom: v.nom, adresse: v.adresse || r.adresse, cp: v.cp || r.cp, commune: v.commune || r.commune, tel: v.tel !== undefined ? v.tel : r.tel, gestionnaire: v.gestionnaire, page: v.page, reserve: v.public || null };
  }).filter(Boolean);
}
if (!FOYERS_VERIFIES_LE) throw new Error('foyers-verifies.json : _meta.moisFr absent, la date de vérification serait fausse');
const FICHES_DEP = read('departements-fiches.json');
/** Faits locaux d'un département : chacun porte la page officielle où il a été lu. */
function liensFiche(faits) {
  return `<ul>${faits.map(x => {
    if (!x.fait || !/^https:\/\//.test(x.page || '')) throw new Error(`departements-fiches.json : fait sans page officielle (${String(x.fait).slice(0, 50)})`);
    return `<li>${telLien(x.fait)} <a href="${esc(x.page)}" rel="noopener" target="_blank">${esc(new URL(x.page).hostname.replace(/^www\./, ''))}</a></li>`;
  }).join('')}</ul>`;
}
/* Tables servies au navigateur : l'Île-de-France seule, que lisent l'Observatoire, la fenêtre d'aide et les outils. */
const DEP_SLUGS_IDF = parDep('slug', DEPS_IDF);
const DEP_PREP_IDF = parDep('prep', DEPS_IDF);
const fmt = (n, dec = 0) => (n == null ? 'n.d.' : n.toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
/* Compteur animable : la valeur finale reste DANS le HTML (SEO, lecteurs
 * d'écran, no-JS) ; le JS de layout ne la rejoue que visuellement.
 * Sous 10, un count-up serait ridicule : nombre nu.
 * Défini ici (et non plus bas) : la page d'accueil s'en sert. */
const compteur = (n) => n >= 10
  ? `<span class="compte" data-compte="${n}">${fmt(n)}</span>`
  : fmt(n);
/* Toutes les dates affichées sont des dates CIVILES de Paris, quel que soit le
 * fuseau de la machine qui construit : Cloudflare Pages construit en UTC, et
 * un horodatage à 23:03Z du 18 juillet est le 19 à Paris (mesuré le
 * 10/09/2026 : la prod servait « extraction du 18 juillet », le poste le 19,
 * et llms.txt une date de mise à jour de la veille). Invariant : deux builds
 * sous TZ=UTC et TZ=Europe/Paris rendent un dist identique octet pour octet. */
const FUSEAU = 'Europe/Paris';
// « 1er janvier » et non « 1 janvier » (vu à la lecture des captures, 24/11/2026).
const dateFrOf = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSEAU }).replace(/^1 /, '1er ');
const dateEnOf = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSEAU });
/* AAAA-MM-JJ dans le même fuseau que dateFrOf (heure de Paris) : le JSON-LD et
 * le texte visible doivent annoncer la même date d'extraction. */
const isoFrOf = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: FUSEAU });
/* Époques de construction de l'encadrement, dans l'ordre canonique du dataset
 * (« Apres 1990 » sans accent : clé de données, pas un libellé d'affichage). */
const EPOQUES = ['Avant 1946', '1946-1970', '1971-1990', 'Apres 1990'];

/* Index de la recherche client-side : alimenté par chaque constructeur de
 * page, écrit dans dist/search-index.json. */
const SEARCH_INDEX = [];
const pushIndex = (t, u, d, c) => SEARCH_INDEX.push({ t, u, d, c });
/* Catégories « données » de l'index (vs pages éditoriales). */
const DATA_SEARCH_CATS = ['Résidence CROUS', 'FJT', 'Résidence autonomie', 'Commune'];

/* Liens sortants issus de l'open data : seuls les schémas sûrs passent. */
const safeUrl = (u) => (/^(https?:|mailto:)/i.test(String(u || '')) ? u : '#');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Première phrase d'un texte, ponctuée une seule fois : couper sur « . » puis
// ajouter un point donnait « .. » quand le texte n'avait qu'une phrase (vu le
// 24/11/2026 sur 33 cartes) et « ?. » après une question.
// Titre court d'une pastille : la partie avant les deux-points (une pastille
// sur deux lignes à 360 px, CMP-09, 24/11/2026).
const h1Guide = (t) => `<h1${t.length > 60 ? ' class="titre-long"' : ''}>${esc(t)}</h1>`;
const titreCourt = (s) => String(s).replace(/\s*:\s.*$/, '');
const premierePhrase = (s) => { const p = String(s).split('. ')[0].replace(/[.\s]+$/, ''); return /[?!…]$/.test(p) ? p : p + '.'; };
/* Partenaires (data/partenaires.json, décision de Mickaël du 26/11/2026 : liens
 * rémunérés acceptés, affichés comme tels). Un lien [libellé](partenaire:id)
 * d'un guide passe par /go/<id>/, une redirection 302 servie par Cloudflare
 * (dist/_redirects) : chaque clic est compté dans les journaux de la zone, sans
 * cookie ni script tiers sur nos pages, et la destination (adresse propre, puis
 * lien d'affilié) change en un seul endroit.
 *
 * Cadre légal lu sur Légifrance le 26/11/2026 (code des assurances, L511-1 et
 * R511-3) : signaler un assureur ou un garant payant, même contre commission,
 * est permis sans immatriculation (« indicateur ») ; CLASSER des offres en
 * comparant leurs prix, d'où le lecteur peut souscrire, est de la distribution
 * d'assurance. D'où trois gardes plus bas : jamais de lien partenaire dans un
 * tableau (les tableaux de guides sont comparatifs), jamais sur les pages
 * d'urgence et de recours (ligne rouge de l'étude de monétisation), jamais
 * hors des sections et de l'encadré « L'essentiel ».
 *
 * La mention « lien rémunéré » et rel=sponsored ne s'affichent que pour un
 * partenaire dont remunere vaut true : écrire « rémunéré » avant que le
 * programme soit validé serait faux.
 *
 * Seul un partenaire SIGNÉ est déclaré, donc nommé (décision de Mickaël du
 * 14/12/2026) : signeLe est obligatoire, et la garde de sortie refuse tout
 * fichier servi qui nomme un service encore pressenti.
 *
 * Une adresse suivie PAR EMPLACEMENT (champ adresses, 15/12/2026) : un service
 * cité dans trois guides a trois adresses /go/<id>/, donc un compte de clics par
 * guide et, au besoin, une page d'arrivée différente. Sans adresses, l'unique
 * adresse porte l'id du service et sa destination. */
const PARTENAIRES_PAR_ID = new Map();
const ADRESSES = new Map();
for (const p of PARTENAIRES.partenaires) {
  if (!/^[a-z0-9-]+$/.test(p.id)) throw new Error(`partenaires.json : identifiant invalide « ${p.id} »`);
  if (PARTENAIRES_PAR_ID.has(p.id)) throw new Error(`partenaires.json : identifiant en double « ${p.id} »`);
  if (!p.nom || !p.categorie) throw new Error(`partenaires.json : nom ou catégorie manquant pour « ${p.id} »`);
  if (!/^https:\/\/[^\s"<>]+$/.test(p.site || '')) throw new Error(`partenaires.json : site doit être une adresse https pour « ${p.id} »`);
  if (p.adresses && p.destination) throw new Error(`partenaires.json : adresses ou destination, pas les deux, pour « ${p.id} »`);
  const adresses = p.adresses || [{ id: p.id, destination: p.destination }];
  if (!adresses.length) throw new Error(`partenaires.json : aucune adresse pour « ${p.id} »`);
  for (const a of adresses) {
    if (!/^[a-z0-9-]+$/.test(a.id || '') || (a.id !== p.id && !a.id.startsWith(p.id + '-'))) throw new Error(`partenaires.json : l'adresse « ${a.id} » doit commencer par « ${p.id}- »`);
    if (ADRESSES.has(a.id)) throw new Error(`partenaires.json : adresse en double « ${a.id} »`);
    if (!/^https:\/\/[^\s"<>]+$/.test(a.destination || '')) throw new Error(`partenaires.json : destination doit être une adresse https pour « ${a.id} »`);
    ADRESSES.set(a.id, { p, destination: a.destination });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.signeLe || '')) throw new Error(`partenaires.json : signeLe (AAAA-MM-JJ) manquant pour « ${p.id} », un service non signé ne se déclare pas`);
  if (typeof p.remunere !== 'boolean') throw new Error(`partenaires.json : remunere doit valoir true ou false pour « ${p.id} »`);
  if (p.remunere && !/^\d{4}-\d{2}-\d{2}$/.test(p.remunereDepuis || '')) throw new Error(`partenaires.json : un partenaire rémunéré exige remunereDepuis (AAAA-MM-JJ) pour « ${p.id} »`);
  if (!p.remunere && p.remunereDepuis) throw new Error(`partenaires.json : remunereDepuis sans remunere pour « ${p.id} »`);
  if (p.montreNoms !== undefined && typeof p.montreNoms !== 'boolean') throw new Error(`partenaires.json : montreNoms doit valoir true ou false pour « ${p.id} »`);
  if (p.code && (!/^[A-Z0-9]{4,20}$/.test(p.code.valeur || '') || !p.code.fr || !p.code.en)) throw new Error(`partenaires.json : code exige valeur (capitales et chiffres), fr et en pour « ${p.id} »`);
  if (p.code && /[€%]/.test(p.code.fr + p.code.en)) throw new Error(`partenaires.json : ni prix ni pourcentage dans le code de « ${p.id} »`);
  PARTENAIRES_PAR_ID.set(p.id, p);
}
const RE_PARTENAIRE = /\[([^\]]+)\]\(partenaire:([a-z0-9-]+)\)/g;
function lienPartenaire(label, id, en) {
  const { p } = ADRESSES.get(id) || {};
  if (!p) throw new Error(`lien partenaire inconnu « ${id} » : le déclarer dans data/partenaires.json`);
  if (!p.remunere) return `<a href="/go/${id}/" rel="nofollow noopener" target="_blank">${label}</a>`;
  return `<a href="/go/${id}/" rel="sponsored nofollow noopener" target="_blank">${label}</a> <span class="lien-remunere">(${en ? 'paid link' : 'lien rémunéré'})</span>`;
}
/* Liens [label](url) dans les contenus de guides, transformés APRÈS échappement.
 * Autorisés : chemins internes (/…), https:// et partenaire:id, tout le reste reste du texte. */
const telDansTexte = (h) => h.replace(/<a\b[^>]*>.*?<\/a>|<[^>]+>|(?<!\d)(?:0[1-9](?:[ .]\d{2}){4}|0 8\d{2}(?: \d{2}){3})(?!\d)/g, (m) => (m[0] === '<' ? m : `<a href="tel:+33${m.replace(/\D/g, '').slice(1)}">${m}</a>`));
const inline = (s, en = false) => telDansTexte(esc(s)
  .replace(RE_PARTENAIRE, (m, label, id) => lienPartenaire(label, id, en))
  .replace(/\[([^\]]+)\]\((\/[^\s)]*|https:\/\/[^\s)]+)\)/g,
    (m, label, url) => (url.startsWith('/')
      ? `<a href="${url}">${label}</a>`
      : `<a href="${url}" rel="noopener" target="_blank">${label}</a>`)));
const inlineEn = (s) => inline(s, true);

/* Un encadré cite un service (adresse, bouton) ou deux (champ services, 16/12/2026). */
const servicesEncadre = (e) => e.services || [{ adresse: e.adresse, bouton: e.bouton }];
/* Partenaires rémunérés cités par un objet (guide entier) : alimente la
 * mention en tête de page. */
const adressesDe = (g) => [...JSON.stringify(g).matchAll(RE_PARTENAIRE)].map(m => m[2])
  .concat((g.sections || []).filter(s => s.encadre).flatMap(s => servicesEncadre(s.encadre).map(x => x.adresse)));
const partenairesDe = (g) => adressesDe(g).map(id => (ADRESSES.get(id) || {}).p).filter(Boolean);

/* Encadré d'un service privé (champ encadre d'une section, 15/12/2026) : les
 * vérifications à faire avant de payer, puis un bouton par service. Rendu en fin de section.
 * Absent de llms-full.txt et de l'assistant, qui ne lisent que le texte du guide. */
function encadrePartenaire(e, en) {
  const rendre = en ? inlineEn : inline;
  const services = servicesEncadre(e).map(s => ({ ...s, p: ADRESSES.get(s.adresse).p }));
  const deux = services.length > 1;
  const remunere = services.some(s => s.p.remunere);
  const etiquette = en
    ? (deux ? 'Private services' : 'Private service') + (remunere ? (deux ? ', paid links' : ', paid link') : '')
    : (deux ? 'Services privés' : 'Service privé') + (remunere ? (deux ? ', liens rémunérés' : ', lien rémunéré') : '');
  return `<aside class="encadre-prive" aria-label="${etiquette}">
<p class="ep-etiquette">${etiquette}</p>
<h3>${esc(e.titre)}</h3>
<ul>${e.verifications.map(v => `<li>${rendre(v)}</li>`).join('')}</ul>
<p>${rendre(e.texte)}</p>
${services.map(({ adresse, bouton, p }) => `<p class="ep-action"><a class="btn" href="/go/${adresse}/" rel="${p.remunere ? 'sponsored ' : ''}nofollow noopener" target="_blank" aria-describedby="ep-note-${p.id}">${esc(bouton)}</a> <span class="ep-note" id="ep-note-${p.id}">${en ? `At ${esc(p.nom)}, ${p.remunere ? 'paid link, ' : ''}opens in a new tab` : `Chez ${esc(p.nom)}, ${p.remunere ? 'lien rémunéré, ' : ''}nouvel onglet`}</span>${p.code ? ` <span class="ep-code">${en ? 'Promo code' : 'Code promo'} <strong>${esc(p.code.valeur)}</strong>, ${esc(en ? p.code.en : p.code.fr)}</span>` : ''}</p>`).join('\n')}
</aside>`;
}
const remuneresDe = (g) => [...new Set(partenairesDe(g).filter(p => p.remunere).map(p => p.nom))];
function mentionRemuneration(g, en) {
  const noms = remuneresDe(g);
  if (!noms.length) return '';
  const un = adressesDe(g).length === 1;
  const liste = noms.length === 1 ? noms[0] : noms.slice(0, -1).join(', ') + (en ? ' or ' : ' ou ') + noms[noms.length - 1];
  const montrent = [...new Set(partenairesDe(g).filter(p => p.montreNoms).map(p => p.nom))];
  const suivi = montrent.map(n => (en ? ` ${esc(n)} shows us the names of people who apply through our link and the progress of their application, so that we can invoice it.` : ` ${esc(n)} nous montre le nom des personnes qui déposent un dossier par notre lien et l'avancement de ce dossier, pour établir notre facture.`)).join('');
  return en
    ? `<p class="mention-remuneration" role="note"><strong>This page contains ${un ? 'a paid link' : 'paid links'}.</strong> If you sign up with ${esc(liste)} through ${un ? 'this link' : 'a link marked as a paid link'}, the site receives a commission from that company.${suivi} The commission changes neither our explanations nor the order in which we present the options. <a href="/financement/" lang="fr" hreflang="fr">How this site is funded (in French)</a>.</p>`
    : `<p class="mention-remuneration" role="note"><strong>Cette page contient ${un ? 'un lien rémunéré' : 'des liens rémunérés'}.</strong> Si vous souscrivez chez ${esc(liste)} par ${un ? 'ce lien' : 'un lien marqué «&nbsp;lien rémunéré&nbsp;»'}, le site perçoit une commission versée par ce service.${suivi} La commission ne change ni nos explications ni l'ordre dans lequel nous présentons les solutions. <a href="/financement/">Comment ce site se finance</a>.</p>`;
}

/* Gardes des liens partenaires (fail-closed). */
const PAGES_SANS_PARTENAIRE = ['siao-115-hebergement-urgence', 'recours-dalo', 'fonds-solidarite-logement', 'demande-logement-social'];
for (const [g, langue] of GUIDES.map(x => [x, 'fr']).concat(EN.guides.map(x => [x, 'en']))) {
  const tout = JSON.stringify(g);
  const encadres = (g.sections || []).filter(s => s.encadre).map(s => s.encadre);
  if (!tout.includes('partenaire:') && !encadres.length) continue;
  const slugFr = langue === 'fr' ? g.slug : g.frSlug;
  if (PAGES_SANS_PARTENAIRE.includes(slugFr)) throw new Error(`guide ${g.slug} : aucun lien partenaire sur une page d'urgence ou de recours (ligne rouge, PAGES_SANS_PARTENAIRE)`);
  for (const champ of ['title', 'metaDescription', 'h1', 'intro', 'faq', 'sourcesOfficielles']) {
    if (JSON.stringify(g[champ] || '').includes('partenaire:')) throw new Error(`guide ${g.slug} : lien partenaire interdit dans le champ ${champ} (rendu sans liens)`);
  }
  for (const s of g.sections || []) {
    if (s.table && JSON.stringify(s.table).includes('partenaire:')) throw new Error(`guide ${g.slug} : lien partenaire interdit dans un tableau (un tableau de guide est comparatif, voir L511-1 du code des assurances)`);
  }
  for (const id of adressesDe(g)) if (!ADRESSES.has(id)) throw new Error(`guide ${g.slug} : partenaire inconnu « ${id} »`);
  /* Un seul encadré par page, sans superlatif ni prix : signaler un service est
   * permis, le recommander ou comparer son prix ne l'est pas (L511-1). */
  if (encadres.length > 1) throw new Error(`guide ${g.slug} : un seul encadré de service privé par page`);
  for (const e of encadres) {
    for (const champ of ['titre', 'texte']) if (typeof e[champ] !== 'string' || !e[champ]) throw new Error(`guide ${g.slug} : encadré sans ${champ}`);
    if (e.services && (e.adresse || e.bouton)) throw new Error(`guide ${g.slug} : encadré avec services, ou adresse et bouton, pas les deux`);
    if (e.services && (!Array.isArray(e.services) || e.services.length !== 2)) throw new Error(`guide ${g.slug} : le champ services d'un encadré porte deux services`);
    for (const s of servicesEncadre(e)) if (typeof s.bouton !== 'string' || !s.bouton) throw new Error(`guide ${g.slug} : encadré sans bouton`);
    /* Ordre alphabétique promis au lecteur par /financement/ : tenu ici, pas par la rédaction. */
    const noms = servicesEncadre(e).map(s => ADRESSES.get(s.adresse).p.nom);
    if (noms.length === 2 && noms[0].localeCompare(noms[1], 'fr') >= 0) throw new Error(`guide ${g.slug} : encadré à citer par ordre alphabétique, deux services différents (${noms.join(', ')})`);
    /* Dans la prose aussi : l'ordre des noms, et aucun service oublié ou ajouté. */
    const places = noms.map(n => e.texte.indexOf(n));
    if (places.some(x => x < 0) || (noms.length === 2 && places[0] > places[1])) throw new Error(`guide ${g.slug} : le texte de l'encadré doit nommer ses services, par ordre alphabétique`);
    const autre = PARTENAIRES.partenaires.find(p => !noms.includes(p.nom) && JSON.stringify(e).includes(p.nom));
    if (autre) throw new Error(`guide ${g.slug} : encadré qui nomme ${autre.nom} sans son bouton`);
    if (!Array.isArray(e.verifications) || !e.verifications.length) throw new Error(`guide ${g.slug} : encadré sans vérifications`);
    const texte = JSON.stringify(e);
    if (texte.includes('partenaire:')) throw new Error(`guide ${g.slug} : les seuls liens de service privé d'un encadré sont ses boutons`);
    const interdit = texte.match(/meilleur|moins cher|n° ?1|recommand|idéal|\bbest\b|cheap|recommend|[€%]/i);
    if (interdit) throw new Error(`guide ${g.slug} : « ${interdit[0]} » dans un encadré de service privé (ni superlatif, ni recommandation, ni prix)`);
  }
}

/* Illustrations Gemini des pages piliers (site/static/illu-*.webp, recadrées
 * du watermark). Rendu vide si le fichier manque : le build n'en dépend pas. */
function illu(name, alt, h = 952, chargement = 'eager') {
  if (!fs.existsSync(path.join(ROOT, 'static', `${name}.webp`))) return '';
  // Variante de 640 px quand elle existe : affichée sur 340 px en bureau, la seule
  // 1024 px portait trois fois trop de pixels (IMG-07, 24/11/2026). Variantes faites
  // par le skill compresser-images-webp, qualité 82.
  const petite = fs.existsSync(path.join(ROOT, 'static', `${name}-640.webp`))
    ? ` srcset="/${name}-640.webp 640w, /${name}.webp 1024w" sizes="(max-width:767px) 100vw, 340px"` : '';
  return `<img class="page-illu" src="/${name}.webp"${petite} alt="${esc(alt)}" width="1024" height="${h}" loading="${chargement}">`;
}
const ILLUS = {
  etudiant: illu('illu-etudiant', 'Illustration : une étudiante avec ses cartons devant une résidence étudiante parisienne', 732),
  'logement-social': illu('illu-logement-social', 'Illustration : une famille reçoit les clés de son logement'),
  mobilite: illu('illu-mobilite', 'Illustration : un professionnel en mobilité arrive à Paris avec sa valise'),
};

/* ------------------------ Direction artistique ----------------------- */
/* Palette : bleu confiance (institutionnel) + terracotta (chaleur, CTA)
 * + vert sauge. Un thème couleur par parcours pour le repérage visuel.
 * Toutes les images sont des SVG inline générés ici : zéro requête réseau,
 * zéro asset binaire, couleurs pilotées par la palette. */

const PAL = {
  bleu: '#1f4e79', bleu2: '#2e74b5', bleuClair: '#9fc1e0',
  ciel: '#cfe3f4', cielClair: '#e8f1f9',
  creme: '#faf7f2', blanc: '#ffffff', encre: '#1c2733',
  accent: '#e07a5f', accentFonce: '#c2563c', sauge: '#3d8b6e', saugeClair: '#e9f4ef',
};

/* Thème par parcours : c = couleur pleine, txt = variante texte (contraste AA
 * sur fond clair), bg = fond pâle, soft = ombre teintée (rgba précalculée :
 * changer une couleur de thème ⇒ régénérer sa rgba soft). */
const THEMES = {
  'etudiant':        { c: PAL.bleu2,       txt: '#2a6ca8',   bg: PAL.cielClair, soft: 'rgba(46,116,181,.30)' },
  'logement-social': { c: PAL.sauge,       txt: '#2e7050',   bg: PAL.saugeClair, soft: 'rgba(61,139,110,.28)' },
  'mobilite':        { c: PAL.accentFonce, txt: '#a8492f',   bg: '#fbeee9',     soft: 'rgba(194,86,60,.28)' },
};
const themeOf = (slug) => THEMES[slug] || { c: PAL.bleu, txt: '#2a6ca8', bg: PAL.cielClair, soft: 'rgba(31,78,121,.30)' };
const themeStyle = (t) => `--t:${t.c};--ttx:${t.txt};--tbg:${t.bg};--ts:${t.soft}`;

/* Pictogrammes 48×48, flat, deux tons (couleur du thème + accent). */
function icon(name, c) {
  const A = PAL.accent;
  const shapes = {
    etudiant: `<polygon points="24,9 42,17 24,25 6,17" fill="${c}"/><path d="M14 21v8c0 2.8 4.5 5 10 5s10-2.2 10-5v-8l-10 4.4z" fill="${c}" opacity=".55"/><line x1="40" y1="18" x2="40" y2="30" stroke="${A}" stroke-width="2.5" stroke-linecap="round"/><circle cx="40" cy="33" r="2.6" fill="${A}"/>`,
    'logement-social': `<rect x="11" y="18" width="26" height="22" rx="2" fill="${c}"/><polygon points="24,6 40,19 8,19" fill="${c}" opacity=".7"/>${[0, 1].map(r => [0, 1, 2].map(col => `<rect x="${15.5 + col * 6.5}" y="${23 + r * 7.5}" width="4" height="4.5" rx="1" fill="#fff"/>`).join('')).join('')}<path d="M24 45.5c-4.5-3-7.5-5.4-7.5-8.2 0-2 1.6-3.4 3.6-3.4 1.6 0 2.9.8 3.9 2.2 1-1.4 2.3-2.2 3.9-2.2 2 0 3.6 1.4 3.6 3.4 0 2.8-3 5.2-7.5 8.2z" fill="${A}"/>`,
    mobilite: `<rect x="9" y="17" width="30" height="22" rx="3.5" fill="${c}"/><path d="M19 17v-3.5a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3V17h-3v-3h-4v3z" fill="${c}" opacity=".7"/><line x1="19" y1="20" x2="19" y2="36" stroke="#fff" stroke-width="2" opacity=".5"/><line x1="29" y1="20" x2="29" y2="36" stroke="#fff" stroke-width="2" opacity=".5"/><line x1="2" y1="23" x2="6" y2="23" stroke="${A}" stroke-width="2.5" stroke-linecap="round"/><line x1="0" y1="29" x2="6" y2="29" stroke="${A}" stroke-width="2.5" stroke-linecap="round" opacity=".7"/><line x1="3" y1="35" x2="6" y2="35" stroke="${A}" stroke-width="2.5" stroke-linecap="round" opacity=".45"/>`,
    visale: `<path d="M24 5l15 5v11c0 9.5-6.4 17.3-15 21-8.6-3.7-15-11.5-15-21V10z" fill="${c}"/><path d="M16.5 24.5l5 5 10-10.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    'demande-logement-social': `<rect x="12" y="6" width="22" height="32" rx="2.5" fill="${c}"/>${[14, 19.5, 25].map(y => `<line x1="17" y1="${y}" x2="29" y2="${y}" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".75"/>`).join('')}<path d="M28 41.5l3-9 7.5 2.5-3 9-4.6 1.5z" fill="${A}"/>`,
    'bail-mobilite': `<rect x="8" y="10" width="32" height="30" rx="3" fill="${c}"/><rect x="8" y="10" width="32" height="8" rx="3" fill="${c}" style="filter:brightness(.78)"/><line x1="17" y1="6" x2="17" y2="13" stroke="${c}" stroke-width="3" stroke-linecap="round"/><line x1="31" y1="6" x2="31" y2="13" stroke="${c}" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="29" r="4.5" fill="none" stroke="${A}" stroke-width="2.5"/><line x1="24" y1="29" x2="33" y2="29" stroke="${A}" stroke-width="2.5" stroke-linecap="round"/><line x1="30" y1="29" x2="30" y2="33" stroke="${A}" stroke-width="2.5" stroke-linecap="round"/>`,
    'garant-location': `<circle cx="17" cy="16" r="6.5" fill="${c}"/><path d="M5 40c0-7.5 5.4-12 12-12s12 4.5 12 12z" fill="${c}"/><circle cx="34" cy="18" r="5" fill="${A}"/><path d="M25 40c.6-6.5 4.4-10 9-10 4.7 0 8.5 3.5 9 10z" fill="${A}"/>`,
    'garant-payant': `<circle cx="17" cy="16" r="6.5" fill="${c}"/><path d="M5 40c0-7.5 5.4-12 12-12s12 4.5 12 12z" fill="${c}"/><circle cx="35" cy="26" r="9.5" fill="${A}"/><text x="35" y="31" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">€</text>`,
    'aide-logement-etudiant': `${[34, 29, 24].map((y, i) => `<ellipse cx="18" cy="${y}" rx="11" ry="4.5" fill="${c}" opacity="${1 - i * 0.22}"/>`).join('')}<circle cx="35" cy="15" r="9.5" fill="${A}"/><text x="35" y="20" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" font-family="system-ui,Arial">€</text>`,
    'logement-intermediaire': `<rect x="5" y="24" width="11" height="17" rx="1.5" fill="${c}" opacity=".5"/><rect x="32" y="24" width="11" height="17" rx="1.5" fill="${c}" opacity=".5"/><rect x="18" y="13" width="12" height="28" rx="1.5" fill="${A}"/>${[17, 23, 29].map(y => `<rect x="21.5" y="${y}" width="5" height="3.5" rx="1" fill="#fff" opacity=".85"/>`).join('')}`,
    annuaire: `<circle cx="24" cy="24" r="18" fill="${c}"/><circle cx="24" cy="24" r="13" fill="#fff"/><polygon points="24,13.5 27.5,24 24,34.5 20.5,24" fill="${A}"/><circle cx="24" cy="24" r="2.4" fill="${c}"/>`,
    dossierfacile: `<path d="M6 13a3 3 0 0 1 3-3h9l4 4h13a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" fill="${c}"/><circle cx="33" cy="31" r="8" fill="${A}"/><path d="M29.5 31l2.5 2.5 5-5.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    'recours-dalo': `<rect x="22.8" y="8" width="2.4" height="28" rx="1.2" fill="${c}"/><rect x="8" y="12" width="32" height="2.6" rx="1.3" fill="${c}"/><path d="M8 24a6 6 0 0 0 12 0l-6-10zM8.8 23h10.4" fill="${c}" opacity=".75"/><path d="M28 24a6 6 0 0 0 12 0l-6-10z" fill="${A}" opacity=".9"/><rect x="16" y="36" width="16" height="3.5" rx="1.75" fill="${c}"/><circle cx="24" cy="11" r="3" fill="${A}"/>`,
    'aide-mobili-jeune': `<polygon points="19,8 34,20 4,20" fill="${c}" opacity=".75"/><rect x="7" y="20" width="24" height="19" rx="2" fill="${c}"/><rect x="15" y="28" width="8" height="11" rx="1.5" fill="#fff" opacity=".85"/><circle cx="37" cy="32" r="9.5" fill="${A}"/><text x="37" y="37" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" font-family="system-ui,Arial">€</text>`,
    'avance-loca-pass': `<rect x="6" y="14" width="30" height="22" rx="4" fill="${c}"/><path d="M6 20h30v5H6z" fill="#fff" opacity=".25"/><rect x="26" y="22" width="10" height="8" rx="2.5" fill="#fff" opacity=".85"/><circle cx="38" cy="18" r="8.5" fill="${A}"/><text x="38" y="22.5" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="system-ui,Arial">0%</text>`,
    'fonds-solidarite-logement': `<circle cx="24" cy="24" r="17" fill="${c}"/><circle cx="24" cy="24" r="8" fill="#fff"/>${[0, 45, 90, 135].map(a => `<rect x="22.6" y="4" width="2.8" height="7" rx="1.4" fill="#fff" opacity=".6" transform="rotate(${a} 24 24)"/><rect x="22.6" y="37" width="2.8" height="7" rx="1.4" fill="#fff" opacity=".6" transform="rotate(${a} 24 24)"/>`).join('')}<circle cx="24" cy="24" r="4" fill="${A}"/>`,
    'foyer-jeune-travailleur': `<rect x="12" y="8" width="26" height="31" rx="2" fill="${c}"/>${[13, 20, 27].map(y => [17, 25.5].map(x => `<rect x="${x}" y="${y}" width="5" height="4.5" rx="1" fill="#fff" opacity=".8"/>`).join('')).join('')}<circle cx="11" cy="27" r="4.5" fill="${A}"/><path d="M3.5 41c.5-5.5 3.6-8.5 7.5-8.5s7 3 7.5 8.5z" fill="${A}"/>`,
    'encadrement-des-loyers-paris': `<path d="M8 10a3 3 0 0 1 3-3h12l17 17a3 3 0 0 1 0 4.2L29.2 39a3 3 0 0 1-4.2 0L8 22z" fill="${c}"/><circle cx="16" cy="15" r="3" fill="#fff"/><text x="27" y="29" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" font-family="system-ui,Arial">€</text><line x1="40" y1="8" x2="40" y2="20" stroke="${A}" stroke-width="2.5" stroke-linecap="round"/><path d="M36 16l4 5 4-5" fill="none" stroke="${A}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    'siao-115-hebergement-urgence': `<path d="M24 6L43 23h-5v15a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V23H5z" fill="${c}"/><rect x="19.5" y="28" width="9" height="12" rx="1.5" fill="#fff" opacity=".85"/><circle cx="38" cy="34" r="9.5" fill="${A}"/><text x="38" y="38" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff" font-family="system-ui,Arial">115</text>`,
    solibail: `<path d="M24 6L43 23h-5v15a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V23H5z" fill="${c}"/><rect x="19.5" y="28" width="9" height="12" rx="1.5" fill="#fff" opacity=".85"/><circle cx="38" cy="34" r="9.5" fill="${A}"/><path d="M33.5 34l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    'residence-sociale': `<rect x="10" y="8" width="24" height="31" rx="2" fill="${c}"/>${[13, 20, 27].map(y => [15, 23.5].map(x => `<rect x="${x}" y="${y}" width="5" height="4.5" rx="1" fill="#fff" opacity=".8"/>`).join('')).join('')}<path d="M38 45.5c-4.5-3-7.5-5.4-7.5-8.2 0-2 1.6-3.4 3.6-3.4 1.6 0 2.9.8 3.9 2.2 1-1.4 2.3-2.2 3.9-2.2 2 0 3.6 1.4 3.6 3.4 0 2.8-3 5.2-7.5 8.2z" fill="${A}"/>`,
    /* BRS : la maison (le bâti, à vous) posée sur un socle distinct (le
     * terrain, à l'organisme) : la dissociation en une image. */
    'bail-reel-solidaire': `<path d="M24 5L42 21h-4v13H10V21H6z" fill="${c}"/><rect x="19" y="24" width="10" height="10" rx="1.5" fill="#fff" opacity=".85"/><rect x="6" y="38" width="36" height="6" rx="2" fill="${A}"/><rect x="13" y="35" width="22" height="2.5" rx="1.25" fill="${c}" opacity=".45"/>`,
    diagnostic: `<rect x="10" y="8" width="28" height="34" rx="3" fill="${c}"/><rect x="17" y="5" width="14" height="7" rx="2" fill="${c}" style="filter:brightness(.8)"/>${[17, 23].map(y => `<line x1="16" y1="${y}" x2="32" y2="${y}" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/>`).join('')}<circle cx="34" cy="33" r="9.5" fill="${A}"/><path d="M29.5 33l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    'logement-fonctionnaire': `<rect x="8" y="12" width="26" height="27" rx="2" fill="${c}"/><polygon points="8,12 34,12 31,5 11,5" fill="${c}" opacity=".7"/>${[17, 24].map(y => [13, 21].map(x => `<rect x="${x}" y="${y}" width="5" height="4.5" rx="1" fill="#fff" opacity=".8"/>`).join('')).join('')}<circle cx="38" cy="33" r="9.5" fill="${A}"/><text x="38" y="37.5" text-anchor="middle" font-size="10" font-weight="700" fill="#fff" font-family="system-ui,Arial">RF</text>`,
    /* Trois cartes prenaient l'icône d'un autre sujet (boussole de repli,
     * fiche de la demande) : vu à la lecture des captures du 24/11/2026. */
    // Plafonds : trois barres de revenus sous une ligne de plafond.
    'plafond-ressources-logement-social': `<rect x="8" y="26" width="8" height="14" rx="1.5" fill="${c}" opacity=".6"/><rect x="20" y="18" width="8" height="22" rx="1.5" fill="${c}"/><rect x="32" y="30" width="8" height="10" rx="1.5" fill="${c}" opacity=".6"/><rect x="5" y="12" width="38" height="3" rx="1.5" fill="${A}"/>`,
    // Aides de la Ville de Paris : une pièce devant un immeuble.
    'aides-logement-ville-de-paris': `<rect x="8" y="8" width="22" height="32" rx="2" fill="${c}"/>${[13, 20, 27].map(y => [12, 20].map(x => `<rect x="${x}" y="${y}" width="5" height="4.5" rx="1" fill="#fff" opacity=".8"/>`).join('')).join('')}<circle cx="33" cy="31" r="10" fill="${A}"/><path d="M36.5 26.5a5 5 0 1 0 0 9M28 29.5h7M28 32.5h7" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
    // Observatoire des délais : un cadran d'horloge.
    delais: `<circle cx="24" cy="24" r="17" fill="${c}"/><circle cx="24" cy="24" r="13" fill="#fff"/><path d="M24 15v9.5l6.5 4" fill="none" stroke="${A}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="24" r="2" fill="${c}"/>`,
  };
  return `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${shapes[name] || shapes.annuaire}</svg>`;
}

/* Skyline parisienne du hero : façades haussmanniennes stylisées,
 * tour Eiffel en silhouette, soleil terracotta. La porte terracotta
 * s'éclaire au survol du CTA principal (même langage que la marque).
 * Deux plans (ciel lointain / façades) pour la parallaxe au scroll ;
 * le drift des nuages vit sur le g interne, jamais sur le wrapper
 * (deux animations sur le même élément se neutraliseraient). */
function skyline() {
  let wi = 0;
  /* 1 fenêtre sur 3 reçoit un rect jumeau « allumé » (crème chaud), délai
   * calculé de bas en haut : la ville s'habite dans l'ordre, une fois,
   * puis reste allumée. Délais déterministes : build reproductible. */
  const win = (x0, y0, cols, rows, fill, w = 8, h = 11, gx = 16, gy = 19) => {
    let s = '';
    for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) {
      const base = `x="${x0 + col * gx}" y="${y0 + r * gy}" width="${w}" height="${h}" rx="1.5"`;
      s += `<rect ${base} fill="${fill}"/>`;
      if (wi % 3 === 0) {
        const del = (0.9 + (rows - 1 - r) * 0.18 + ((wi * 37) % 120) / 1000).toFixed(2);
        s += `<rect class="w-lit" style="animation-delay:${del}s" ${base} fill="#ffdfae"/>`;
      }
      wi++;
    }
    return s;
  };
  return `<svg viewBox="0 0 640 260" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" class="illo-skyline">
  <g class="plan-ciel">
  <circle class="soleil-halo" cx="566" cy="54" r="34" fill="${PAL.accent}" opacity=".22"/>
  <circle class="soleil" cx="566" cy="54" r="26" fill="${PAL.accent}"/>
  <g fill="#fff" opacity=".9"><ellipse cx="120" cy="44" rx="34" ry="11"/><ellipse cx="148" cy="38" rx="22" ry="9"/><ellipse cx="448" cy="70" rx="30" ry="10"/></g>
  </g>
  <g class="plan-facades">
  <g fill="${PAL.ciel}"><polygon points="92,28 98,28 122,238 68,238"/><rect x="70" y="118" width="50" height="7" rx="3"/><rect x="78" y="170" width="35" height="6" rx="3"/><rect x="91" y="14" width="8" height="18" rx="2"/></g>
  <g><rect x="150" y="104" width="92" height="134" fill="${PAL.bleu2}"/><polygon points="150,104 242,104 232,82 160,82" fill="${PAL.bleu}"/><rect x="168" y="70" width="7" height="16" fill="${PAL.bleu}"/>${win(162, 116, 5, 5, PAL.cielClair)}<rect class="porte" x="188" y="206" width="18" height="32" rx="2" fill="${PAL.accent}"/><ellipse class="porte-lueur" cx="197" cy="239" rx="18" ry="4" fill="${PAL.accent}"/></g>
  <g><rect x="256" y="64" width="106" height="174" fill="${PAL.bleuClair}"/><polygon points="256,64 362,64 350,40 268,40" fill="${PAL.bleu2}"/><rect x="282" y="28" width="7" height="16" fill="${PAL.bleu2}"/>${win(268, 76, 6, 7, PAL.blanc)}<rect x="296" y="210" width="20" height="28" rx="2" fill="${PAL.bleu}"/></g>
  <g><rect x="376" y="118" width="96" height="120" fill="#4a7fae"/><polygon points="376,118 472,118 462,96 386,96" fill="${PAL.bleu}"/>${win(388, 130, 5, 4, PAL.cielClair)}<rect x="408" y="206" width="18" height="32" rx="2" fill="${PAL.creme}"/></g>
  <g><rect x="486" y="92" width="88" height="146" fill="${PAL.bleu}"/><polygon points="486,92 574,92 564,70 496,70" fill="#163a5c"/><rect x="540" y="58" width="7" height="16" fill="#163a5c"/>${win(497, 104, 5, 5, PAL.ciel)}</g>
  <g><circle cx="606" cy="206" r="18" fill="${PAL.sauge}"/><rect x="603" y="216" width="6" height="22" rx="2" fill="#7a5c43"/></g>
  <g><circle cx="38" cy="212" r="14" fill="${PAL.sauge}"/><rect x="35.5" y="220" width="5" height="18" rx="2" fill="#7a5c43"/></g>
  <rect x="0" y="236" width="640" height="5" rx="2.5" fill="${PAL.ciel}"/>
  </g>
</svg>`;
}

/* Icône d'un guide = thème de son premier parcours ; picto dédié par slug. */
const guideTheme = (g) => themeOf(g.parcours && g.parcours[0]);

/* Icône du site. Source unique du dessin : ce SVG est écrit tel quel dans
 * dist/favicon.svg, et node site/generate-favicon.js le reproduit en pixels
 * pour favicon.ico et apple-touch-icon.png (à relancer si le dessin change).
 *
 * Trois fichiers, jamais de data URI : une data URI n'est pas une URL
 * crawlable, or Google exige une URL de favicon stable et crawlable pour
 * afficher l'icône en résultat de recherche, Safari ne gère pas les favicons
 * SVG, et beaucoup de surfaces (marque-pages, agrégateurs, robots) demandent
 * /favicon.ico en dur sans lire le <head>. */
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${PAL.bleu}"/><path d="M16 7l10 8h-3v9h-5.2v-6h-3.6v6H9v-9H6z" fill="#fff"/><path d="M19.5 18h2.5v6h-2.5z" fill="${PAL.accent}"/></svg>`;
const FAVICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">`;

/* Marque du header : tuile « verre » + maison blanche, porte terracotta
 * (même langage que le favicon). La porte s'éclaire au survol. */
const BRAND_MARK = `<svg class="brand-mark" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="8" fill="#fff" opacity=".13"/><rect x="1" y="1" width="30" height="30" rx="7" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/><path d="M16 6.5l10.5 8.4h-3.1v9.6h-5.5v-6.2h-3.8v6.2H8.6v-9.6H5.5z" fill="#fff"/><path d="M19.4 18.3h2.5v6.2h-2.5z" class="brand-door" fill="${PAL.accent}"/></svg>`;
/* Crédit du concepteur, en pied de page sur toutes les pages.
 *
 * rel="nofollow" : la politique anti-spam de Google range les liens de pied de
 * page largement distribués (le template d'une agence répété sur un parc de
 * sites clients) dans le link spam, SAUF s'ils sont qualifiés en nofollow ou
 * sponsored. MKZ contrôlant ce build, c'est bien un lien que nous plaçons
 * nous-mêmes : Google recommande alors nofollow (Lizzi Sassman, SEO office
 * hours, janvier 2023). Le risque porte sur le domaine DESTINATAIRE, qui
 * accumulerait N liens site-wide depuis N sites clients, pas sur ce site-ci.
 *
 * Ancre de marque (« MKZ », la dénomination sociale), jamais une ancre
 * commerciale : c'est l'ancre optimisée répétée qui construit le motif.
 * Pas de target="_blank" : rien ne l'exige, et le même onglet supprime la
 * question de l'avertissement d'ouverture.
 *
 * Ce raisonnement reste ICI, en commentaire de build : servi en commentaire
 * HTML, il pesait sur les 67 pages et exposait la stratégie dans le source. */
const CREDIT = '<p class="footer-credit">Site conçu et édité par <a href="https://mkz-consulting.fr" rel="nofollow">MKZ</a></p>';
const CREDIT_EN = '<p class="footer-credit">Website designed and published by <a href="https://mkz-consulting.fr" rel="nofollow">MKZ</a></p>';

/* ------------- Consentement cookies + Microsoft Clarity ----------------
 * Rien ne se charge avant un clic sur « Accepter » : plus strict que le
 * mode sans cookie de Microsoft, et sans zone grise CNIL (l'enregistrement
 * de session n'entre pas dans l'exemption de mesure d'audience). Bandeau
 * conforme : deux boutons identiques (refuser aussi simple qu'accepter),
 * non bloquant, retrait à tout moment par les boutons .js-cookies (pied de
 * page de chaque page + mentions légales), choix conservé 6 mois dans
 * localStorage puis question reposée.
 * Garde de production : hors trouve-ton-appart.fr (local, *.pages.dev), le
 * bandeau ne s'affiche pas tout seul et Clarity ne se charge jamais (zéro
 * session fantôme, zéro dépendance réseau dans check-rendu, build
 * déterministe). Le bouton « Gérer les cookies » ouvre quand même le
 * bandeau partout : c'est la porte de test locale, et check-rendu ne voit
 * donc jamais le bandeau ouvert.
 * Les trois outils portent data-clarity-mask="true" : le contenu masqué
 * est remplacé côté client et ne quitte pas le navigateur, la promesse du
 * diagnostic (« aucune réponse envoyée ») reste vraie.
 * API mesurée en prod le 06/08/2026 : consentv2 accuse réception
 * (ad_Storage denied / analytics_Storage granted, S majuscules), cookies
 * constatés _clck 365 j et _clsk 1 j, clarity('consent', false) les
 * efface immédiatement. */
/* Pré-rendu des navigations internes (Speculation Rules, Chromium) : au
 * survol d'un lien interne (eagerness moderate), le navigateur pré-rend la
 * page cible, navigation perçue instantanée sur ce site statique léger.
 * Script de type inconnu ailleurs : no-op. Contrepartie gérée : une page
 * pré-rendue EXÉCUTE son JS avant d'être affichée, d'où la garde
 * document.prerendering posée sur le bootstrap consentement (ne jamais
 * charger Clarity ni afficher le bandeau pour une page jamais montrée). */
/* /go/* exclu : ce sont les redirections vers les partenaires ; un prérendu au
 * survol compterait un clic qui n'a pas eu lieu et chargerait le site tiers.
 *
 * Barre initiale des motifs écrite en échappement JSON (28/12/2026) : Google
 * prenait "/*" et "/go/*" pour des liens et les visitait (404 et « bloquée par
 * robots.txt » dans la Search Console). Le navigateur lit la même règle. */
const SPECULATION = `<script type="speculationrules">${JSON.stringify({
  prerender: [{ where: { and: [{ href_matches: '/*' }, { not: { href_matches: '/go/*' } }] }, eagerness: 'moderate' }],
}).split('"/').join('"' + String.fromCharCode(92) + 'u002f')}</script>`;

/* Page « Qui fait ce site ? » (E-E-A-T) : PRÊTE MAIS NON PUBLIÉE, décision du
 * 07/08/2026. Tant que ce drapeau est à false, la page n'est ni générée, ni
 * liée (pied de page), ni au sitemap, ni dans llms.txt : invisible des
 * visiteurs et des moteurs. L'activer = le passer à true, rebuild, republier,
 * après validation du contenu par Mickaël (récit fondateur inclus). */
const A_PROPOS_ACTIF = false;

/* Fenêtre « Besoin d'aide ? », ouverte au public le 13/12/2026 sur décision de
 * Mickaël, SANS question à l'IA (drapeau suivant). Une branche de test
 * Cloudflare (CF_PAGES_BRANCH autre que main) et TTA_ASSISTANT=1 en local
 * construisent la version avec IA. ASSISTANT_PUBLIC à false retire tout.
 * La fenêtre (site/assistant/) ne se charge qu'au premier clic : le poids des
 * pages ne bouge que du bouton. Français seulement pour l'instant. */
const ASSISTANT_PUBLIC = true;
/* Deuxième drapeau, indépendant : la question libre envoyée à l'IA. Les
 * visiteurs y écriront leur santé ou des violences, donc elle ne s'ouvre
 * qu'après l'analyse d'impact (RGPD, article 35) et la limite de dépense. À
 * false, la fenêtre guidée reste entière, aucun bouton n'envoie de question,
 * la route refuse tout appel au modèle et les mentions légales ne parlent pas
 * d'envoi. TTA_ASSISTANT_IA=0 joue cette version sur un build d'essai. */
const ASSISTANT_IA_PUBLIC = false;
const ASSISTANT_ACTIF = ASSISTANT_PUBLIC || process.env.TTA_ASSISTANT === '1'
  || !!(process.env.CF_PAGES_BRANCH && process.env.CF_PAGES_BRANCH !== 'main');
const ASSISTANT_IA = ASSISTANT_ACTIF && process.env.TTA_ASSISTANT_IA !== '0' && (ASSISTANT_IA_PUBLIC || process.env.TTA_ASSISTANT === '1'
  || !!(process.env.CF_PAGES_BRANCH && process.env.CF_PAGES_BRANCH !== 'main'));
// Le bouton se range tant qu'il recouvrirait une action ou un champ de la page : à 360 px il cachait l'action principale
// de l'accueil, le champ de l'Observatoire et celui de la recherche dès le premier écran (vu sur les captures du 13/12/2026).
/* WebMCP (15/12/2026) : quatre outils en lecture seule pour l'agent IA du
 * navigateur (site/agents/). Ils réutilisent les règles et les données de la
 * fenêtre d'aide, donc ils s'éteignent avec elle. La ligne de chaque page ne
 * télécharge rien dans un navigateur sans WebMCP. Les jetons d'essai de Chrome
 * et d'Edge vivent dans data/webmcp.json. WEBMCP_PUBLIC à false retire tout. */
const AGENTS = require('./agents/construire.js');
const WEBMCP_PUBLIC = true;
const WEBMCP = WEBMCP_PUBLIC && ASSISTANT_ACTIF && !!ENCADREMENT;
const WEBMCP_ESSAI = WEBMCP ? AGENTS.balisesEssai(read('webmcp.json').jetons, SITE.baseUrl) : '';
const WEBMCP_JS = WEBMCP ? AGENTS.CHAMP_JS + `
<script type="module">if("modelContext"in document)import("/agents/webmcp.js").then(m=>m.demarrer()).catch(()=>{})</script>` : '';
const ASSISTANT_LANCEUR = ASSISTANT_ACTIF ? `
<button type="button" class="aide-lanceur" id="aide-lanceur" aria-haspopup="dialog" aria-expanded="false" hidden><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 11.5L12 4l8.5 7.5M6 9.5V20h12V9.5"/><path d="M10 12.6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9M12 17.6v.1"/></svg><span>Besoin d'aide&nbsp;?</span></button>
<script>(function(){var b=document.getElementById('aide-lanceur');b.hidden=false;b.addEventListener('click',function(){b.setAttribute('aria-busy','true');import('/assistant/fenetre.js').then(function(m){return m.ouvrir(b)}).catch(function(){location.href='/diagnostic/'}).then(function(){b.removeAttribute('aria-busy')})});var prevu=false;function place(){prevu=false;if(document.activeElement===b)return;var r=b.getBoundingClientRect(),cache=false,l=document.querySelectorAll('main .btn,main .rappel a,main button,main input,main select,main textarea');for(var i=0;i<l.length&&!cache;i++){var c=l[i].getBoundingClientRect();cache=c.width>0&&c.left<r.right&&c.right>r.left&&c.top<r.bottom+8&&c.bottom>r.top-8}b.classList.toggle('aide-range',cache)}function prevoir(){if(!prevu){prevu=true;setTimeout(place,90)}}addEventListener('scroll',prevoir,{passive:true});addEventListener('resize',prevoir);addEventListener('load',prevoir);b.addEventListener('blur',prevoir);new MutationObserver(prevoir).observe(document.querySelector('main'),{childList:true,subtree:true});prevoir()})()</script>` : '';

const CONSENT_BANNER = `
<div class="consent" id="consent" role="region" aria-label="Consentement aux cookies" hidden>
  <p class="consent-txt">Avec votre accord, nous mesurons l'usage du site avec Microsoft Clarity pour l'améliorer. Ce que vous saisissez dans nos outils reste masqué et n'est jamais transmis${ASSISTANT_IA ? ' à Clarity' : ''}. <a href="/mentions-legales/#cookies">En savoir plus sur les cookies</a></p>
  <p class="consent-actions">
    <button type="button" class="consent-btn" id="consent-ok">Accepter</button>
    <button type="button" class="consent-btn" id="consent-non">Refuser</button>
  </p>
</div>`;
const CONSENT_BANNER_EN = `
<div class="consent" id="consent" role="region" aria-label="Cookie consent" hidden>
  <p class="consent-txt">With your consent, we use Microsoft Clarity to measure how this site is used and improve it. Whatever you type in our tools stays masked and is never transmitted. <a href="/mentions-legales/#cookies" hreflang="fr">Learn more (in French)</a></p>
  <p class="consent-actions">
    <button type="button" class="consent-btn" id="consent-ok">Accept</button>
    <button type="button" class="consent-btn" id="consent-non">Decline</button>
  </p>
</div>`;
const CONSENT_JS = `<script>
(function(){
/* Bandeau de consentement : Clarity ne se charge qu'APRÈS un accord
 * explicite, et uniquement sur le domaine de production. Le choix
 * (accord ou refus) vit 6 mois dans localStorage, puis on redemande.
 * Les boutons .js-cookies rouvrent le bandeau pour changer d'avis. */
var CLE='tta-consent',MAX=15778800000;
var PROD=/(^|\\.)trouve-ton-appart\\.fr$/.test(location.hostname);
var banniere=document.getElementById('consent');
var ouvreur=null;
function lire(){try{var v=JSON.parse(localStorage.getItem(CLE));if(v&&v.c&&(Date.now()-v.t)<MAX)return v.c}catch(e){}return null}
function ecrire(c){try{localStorage.setItem(CLE,JSON.stringify({c:c,t:Date.now()}))}catch(e){}}
function charger(){
if(!PROD||window.clarity)return;
(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","xxtv797oln");
/* File d'attente du stub : le signal part avant même que clarity.js soit
 * arrivé, les cookies ne sont posés qu'en analytics, jamais en pub. */
window.clarity('consentv2',{ad_Storage:"denied",analytics_Storage:"granted"});
}
function fermer(){banniere.hidden=true;if(ouvreur){ouvreur.focus();ouvreur=null}}
document.getElementById('consent-ok').addEventListener('click',function(){ecrire('granted');fermer();charger()});
document.getElementById('consent-non').addEventListener('click',function(){
var actif=!!window.clarity;
ecrire('denied');fermer();
/* Retrait après accord : signaler le refus puis effacer les cookies
 * Clarity (recette Microsoft, mesurée : _clck et _clsk disparaissent). */
if(actif){window.clarity('consentv2',{ad_Storage:"denied",analytics_Storage:"denied"});window.clarity('consent',false)}
});
/* Barre « résumer avec l'IA » : un événement Clarity par assistant cliqué.
 * window.clarity n'existe qu'après accord : sans lui, rien n'est compté. */
document.addEventListener('click',function(e){
var a=e.target.closest&&e.target.closest('a[data-resume-ia]');
if(a&&lire()==='granted'&&window.clarity)window.clarity('event','resume_ia_'+a.getAttribute('data-resume-ia'));
});
for(var i=0,b=document.querySelectorAll('.js-cookies');i<b.length;i++)b[i].addEventListener('click',function(){ouvreur=this;banniere.hidden=false;document.getElementById('consent-ok').focus()});
function demarrer(){
var choix=lire();
if(choix==='granted')charger();
else if(choix===null&&PROD)banniere.hidden=false;
}
/* Speculation Rules : une page pré-rendue exécute son JS sans être
 * affichée. Ni mesure ni bandeau tant que l'affichage n'est pas réel. */
if(document.prerendering)document.addEventListener('prerenderingchange',demarrer,{once:true});
else demarrer();
})();
</script>`;

/* ---- Rappels d'action (sprint UX parcours, 29/08/2026) ----
 * Règle MKZ du 21/08/2026 : une page de service porte une action dans le
 * premier écran, puis au plus tous les ~8 000 caractères de texte. Sur ce
 * site, l'action est un OUTIL (diagnostic, simulateur, vérificateur), jamais
 * un formulaire de contact. C'est le GABARIT qui tient la cadence, pas les
 * contenus : ces blocs ne vivent ni dans guides.json ni dans llms-full.txt
 * (chrome, pas contenu, même règle que la barre IA). Les formulations sont
 * toutes différentes : le contrôle parcours de verify-livraison refuse une
 * ligne >= 60 caractères répétée dans une même page. Les promesses chiffrées
 * (7 questions, 2 minutes, sans inscription) sont celles déjà publiées sur
 * /diagnostic/. */
function rappelBloc(html) { return `<aside class="rappel" role="note">${html}</aside>`; }
const RAPPEL_HAUT = `<aside class="rappel rappel-haut" role="note"><p>Par où commencer&nbsp;? <a href="/diagnostic/">Faites le diagnostic logement</a>&nbsp;: 7 questions, 2&nbsp;minutes, et vos aides comme vos démarches dans le bon ordre.</p></aside>`;
const RAPPELS_MILIEU = [
  `<p>Vous ne savez pas si ce dispositif vous concerne&nbsp;? <a href="/diagnostic/">Le diagnostic logement</a> croise votre situation avec les aides du site&nbsp;: 7 questions, 2&nbsp;minutes, aucune inscription.</p>`,
  `<p>Perdu dans les dispositifs&nbsp;? Répondez à 7 questions&nbsp;: <a href="/diagnostic/">le diagnostic logement</a> vous liste vos aides et vos pistes de logement, dans le bon ordre.</p>`,
  `<p>Chaque situation ouvre des droits différents&nbsp;: <a href="/diagnostic/">le diagnostic logement</a> vous dit lesquels sont les vôtres, en 2&nbsp;minutes et sans inscription.</p>`,
  `<p>Un cas particulier&nbsp;? <a href="/diagnostic/">Le diagnostic logement</a> tient compte de votre statut, de votre foyer et de vos revenus pour vous orienter.</p>`,
];
const RAPPEL_AVANT_FAQ = `<p>Encore un doute sur votre éligibilité&nbsp;? <a href="/diagnostic/">Le diagnostic logement</a> vous répond en 2&nbsp;minutes, puis vous renvoie vers les bons guides.</p>`;
/* Les deux guides-outils rappellent LEUR outil (il est sur la page). */
const RAPPELS_OUTIL = {
  'plafond-ressources-logement-social': [
    `<p>Votre cas précis&nbsp;? <a href="#simulateur">Remontez au simulateur</a>&nbsp;: votre commune, votre foyer, votre revenu fiscal, et le verdict PLAI, PLUS, PLS ou logement intermédiaire.</p>`,
    `<p>Pas besoin de lire tous les barèmes&nbsp;: <a href="#simulateur">le simulateur</a> applique le bon plafond à votre situation, dans votre navigateur.</p>`,
    `<p>Un doute sur votre catégorie de foyer&nbsp;? <a href="#simulateur">Le simulateur</a> la détermine pour vous, majorations comprises.</p>`,
    `<p>Ces montants changent chaque année&nbsp;: <a href="#simulateur">le simulateur</a> applique toujours le barème en vigueur.</p>`,
  ],
  'encadrement-des-loyers-paris': [
    `<p>Un loyer à contrôler&nbsp;? <a href="#verifier">Remontez au vérificateur</a>&nbsp;: adresse, surface, meublé ou non, et le verdict face aux références officielles.</p>`,
    `<p>Inutile de chercher votre quartier dans la grille&nbsp;: <a href="#verifier">le vérificateur</a> retrouve les références de votre adresse pour vous.</p>`,
    `<p>Avant de signer ou de contester, <a href="#verifier">passez votre loyer au vérificateur</a>&nbsp;: le calcul reste dans votre navigateur.</p>`,
    `<p>Le plafond dépend du quartier, des pièces et de l'époque du bâti&nbsp;: <a href="#verifier">le vérificateur</a> croise les quatre pour vous.</p>`,
  ],
};

/* Wordmark : dernier mot du nom en accent, son « A » initial remplacé par
 * une maison-lettre (pignon = chapeau du A, porte = contrepoinçon). */
const BRAND_A = `<svg class="brand-a" viewBox="0 0 24 25" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12 1l11 9.5V25h-7v-7.6H8V25H1V10.5z" fill="currentColor"/></svg>`;
const brandWords = SITE.name.split(' ');
const brandLastWord = brandWords.pop();
const BRAND_HTML = `${esc(brandWords.join(' '))} <em>${brandLastWord.startsWith('A') ? BRAND_A + esc(brandLastWord.slice(1)) : esc(brandLastWord)}</em>`;

/* ----------------------------- Layout ------------------------------ */

/* View Transitions cross-document : fondu-glissé court entre pages, header
 * et footer épinglés (immobiles), pilule du menu qui morphe. Chromium 126+
 * et Safari 18.2+ ; ailleurs, navigation classique. Les pseudo-éléments
 * ::view-transition échappent au kill switch reduced-motion : TOUT le bloc
 * doit vivre sous no-preference. Exclu des pages tableaux 464 lignes
 * (coût de snapshot) : sans opt-in des deux côtés, pas de transition. */
const VT_CSS = `<style>@media(prefers-reduced-motion:no-preference){
@view-transition{navigation:auto}
.site-header{view-transition-name:site-header}
.site-footer{view-transition-name:site-footer}
.main-nav a[aria-current]{view-transition-name:nav-actif}
::view-transition-old(root){animation-duration:.18s}
::view-transition-new(root){animation:vt-in .24s cubic-bezier(.2,.7,.3,1)}
@keyframes vt-in{from{opacity:0;transform:translateY(8px)}}
}</style>`;

/* Tri des tableaux de données : progressive enhancement pur.
 * Sans JS le tableau reste lisible et trié par défaut (alphabétique, ou par
 * rang pour les classements) ; avec JS, chaque en-tête devient un bouton.
 * Type de colonne déduit de la classe « num » posée au build (pas d'heuristique
 * sur le contenu). Valeurs manquantes (« n.d. ») toujours rejetées en fin, quel
 * que soit le sens : une donnée absente n'est ni la plus petite ni la plus
 * grande. Tri stable (index d'origine en départage) pour que deux passes
 * successives ne réordonnent pas les ex aequo. */
/* Un tableau plus large que son conteneur défile horizontalement (overflow-x
 * de .table-wrap), mais rien ne le dit au lecteur : sur les pages chiffres,
 * deux colonnes restaient hors champ à 1 280 px (mesuré le 10/09/2026). Les
 * en-têtes se replient désormais sur deux lignes, ce qui fait tenir les
 * tableaux dans leur colonne sur desktop ; sous 768 px le défilement reste, et
 * ce script pose la classe deborde qui affiche l'indice « faites glisser ».
 * check-rendu.js refuse tout tableau plus large que sa colonne à 1 024 px et
 * plus, et tout tableau défilant sans cette classe en dessous. */
const TABLE_WRAP_JS = `<script>(function(){var w=document.querySelectorAll('.table-wrap');if(!w.length)return;function f(){for(var i=0;i<w.length;i++)w[i].classList.toggle('deborde',w[i].scrollWidth>w[i].clientWidth+1)}f();addEventListener('resize',f)})();</script>`;
const TABLE_JS = `<script>
(function(){
var tables=[].slice.call(document.querySelectorAll('table.data:not(.nosort)'));
if(!tables.length||!Array.prototype.map)return;
var live=document.createElement('div');
live.className='visually-hidden';live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');
document.body.appendChild(live);
/* "1 580" / "6,49" / "15,1 %" / "23 mois" -> nombre ; "n.d." et vide -> null. */
/* Premier nombre du texte, jamais une concaténation à travers un séparateur :
 * « 01/01/2024 » doit échouer visiblement plutôt que donner 1012024. */
function num(s){
 var t=s.replace(/[\\s\\u00a0\\u202f]/g,'').replace(/,/g,'.');
 var m=t.match(/-?[0-9]+(?:\\.[0-9]+)?/);
 if(!m)return null;
 var n=parseFloat(m[0]);return isNaN(n)?null:n}
function txt(td){return (td.textContent||'').replace(/\\u00a0/g,' ').trim()}
function vide(td){var v=txt(td);return v===''||v==='n.d.'||v==='-'}
tables.forEach(function(tb){
 var head=tb.tHead&&tb.tHead.rows[0],body=tb.tBodies[0];
 if(!head||!body||body.rows.length<3)return;
 var rows=[].slice.call(body.rows);
 rows.forEach(function(r,i){r.setAttribute('data-i',i)});
 var ths=[].slice.call(head.cells);
 var etat={col:-1,sens:1};
 ths.forEach(function(th,ci){
  /* Hors tri : la colonne de rang (position éditoriale figée) et les colonnes
   * marquées « nosort » (valeur absente qui ne signifie pas « inconnu »). */
  if(th.classList.contains('rank')||th.classList.contains('nosort'))return;
  /* Type lu sur l'en-tête (posé au build) : insensible aux lignes plus
   * courtes que le thead, contrairement à une lecture de la 1re cellule. */
  var isNum=th.classList.contains('num');
  var lib=th.innerHTML;
  var b=document.createElement('button');
  b.type='button';b.className='th-sort';
  b.innerHTML=lib+'<span class="th-ind" aria-hidden="true"></span>';
  th.innerHTML='';th.appendChild(b);th.classList.add('th-triable');
  th.setAttribute('aria-sort','none');
  b.addEventListener('click',function(){
   /* Premier clic : décroissant sur un nombre (le plus grand d'abord, ce
    * qu'on cherche presque toujours), croissant sur du texte (A→Z). */
   var sens=(etat.col===ci)?-etat.sens:(isNum?-1:1);
   etat={col:ci,sens:sens};
   ths.forEach(function(o){if(!o.classList.contains('rank'))o.setAttribute('aria-sort','none')});
   th.setAttribute('aria-sort',sens===1?'ascending':'descending');
   var tri=rows.slice().sort(function(a,b2){
    var ca=a.cells[ci],cb=b2.cells[ci];
    var va=ca?txt(ca):'',vb=cb?txt(cb):'';
    var na=!ca||vide(ca),nb=!cb||vide(cb);
    if(na&&nb)return a.getAttribute('data-i')-b2.getAttribute('data-i');
    if(na)return 1;if(nb)return -1;  /* absents toujours en fin */
    var d;
    if(isNum){var x=num(va),y=num(vb);
     if(x===null&&y===null)d=0;else if(x===null)return 1;else if(y===null)return -1;else d=x-y}
    else d=va.localeCompare(vb,'fr',{numeric:true,sensitivity:'base'});
    if(d===0)return a.getAttribute('data-i')-b2.getAttribute('data-i');
    return d*sens});
   var frag=document.createDocumentFragment();
   tri.forEach(function(r){frag.appendChild(r)});
   body.appendChild(frag);
   /* Le rang ne se renumérote JAMAIS : c'est la position dans le classement
    * éditorial (par délai médian), pas dans le tri courant. Le renuméroter
    * afficherait un « 1. » mensonger sous un titre qui annonce autre chose. */
   tb.classList.remove('jauge-anim');  /* barres figées à 0 % si jamais vues */
   live.textContent='Tableau trié par '+(b.textContent||'').trim()+', ordre '+(sens===1?'croissant':'décroissant')+'.';
  });
 });
 tb.classList.add('sortable');
});
})();
</script>`;

/* Compteurs, jauges et pause de la skyline : IntersectionObserver uniquement,
 * garde matchMedia obligatoire (le kill switch CSS ne coupe jamais un rAF). */
const ANIM_JS = `<script>
/* iOS n'applique :active au tactile que si un listener touchstart existe. */
document.addEventListener('touchstart',function(){},{passive:true});
(function(){
if(matchMedia('(prefers-reduced-motion: reduce)').matches||!('IntersectionObserver' in window))return;
/* Compteurs : la valeur finale est déjà dans le HTML ; on la rejoue
 * visuellement, largeur figée avant (zéro CLS), texte d'origine restauré. */
var cpt=document.querySelectorAll('.compte');
if(cpt.length){var cio=new IntersectionObserver(function(es){es.forEach(function(en){
 if(!en.isIntersecting)return;cio.unobserve(en.target);
 var el=en.target,fin=parseFloat(el.getAttribute('data-compte')),txt=el.textContent,t0=null;
 el.style.display='inline-block';el.style.minWidth=el.offsetWidth+'px';
 function tick(ts){if(!t0)t0=ts;var p=Math.min((ts-t0)/900,1);
  el.textContent=p<1?Math.round(fin*(1-Math.pow(2,-10*p))).toLocaleString('fr-FR'):txt;
  if(p<1)requestAnimationFrame(tick)}
 requestAnimationFrame(tick)})},{threshold:.6});
 cpt.forEach(function(e){cio.observe(e)})}
/* Jauges des tableaux : jauge-anim met les barres à zéro, in-view les libère. */
var rows=[];
document.querySelectorAll('table.data').forEach(function(t){
 if(t.querySelector('td.bar')){t.classList.add('jauge-anim');rows.push.apply(rows,t.querySelectorAll('tbody tr'))}});
if(rows.length){var jio=new IntersectionObserver(function(es){es.forEach(function(en){
 if(en.isIntersecting){en.target.classList.add('in-view');jio.unobserve(en.target)}})},{rootMargin:'0px 0px -8% 0px'});
 rows.forEach(function(r){jio.observe(r)})}
/* Skyline : boucles (nuages, halo) en pause hors viewport (batterie). */
var illo=document.querySelector('.illo-skyline');
if(illo){new IntersectionObserver(function(es){es.forEach(function(en){
 illo.classList.toggle('pause',!en.isIntersecting)})}).observe(illo)}
})();
</script>`;

const BUILD_DATE = new Date();
const DATE_ISO = isoFrOf(BUILD_DATE);
const DATE_FR = dateFrOf(BUILD_DATE);
const DATE_EN = dateEnOf(BUILD_DATE);
const DATE_PUBLICATION = '2026-06-10';

/* Échappement spécifique au contexte <script> : JSON.stringify ne protège
 * ni « < » ni « </script> » : une donnée open data hostile pourrait sinon
 * fermer la balise et injecter du HTML. Le JSON reste strictement valide. */
const ldEsc = (o) => JSON.stringify(o)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function layout({ title, metaDescription, urlPath, h1: _h1, content, jsonLd = [], breadcrumbs = null }) {
  const canonical = SITE.baseUrl + urlPath;
  /* hreflang : seulement sur les pages qui ont une vraie jumelle anglaise.
   * x-default = la version française (audience principale du site). */
  const enPath = EN_OF.get(urlPath);
  const alternates = enPath ? `
<link rel="alternate" hreflang="fr" href="${SITE.baseUrl}${urlPath}">
<link rel="alternate" hreflang="en" href="${SITE.baseUrl}${enPath}">
<link rel="alternate" hreflang="x-default" href="${SITE.baseUrl}${urlPath}">` : '';
  /* aria-current : annonce « page courante » aux lecteurs d'écran ; porte
   * aussi l'état visuel « vous êtes ici » du menu (pilule + barre).
   * « page » = correspondance exacte seulement ; une sous-page de la
   * section (ex. /logement-social/chiffres/) reçoit « true » (spec ARIA). */
  const navLink = (href, label) => {
    const cur = urlPath === href ? 'page' : urlPath.startsWith(href) ? 'true' : '';
    return `<a href="${href}"${cur ? ` aria-current="${cur}"` : ''}>${label}</a>`;
  };
  const nav = PARCOURS.map(p => navLink(`/${p.slug}/`, esc(p.nav))).join('');
  if (breadcrumbs) {
    jsonLd = jsonLd.concat([{
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: 'Accueil', url: '/' }].concat(breadcrumbs).map((b, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: b.name,
        ...(b.url ? { item: SITE.baseUrl + b.url } : {}),
      })),
    }]);
  }
  const ld = jsonLd.map(o => `<script type="application/ld+json">${ldEsc(o)}</script>`).join('\n');
  const footGuides = GUIDES.map(g => `<li><a href="/guides/${g.slug}/">${esc(g.h1)}</a></li>`).join('');
  const footParcours = PARCOURS.map(p => `<li><a href="/${p.slug}/">${esc(p.nav)}</a></li>`).join('');
  const footData = [
    CROUS && '<li><a href="/residences-crous/">Résidences CROUS</a></li>',
    FJT && '<li><a href="/foyers-jeunes-travailleurs/">Foyers de jeunes travailleurs</a></li>',
    FJT_FRANCE && '<li><a href="/foyers-jeunes-travailleurs/france/">Foyers de jeunes travailleurs par ville</a></li>',
    RES_AUTONOMIE && '<li><a href="/residences-autonomie/">Résidences autonomie (seniors)</a></li>',
    LS_COMMUNES && '<li><a href="/logement-social/chiffres/">Le logement social en chiffres</a></li>',
    TENSION && '<li><a href="/logement-social/delais/">Observatoire des délais du logement social</a></li>',
    PUBLICATION.delais.length && '<li><a href="/logement-social/delais/france/">Délais du logement social par département</a></li>',
    '<li><a href="/outils/">Nos outils gratuits</a></li>',
    '<li><a href="/diagnostic/">Diagnostic logement (2 min)</a></li>',
    '<li><a href="/recherche/">Rechercher sur le site</a></li>',
  ].filter(Boolean).join('');
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
${WEBMCP_ESSAI}<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(metaDescription)}">
<link rel="canonical" href="${canonical}">${alternates}
${FAVICON_LINKS}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(metaDescription)}">
<meta property="og:url" content="${canonical}">
<meta property="og:locale" content="fr_FR">
<meta property="og:image" content="${SITE.baseUrl}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(metaDescription)}">
<meta name="twitter:image" content="${SITE.baseUrl}/og-image.png">
<style>${css()}</style>
${urlPath.startsWith('/logement-social/chiffres/') ? '' : VT_CSS}
${ld}
${SPECULATION}
</head>
<body>
<a class="evitement" href="#contenu">Aller au contenu</a>
<header class="site-header">
  <div class="container header-lang"><a class="lang-link" href="${enPath || '/en/'}" lang="en" hreflang="en">English</a></div>
  <div class="container">
    <a class="brand" href="/" aria-label="${esc(SITE.name)}, accueil">${BRAND_MARK}<span class="brand-text" aria-hidden="true">${BRAND_HTML}<span class="brand-sub">Guide du logement</span></span></a>
    <nav class="main-nav">${nav}${navLink('/outils/', 'Outils')}${navLink('/annuaire/', 'Annuaire')}${navLink('/recherche/', 'Rechercher')}</nav>
  </div>
</header>
<main class="container" id="contenu" tabindex="-1">
${content}
</main>
<svg class="roofline" viewBox="0 0 640 22" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path fill="#1c2733" d="M0 22V13h26l7-7 7 7h46V7h34l9-5 9 5h50v7h38l11-9 11 9h56V6h42l8-6 8 6h46v9h40l9-7 9 7h52V8h38l9-6 9 6h66v14z"/></svg>
<footer class="site-footer">${WEBMCP ? AGENTS.champGuide('fr') : ''}
  <div class="container footer-grid">
    <div>
      <p class="footer-brand">${esc(SITE.name)}</p>
      <p>${esc(SITE.tagline)}. Un service d'orientation indépendant : nous vous guidons vers les dispositifs et les sources officielles, gratuitement.</p>
    </div>
    <div>
      <details class="foot-acc" open><summary class="footer-title">Parcours</summary>
      <ul>${footParcours}<li><a href="/annuaire/">Annuaire des sources fiables</a></li></ul></details>
      <details class="foot-acc" open><summary class="footer-title">Données &amp; annuaires</summary>
      <ul>${footData}</ul></details>
    </div>
    <div class="foot-guides">
      <details class="foot-acc" open><summary class="footer-title">Guides pratiques</summary>
      <ul>${footGuides}</ul></details>
    </div>
  </div>
  <div class="container footer-legal">
    <p>© ${SITE.annee} ${esc(SITE.name)} <a href="/mentions-legales/">Mentions légales</a> <a href="/mentions-legales/#donnees-personnelles">Données personnelles</a> <a href="mailto:mickael@trouve-ton-appart.fr">Contact</a> <a href="/presse/">Presse</a> <a href="/financement/">Financement du site</a>${A_PROPOS_ACTIF ? ' <a href="/a-propos/">Qui fait ce site&nbsp;?</a>' : ''} <button type="button" class="js-cookies">Gérer les cookies</button></p>
    ${CREDIT}
  </div>
</footer>
<script>(function(){if(matchMedia('(min-width:768px)').matches)return;for(var a=document.querySelectorAll('.foot-acc'),i=0;i<a.length;i++)a[i].removeAttribute('open')})()</script>
${CONSENT_BANNER}
${CONSENT_JS}
${ANIM_JS}${ASSISTANT_LANCEUR}${WEBMCP_JS}
${content.includes('table class="data"') ? TABLE_JS : ''}${content.includes('class="table-wrap"') ? TABLE_WRAP_JS : ''}
</body>
</html>`;
}

/* ------------------- Gabarit anglais (/en/) ---------------------------
 * Section anglaise compacte pour la 3e cible du site (mobilité pro,
 * expats, étudiants internationaux) : chrome traduit, hreflang
 * bidirectionnel, footer réduit aux pages anglaises + renvois vers le
 * site français. Fonction sœur de layout() plutôt que paramétrage de
 * celle-ci : le gabarit des 60+ pages françaises reste intouché. */
function layoutEn({ title, metaDescription, urlPath, content, jsonLd = [], breadcrumbs = null }) {
  const canonical = SITE.baseUrl + urlPath;
  const frPath = FR_OF.get(urlPath) || '/';
  const navLink = (href, label) => {
    const cur = urlPath === href ? 'page' : (href !== '/en/' && urlPath.startsWith(href)) ? 'true' : '';
    return `<a href="${href}"${cur ? ` aria-current="${cur}"` : ''}>${label}</a>`;
  };
  if (breadcrumbs) {
    jsonLd = jsonLd.concat([{
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: 'Home', url: '/en/' }].concat(breadcrumbs).map((b, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: b.name,
        ...(b.url ? { item: SITE.baseUrl + b.url } : {}),
      })),
    }]);
  }
  const ld = jsonLd.map(o => `<script type="application/ld+json">${ldEsc(o)}</script>`).join('\n');
  const footGuidesEn = EN.guides.map(g => `<li><a href="/en/guides/${g.slug}/">${esc(g.h1)}</a></li>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
${WEBMCP_ESSAI}<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(metaDescription)}">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="fr" href="${SITE.baseUrl}${frPath}">
<link rel="alternate" hreflang="en" href="${canonical}">
<link rel="alternate" hreflang="x-default" href="${SITE.baseUrl}${frPath}">
${FAVICON_LINKS}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(metaDescription)}">
<meta property="og:url" content="${canonical}">
<meta property="og:locale" content="en_US">
<meta property="og:image" content="${SITE.baseUrl}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(metaDescription)}">
<meta name="twitter:image" content="${SITE.baseUrl}/og-image.png">
<style>${css()}</style>
${VT_CSS}
${ld}
${SPECULATION}
</head>
<body>
<a class="evitement" href="#contenu">Skip to content</a>
<header class="site-header">
  <div class="container header-lang"><a class="lang-link" href="${frPath}" lang="fr" hreflang="fr">Français</a></div>
  <div class="container">
    <a class="brand" href="/en/" aria-label="${esc(SITE.name)}, home">${BRAND_MARK}<span class="brand-text" aria-hidden="true">${BRAND_HTML}<span class="brand-sub">Housing guide</span></span></a>
    <nav class="main-nav">${navLink('/en/', 'Home')}${navLink('/en/guides/', 'Guides')}</nav>
  </div>
</header>
<main class="container" id="contenu" tabindex="-1">
${content}
</main>
<svg class="roofline" viewBox="0 0 640 22" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path fill="#1c2733" d="M0 22V13h26l7-7 7 7h46V7h34l9-5 9 5h50v7h38l11-9 11 9h56V6h42l8-6 8 6h46v9h40l9-7 9 7h52V8h38l9-6 9 6h66v14z"/></svg>
<footer class="site-footer">${WEBMCP ? AGENTS.champGuide('en') : ''}
  <div class="container footer-grid">
    <div>
      <p class="footer-brand">${esc(SITE.name)}</p>
      <p>Finding a home in Paris and across France, one step at a time. An independent, free orientation service: no listings, no signup, no tracking without your consent. We point you to the official schemes and sources.</p>
    </div>
    <div>
      <p class="footer-title">Guides in English</p>
      <ul>${footGuidesEn}</ul>
    </div>
    <div>
      <p class="footer-title">The full site (in French)</p>
      <ul>
        <li><a href="/" lang="fr">Accueil en français</a></li>
        <li><a href="/guides/" lang="fr">Les ${GUIDES.length} guides pratiques</a></li>
        <li><a href="/outils/" lang="fr">Outils gratuits</a></li>
        <li><a href="/diagnostic/" lang="fr">Diagnostic logement (2 min)</a></li>
        <li><a href="/annuaire/" lang="fr">Annuaire des sources fiables</a></li>
      </ul>
    </div>
  </div>
  <div class="container footer-legal">
    <p>© ${SITE.annee} ${esc(SITE.name)} <a href="/mentions-legales/" lang="fr">Legal notice (mentions légales)</a> <a href="/mentions-legales/#donnees-personnelles" lang="fr">Privacy (données personnelles)</a> <a href="mailto:mickael@trouve-ton-appart.fr">Contact</a> <a href="/financement/" lang="fr" hreflang="fr">Funding (financement)</a> <button type="button" class="js-cookies">Manage cookies</button></p>
    ${CREDIT_EN}
  </div>
</footer>
${CONSENT_BANNER_EN}
${CONSENT_JS}
${ANIM_JS}${WEBMCP_JS}
${content.includes('table class="data"') ? TABLE_JS : ''}${content.includes('class="table-wrap"') ? TABLE_WRAP_JS : ''}
</body>
</html>`;
}

/* ------------------- Carte des délais (SVG) --------------------------
 * Choroplèthe des communes d'Île-de-France colorées par délai médian
 * d'attribution. Mêmes données et mêmes règles que le classement de la
 * page délais : seules les communes classables (délai connu, au moins
 * SEUIL_CLASSEMENT attributions) sont colorées, les autres restent grises
 * (un délai médian sur un petit effectif n'est pas un signal). Paris porte
 * sa valeur départementale : la ligne commune 75056 du socle est un
 * reliquat sans attribution. Fichier écrit dans dist/, servi en visuel
 * presse téléchargeable et embarqué sur la page délais. */

const CARTE_DELAIS_FICHIER = 'carte-delais-logement-social-idf.svg';
const CARTE_DELAIS_CLASSES = [
  { max: 20, fill: '#f7e3cf', label: 'moins de 20 mois' },
  { max: 30, fill: '#eeb088', label: '20 à 29 mois' },
  { max: 40, fill: '#d97b52', label: '30 à 39 mois' },
  { max: Infinity, fill: '#a34424', label: '40 mois et plus' },
];
const CARTE_DELAIS_GRIS = '#d9dee3';

let CARTE_DELAIS_PROJ = null;
function construireCarteDelais() {
  if (!CONTOURS || !TENSION || !TENSION._meta.region) return null;
  const valeur = new Map();
  for (const t of TENSION_CLASSABLES) valeur.set(t.code, t.delaiMois);
  const paris = (TENSION._meta.departements || []).find((d) => d.code === '75');
  if (paris && paris.delaiMois != null) valeur.set('75056', paris.delaiMois);

  /* Projection équirectangulaire corrigée en latitude : suffisante à
   * l'échelle régionale, et sans dépendance. */
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const c of CONTOURS.records) for (const ring of c.rings) for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }
  const W = 1000;
  const coslat = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const s = W / ((maxLon - minLon) * coslat);
  const hCarte = Math.round((maxLat - minLat) * s);
  const px = (lon) => ((lon - minLon) * coslat * s).toFixed(1);
  const py = (lat) => ((maxLat - lat) * s).toFixed(1);

  const classeDe = (v) => CARTE_DELAIS_CLASSES.find((c) => v < c.max);
  const stats = { colorees: 0, grises: 0, parClasse: CARTE_DELAIS_CLASSES.map(() => 0) };
  const chemins = [];
  for (const c of CONTOURS.records) {
    const v = valeur.get(c.code);
    let fill = CARTE_DELAIS_GRIS;
    if (v != null) {
      const idx = CARTE_DELAIS_CLASSES.indexOf(classeDe(v));
      fill = CARTE_DELAIS_CLASSES[idx].fill;
      stats.parClasse[idx]++; stats.colorees++;
    } else {
      stats.grises++;
    }
    const d = c.rings.map((ring) => 'M' + ring.map(([lon, lat]) => `${px(lon)} ${py(lat)}`).join('L') + 'Z').join('');
    /* data-c : code INSEE, pour sonder l'invariant « la commune X porte la
     * couleur de sa classe » directement dans le fichier servi. */
    chemins.push(`<path data-c="${c.code}" d="${d}" fill="${fill}"/>`);
  }

  const yCarte = 96;
  const yLegende = yCarte + hCarte + 34;
  const H = yLegende + 96;
  /* Projection partagée avec la fiche commune (pin sur la carte servie en <img>) :
   * pourcentages de la boîte complète du SVG, titre et légende compris. */
  CARTE_DELAIS_PROJ = { xPct: (lon) => +(+px(lon) / W * 100).toFixed(2), yPct: (lat) => +((yCarte + +py(lat)) / H * 100).toFixed(2) };
  const m = TENSION._meta;
  const swatches = CARTE_DELAIS_CLASSES.map((c, i) =>
    `<g transform="translate(${20 + i * 172},${yLegende})"><rect width="26" height="18" rx="3" fill="${c.fill}" stroke="#b8c0c8" stroke-width="0.5"/><text x="34" y="14" font-size="15">${c.label}</text></g>`
  ).join('') +
    `<g transform="translate(${20 + CARTE_DELAIS_CLASSES.length * 172},${yLegende})"><rect width="26" height="18" rx="3" fill="${CARTE_DELAIS_GRIS}" stroke="#b8c0c8" stroke-width="0.5"/><text x="34" y="14" font-size="15">donnée non fiable ou masquée</text></g>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="system-ui,Segoe UI,Arial,sans-serif" role="img" aria-labelledby="cd-titre">
<title id="cd-titre">Observatoire des délais du logement social : délai médian d'attribution par commune, Île-de-France, millésime ${m.millesime}</title>
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="20" y="38" font-size="26" font-weight="700" fill="#1f4e79">Logement social : le délai médian d'attribution, commune par commune</text>
<text x="20" y="64" font-size="16" fill="#38424b">Île-de-France, millésime ${m.millesime} · médiane régionale : ${fmt(TENSION._meta.region.delaiMois)} mois · Observatoire des délais, ${esc(SITE.name)}</text>
<g transform="translate(0,${yCarte})" stroke="#ffffff" stroke-width="0.6" fill-rule="evenodd">${chemins.join('')}</g>
${swatches}
<text x="20" y="${yLegende + 44}" font-size="12" fill="#5b6770">Un délai court n'est pas un accès facile : lisez la pression de la demande sur ${esc(SITE.baseUrl.replace('https://', ''))}/logement-social/delais/</text>
<text x="20" y="${yLegende + 62}" font-size="12" fill="#5b6770">Paris : valeur départementale (arrondissements agrégés) · ${esc(m.license)} · Fond : contours communaux Admin Express (IGN-Insee), API Géo (Etalab)</text>
<text x="20" y="${yLegende + 80}" font-size="12" fill="#5b6770">Données : ${esc(m.attribution)}</text>
</svg>
`;
  return { svg, stats, hCarte, H };
}

/* ----------------------------- Pages -------------------------------- */

const pages = []; // { urlPath, html, priority }

/* Construit ici (les pages délais et presse s'y réfèrent) ; le FICHIER est
 * écrit dans la section Écriture, après le vidage de dist/. */
const CARTE_DELAIS = construireCarteDelais();

function addPage(urlPath, html, priority, lastmod) {
  pages.push({ urlPath, html, priority, lastmod });
}

/* Accueil */
(function buildHome() {
  const cards = PARCOURS.map(p => {
    const t = themeOf(p.slug);
    return `
  <a class="card card-parcours" href="/${p.slug}/" style="${themeStyle(t)}">
    <span class="card-icon">${icon(p.slug, t.c)}</span>
    <h3>${esc(p.nav)}</h3>
    <p>${esc(premierePhrase(p.intro))}</p>
    <span class="card-cta"><span class="cta-label">Voir le parcours</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`;
  }).join('');
  const guideCards = GUIDES.map(g => {
    const t = guideTheme(g);
    return `
  <a class="card card-guide" href="/guides/${g.slug}/" style="${themeStyle(t)}">
    <span class="card-icon card-icon-sm">${icon(g.slug, t.c)}</span>
    <div><h3>${esc(g.h1)}</h3>
    <p>${esc(premierePhrase(g.metaDescription))}</p></div>
  </a>`;
  }).join('');
  const content = `
<section class="hero">
  <div class="hero-text">
    <h1>Se loger en France, enfin dans le bon ordre.</h1>
    <p class="lead">Étudiant, demandeur de logement social, senior, salarié en mobilité&nbsp;: chaque profil a ses dispositifs, ses aides et ses guichets, souvent méconnus. ${esc(SITE.name)} vous oriente, gratuitement, vers les bonnes démarches et les sources officielles.</p>
    <p class="hero-actions"><a class="btn" href="/diagnostic/">Faire le diagnostic (2 min)</a><a class="btn btn-ghost" href="/outils/">Voir tous nos outils</a></p>
  </div>
  <div class="hero-illo">${skyline()}</div>
</section>
<section id="parcours">
  <h2>Quelle est votre situation&nbsp;?</h2>
  <div class="grid grid-accueil">${cards}</div>
</section>
<section>
  <h2>Répondez à votre question en 2 minutes</h2>
  <p class="section-intro">Trois outils gratuits, sans inscription, construits sur les barèmes officiels&nbsp;: vos réponses restent dans votre navigateur.</p>
  <div class="grid grid-outils">
    <a class="card card-outil" href="/diagnostic/" style="${themeStyle(themeOf())}">
      <span class="card-icon card-icon-sm">${icon('diagnostic', PAL.bleu2)}</span>
      <div><h3>Diagnostic logement</h3>
      <p class="outil-accroche">Quelles aides pour ma situation&nbsp;?</p>
      <p>7 questions, et vous repartez avec vos aides, vos pistes de logement et vos démarches dans le bon ordre.</p>
      <span class="card-cta">Faire le diagnostic →</span></div>
    </a>${PLAFONDS && LS_COMMUNES ? `
    <a class="card card-outil" href="/guides/plafond-ressources-logement-social/#simulateur" style="${themeStyle(themeOf('logement-social'))}">
      <span class="card-icon card-icon-sm">${icon('plafond-ressources-logement-social', themeOf('logement-social').c)}</span>
      <div><h3>Plafonds de ressources</h3>
      <p class="outil-accroche">Ai-je droit au logement social&nbsp;?</p>
      <p>Votre commune, votre foyer, votre revenu fiscal&nbsp;: le verdict PLAI, PLUS, PLS ou logement intermédiaire.</p>
      <span class="card-cta">Tester mon éligibilité →</span></div>
    </a>` : ''}${ENCADREMENT ? `
    <a class="card card-outil" href="/guides/encadrement-des-loyers-paris/#verifier" style="${themeStyle(themeOf('mobilite'))}">
      <span class="card-icon card-icon-sm">${icon('encadrement-des-loyers-paris', themeOf('mobilite').c)}</span>
      <div><h3>Encadrement des loyers</h3>
      <p class="outil-accroche">Mon loyer parisien est-il légal&nbsp;?</p>
      <p>Comparez votre loyer aux ${fmt(ENCADREMENT.records.length)} références officielles des 80 quartiers de Paris.</p>
      <span class="card-cta">Vérifier mon loyer →</span></div>
    </a>` : ''}
  </div>
  <p><a href="/outils/">Comment nous construisons ces outils <span class="cta-arrow" aria-hidden="true">→</span></a></p>
</section>
<section>
  <h2>Les guides essentiels</h2>
  <div class="grid grid-guides">${guideCards}</div>
  <p><a href="/guides/">Voir tous les guides <span class="cta-arrow" aria-hidden="true">→</span></a> · <a href="/recherche/">Chercher une commune, une résidence ou une aide</a></p>
</section>
${TENSION && TENSION._meta.region ? `
<section class="stats-bloc">
  <div class="stats-head">
    <p class="kicker">Observatoire · données officielles</p>
    <h2>Combien de temps attend-on un logement social&nbsp;?</h2>
    <p>La question que tout le monde pose, et à laquelle presque personne ne répond avec des chiffres. Nous les publions pour chaque commune d'Île-de-France, et <a href="/logement-social/delais/france/">pour tous les départements de métropole</a>.</p>
  </div>
  <div class="stats">
    <div class="stat"><strong class="stat-n">${compteur(TENSION._meta.region.delaiMois)}</strong><span class="stat-u">mois</span><span class="stat-l">de délai médian en Île-de-France</span></div>
    <div class="stat"><strong class="stat-n">${fmt(TENSION._meta.region.tension, 1)}</strong><span class="stat-u">demandes</span><span class="stat-l">en cours pour une attribution</span></div>
    <div class="stat"><strong class="stat-n">${statsMin}<span class="stat-sep">→</span>${statsMax}</strong><span class="stat-u">mois</span><span class="stat-l">selon la commune : l'écart change tout</span></div>
  </div>
  <p class="stats-cta"><a class="btn" href="/logement-social/delais/">Ouvrir l'observatoire des délais</a></p>
  <p class="maj">${esc(TENSION._meta.attribution)} · ${esc(TENSION._meta.license)}</p>
</section>` : ''}
<section>
  <h2>Comment ça marche&nbsp;?</h2>
  <div class="steps">
    <div class="step"><h3>Identifiez votre profil</h3><p>Étudiant ou jeune actif, demandeur de logement social, senior, personne à mobilité réduite, salarié en mission ou expatrié de retour&nbsp;: chaque situation ouvre des droits différents. Choisissez le parcours qui correspond à la vôtre.</p></div>
    <div class="step"><h3>Suivez les étapes dans le bon ordre</h3><p>Sécuriser un garant avant de candidater, déposer sa demande unique avant de viser un bailleur précis, vérifier l'encadrement des loyers avant de signer&nbsp;: l'ordre des démarches change tout. Chaque parcours vous donne la séquence qui fonctionne.</p></div>
    <div class="step"><h3>Candidatez à la source</h3><p>Nous ne publions pas d'annonces&nbsp;: chaque guide renvoie vers le site officiel ou la plateforme qui fait foi (CROUS, demande-logement-social.gouv.fr, Action Logement, bailleurs). Vous candidatez là où votre dossier est réellement traité. L'<a href="/annuaire/">annuaire des sources fiables</a> regroupe tous ces liens officiels.</p></div>
  </div>
</section>
<section class="notice">
  <h2>Pourquoi ce site&nbsp;?</h2>
  <p>En France, le logement est éclaté entre des dizaines de plateformes, de guichets et de dispositifs. Résultat&nbsp;: des droits non utilisés (Visale, Loca-Pass, logement intermédiaire…) et des parcours subis. Nous remettons de l'ordre&nbsp;: pas d'annonces dupliquées, pas de fausses promesses, mais des parcours clairs et des liens directs vers les sources qui font foi.</p>
  <p>Le diagnostic, le simulateur de plafonds et la plupart des guides valent pour toute la France métropolitaine. Trois guides sont locaux&nbsp;: l'encadrement des loyers à Paris, les aides de la Ville de Paris et Solibail, en Île-de-France. Les <a href="/logement-social/delais/france/">délais du logement social</a> couvrent toute la métropole par département, et chaque commune en Île-de-France et dans huit autres départements. Les <a href="/foyers-jeunes-travailleurs/france/">foyers de jeunes travailleurs</a> couvrent ces mêmes territoires. Les résidences CROUS, les résidences autonomie et les chiffres du parc social restent limités à l'Île-de-France.</p>
  <p>Par où commencer&nbsp;? <a href="/diagnostic/">Le diagnostic logement</a> vous répond en 2&nbsp;minutes, gratuitement et sans inscription.</p>
</section>`;
  pushIndex(`${SITE.name}, accueil`, '/', SITE.description, 'Page');
  addPage('/', layout({
    title: `${SITE.name} : se loger en France, selon votre profil`,
    metaDescription: SITE.description,
    urlPath: '/',
    content,
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE.name,
      url: SITE.baseUrl,
      description: SITE.description,
      inLanguage: 'fr-FR'
    }, {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE.name,
      url: SITE.baseUrl,
      logo: `${SITE.baseUrl}/og-image.png`,
      description: SITE.description
    }]
  }), '1.0');
})();

/* Hubs parcours */
for (const p of PARCOURS) {
  const etapes = p.etapes.map(e => {
    const links = e.guides.map(slug => {
      const g = GUIDES.find(x => x.slug === slug);
      return g ? `<a class="pill" href="/guides/${g.slug}/">${esc(titreCourt(g.h1))}</a>` : '';
    }).join(' ');
    return `<div class="step"><h2>${esc(e.titre.replace(/^\d+\.\s*/, ''))}</h2><p>${esc(e.texte)}</p>${links ? `<p class="pills">${links}</p>` : ''}</div>`;
  }).join('');
  const cats = ANNUAIRE.categories.filter(c => p.annuaireCategories.includes(c.id));
  const annuaireBlock = cats.map(c => `
  <h3>${esc(c.titre)}</h3>
  <ul class="sources">${c.sources.map(s => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.nom)}</a> · ${esc(s.desc)}</li>`).join('')}</ul>`).join('');
  /* Liens vers nos annuaires issus de l'open data (Phase 2) */
  const dataLinksOf = {
    etudiant: [
      CROUS && { u: '/residences-crous/', t: `Les ${CROUS.records.length} résidences CROUS d'Île-de-France` },
      FJT && { u: '/foyers-jeunes-travailleurs/', t: "Les foyers de jeunes travailleurs d'Île-de-France" },
      FJT_FRANCE && { u: '/foyers-jeunes-travailleurs/france/', t: 'Les foyers de jeunes travailleurs dans les autres villes' },
    ],
    'logement-social': [
      TENSION && { u: '/logement-social/delais/', t: "Observatoire des délais en Île-de-France" },
      PUBLICATION.delais.length && { u: '/logement-social/delais/france/', t: 'Les délais partout ailleurs, par département' },
      LS_COMMUNES && { u: '/logement-social/chiffres/', t: "Parc, loyers et vacance par commune en Île-de-France" },
      RES_AUTONOMIE && { u: '/residences-autonomie/', t: `Les ${RES_AUTONOMIE.records.length} résidences autonomie d'Île-de-France (seniors)` },
      FJT && { u: '/foyers-jeunes-travailleurs/', t: "Les foyers de jeunes travailleurs d'Île-de-France" },
      FJT_FRANCE && { u: '/foyers-jeunes-travailleurs/france/', t: 'Les foyers de jeunes travailleurs dans les autres villes' },
    ],
    mobilite: [],
  };
  const dataLinks = (dataLinksOf[p.slug] || []).filter(Boolean)
    .map(l => `<a class="pill" href="${l.u}">${esc(l.t)}</a>`).join(' ');
  const t = themeOf(p.slug);
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › ${esc(p.nav)}</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon(p.slug, t.c)}</span>
  <div>
    <p class="kicker">Parcours</p>
    <h1>${esc(p.h1)}</h1>
    <p class="lead">${esc(p.intro)}</p>
  </div>
  ${ILLUS[p.slug] || ''}
</header>
${RAPPEL_HAUT}
<h2 class="visually-hidden">Les étapes, dans l’ordre</h2>
<div class="steps" style="${themeStyle(t)}">
${etapes}
</div>
${p.slug === 'logement-social' && TENSION && TENSION._meta.region ? `
<section class="stats-bloc">
  <div class="stats-head">
    <p class="kicker">Observatoire · données officielles</p>
    <h2>Combien de temps attend-on&nbsp;? Les chiffres réels</h2>
    <p>En Île-de-France, regardez où l'attente est la plus courte avant de choisir les communes de votre demande&nbsp;: l'écart est considérable d'une ville à l'autre. Pour les autres régions, <a href="/logement-social/delais/france/">le tableau par département</a> donne l'attente partout en métropole.</p>
  </div>
  <div class="stats">
    <div class="stat"><strong class="stat-n">${compteur(TENSION._meta.region.delaiMois)}</strong><span class="stat-u">mois</span><span class="stat-l">de délai médian en Île-de-France</span></div>
    <div class="stat"><strong class="stat-n">${fmt(TENSION._meta.region.tension, 1)}</strong><span class="stat-u">demandes</span><span class="stat-l">en cours pour une attribution</span></div>
    <div class="stat"><strong class="stat-n">${fmt(TENSION._meta.region.partAnc5ans, 1)}<span class="stat-sep">%</span></strong><span class="stat-u">des ménages</span><span class="stat-l">attendent depuis 5 ans ou plus</span></div>
  </div>
  <p class="stats-cta"><a class="btn" href="/logement-social/delais/">Ouvrir l'observatoire des délais</a></p>
</section>` : ''}
${p.slug === 'etudiant' ? `
<section class="notice">
  <h2>C'est la rentrée&nbsp;?</h2>
  <p>Les démarches logement ont un ordre et des fenêtres qui ne se rattrapent pas&nbsp;: dossier certifié avant les visites, garant avant de candidater, APL dès l'emménagement. Le récapitulatif tient sur une page.</p>
  <p class="stats-cta"><a class="btn" href="/rentree/">Ouvrir la check-list de la rentrée</a></p>
</section>` : ''}
<section class="notice">
  <h2>Où chercher&nbsp;: les sources fiables pour ce profil</h2>
  ${annuaireBlock}
  ${dataLinks ? `<h3>Nos données (sources publiques)</h3><p class="pills">${dataLinks}</p>` : ''}
  <p><a href="/annuaire/">Voir l'annuaire complet <span class="cta-arrow" aria-hidden="true">→</span></a></p>
</section>`;
  pushIndex(p.h1, `/${p.slug}/`, p.metaDescription, 'Parcours');
  addPage(`/${p.slug}/`, layout({
    title: p.title,
    metaDescription: p.metaDescription,
    urlPath: `/${p.slug}/`,
    content,
    breadcrumbs: [{ name: p.nav, url: `/${p.slug}/` }]
  }), '0.9');
}

/* Guides */

/* Ancre stable dérivée d'un titre de section (sommaire actif des guides). */
const DIACRITIQUES = new RegExp('[\\u0300-\\u036f]', 'g');
function anchorOf(txt, used) {
  let id = txt.toLowerCase().normalize('NFD').replace(DIACRITIQUES, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
  const base = id;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/* Les deux guides qui hébergent un outil interactif : l'Article reste l'entité
 * principale de la page, l'outil est déclaré à part (voir outilLd). */
const OUTILS_DE_GUIDE = {
  'plafond-ressources-logement-social': {
    nom: 'Simulateur de plafonds de ressources du logement social',
    description: "Vérifie si les revenus d'un foyer passent sous les plafonds PLAI, PLUS, PLS ou du logement intermédiaire, d'après sa commune de France métropolitaine et sa composition.",
    urlPath: '/guides/plafond-ressources-logement-social/',
    ancre: 'simulateur',
    fonctions: [
      'Verdict PLAI, PLUS, PLS ou logement intermédiaire',
      'Zonage appliqué automatiquement à partir de la commune',
      'Barèmes officiels à jour, sans inscription, calcul dans votre navigateur',
    ],
  },
  'encadrement-des-loyers-paris': {
    nom: "Vérificateur d'encadrement des loyers à Paris",
    description: 'Compare un loyer parisien aux loyers de référence officiels, par quartier, nombre de pièces, époque de construction et meublé ou non.',
    urlPath: '/guides/encadrement-des-loyers-paris/',
    ancre: 'verifier',
    fonctions: [
      'Comparaison au loyer de référence majoré',
      'Grille officielle des 80 quartiers parisiens',
      'Verdict immédiat, sans inscription, calcul dans votre navigateur',
    ],
  },
};



/* Barre « résumer avec l'IA » : liens profonds pré-remplis vers les cinq
 * assistants. Patterns et pièges : skill `barre-resume-ia`, qui fait foi.
 * Double rôle : service au lecteur pressé, et GEO : chaque clic fait lire
 * l'URL canonique du guide par un assistant, citation à la clé. Liens
 * utilitaires, pas éditoriaux, d'où le nofollow. Périmètre : les guides FR
 * et EN uniquement (pages rédactionnelles ; outils et annuaires exclus). */
/* Encadré « L'essentiel » : la réponse avant le développement. Tactique GEO
 * centrale 2026 (les moteurs IA découpent la page en passages et citent
 * celui qui répond directement) et service au lecteur. Contenu : champ tldr
 * du guide (guides.json / en.json), 3 phrases autoportantes SANS FAIT
 * NOUVEAU : tout chiffre d'un tldr existe dans le corps du guide (contrôle
 * mécanique à l'intégration). Optionnel : guide sans tldr, pas d'encadré. */
function tldrBloc(tldr, en) {
  if (!tldr || !tldr.length) return '';
  return `<div class="tldr" role="note" aria-label="${en ? 'Key facts' : "L'essentiel du guide"}">
<p class="tldr-titre">${en ? 'In short' : "L'essentiel"}</p>
<ul>${tldr.map(t => `<li>${inline(t, en)}</li>`).join('')}</ul>
</div>`;
}

/* Suites de lecture : ce que le lecteur a le plus de chances de vouloir faire
 * juste après CE guide. Sélection éditoriale (champ `suite` de guides.json,
 * contrôlée au démarrage), jamais les trois premiers guides du tableau, qui
 * concentraient tous les liens sur les mêmes pages. Placé après la FAQ et
 * AVANT les sources : la suite du parcours passe avant la bibliographie.
 * Cartes et non pastilles : cible tactile confortable et titre entier lisible. */
function suiteBloc(g) {
  const cards = (g.suite || []).map(c => {
    const cible = GUIDES.find(x => x.slug === c);
    const url = cible ? `/guides/${cible.slug}/` : c;
    const hors = cible ? null : SUITES_HORS_GUIDES[c];
    const titre = cible ? cible.h1 : hors.titre;
    const resume = cible ? premierePhrase(cible.metaDescription) : hors.resume;
    const th = themeOf(cible ? (cible.parcours && cible.parcours[0]) : hors.theme);
    return `
    <a class="card card-guide" href="${url}" style="${themeStyle(th)}">
      <span class="card-icon card-icon-sm">${icon(cible ? cible.slug : hors.icone, th.c)}</span>
      <div><h3>${esc(titre)}</h3>
      <p>${esc(resume)}</p></div>
    </a>`;
  }).join('');
  return `<section class="suite" aria-labelledby="suite-t">
<h2 id="suite-t">Et maintenant&nbsp;?</h2>
<div class="grid grid-suite">${cards}</div>
</section>`;
}

function barreIa(urlPath, en) {
  const url = SITE.baseUrl + urlPath;
  const invite = en
    ? `Read ${url} and give me a clear summary: who qualifies, the amounts, and the step-by-step process. Then answer my questions about it.`
    : `Lis ${url} et fais-m'en un résumé clair : qui est concerné, les montants, les démarches pas à pas. Puis réponds à mes questions dessus.`;
  const q = encodeURIComponent(invite);
  const nt = en ? 'new tab' : 'nouvel onglet';
  /* Patterns mesurés en navigateur (skill `barre-resume-ia`).
   * ⚠️ PAS de puce Mistral (décision du 01/11/2026, Mickaël, sur les trois
   * sites) : chat.mistral.ai renvoie désormais vers sa page de connexion dès
   * qu'une invite arrive par ?q= (mesuré dans deux navigateurs ; sans ?q=,
   * l'accueil reste ouvert sans compte), et rien ne garantit que l'invite
   * revienne après connexion. Il était le meilleur parcours en 08/2026.
   * ⚠️ PAS de puce Gemini (décision du 08/08/2026, Mickaël) : aucun envoi
   * d'invite par URL n'existe côté gemini.google.com, ni ?q= ni ?prompt= ne
   * remplissent le composer (remesuré dans un Chrome connecté au compte
   * Google ; les solutions qui circulent sont des extensions de navigateur,
   * hors de portée d'un visiteur).
   * Google AI et Grok ajoutés le 16/12/2026 (demande de Mickaël, après le site
   * MKZ). « Google AI » ouvre le Mode IA de Google (udm=50), qui demande une
   * confirmation avant de répondre ; la puce porte le nom du service où elle
   * mène, jamais « Gemini ». Grok sans compte demande parfois une inscription.
   * ⚠️ ChatGPT (corrigé le 08/08/2026, deux conditions CUMULATIVES) : « q »
   * SEUL, jamais hints=search (ChatGPT le consomme, réécrit l'URL pour l'en
   * retirer et emporte q au passage), ET un rel contenant noreferrer (avec un
   * referrer tiers il refuse de soumettre, garde anti-abus). D'où le rel réglé
   * par assistant : les deux autres sont mesurés verts SANS noreferrer, le
   * généraliser changerait les conditions de mesures déjà vertes. */
  const chips = [
    ['Claude', 'claude', `https://claude.ai/new?q=${q}`],
    ['ChatGPT', 'chatgpt', `https://chatgpt.com/?q=${q}`, 'noopener noreferrer nofollow'],
    ['Perplexity', 'perplexity', `https://www.perplexity.ai/search?q=${q}`],
    ['Google AI', 'google', `https://www.google.com/search?udm=50&amp;q=${q}`],
    ['Grok', 'grok', `https://grok.com/?q=${q}`],
  ].map(([nom, cle, href, rel]) => `<a class="chip-ia" data-resume-ia="${cle}" href="${href}" target="_blank" rel="${rel || 'noopener nofollow'}" aria-label="${en ? `Summarize with ${nom} (${nt})` : `Résumer avec ${nom} (${nt})`}">${nom}</a>`).join('\n  ');
  return `<div class="barre-ia" role="group" aria-label="${en ? 'Summarize this guide with an AI assistant' : 'Résumer ce guide avec une intelligence artificielle'}">
  <span class="barre-ia-titre">${en ? 'In a hurry? Have your AI assistant read it:' : 'Pressé&nbsp;? Faites-le lire à votre assistant IA&nbsp;:'}</span>
  ${chips}
</div>`;
}

for (const g of GUIDES) {
  const usedIds = new Set(['faq', 'verifier', 'simulateur', 'suite-t']);
  const tocItems = [];
  /* Cadence d'action tenue par le gabarit, jamais par les contenus : après
   * ~4 500 caractères de texte de sections sans action, un rappel vers
   * l'outil (celui de la page pour les deux guides-outils, sinon le
   * diagnostic). Jamais après la dernière section : le rappel pré-FAQ prend
   * le relais, sinon deux encadrés se suivraient. */
  const rappels = RAPPELS_OUTIL[g.slug] || RAPPELS_MILIEU;
  /* Le cumul part du texte déjà servi avant les sections (fil d'Ariane, h1,
   * chapo, essentiel, titres du sommaire, barre IA ≈ 300 car.) : sans lui,
   * le premier rappel arrivait un à deux écrans trop tard. */
  let cumulTexte = (g.h1 || '').length * 2 + (g.intro || '').length
    + (g.tldr || []).join(' ').length
    + g.sections.reduce((n, x) => n + x.h2.length, 0) + 300;
  let iRappel = 0;
  const sections = g.sections.map((s, iSection) => {
    const id = anchorOf(s.h2, usedIds);
    tocItems.push(`<li><a href="#${id}">${esc(s.h2)}</a></li>`);
    let html = `<h2 id="${id}">${esc(s.h2)}</h2>`;
    if (s.paragraphs) html += s.paragraphs.map(t => `<p>${inline(t)}</p>`).join('');
    if (s.bullets) html += listeHtml(s.bullets, inline);
    /* Les tableaux de guides sont COMPARATIFS : leur ordre porte du sens
     * (priorités P1→P4, dispositif générique avant ses déclinaisons…), le trier
     * détruirait l'information. Tri désactivé par défaut, activable au cas par
     * cas avec "triable": true si un guide porte un vrai tableau de données. */
    if (s.table) html += tableauGuide(`<div class="table-wrap"><table class="data${s.table.triable ? '' : ' nosort'}">
  <caption class="visually-hidden">${esc(s.table.caption)}</caption>
  <thead><tr>${s.table.headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${s.table.rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody>
</table></div>`, s.table.rows);
    if (s.encadre) html += encadrePartenaire(s.encadre, false);
    cumulTexte += html.replace(/<[^>]+>/g, ' ').length;
    /* Pas de rappel collé à un encadré de service privé : il attend la section suivante. */
    if (cumulTexte >= 4200 && !s.encadre && iRappel < rappels.length && iSection < g.sections.length - 1) {
      html += rappelBloc(rappels[iRappel++]);
      cumulTexte = 0;
    }
    return html;
  }).join('');
  const faqHtml = g.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
  const srcHtml = g.sourcesOfficielles.map(s => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a></li>`).join('');
  const related = PARCOURS.filter(p => g.parcours.includes(p.slug))
    .map(p => `<a class="pill" href="/${p.slug}/">${esc(p.nav)}</a>`).join(' ');
  const t = guideTheme(g);
  const outil = (g.slug === 'encadrement-des-loyers-paris' && ENCADREMENT) ? encadrementWidget()
    : (g.slug === 'plafond-ressources-logement-social' && PLAFONDS && LS_COMMUNES) ? plafondsWidget() + plafondsTables()
      : '';
  /* L'ancre et le libellé suivent l'outil de CE guide : le simulateur de
   * plafonds vit sous #simulateur (l'ancien #verifier commun envoyait le
   * sommaire du guide plafonds vers une ancre inexistante, avec un libellé
   * « loyer » pour un outil d'éligibilité). */
  if (outil) tocItems.unshift(g.slug === 'plafond-ressources-logement-social'
    ? '<li><a href="#simulateur">Vérifier votre éligibilité</a></li>'
    : '<li><a href="#verifier">Vérifier votre loyer</a></li>');
  tocItems.push('<li><a href="#faq">Questions fréquentes</a></li>');
  /* Sommaire actif : sticky en desktop, replié en mobile par un micro-script
   * placé JUSTE APRÈS le nav (repli avant le paint du corps : pas de flash) ;
   * sans JS, il reste déplié : fallback sain. Le scroll-spy en fin de page
   * pose .on + aria-current="location" sur l'entrée visible. */
  const content = `
<div class="lecture-bar" aria-hidden="true"></div>
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/guides/">Guides</a> › ${esc(g.h1)}</nav>
<article>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon(g.slug, t.c)}</span>
  <div>
    <p class="kicker">Guide pratique</p>
    ${h1Guide(g.h1)}
    <p class="lead">${esc(g.intro)}</p>
    <p class="maj">Mis à jour le ${dateFrOf(DATES_GUIDES.fr[g.slug].modifie)}</p>
  </div>
</header>
${barreIa(`/guides/${g.slug}/`, false)}
<div class="guide-layout">
<nav class="guide-toc" aria-label="Sommaire du guide"><details class="toc-box" open><summary>Dans ce guide</summary><ol>${tocItems.join('')}</ol></details></nav>
<script>if(!matchMedia('(min-width:1020px)').matches){var tocD=document.querySelector('.guide-toc details');if(tocD)tocD.removeAttribute('open')}</script>
<div class="guide-body">
${mentionRemuneration(g, false)}${tldrBloc(g.tldr, false)}${outil}
${sections}
${rappelBloc(RAPPEL_AVANT_FAQ)}
<section class="faq" id="faq"><h2>Questions fréquentes</h2>${faqHtml}</section>
${suiteBloc(g)}
<p class="pills"><strong>Parcours liés&nbsp;:</strong> ${related}</p>
<section class="notice"><h2>Sources officielles</h2><ul class="sources">${srcHtml}</ul></section>
</div>
</div>
</article>
<button type="button" class="haut-page" hidden aria-label="Revenir en haut de la page">↑</button>
<script>
(function(){
var toc=document.querySelector('.guide-toc');if(!toc)return;
var links={},ordre=[],vis={},cur=null;
toc.querySelectorAll('a[href^="#"]').forEach(function(a){var id=a.getAttribute('href').slice(1);links[id]=a;ordre.push(id)});
function on(id){var a=links[id];if(!a||a===cur)return;
 if(cur){cur.classList.remove('on');cur.removeAttribute('aria-current')}
 cur=a;a.classList.add('on');a.setAttribute('aria-current','location')}
/* Bande d'activation : tiers haut du viewport (un h2 posé en haut de page
 * par un clic sommaire reste dedans) ; on surligne toujours la PLUS HAUTE
 * section visible dans l'ordre du sommaire, jamais la dernière notifiée. */
var io=new IntersectionObserver(function(es){
 es.forEach(function(en){vis[en.target.id]=en.isIntersecting});
 for(var i=0;i<ordre.length;i++){if(vis[ordre[i]]){on(ordre[i]);return}}
},{rootMargin:'0px 0px -65% 0px'});
ordre.forEach(function(id){var el=document.getElementById(id);if(el)io.observe(el)});
toc.addEventListener('click',function(e){var a=e.target.closest('a[href^="#"]');if(a)on(a.getAttribute('href').slice(1))});
if(location.hash&&links[location.hash.slice(1)])on(location.hash.slice(1));
})();
/* Retour en haut : apparaît après 2 écrans de défilement (guides jusqu'à
 * 19 écrans mobiles, sans autre échappatoire que le pouce). scrollTo
 * respecte scroll-behavior:smooth, lui-même sous no-preference uniquement ;
 * le focus est rendu au h1 pour les lecteurs d'écran. */
(function(){
var hp=document.querySelector('.haut-page');if(!hp)return;
addEventListener('scroll',function(){var v=scrollY>innerHeight*2;if(v===hp.hidden)hp.hidden=!v},{passive:true});
hp.addEventListener('click',function(){scrollTo(0,0);var h1=document.querySelector('h1');if(h1){h1.setAttribute('tabindex','-1');h1.focus({preventScroll:true})}});
})();
</script>`;
  pushIndex(g.h1, `/guides/${g.slug}/`, g.metaDescription, 'Guide');
  addPage(`/guides/${g.slug}/`, layout({
    title: g.title,
    metaDescription: g.metaDescription,
    urlPath: `/guides/${g.slug}/`,
    content,
    breadcrumbs: [{ name: 'Guides', url: '/guides/' }, { name: g.h1, url: `/guides/${g.slug}/` }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: g.h1,
      description: g.metaDescription,
      ...(g.tldr && g.tldr.length ? { abstract: g.tldr.join(' ') } : {}),
      datePublished: DATES_GUIDES.fr[g.slug].publie,
      dateModified: DATES_GUIDES.fr[g.slug].modifie,
      inLanguage: 'fr-FR',
      mainEntityOfPage: `${SITE.baseUrl}/guides/${g.slug}/`,
      image: `${SITE.baseUrl}/og-image.png`,
      author: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl },
      publisher: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl, logo: { '@type': 'ImageObject', url: `${SITE.baseUrl}/og-image.png` } }
    }, {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: g.faq.map(f => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a }
      }))
    }].concat(OUTILS_DE_GUIDE[g.slug] ? [outilLd(OUTILS_DE_GUIDE[g.slug])] : [])
  }), '0.8', DATES_GUIDES.fr[g.slug].modifie);
}

/* Hub des guides : cible du fil d'Ariane « Guides » et page de maillage. */
(function buildGuidesHub() {
  const cards = GUIDES.map(g => {
    const t = guideTheme(g);
    return `
  <a class="card card-guide" href="/guides/${g.slug}/" style="${themeStyle(t)}">
    <span class="card-icon card-icon-sm">${icon(g.slug, t.c)}</span>
    <div><h3>${esc(g.h1)}</h3>
    <p>${esc(premierePhrase(g.metaDescription))}</p></div>
  </a>`;
  }).join('');
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Guides</nav>
<header class="page-head" style="${themeStyle(themeOf())}">
  <span class="page-head-icon">${icon('annuaire', PAL.bleu)}</span>
  <div>
    <h1>Les guides pratiques du&nbsp;logement</h1>
    <p class="lead">${GUIDES.length} guides pour activer les bons dispositifs dans le bon ordre&nbsp;: garanties, aides, logement social, encadrement des loyers. La plupart valent partout en France et disent ce qui change selon le lieu&nbsp;; tous renvoient vers les sources officielles qui font foi.</p>
  </div>
  ${illu('illu-guides', 'Illustration : un personnage consulte une carte à un carrefour de panneaux indiquant différents logements', 952, 'eager')}
</header>
${RAPPEL_HAUT}
<h2 class="visually-hidden">Tous les guides</h2>
<div class="grid grid-guides">${cards}</div>`;
  pushIndex('Les guides pratiques', '/guides/', `Les ${GUIDES.length} guides du logement.`, 'Page');
  addPage('/guides/', layout({
    title: `Guides du logement en France : aides et démarches`,
    metaDescription: `${GUIDES.length} guides pratiques pour se loger en France : Visale, dossier, logement social, DALO, FJT, encadrement des loyers… avec les sources officielles.`,
    urlPath: '/guides/',
    content,
    breadcrumbs: [{ name: 'Guides', url: '/guides/' }],
  }), '0.7');
})();

/* ---------------------- Section anglaise (/en/) ----------------------
 * 7 pages : accueil, hub, 5 guides adaptés des guides français déjà
 * fact-checkés (Visale, garant, DossierFacile, bail mobilité,
 * encadrement). Les volumes de recherche purement anglophones sont
 * faibles : cette section joue l'audience expat (3e cible du site) et
 * la citabilité par les moteurs IA interrogés en anglais, pas la SERP
 * classique. Tout fait nouveau doit être vérifié avant d'entrer ici. */

/* Guides anglais : même mécanique que les guides français (sommaire
 * actif, scroll-spy, FAQ, sources), chrome et libellés traduits. */
for (const g of EN.guides) {
  const frGuide = GUIDES.find(x => x.slug === g.frSlug);
  if (!frGuide) throw new Error(`en.json : frSlug inconnu « ${g.frSlug} » (guide ${g.slug})`);
  const usedIds = new Set(['faq', 'suite-t']);
  const tocItems = [];
  const sections = g.sections.map(s => {
    const id = anchorOf(s.h2, usedIds);
    tocItems.push(`<li><a href="#${id}">${esc(s.h2)}</a></li>`);
    /* Même mécanique que les guides français : paragraphes puis puces. */
    let html = `<h2 id="${id}">${esc(s.h2)}</h2>`;
    if (s.paragraphs) html += s.paragraphs.map(t => `<p>${inlineEn(t)}</p>`).join('');
    if (s.bullets) html += listeHtml(s.bullets, inlineEn);
    if (s.encadre) html += encadrePartenaire(s.encadre, true);
    return html;
  }).join('');
  tocItems.push('<li><a href="#faq">Frequently asked questions</a></li>');
  const faqHtml = g.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
  const srcHtml = g.sourcesOfficielles.map(s => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a></li>`).join('');
  /* Même règle que côté français : suites de lecture choisies (champ `suite`
   * de en.json), pas les trois premiers guides du tableau. */
  const suiteEn = (g.suite || []).map(s => EN.guides.find(x => x.slug === s)).filter(Boolean);
  if (suiteEn.length !== (g.suite || []).length) throw new Error(`en.json : suite inconnue sur ${g.slug}`);
  const suiteCards = suiteEn.map(x => {
    const th = guideTheme(x);
    return `
    <a class="card card-guide" href="/en/guides/${x.slug}/" style="${themeStyle(th)}">
      <span class="card-icon card-icon-sm">${icon(x.frSlug, th.c)}</span>
      <div><h3>${esc(x.h1)}</h3>
      <p>${esc(premierePhrase(x.metaDescription))}</p></div>
    </a>`;
  }).join('');
  const t = guideTheme(g);
  const frUrl = `/guides/${g.frSlug}/`;
  const content = `
<div class="lecture-bar" aria-hidden="true"></div>
<nav class="breadcrumb"><a href="/en/">Home</a> › <a href="/en/guides/">Guides</a> › ${esc(g.h1)}</nav>
<article>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon(g.frSlug, t.c)}</span>
  <div>
    <p class="kicker">Practical guide</p>
    ${h1Guide(g.h1)}
    <p class="lead">${esc(g.intro)}</p>
    <p class="maj">Updated ${dateEnOf(DATES_GUIDES.en[g.slug].modifie)}</p>
  </div>
</header>
${barreIa(`/en/guides/${g.slug}/`, true)}
<div class="guide-layout">
<nav class="guide-toc" aria-label="Guide contents"><details class="toc-box" open><summary>In this guide</summary><ol>${tocItems.join('')}</ol></details></nav>
<script>if(!matchMedia('(min-width:1020px)').matches){var tocD=document.querySelector('.guide-toc details');if(tocD)tocD.removeAttribute('open')}</script>
<div class="guide-body">
${mentionRemuneration(g, true)}${tldrBloc(g.tldr, true)}${sections}
<section class="faq" id="faq"><h2>Frequently asked questions</h2>${faqHtml}</section>
${suiteCards ? `<section class="suite" aria-labelledby="suite-t">
<h2 id="suite-t">What to read next</h2>
<div class="grid grid-suite">${suiteCards}</div>
</section>` : ''}
<p class="pills"><strong>En français&nbsp;:</strong> <a class="pill" href="${frUrl}" lang="fr" hreflang="fr">${esc(frGuide.h1.replace(/\s*:\s.*$/, ''))}</a></p>
<section class="notice"><h2>Official sources</h2><ul class="sources">${srcHtml}</ul></section>
</div>
</div>
</article>
<button type="button" class="haut-page" hidden aria-label="Back to the top of the page">↑</button>
<script>
(function(){
var toc=document.querySelector('.guide-toc');if(!toc)return;
var links={},ordre=[],vis={},cur=null;
toc.querySelectorAll('a[href^="#"]').forEach(function(a){var id=a.getAttribute('href').slice(1);links[id]=a;ordre.push(id)});
function on(id){var a=links[id];if(!a||a===cur)return;
 if(cur){cur.classList.remove('on');cur.removeAttribute('aria-current')}
 cur=a;a.classList.add('on');a.setAttribute('aria-current','location')}
var io=new IntersectionObserver(function(es){
 es.forEach(function(en){vis[en.target.id]=en.isIntersecting});
 for(var i=0;i<ordre.length;i++){if(vis[ordre[i]]){on(ordre[i]);return}}
},{rootMargin:'0px 0px -65% 0px'});
ordre.forEach(function(id){var el=document.getElementById(id);if(el)io.observe(el)});
toc.addEventListener('click',function(e){var a=e.target.closest('a[href^="#"]');if(a)on(a.getAttribute('href').slice(1))});
if(location.hash&&links[location.hash.slice(1)])on(location.hash.slice(1));
})();
/* Retour en haut : apparaît après 2 écrans de défilement (guides jusqu'à
 * 19 écrans mobiles, sans autre échappatoire que le pouce). scrollTo
 * respecte scroll-behavior:smooth, lui-même sous no-preference uniquement ;
 * le focus est rendu au h1 pour les lecteurs d'écran. */
(function(){
var hp=document.querySelector('.haut-page');if(!hp)return;
addEventListener('scroll',function(){var v=scrollY>innerHeight*2;if(v===hp.hidden)hp.hidden=!v},{passive:true});
hp.addEventListener('click',function(){scrollTo(0,0);var h1=document.querySelector('h1');if(h1){h1.setAttribute('tabindex','-1');h1.focus({preventScroll:true})}});
})();
</script>`;
  addPage(`/en/guides/${g.slug}/`, layoutEn({
    title: g.title,
    metaDescription: g.metaDescription,
    urlPath: `/en/guides/${g.slug}/`,
    content,
    breadcrumbs: [{ name: 'Guides', url: '/en/guides/' }, { name: g.h1, url: `/en/guides/${g.slug}/` }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: g.h1,
      description: g.metaDescription,
      ...(g.tldr && g.tldr.length ? { abstract: g.tldr.join(' ') } : {}),
      datePublished: DATES_GUIDES.en[g.slug].publie,
      dateModified: DATES_GUIDES.en[g.slug].modifie,
      inLanguage: 'en',
      mainEntityOfPage: `${SITE.baseUrl}/en/guides/${g.slug}/`,
      image: `${SITE.baseUrl}/og-image.png`,
      author: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl },
      publisher: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl, logo: { '@type': 'ImageObject', url: `${SITE.baseUrl}/og-image.png` } }
    }, {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: g.faq.map(f => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a }
      }))
    }]
  }), '0.7', DATES_GUIDES.en[g.slug].modifie);
}

/* Hub anglais des guides : cible du fil d'Ariane « Guides » côté /en/. */
(function buildGuidesHubEn() {
  const cards = EN.guides.map(g => {
    const t = guideTheme(g);
    return `
  <a class="card card-guide" href="/en/guides/${g.slug}/" style="${themeStyle(t)}">
    <span class="card-icon card-icon-sm">${icon(g.frSlug, t.c)}</span>
    <div><h3>${esc(g.h1)}</h3>
    <p>${esc(premierePhrase(g.metaDescription))}</p></div>
  </a>`;
  }).join('');
  const content = `
<nav class="breadcrumb"><a href="/en/">Home</a> › Guides</nav>
<header class="page-head" style="${themeStyle(themeOf())}">
  <span class="page-head-icon">${icon('annuaire', PAL.bleu)}</span>
  <div>
    <h1>${esc(EN.hub.h1)}</h1>
    <p class="lead">${esc(EN.hub.lead)}</p>
  </div>
</header>
<h2 class="visually-hidden">All guides in English</h2>
<div class="grid grid-guides">${cards}</div>
<section class="notice">
  <h2>Looking for more?</h2>
  <p>${esc(EN.home.frenchSite.replace(/\b\d+ practical guides\b/, `${GUIDES.length} practical guides`))} <a href="/guides/" lang="fr" hreflang="fr">Voir les ${GUIDES.length} guides en français</a>.</p>
</section>`;
  addPage('/en/guides/', layoutEn({
    title: EN.hub.title,
    metaDescription: EN.hub.metaDescription,
    urlPath: '/en/guides/',
    content,
    breadcrumbs: [{ name: 'Guides', url: '/en/guides/' }],
  }), '0.6');
})();

/* Accueil anglais */
(function buildHomeEn() {
  const guideCards = EN.guides.map(g => {
    const t = guideTheme(g);
    return `
  <a class="card card-guide" href="/en/guides/${g.slug}/" style="${themeStyle(t)}">
    <span class="card-icon card-icon-sm">${icon(g.frSlug, t.c)}</span>
    <div><h3>${esc(g.h1)}</h3>
    <p>${esc(premierePhrase(g.metaDescription))}</p></div>
  </a>`;
  }).join('');
  const steps = EN.home.steps.map(s => `<div class="step"><h3>${esc(s.h3)}</h3><p>${esc(s.text)}</p></div>`).join('');
  const content = `
<section class="hero">
  <div class="hero-text">
    <h1>${esc(EN.home.h1)}</h1>
    <p class="lead">${esc(EN.home.lead)}</p>
    <p class="hero-actions"><a class="btn" href="/en/guides/visale-guarantee/">Start here: your free guarantor</a><a class="btn btn-ghost" href="/en/guides/">All guides in English</a></p>
  </div>
  <div class="hero-illo">${skyline()}</div>
</section>
<section>
  <h2>The guides</h2>
  <div class="grid grid-guides">${guideCards}</div>
</section>
<section>
  <h2>How renting works here, in three moves</h2>
  <div class="steps">${steps}</div>
</section>
<section class="notice">
  <h2>The rest of the site is in French</h2>
  <p>${esc(EN.home.frenchSite.replace(/\b\d+ practical guides\b/, `${GUIDES.length} practical guides`))}</p>
  <p class="pills"><a class="pill" href="/" lang="fr" hreflang="fr">Accueil en français</a> <a class="pill" href="/diagnostic/" lang="fr" hreflang="fr">Diagnostic logement (2 min)</a> <a class="pill" href="/outils/" lang="fr" hreflang="fr">Outils gratuits</a> <a class="pill" href="/logement-social/delais/" lang="fr" hreflang="fr">Observatoire des délais</a></p>
</section>
<section class="notice">
  <h2>Who we are</h2>
  <p>${esc(EN.home.about)}</p>
</section>`;
  addPage('/en/', layoutEn({
    title: EN.home.title,
    metaDescription: EN.home.metaDescription,
    urlPath: '/en/',
    content,
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: EN.home.title,
      url: `${SITE.baseUrl}/en/`,
      description: EN.home.metaDescription,
      inLanguage: 'en',
      isPartOf: { '@type': 'WebSite', name: SITE.name, url: SITE.baseUrl }
    }]
  }), '0.8');
})();

/* Annuaire */
(function buildAnnuaire() {
  const cats = ANNUAIRE.categories.map(c => `
  <section id="${c.id}">
    <h2>${esc(c.titre)}</h2>
    <ul class="sources">${c.sources.map(s => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.nom)}</a> · ${esc(s.desc)}</li>`).join('')}</ul>
  </section>`).join('');
  const notres = [
    CROUS && { u: '/residences-crous/', t: `Résidences CROUS (${CROUS.records.length})`, d: 'Les résidences universitaires publiques d’Île-de-France : adresses, services, contact.' },
    FJT && { u: '/foyers-jeunes-travailleurs/', t: `Foyers de jeunes travailleurs (${FJT.records.length})`, d: 'Les FJT franciliens pour les 16-25 ans (jusqu’à 30 ans) : adresses et téléphones.' },
    FJT_FRANCE && { u: '/foyers-jeunes-travailleurs/france/', t: `Foyers de jeunes travailleurs hors Île-de-France (${FJT_FRANCE.records.length})`, d: 'Lyon, Marseille, Toulouse, Bordeaux, Lille, Nantes, Rennes, Montpellier et leurs départements : adresses vérifiées et candidature.' },
    RES_AUTONOMIE && { u: '/residences-autonomie/', t: `Résidences autonomie (${RES_AUTONOMIE.records.length})`, d: 'Les résidences pour seniors autonomes, aux loyers modérés.' },
    PUBLICATION.delais.length && { u: '/logement-social/delais/france/', t: 'Délais du logement social par département', d: "L'attente et la demande dans toute la métropole, avec le détail par commune de huit départements." },
    LS_COMMUNES && { u: '/logement-social/chiffres/', t: 'Le logement social en chiffres', d: 'Parc, loyers moyens, vacance et taux SRU, commune par commune.' },
  ].filter(Boolean);
  const notresBlock = notres.length ? `
  <section class="notice">
    <h2>Nos annuaires, construits sur les données publiques</h2>
    <ul class="sources">${notres.map(n => `<li><a href="${n.u}">${esc(n.t)}</a> · ${esc(n.d)}</li>`).join('')}</ul>
  </section>` : '';
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Annuaire</nav>
<header class="page-head" style="${themeStyle(themeOf())}">
  <span class="page-head-icon">${icon('annuaire', PAL.bleu2)}</span>
  <div>
    <p class="kicker">Annuaire</p>
    <h1>${esc(ANNUAIRE.h1)}</h1>
    <p class="lead">${esc(ANNUAIRE.intro)}</p>
  </div>
</header>
${RAPPEL_HAUT}
${notresBlock}
${cats}`;
  pushIndex(ANNUAIRE.h1, '/annuaire/', ANNUAIRE.metaDescription, 'Annuaire');
  addPage('/annuaire/', layout({
    title: ANNUAIRE.title,
    metaDescription: ANNUAIRE.metaDescription,
    urlPath: '/annuaire/',
    content,
    breadcrumbs: [{ name: 'Annuaire', url: '/annuaire/' }]
  }), '0.9');
})();

/* ------------------ Pages données (Phase 2 open data) ------------------ */

/* ---- Liens latéraux entre pages d'un même département ----
 * Un visiteur qui regarde les FJT du 93 cherche à se loger DANS LE 93 : les
 * résidences CROUS, les résidences autonomie et les chiffres du logement
 * social du même département sont la suite naturelle de sa recherche, et
 * c'étaient jusqu'ici les seules pages du site qu'aucun lien ne reliait.
 * Le compte affiché est celui des données, jamais un ordre de grandeur ;
 * une famille sans adresse dans ce département n'est pas proposée. */
const FAMILLES_DEP = [
  { base: 'residences-crous', titre: 'Résidences CROUS', theme: 'etudiant', icone: 'etudiant', data: () => CROUS, france: () => CROUS_FRANCE, famille: 'crous', mot: (n) => `${n} résidence${n > 1 ? 's' : ''} universitaire${n > 1 ? 's' : ''}` },
  { base: 'foyers-jeunes-travailleurs', titre: 'Foyers de jeunes travailleurs', theme: 'etudiant', icone: 'foyer-jeune-travailleur', data: () => FJT, france: () => FJT_FRANCE, famille: 'fjt', mot: (n) => `${n} foyer${n > 1 ? "s" : ""} pour les jeunes actifs et alternants` },
  { base: 'residences-autonomie', titre: 'Résidences autonomie', theme: 'logement-social', icone: 'logement-social', data: () => RES_AUTONOMIE, france: () => null, famille: 'autonomie', mot: (n) => `${n} résidence${n > 1 ? 's' : ''} pour seniors autonomes` },
];

function ressourcesDep(dep, sauf) {
  const cartes = FAMILLES_DEP.filter(f => f.base !== sauf && PUBLICATION[f.famille].includes(dep)).map(f => {
    const d = DEPS_IDF.includes(dep) ? f.data() : f.france();
    if (!d) return '';
    const n = d.records.filter(r => r.dep === dep).length;
    if (!n) return '';
    const th = themeOf(f.theme);
    return `
  <a class="card card-parcours" href="/${f.base}/${DEP_SLUGS[dep]}/" style="${themeStyle(th)}">
    <h3>${esc(f.titre)}</h3>
    <p>${esc(f.mot(n))} ${esc(DEP_PREP[dep])}</p>
    <span class="card-cta"><span class="cta-label">Voir les adresses</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`;
  }).filter(Boolean);
  if (sauf !== 'logement-social/delais' && PUBLICATION.delais.includes(dep)) {
    cartes.push(`
  <a class="card card-parcours" href="/logement-social/delais/${DEP_SLUGS[dep]}/" style="${themeStyle(themeOf('logement-social'))}">
    <h3>Le logement social${FICHES_DEP[dep] ? ` à ${esc(FICHES_DEP[dep].ville)} et alentour` : ''}</h3>
    <p>Délai d'attente, demandes et loyers, commune par commune</p>
    <span class="card-cta"><span class="cta-label">Voir les délais</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`);
  }
  if (sauf !== 'logement-social/chiffres' && LS_COMMUNES && PUBLICATION.chiffres.includes(dep)) {
    const n = LS_COMMUNES.records.filter(r => r.dep === dep && (dep === '75' ? r.arrondissement : !r.arrondissement)).length;
    if (n) {
      const th = themeOf('logement-social');
      cartes.push(`
  <a class="card card-parcours" href="/logement-social/chiffres/${DEP_SLUGS[dep]}/" style="${themeStyle(th)}">
    <h3>Le logement social en chiffres</h3>
    <p>Parc, loyers et vacance ${dep === '75' ? `des ${n} arrondissements` : `de ${n} communes`}</p>
    <span class="card-cta"><span class="cta-label">Voir les chiffres</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`);
    }
  }
  if (!cartes.length) return '';
  return `<section>
<h2>Se loger ${DEP_PREP[dep]}&nbsp;: les autres ressources du site</h2>
<div class="grid">${cartes.join('')}</div>
</section>`;
}

/** Bandeau source/licence commun aux pages construites sur l'open data. */
function sourceNotice(meta) {
  return `<p class="maj">${esc(meta.attribution)} · données extraites le ${esc(dateFrOf(meta.collectedAt))}. Les informations évoluent&nbsp;: vérifiez toujours auprès de l'établissement ou de la source officielle.</p>`;
}

/* JSON-LD schema.org/Dataset pour les hubs construits sur l'open data (GEO :
 * les moteurs IA et Google Dataset Search lisent licence, source et date). */
const LICENSE_URLS = {
  'Licence Ouverte / Open Licence v2.0 (Etalab)': 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
  'Licence Ouverte / Open Licence (Etalab)': 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
  'Licence Ouverte Etalab 2.0': 'https://www.etalab.gouv.fr/licence-ouverte-open-licence',
  'Open Database License (ODbL)': 'https://opendatacommons.org/licenses/odbl/1-0/',
};
function datasetLd(meta, { name, description, urlPath, zone = 'Île-de-France, France' }) {
  /* Google exige une URL (ou un CreativeWork) pour license : un libellé texte
   * déclenche « Type d'objet non valide » dans GSC. Tout libellé d'ingestion
   * doit donc exister dans LICENSE_URLS ; échec de build sinon (fail-closed). */
  const licenseUrl = LICENSE_URLS[meta.license];
  if (!licenseUrl) throw new Error(`datasetLd : licence « ${meta.license} » absente de LICENSE_URLS (${urlPath})`);
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name,
    description,
    url: SITE.baseUrl + urlPath,
    license: licenseUrl,
    creator: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl },
    isBasedOn: String(meta.sourceUrl).split(' | '),
    /* Même fuseau que la date affichée aux lecteurs (dateFrOf, heure de Paris) :
     * sans cela, une extraction de fin de soirée fait diverger machine et humain. */
    dateModified: isoFrOf(meta.collectedAt),
    spatialCoverage: zone,
    inLanguage: 'fr-FR',
  };
}

/**
 * Annuaire générique : une page hub + une page par département.
 * cfg : { data, baseSlug, iconName, themeSlug, nom, nomPluriel, title,
 *        metaDescription, h1, intro, comment (HTML), guides (slugs),
 *        renderItem (record, jeu → HTML <li>), searchCat, famille, dataFrance }
 * Le hub et ses totaux restent franciliens ; un département ouvert ailleurs
 * (publication de departements.json) reçoit sa page, lue dans dataFrance.
 */
function buildDirectory(cfg) {
  const { data, baseSlug } = cfg;
  const t = themeOf(cfg.themeSlug);
  const jeuDe = (d) => (DEPS_IDF.includes(d) ? data : cfg.dataFrance);
  const byDep = new Map(PUBLICATION[cfg.famille].map(d => [d, jeuDe(d).records.filter(r => r.dep === d)]));
  const guidePills = (cfg.guides || []).map(slug => {
    const g = GUIDES.find(x => x.slug === slug);
    return g ? `<a class="pill" href="/guides/${g.slug}/">${esc(titreCourt(g.h1))}</a>` : '';
  }).filter(Boolean).join(' ');

  /* Hub */
  const depCards = DEPS_IDF.filter(d => byDep.get(d).length).map(d => `
  <a class="card card-parcours" href="/${baseSlug}/${DEP_SLUGS[d]}/" style="${themeStyle(t)}">
    <h3>${esc(DEP_NOMS[d])} (${d})</h3>
    <p>${compteur(byDep.get(d).length)} ${byDep.get(d).length > 1 ? cfg.nomPluriel : cfg.nom}</p>
    <span class="card-cta"><span class="cta-label">Voir la liste</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`).join('');
  const hubContent = `
<nav class="breadcrumb"><a href="/">Accueil</a> › ${esc(cfg.h1)}</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon(cfg.iconName, t.c)}</span>
  <div>
    <p class="kicker">Annuaire · données publiques</p>
    ${h1Guide(cfg.h1)}
    <p class="lead">${esc(cfg.intro)}</p>
  </div>
  ${cfg.illu || ''}
</header>
${RAPPEL_HAUT}
<section>
  <h2>Choisissez votre département</h2>
  <div class="grid">${depCards}</div>
</section>
${cfg.local && horsIdf(cfg.famille).length ? `<section>
  <h2>Hors Île-de-France</h2>
  <p class="pills">${horsIdf(cfg.famille).map(d => `<a class="pill" href="/${baseSlug}/${DEP_SLUGS[d]}/">${esc(FICHES_DEP[d].ville)} et ${esc(FICHES_DEP[d].avec)} (${byDep.get(d).length})</a>`).join(' ')} <a class="pill" href="/${baseSlug}/france/">Tous les départements ouverts</a></p>
</section>` : ''}
<section class="notice">
  ${cfg.comment}
  ${guidePills ? `<p class="pills"><strong>Guides utiles&nbsp;:</strong> ${guidePills}</p>` : ''}
  ${sourceNotice(data._meta)}
</section>`;
  pushIndex(cfg.h1, `/${baseSlug}/`, cfg.metaDescription, 'Annuaire');
  addPage(`/${baseSlug}/`, layout({
    title: cfg.title,
    metaDescription: cfg.metaDescription,
    urlPath: `/${baseSlug}/`,
    content: hubContent,
    breadcrumbs: [{ name: cfg.h1, url: `/${baseSlug}/` }],
    jsonLd: [datasetLd(data._meta, { name: cfg.h1, description: cfg.metaDescription, urlPath: `/${baseSlug}/` })],
  }), '0.8');

  /* Pages département */
  for (const d of PUBLICATION[cfg.famille]) {
    const jeu = jeuDe(d);
    /* Année des données (pas de l'exécution du build) : suit les snapshots open data. */
    const anneeData = isoFrOf(jeu._meta.collectedAt || DATE_PUBLICATION).slice(0, 4);
    /* Tri par commune (par code postal à Paris : un CP = un arrondissement),
     * puis par nom : un visiteur cherche SA commune, pas l'ordre du fichier
     * source. Les ancres r-… des cartes ne changent pas. */
    const groupeDe = (r) => {
      if (d === '75' && /^75\d{3}$/.test(String(r.cp || ''))) {
        const n = parseInt(String(r.cp).slice(3), 10);
        if (n >= 1 && n <= 20) return `${n}${n === 1 ? 'er' : 'e'} arrondissement`;
      }
      return r.commune || 'Commune non précisée';
    };
    const cleTri = (r) => (d === '75' ? String(r.cp || '75999') : (r.commune || 'zzz'));
    /* Hors Île-de-France, la ville du titre passe en tête : c'est elle qu'on cherche. */
    const tete = DEPS_IDF.includes(d) || !FICHES_DEP || !FICHES_DEP[d] ? null : FICHES_DEP[d].ville;
    const items = byDep.get(d).slice().sort((a, b) =>
      (tete ? (b.commune === tete) - (a.commune === tete) : 0) || cleTri(a).localeCompare(cleTri(b), 'fr', { numeric: true }) || (a.nom || '').localeCompare(b.nom || '', 'fr'));
    if (!items.length) continue;
    /* Regroupement quand la liste est longue : sommaire ancré en tête (une
     * page annuaire montait à 26 200 px à 375 px sans un seul repère),
     * intertitres par commune, et rappel d'action tous les ~4 500 caractères
     * (même cadence de parcours que les guides). Les petites listes restent
     * plates : 12 intertitres pour 14 adresses seraient du bruit. */
    const groupes = [];
    for (const r of items) {
      const gNom = groupeDe(r);
      if (!groupes.length || groupes[groupes.length - 1].nom !== gNom) groupes.push({ nom: gNom, items: [] });
      groupes[groupes.length - 1].items.push(r);
    }
    const estGroupe = items.length >= 12 && groupes.length >= 4;
    const idDeGroupe = (nom) => 'g-' + nom.toLowerCase().normalize('NFD').replace(DIACRITIQUES, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let sommaireGroupes = '', listeHtml;
    if (estGroupe) {
      sommaireGroupes = `<nav class="pills dir-sommaire" aria-label="${d === '75' ? 'Aller directement à un arrondissement' : 'Aller directement à une commune'}">${groupes.map(gr => `<a class="pill" href="#${idDeGroupe(gr.nom)}">${esc(gr.nom)} (${gr.items.length})</a>`).join(' ')}</nav>`;
      let cumul = 0, iR = 0;
      listeHtml = groupes.map((gr, iG) => {
        let bloc = `<h2 class="dir-commune" id="${idDeGroupe(gr.nom)}">${esc(gr.nom)} <span class="dir-compte">· ${gr.items.length}</span></h2>
<ul class="dir-list" style="${themeStyle(t)}">
${gr.items.map(r => cfg.renderItem(r, jeu)).join('\n')}
</ul>`;
        cumul += bloc.replace(/<[^>]+>/g, ' ').length;
        if (cumul >= 4500 && iR < RAPPELS_MILIEU.length && iG < groupes.length - 1) {
          bloc += rappelBloc(RAPPELS_MILIEU[iR++]);
          cumul = 0;
        }
        return bloc;
      }).join('\n');
    } else {
      listeHtml = `<h2 class="dir-commune">Les adresses <span class="dir-compte">· ${items.length}</span></h2>
<ul class="dir-list" style="${themeStyle(t)}">
${items.map(r => cfg.renderItem(r, jeu)).join('\n')}
</ul>`;
    }
    const urlPath = `/${baseSlug}/${DEP_SLUGS[d]}/`;
    /* Hors Île-de-France, la page nomme la ville que les gens cherchent, et ses démarches locales. */
    const local = DEPS_IDF.includes(d) || !cfg.local ? null : cfg.local(d, items);
    const h1 = local ? local.h1 : `${cfg.nomPlurielCap} ${DEP_PREP[d]} (${d})`;
    const others = PUBLICATION[cfg.famille].filter(x => x !== d && DEPS_IDF.includes(x) === DEPS_IDF.includes(d) && byDep.get(x).length)
      .map(x => `<a class="pill" href="/${baseSlug}/${DEP_SLUGS[x]}/">${esc(DEP_NOMS[x])} (${x})</a>`).join(' ');
    const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/${baseSlug}/${local ? 'france/' : ''}">${esc(local ? local.hub : cfg.h1)}</a> › ${esc(DEP_NOMS[d])}</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon(cfg.iconName, t.c)}</span>
  <div>
    <p class="kicker">Annuaire · données publiques</p>
    ${h1Guide(h1)}
    <p class="lead">${local ? local.lead : `${compteur(items.length)} ${items.length > 1 ? cfg.nomPluriel : cfg.nom} ${DEP_PREP[d]}, d'après ${esc(jeu._meta.source.split('(')[0].trim())}.`}</p>
  </div>
</header>
${RAPPEL_HAUT}
${sommaireGroupes}
${listeHtml}
<section class="notice">
  ${local ? local.comment : cfg.comment}
  ${guidePills ? `<p class="pills"><strong>Guides utiles&nbsp;:</strong> ${guidePills}</p>` : ''}
  ${sourceNotice(jeu._meta)}
</section>
${ressourcesDep(d, baseSlug)}
${others ? `<p class="pills"><strong>Autres départements&nbsp;:</strong> ${others}${local ? ` <a class="pill" href="/${baseSlug}/france/">Toute la France</a>` : ''}</p>` : ''}`;
    for (const r of items) {
      pushIndex(r.nom, `${urlPath}#r-${r.finess || r.id}`, [r.adresse, r.cp, r.commune].filter(Boolean).join(', '), cfg.searchCat);
    }
    addPage(urlPath, layout({
      title: local ? local.title : `${cfg.titleShort} ${DEP_PREP[d]} (${d}) : ${items.length} adresses`,
      /* Un nom de département long (Pyrénées-Atlantiques) ferait dépasser 160 signes : la source saute alors. */
      metaDescription: local ? local.meta : ((m) => (`${m} ${cfg.metaSuffix}`.length <= 160 ? `${m} ${cfg.metaSuffix}` : m))(`${items.length} ${cfg.nomPluriel} ${DEP_PREP[d]} : l'annuaire ${anneeData} avec adresses, contacts et démarches de candidature.`),
      urlPath,
      content,
      breadcrumbs: [local ? { name: local.hub, url: `/${baseSlug}/france/` } : { name: cfg.h1, url: `/${baseSlug}/` }, { name: DEP_NOMS[d], url: urlPath }],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: h1,
        numberOfItems: items.length,
        /* Google exige un `item` complet dans chaque ListItem (erreur GSC
         * « Champ item manquant » sinon). Residence = sous-type de Place. */
        itemListElement: items.map((r, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: {
            '@type': 'Residence',
            name: r.nom,
            url: `${SITE.baseUrl}${urlPath}#r-${r.finess || r.id}`,
            ...(r.adresse || r.cp || r.commune ? {
              address: {
                '@type': 'PostalAddress',
                ...(r.adresse ? { streetAddress: r.adresse } : {}),
                ...(r.cp ? { postalCode: r.cp } : {}),
                ...(r.commune ? { addressLocality: r.commune } : {}),
                addressCountry: 'FR',
              },
            } : {}),
            ...(r.tel ? { telephone: r.tel } : {}),
          },
        })),
      }],
    }), '0.6');
  }
}

/* Lien « voir sur Google Maps » de chaque résidence : format documenté « Maps URLs »
   (google.com/maps/search/?api=1&query=...&query_place_id=...), qui ouvre l'application
   Google Maps sur mobile quand elle est installée et le site sinon. Deux niveaux, tous
   deux mesurés le 10/09/2026 :
   1. quand la fiche Google de la résidence a été appariée et vérifiée par
      site/ingest/ingest-place-ids.js (verdict « accepte » dans data/place-ids.json :
      fiche à moins de 150 m des coordonnées de la source officielle, adresse concordante
      au numéro près ou nom concordant avec une catégorie d'hébergement), le lien porte
      son query_place_id et Google ouvre EXACTEMENT cette fiche (nom, photos, avis,
      itinéraire) ;
   2. sinon, ou si l'identifiant a disparu (Google se replie alors sur query, mesuré
      avec un identifiant faux), la requête porte l'ADRESSE affichée et rien d'autre :
      seule forme juste à tous les coups (9 sur 9). Les coordonnées donnent une fiche
      titrée par des degrés, illisible (refusée par Mickaël) ; le nom seul fait basculer
      Google en recherche par catégorie dès qu'aucune fiche ne correspond, et envoie vers
      un AUTRE foyer (3 cas sur 9), quelle que soit la place du nom, avec ou sans
      virgules, même centrée sur nos coordonnées ; le repère nommé ?q=lat,lon(Nom) est
      ignoré.
   Fail-closed : le build refuse un verdict inconnu, un place_id mal formé, une fiche
   acceptée au-delà du seuil de distance écrit dans le fichier, une résidence en double,
   et une fiche acceptée qui ne correspond à aucune résidence des trois annuaires
   (assertion après les trois annuaires). Le libellé nomme la destination (règle du
   08/08). Remplace OpenStreetMap le 10/09/2026. */
const PLACE_IDS = (() => {
  const j = read('place-ids.json');
  const seuil = j && j._meta && j._meta.seuils && j._meta.seuils.distanceAccepteM;
  // Borne absolue écrite par l'ingestion (une fiche dont l'adresse porte le nom de la résidence
  // peut être acceptée jusqu'à 300 m sur un site étendu) ; sans elle, le seuil courant.
  const seuilMax = (j && j._meta && j._meta.seuils && j._meta.seuils.distanceMaxAccepteM) || seuil;
  if (!(seuil > 0) || !Array.isArray(j.items)) throw new Error('place-ids.json : structure inattendue (seuil de distance ou items absents)');
  const carte = new Map();
  for (const it of j.items) {
    if (!['accepte', 'a_verifier', 'aucun'].includes(it.verdict)) throw new Error(`place-ids.json : verdict inconnu « ${it.verdict} » (${it.jeu} ${it.id})`);
    if (it.verdict !== 'accepte') continue;
    if (!/^[A-Za-z0-9_-]{10,}$/.test(it.placeId || '')) throw new Error(`place-ids.json : place_id invalide pour ${it.jeu} ${it.id}`);
    if (!(it.distanceM <= seuilMax)) throw new Error(`place-ids.json : fiche acceptée à ${it.distanceM} m pour ${it.jeu} ${it.id}, au-delà de la borne de ${seuilMax} m`);
    const cle = `${it.jeu}:${it.id}`;
    if (carte.has(cle)) throw new Error(`place-ids.json : résidence en double ${cle}`);
    carte.set(cle, it.placeId);
  }
  return carte;
})();
const PLACE_IDS_SERVIS = new Set();
const placeIdDe = (jeu, id) => { const cle = `${jeu}:${id}`; const p = PLACE_IDS.get(cle) || null; if (p) PLACE_IDS_SERVIS.add(cle); return p; };
/* Exceptions (data/maps-exceptions.json) : les résidences dont Google ne résout pas l'adresse
   affichée (liste de résultats sans rapport, mesuré) et qui n'ont pas de fiche vérifiée. Pour
   elles seules, la requête porte les coordonnées de la source : repère exact, titre en degrés.
   Fail-closed : mode inconnu, entrée sans résidence, ou entrée qui doublonne une fiche
   acceptée, et le build échoue. */
const MAPS_EXCEPTIONS = (() => {
  const j = read('maps-exceptions.json');
  const carte = new Map();
  for (const it of (j && j.items) || []) {
    if (it.mode !== 'coordonnees') throw new Error(`maps-exceptions.json : mode inconnu « ${it.mode} » (${it.jeu} ${it.id})`);
    const cle = `${it.jeu}:${it.id}`;
    if (PLACE_IDS.has(cle)) throw new Error(`maps-exceptions.json : ${cle} a déjà une fiche acceptée, l'exception est de trop`);
    if (!it.motif || !it.mesure) throw new Error(`maps-exceptions.json : ${cle} sans motif ou sans date de mesure`);
    carte.set(cle, it.mode);
  }
  return carte;
})();
const MAPS_EXCEPTIONS_SERVIES = new Set();
const coordonneesDe = (jeu, id, r) => { const cle = `${jeu}:${id}`; if (!MAPS_EXCEPTIONS.has(cle)) return null; if (r.lat == null || r.lon == null) throw new Error(`maps-exceptions.json : ${cle} sans coordonnées dans la source`); MAPS_EXCEPTIONS_SERVIES.add(cle); return `${r.lat},${r.lon}`; };
// Numéros cliquables sur téléphone (LIE-06, 24/11/2026) : chaque numéro français complet
// devient un lien tel:, y compris dans « 01 40 51 37 61 / 63 » ; le reste demeure en texte.
const telLien = (t) => esc(t).replace(/(?<!\d)0[1-9](?:[ .]?\d{2}){4}(?!\d)/g, (n) => `<a href="tel:+33${n.replace(/\D/g, '').slice(1)}">${n}</a>`);
// Même règle pour les adresses mail : la source en met parfois deux dans le même champ, avec leur libellé (« Vieux Pozzo 1 : … - Vieux Pozzo 2 : … »).
const mailLien = (t) => esc(String(t).replace(/\s+/g, ' ').trim()).replace(/ :/g, '&nbsp;:').replace(/[\p{L}\d._+-]+@[\w-]+(?:\.[\w-]+)+/gu, (m) => `<a href="mailto:${m}">${m}</a>`);
// Deux établissements FINESS d'un même département portent parfois le même nom
// (trois « FJT - Résidence Sociale » à Clichy) : leur titre prend l'adresse, sans
// rien inventer, pour qu'on les distingue (CON-04, 24/11/2026).
const nomsEnDouble = new Map();
const titreFiche = (r, data) => {
  if (!nomsEnDouble.has(data)) { const n = new Map(); for (const x of data.records) { const k = x.dep + '|' + x.nom; n.set(k, (n.get(k) || 0) + 1); } nomsEnDouble.set(data, n); }
  const double = nomsEnDouble.get(data).get(r.dep + '|' + r.nom) > 1;
  return esc(r.nom) + (double && r.adresse ? ` <span class="dir-voie">(${esc(r.adresse)})</span>` : '');
};
const adresseLigne = (r) => [r.adresse, [r.cp, r.commune].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const mapsLink = (adresse, placeId, coordonnees) => (adresse ? ` · <a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(coordonnees || adresse)}${placeId ? `&amp;query_place_id=${encodeURIComponent(placeId)}` : ''}" rel="noopener" target="_blank">voir sur Google Maps</a>` : '');

if (CROUS) {
  buildDirectory({
    data: CROUS,
    famille: 'crous',
    dataFrance: CROUS_FRANCE,
    baseSlug: 'residences-crous',
    iconName: 'etudiant',
    themeSlug: 'etudiant',
    nom: 'résidence CROUS',
    nomPluriel: 'résidences CROUS',
    nomPlurielCap: 'Résidences CROUS',
    titleShort: 'Résidences CROUS',
    illu: illu('illu-residences-crous', 'Illustration : une résidence universitaire animée, étudiants et vélos'),
    title: `Résidences CROUS en Île-de-France : la liste des ${CROUS.records.length}`,
    metaDescription: `La liste des ${CROUS.records.length} résidences universitaires CROUS d'Île-de-France : adresses, services, contact et demande de logement, département par département.`,
    metaSuffix: 'Données officielles CNOUS.',
    h1: "Les résidences CROUS d'Île-de-France",
    intro: `${CROUS.records.length} résidences universitaires publiques, aux loyers les plus bas du marché francilien. Voici la liste officielle complète, avec adresses, services et liens de candidature.`,
    comment: `<h2>Comment obtenir une chambre CROUS&nbsp;?</h2>
  <p>On ne candidate pas auprès d'une résidence&nbsp;: tout passe par le <strong>Dossier social étudiant (DSE)</strong>, à constituer entre mars et mai sur messervices.etudiant.gouv.fr, puis par les vœux sur <a href="https://trouverunlogement.lescrous.fr" rel="noopener" target="_blank">trouverunlogement.lescrous.fr</a>. Une phase complémentaire ouvre début juillet (le 7 juillet en 2026) pour les logements restés vacants, accessible à tous, non-boursiers et étudiants internationaux compris.</p>`,
    guides: ['aide-logement-etudiant', 'visale', 'dossierfacile'],
    searchCat: 'Résidence CROUS',
    /* « Demander un logement » vise toujours la plateforme nationale : c'est le seul endroit
       où l'on candidate (DSE puis vœux), et le champ bookingurl du jeu CNOUS pointe des pages
       régionales d'explication qui meurent sans prévenir : mesuré le 10/09/2026, 107 des 135
       URL renseignées répondaient 404 (76 Paris, 30 Versailles, 1 Créteil), signalé par
       Mickaël sur Versailles. Le champ reste dans la donnée, il n'est plus servi. Le lien
       « site du CROUS » garde la racine du site régional (les trois répondent 200) ; contrôle
       de tous les liens sortants du site : node site/check-liens-externes.js. */
    renderItem: (r) => `<li class="dir-item" id="r-${r.id}">
  <h3>${esc(r.nom)}</h3>
  <p class="dir-addr">${esc(r.adresse)}${mapsLink(r.adresse, placeIdDe('crous', r.id), coordonneesDe('crous', r.id, r))}</p>
  ${(r.tel || r.mail) ? `<p class="dir-meta">${[r.tel && telLien(r.tel), r.mail && mailLien(r.mail)].filter(Boolean).join(' · ')}</p>` : ''}
  ${r.services.length ? `<p class="dir-tags">${r.services.map(s => `<span>${esc(s)}</span>`).join('')}</p>` : ''}
  <p class="dir-links"><a href="https://trouverunlogement.lescrous.fr/" rel="noopener" target="_blank">Demander un logement</a>${r.url ? ` · <a href="${esc(safeUrl(r.url))}" rel="noopener" target="_blank">site du CROUS</a>` : ''}</p>
</li>`,
  });
}

/* Une page commune à plusieurs foyers est celle du gestionnaire ; celle d'un réseau ou d'une collectivité est dite comme telle. */
const libellePage = (() => {
  const n = new Map();
  if (FJT_FRANCE) for (const r of FJT_FRANCE.records) n.set(r.page, (n.get(r.page) || 0) + 1);
  return (p) => (/ij-hdf\.fr|urhaj|cap-atlantique\.fr|aquitanis\.fr/.test(p) ? 'Voir la page qui présente la résidence' : n.get(p) > 1 ? 'Voir le site du gestionnaire' : 'Voir la page de la résidence');
})();
if (FJT) {
  buildDirectory({
    data: FJT,
    famille: 'fjt',
    dataFrance: FJT_FRANCE,
    baseSlug: 'foyers-jeunes-travailleurs',
    iconName: 'foyer-jeune-travailleur',
    themeSlug: 'etudiant',
    nom: 'foyer de jeunes travailleurs',
    nomPluriel: 'foyers de jeunes travailleurs',
    nomPlurielCap: 'Foyers de jeunes travailleurs (FJT)',
    titleShort: 'FJT',
    illu: illu('illu-fjt', 'Illustration : trois jeunes actifs devant un foyer de jeunes travailleurs'),
    title: `FJT en Île-de-France : l'annuaire des ${FJT.records.length} foyers`,
    metaDescription: `${FJT.records.length} foyers de jeunes travailleurs (FJT) en Île-de-France : adresses et téléphones, département par département. Logement meublé tout compris pour les 16-25 ans.`,
    metaSuffix: 'Répertoire officiel FINESS.',
    h1: 'Les foyers de jeunes travailleurs (FJT) en Île-de-France',
    intro: `${FJT.records.length} FJT accueillent en Île-de-France les jeunes de 16 à 25 ans (parfois jusqu'à 30 ans) en activité, alternance ou insertion : logement meublé tout compris, redevance modérée, APL possible. Contrairement au CROUS, on candidate directement auprès de chaque foyer.`,
    comment: `<h2>Comment entrer en FJT&nbsp;?</h2>
  <p>Chaque foyer gère ses admissions&nbsp;: contactez directement ceux qui vous intéressent (téléphone ci-dessus), ou passez par les gestionnaires majeurs (ALJT, CLLAJ locaux, habitat jeunes). Les délais varient de quelques jours à quelques mois selon les secteurs. Notre guide détaille conditions, redevances et pièges&nbsp;à éviter.</p>`,
    guides: ['foyer-jeune-travailleur', 'aide-mobili-jeune', 'visale'],
    searchCat: 'FJT',
    /* Hors Île-de-France : la ville que les gens cherchent dans le titre, et la candidature locale. */
    local: (d, items) => {
      const fi = FICHES_DEP[d];
      if (!fi || !(fi.fjt || []).length) throw new Error(`departements-fiches.json : ${d} ouvert aux foyers sans démarches locales`);
      const n = items.length, enVille = items.filter(r => r.commune === fi.ville).length;
      if (!enVille) throw new Error(`foyers ${d} : aucun foyer à ${fi.ville}, le titre promettrait une ville absente`);
      const title = [`Foyers de jeunes travailleurs à ${fi.ville} et ${DEP_PREP[d]}`, `Foyers de jeunes travailleurs à ${fi.ville} et alentour (${d})`].find(x => x.length <= 65);
      const meta = [`Les ${n} foyers de jeunes travailleurs ${DEP_PREP[d]}, dont ${enVille} à ${fi.ville} : adresses, téléphones, lien de chaque résidence et comment candidater.`, `Les ${n} foyers de jeunes travailleurs ${DEP_PREP[d]}, dont ${enVille} à ${fi.ville} : adresses, téléphones et candidature.`].find(x => x.length <= 160);
      if (!title || !meta) throw new Error(`foyers ${d} : titre ou description trop long`);
      return {
        h1: `Foyers de jeunes travailleurs à ${fi.ville} et ${DEP_PREP[d]}`, title, meta, hub: 'Foyers de jeunes travailleurs en France',
        lead: `${compteur(n)} foyers logent des jeunes actifs, alternants ou stagiaires ${esc(DEP_PREP[d])}, dont ${enVille} à ${esc(fi.ville)}. Nous avons vérifié chaque foyer en ${esc(FOYERS_VERIFIES_LE)}, sur la page de son gestionnaire ou de son réseau.`,
        comment: `<h2>Comment candidater ${esc(DEP_PREP[d])}&nbsp;?</h2>
  <p>Chaque association gère ses admissions. Contactez d'abord la résidence qui vous intéresse, puis une ou deux autres&nbsp;: une seule demande suffit rarement.</p>
  ${liensFiche(fi.fjt)}
  <p>Conditions d'âge, redevance, garant&nbsp;: <a href="/guides/foyer-jeune-travailleur/">le guide du foyer de jeunes travailleurs</a> détaille tout avant de candidater.</p>`,
      };
    },
    renderItem: (r, jeu) => `<li class="dir-item" id="r-${r.finess}">
  <h3>${titreFiche(r, jeu)}</h3>${r.gestionnaire && r.gestionnaire !== r.nom ? `
  <p class="dir-gest">${esc(r.gestionnaire)}</p>` : ''}
  <p class="dir-addr">${esc(adresseLigne(r))}${mapsLink(adresseLigne(r), placeIdDe('fjt', r.finess), coordonneesDe('fjt', r.finess, r))}</p>
  ${r.tel ? `<p class="dir-meta">${telLien(r.tel)}</p>` : ''}${r.reserve ? `
  <p class="dir-reserve">${esc(r.reserve)}</p>` : ''}${r.page ? `
  <p class="dir-links"><a href="${esc(safeUrl(r.page))}" rel="noopener" target="_blank" aria-label="${esc(libellePage(r.page))} : ${esc(r.nom)}">${libellePage(r.page)}</a></p>` : ''}
</li>`,
  });
}

if (RES_AUTONOMIE) {
  buildDirectory({
    data: RES_AUTONOMIE,
    famille: 'autonomie',
    baseSlug: 'residences-autonomie',
    iconName: 'logement-social',
    themeSlug: 'logement-social',
    nom: 'résidence autonomie',
    nomPluriel: 'résidences autonomie',
    nomPlurielCap: 'Résidences autonomie',
    titleShort: 'Résidences autonomie',
    illu: illu('illu-residences-autonomie', "Illustration : deux seniors sur un banc dans le jardin d'une résidence autonomie"),
    title: `Résidences autonomie en Île-de-France : l'annuaire (${RES_AUTONOMIE.records.length})`,
    metaDescription: `${RES_AUTONOMIE.records.length} résidences autonomie (ex foyers-logements) pour seniors en Île-de-France : adresses et téléphones par département. Loyers modérés, logement indépendant.`,
    metaSuffix: 'Répertoire officiel FINESS.',
    h1: "Les résidences autonomie d'Île-de-France (seniors)",
    intro: `Les résidences autonomie (anciens foyers-logements) proposent aux seniors autonomes un logement indépendant à loyer modéré, avec services collectifs. L'Île-de-France en compte ${RES_AUTONOMIE.records.length} : voici l'annuaire complet, département par département.`,
    comment: `<h2>Comment obtenir une place&nbsp;?</h2>
  <p>La demande se fait directement auprès de la résidence ou du CCAS de la commune (beaucoup sont gérées par les CCAS). Les loyers sont modérés et ouvrent droit aux aides au logement. Le portail public <a href="https://www.pour-les-personnes-agees.gouv.fr" rel="noopener" target="_blank">pour-les-personnes-agees.gouv.fr</a> propose un comparateur de prix officiel.</p>`,
    guides: ['demande-logement-social', 'fonds-solidarite-logement'],
    searchCat: 'Résidence autonomie',
    renderItem: (r) => `<li class="dir-item" id="r-${r.finess}">
  <h3>${titreFiche(r, RES_AUTONOMIE)}</h3>
  <p class="dir-addr">${esc(adresseLigne(r))}${mapsLink(adresseLigne(r), placeIdDe('residences-autonomie', r.finess), coordonneesDe('residences-autonomie', r.finess, r))}</p>
  ${r.tel ? `<p class="dir-meta">${telLien(r.tel)}</p>` : ''}
</li>`,
  });
}

/* Toute fiche Google acceptée doit avoir servi dans un annuaire : une entrée orpheline
   signale un identifiant de résidence qui a changé entre l'appariement et les données
   (ré-ingestion FINESS ou CROUS), donc un lien qui ne serait plus vérifié. */
if (MAPS_EXCEPTIONS_SERVIES.size !== MAPS_EXCEPTIONS.size) {
  const orphelines = [...MAPS_EXCEPTIONS.keys()].filter((k) => !MAPS_EXCEPTIONS_SERVIES.has(k));
  throw new Error(`maps-exceptions.json : ${orphelines.length} exception(s) sans résidence dans les annuaires (${orphelines.join(', ')}).`);
}
if (PLACE_IDS_SERVIS.size !== PLACE_IDS.size) {
  const orphelines = [...PLACE_IDS.keys()].filter((k) => !PLACE_IDS_SERVIS.has(k));
  throw new Error(`place-ids.json : ${orphelines.length} fiche(s) acceptée(s) sans résidence dans les annuaires (${orphelines.slice(0, 5).join(', ')}). Relancer node site/ingest/ingest-place-ids.js.`);
}

/* ---- Foyers de jeunes travailleurs : page nationale ----
 * Elle relie les départements ouverts hors Île-de-France, ville par ville, et renvoie au reste. */
if (FJT_FRANCE) {
  const th = themeOf('etudiant'), deps = horsIdf('fjt'), total = FJT_FRANCE.records.length;
  const villes = new Map();
  for (const r of FJT_FRANCE.records) { const k = `${r.dep}|${r.commune}`; villes.set(k, (villes.get(k) || 0) + 1); }
  const cartes = deps.map(d => {
    const n = FJT_FRANCE.records.filter(r => r.dep === d).length;
    const top = [...villes].filter(([k]) => k.startsWith(d + '|')).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr')).slice(0, 3).map(([k, v]) => `${k.slice(3)} (${v})`).join(', ');
    return `
  <a class="card card-parcours" href="/foyers-jeunes-travailleurs/${DEP_SLUGS[d]}/" style="${themeStyle(th)}">
    <h3>${esc(FICHES_DEP[d].ville)} et ${esc(FICHES_DEP[d].avec)}</h3>
    <p>${compteur(n)} foyers&nbsp;: ${esc(top)}${villes.size ? '…' : ''}</p>
    <span class="card-cta"><span class="cta-label">Voir les adresses</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`;
  }).join('');
  const urlPath = '/foyers-jeunes-travailleurs/france/', h1 = 'Foyers de jeunes travailleurs en France : les adresses par ville';
  const metaDescription = `Trouver un foyer de jeunes travailleurs à ${deps.slice(0, 4).map(d => FICHES_DEP[d].ville).join(', ')}… : ${total} adresses vérifiées hors Île-de-France, avec téléphone et lien.`;
  if (metaDescription.length > 160) throw new Error(`foyers France : description de ${metaDescription.length} signes`);
  pushIndex('Foyers de jeunes travailleurs en France', urlPath, metaDescription, 'Annuaire');
  addPage(urlPath, layout({
    title: 'Foyers de jeunes travailleurs en France : adresses par ville', metaDescription, urlPath,
    content: `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/etudiant/">Étudiant & jeune actif</a> › Foyers de jeunes travailleurs en France</nav>
<header class="page-head" style="${themeStyle(th)}">
  <span class="page-head-icon">${icon('foyer-jeune-travailleur', th.c)}</span>
  <div>
    <p class="kicker">Annuaire vérifié</p>
    ${h1Guide(h1)}
    <p class="lead">${compteur(total)} foyers dans ${deps.length} départements hors Île-de-France, chacun vérifié en ${esc(FOYERS_VERIFIES_LE)} sur la page de son gestionnaire ou de son réseau. Un foyer loge en meublé les jeunes de 16 à 25 ans, parfois jusqu'à 30 ans, qui travaillent, sont en alternance ou en stage.</p>
  </div>
</header>
<section>
  <h2>Choisissez votre ville</h2>
  <div class="grid">${cartes}</div>
</section>
<section>
  <h2>En Île-de-France</h2>
  <p><a href="/foyers-jeunes-travailleurs/">L'annuaire francilien</a> donne les ${FJT.records.length} foyers de Paris et des sept autres départements.</p>
</section>
${rappelBloc(`<p>Pas de place avant votre prise de poste&nbsp;? <a href="/diagnostic/">Le diagnostic logement</a> cherche les autres solutions ouvertes à votre situation, en 7 questions.</p>`)}
<section class="notice">
  <h2>Votre ville n'est pas dans la liste&nbsp;?</h2>
  <p>Nous ouvrons les départements un par un, le temps de vérifier chaque adresse&nbsp;: le répertoire public contient des foyers fermés ou jamais ouverts. En attendant, <a href="${esc(FICHES_DEP._meta.unionFjt)}" rel="noopener" target="_blank">l'Union nationale pour l'habitat des jeunes</a> publie la carte de ses résidences dans toute la France.</p>
  <h2>Avant de candidater</h2>
  <ul>
    <li>Écrivez à plusieurs résidences&nbsp;: chacune gère ses admissions, et les places se libèrent sans calendrier.</li>
    <li>Préparez vos justificatifs d'activité et de revenus, et demandez votre <a href="/guides/visale/">visa Visale</a>&nbsp;: certaines résidences l'exigent.</li>
    <li>Comptez l'aide au logement&nbsp;: un foyer y ouvre droit. <a href="/guides/foyer-jeune-travailleur/">Le guide du foyer de jeunes travailleurs</a> explique la redevance et ce qu'elle comprend.</li>
  </ul>
  ${sourceNotice(FJT_FRANCE._meta)}
</section>`,
    breadcrumbs: [{ name: 'Étudiant & jeune actif', url: '/etudiant/' }, { name: 'Foyers de jeunes travailleurs en France', url: urlPath }],
  }), '0.8');
}

/* ---- Délais du logement social hors Île-de-France : site/pages-france.js ---- */
const PAGES_FRANCE = PUBLICATION.delais.length ? require('./pages-france.js')({
  SITE, REF_DEPS, DEPS_IDF, DEP_NOMS, DEP_SLUGS, DEP_PREP, FICHES: FICHES_DEP, deps: PUBLICATION.delais,
  delais: readOpen('france/delais-communes'), parc: readOpen('france/logement-social-communes'), contours: readOpen('france/contours-departements'), observatoire: TENSION,
  fmt, esc, compteur, dateFrOf, themeStyle, theme: themeOf('logement-social'), icone: icon('demande-logement-social', themeOf('logement-social').c),
  layout, addPage, pushIndex, datasetLd, rappelBloc, ressourcesDep, liensFiche,
}) : null;

/* ---- Le logement social en chiffres : hub + 1 page par département ---- */
if (LS_COMMUNES) {
  /* La source écrit « Demandes au… » : minuscule quand la mention suit une parenthèse. */
  const dateRef = TENSION ? TENSION._meta.dateReference.replace(/^./, (c) => c.toLowerCase()) : '';
  const recs = LS_COMMUNES.records;
  const communesOf = (d) => recs.filter(r => r.dep === d && (d === '75' ? r.arrondissement || r.code === '75056' : !r.arrondissement));
  const parcOf = (rows) => rows.filter(r => !r.arrondissement).reduce((s, r) => s + (r.nbLogementsSociaux || 0), 0);
  const parcIdf = parcOf(recs);
  const nbCommunes = recs.filter(r => !r.arrondissement).length;
  const t = themeOf('logement-social');

  const statut = (r) => (r.carencee ? '<span class="badge badge-car" title="Commune carencée au titre de la loi SRU (inventaire au 1er janvier 2024) : objectifs non tenus, sanctions renforcées">carencée</span>'
    : r.deficitaire ? '<span class="badge badge-def" title="Commune en dessous de son objectif légal de logements sociaux (loi SRU, inventaire au 1er janvier 2024)">déficitaire</span>' : '');
  const rowOf = (r) => {
    const tn = tensionOf(r.code);
    return `<tr id="c-${r.code}" data-n="${esc(r.nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''))}">
    <td${r.note ? ` title="${esc(r.note)}"` : ''}>${esc(r.nom)}${r.note ? '&nbsp;*' : ''}</td>
    <td class="num">${fmt(r.nbLogementsSociaux)}</td>
    <td class="num">${fmt(r.loyerMedian, 2)}</td>
    <td class="num bar"${r.txVacance != null ? ` style="--pct:${Math.min(r.txVacance * 10, 100).toFixed(0)}%"` : ''}>${fmt(r.txVacance, 1)}</td>
    <td class="num bar"${r.tauxSRU != null ? ` style="--pct:${Math.min(r.tauxSRU, 100).toFixed(0)}%"` : ''}>${r.tauxSRU == null ? 'n.d.' : fmt(r.tauxSRU, 1) + ' %'}</td>
    ${TENSION ? `<td class="num">${tn && tn.delaiMois != null ? fmt(tn.delaiMois) + '&nbsp;mois' : 'n.d.'}</td>
    <td class="num">${tn && tn.tension != null ? fmt(tn.tension, 1) : 'n.d.'}</td>` : ''}
    <td>${esc(r.zone || 'n.d.')}</td>
    <td>${statut(r)}</td>
  </tr>`;
  };
  const tableHead = `<thead><tr><th scope="col">Commune</th><th scope="col" class="num">Parc social (RPLS)</th><th scope="col" class="num">Loyer médian €/m²</th><th scope="col" class="num">Vacance %</th><th scope="col" class="num">Taux SRU</th>${TENSION ? '<th scope="col" class="num">Délai médian</th><th scope="col" class="num">Demandes / attribution</th>' : ''}<th scope="col">Zone</th><th scope="col" class="nosort">Statut SRU</th></tr></thead>`;
  const legende = `
<section class="notice">
  <h2>Comment lire ces chiffres</h2>
  <ul>
    <li><strong>Parc social (RPLS)</strong>&nbsp;: logements locatifs des bailleurs sociaux au 1ᵉʳ janvier 2024 (répertoire RPLS, Insee-SDES). Les communes sans découpage IRIS ne sont pas couvertes par ce fichier («&nbsp;n.d.&nbsp;»).</li>
    <li><strong>Loyer médian</strong>&nbsp;: en €/m² de surface habitable, charges non comprises, à comparer aux 25-35&nbsp;€/m² du parc privé parisien.</li>
    <li><strong>Vacance</strong>&nbsp;: part des logements vacants&nbsp;: sous 3&nbsp;%, le parc est saturé.</li>
    <li><strong>Taux SRU</strong>&nbsp;: part de logements sociaux au sens de la loi SRU (inventaire au 1ᵉʳ janvier 2024, assiette plus large que le RPLS&nbsp;: ne pas additionner les deux). Une commune «&nbsp;déficitaire&nbsp;» est en dessous de son objectif légal&nbsp;; «&nbsp;carencée&nbsp;», elle est sanctionnée. Ces statuts sont ceux de l'inventaire&nbsp;; la liste à jour des communes carencées est publiée par la DRIHL dans son <a href="https://www.drihl.ile-de-france.developpement-durable.gouv.fr/guide-regional-du-logement-social-en-idf-2026-a1387.html" rel="noopener" target="_blank">guide régional du logement social</a> (édition 2026). Autant d'arguments utiles pour votre dossier.</li>
    <li><strong>Zone</strong>&nbsp;: zonage ABC (Abis = Paris…)&nbsp;: il fixe les plafonds de loyers et de ressources de nombreux dispositifs.</li>
    ${TENSION ? `<li><strong>Délai médian</strong>&nbsp;: la moitié des ménages logés dans l'année avaient déposé leur demande depuis moins de ce délai, l'autre moitié depuis plus longtemps. C'est le chiffre le plus parlant sur l'attente réelle.</li>
    <li><strong>Demandes pour une attribution</strong>&nbsp;: nombre de demandes en cours (premier choix) rapporté aux attributions de l'année. C'est un <strong>rapport de pression, pas une durée</strong>&nbsp;: 20 demandes pour une attribution ne signifie pas 20 ans d'attente. «&nbsp;n.d.&nbsp;» quand la source masque la valeur (moins de 10 demandes ou attributions).</li>` : ''}
  </ul>
  <p class="maj">${esc(LS_COMMUNES._meta.attribution)} · données extraites le ${esc(dateFrOf(LS_COMMUNES._meta.collectedAt))}.</p>
  ${TENSION ? `<p class="maj">Délais et pression&nbsp;: ${esc(TENSION._meta.attribution)}, ${esc(TENSION._meta.license)} · extraction du ${esc(dateFrOf(TENSION._meta.collectedAt))}. Le champ des attributions réglementées n'est comparable ni au parc RPLS ni à l'inventaire SRU&nbsp;: ces colonnes ne s'additionnent pas.</p>` : ''}
</section>`;

  /* Hub régional */
  const depTension = (d) => (TENSION && TENSION._meta.departements ? TENSION._meta.departements.find(x => x.code === d) || null : null);
  const depRows = DEPS_IDF.map(d => {
    const rows = communesOf(d);
    const parc = d === '75' ? (recs.find(r => r.code === '75056') || {}).nbLogementsSociaux : parcOf(rows);
    const deficitaires = rows.filter(r => r.deficitaire).length;
    const tn = depTension(d);
    return `<tr>
      <td><a href="/logement-social/chiffres/${DEP_SLUGS[d]}/">${esc(DEP_NOMS[d])}&nbsp;(${d})</a></td>
      <td class="num">${fmt(parc)}</td>
      <td class="num">${d === '75' ? 1 : rows.length}</td>
      <td class="num">${fmt(deficitaires)}</td>
      ${TENSION ? `<td class="num">${tn && tn.delaiMois != null ? fmt(tn.delaiMois) + '&nbsp;mois' : 'n.d.'}</td>
      <td class="num">${tn && tn.tension != null ? fmt(tn.tension, 1) : 'n.d.'}</td>` : ''}
    </tr>`;
  }).join('');
  const hubContent = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/logement-social/">Logement social</a> › Chiffres</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('demande-logement-social', t.c)}</span>
  <div>
    <p class="kicker">Données officielles</p>
    <h1>Le logement social en Île-de-France, en chiffres</h1>
    <p class="lead">Plus de ${compteur(Math.floor(parcIdf / 100000) * 100000)} logements locatifs sociaux sont recensés en Île-de-France (RPLS, 1ᵉʳ janvier 2024). Parc, loyers au m², vacance et taux SRU&nbsp;: les chiffres officiels, commune par commune, pour savoir où votre demande a le plus de chances d'aboutir.</p>
  </div>
  ${illu('illu-chiffres', 'Illustration : des immeubles et des barres de graphique, le logement social en chiffres')}
</header>
${enFiches(`<div class="table-wrap"><table class="data">
  <caption class="visually-hidden">Logement social par département en Île-de-France (RPLS au 1ᵉʳ janvier 2024)</caption>
  <thead><tr><th scope="col">Département</th><th scope="col" class="num">Parc social (RPLS)</th><th scope="col" class="num">Communes couvertes</th><th scope="col" class="num">Communes déficitaires (SRU)</th>${TENSION ? '<th scope="col" class="num">Délai médian</th><th scope="col" class="num">Demandes / attribution</th>' : ''}</tr></thead>
  <tbody>${depRows}</tbody>
</table></div>`, 'lignes')}
${TENSION && TENSION._meta.region ? `<p>En Île-de-France, le délai médian d'attribution est de <strong>${fmt(TENSION._meta.region.delaiMois)} mois</strong> et l'on compte <strong>${fmt(TENSION._meta.region.tension, 1)} demandes en cours pour une attribution</strong> (${esc(dateRef)}, source DRIHL). <a href="/logement-social/delais/">Ouvrir l'observatoire des délais et le classement des communes →</a></p>` : ''}
<p>Choisissez un département pour le détail commune par commune, ou utilisez la <a href="/recherche/">recherche</a> pour aller directement à votre commune.</p>
${legende}
<p class="pills"><strong>Guides utiles&nbsp;:</strong> <a class="pill" href="/guides/demande-logement-social/">Demande de logement social</a> <a class="pill" href="/guides/recours-dalo/">Recours DALO</a> <a class="pill" href="/guides/logement-intermediaire/">Logement intermédiaire</a></p>`;
  pushIndex('Le logement social en Île-de-France, en chiffres', '/logement-social/chiffres/', 'Parc, loyers, vacance et taux SRU commune par commune.', 'Chiffres');
  addPage('/logement-social/chiffres/', layout({
    title: 'Logement social en Île-de-France : les chiffres par commune',
    metaDescription: `Combien de logements sociaux par commune ? Loyers au m², vacance, taux SRU : les chiffres officiels au 1ᵉʳ janvier 2024 pour ${fmt(nbCommunes)} communes d'Île-de-France.`,
    urlPath: '/logement-social/chiffres/',
    content: hubContent,
    breadcrumbs: [{ name: 'Logement social & situations spécifiques', url: '/logement-social/' }, { name: 'Les chiffres', url: '/logement-social/chiffres/' }],
    jsonLd: [datasetLd(LS_COMMUNES._meta, {
      name: 'Le logement social par commune en Île-de-France (RPLS, SRU, zonage ABC)',
      description: 'Parc locatif social, loyers au m², vacance, taux SRU et zonage ABC pour les communes d\'Île-de-France, consolidés depuis les données publiques.',
      urlPath: '/logement-social/chiffres/',
    })],
  }), '0.8');

  /* Pages département */
  const filterScript = `<script>(function(){var i=document.getElementById('filtre');if(!i)return;var rs=[].slice.call(document.querySelectorAll('tbody tr'));function n(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')}i.addEventListener('input',function(){var q=n(i.value.trim());rs.forEach(function(r){r.style.display=!q||r.getAttribute('data-n').indexOf(q)>=0?'':'none'})})})();</script>`;
  for (const d of DEPS_IDF) {
    const rows = communesOf(d);
    if (!rows.length) continue;
    const urlPath = `/logement-social/chiffres/${DEP_SLUGS[d]}/`;
    const h1 = `Le logement social ${DEP_PREP[d]} (${d})&nbsp;: les chiffres`;
    const sumArr = recs.filter(r => r.arrondissement).reduce((s, r) => s + (r.nbLogementsSociaux || 0), 0);
    const parisNote = d === '75' ? `<p>Paris compte <strong>${fmt((recs.find(r => r.code === '75056') || {}).nbLogementsSociaux)}</strong> logements sociaux RPLS (${fmt((recs.find(r => r.code === '75056') || {}).tauxSRU, 1)}&nbsp;% au sens SRU). Le détail ci-dessous est par arrondissement&nbsp;; les taux SRU ne sont publiés qu'à l'échelle de la commune entière. La somme des 20 arrondissements (${fmt(sumArr)}) diffère légèrement du total communal&nbsp;: traitements statistiques de l'Insee entre niveaux d'agrégation.</p>` : '';
    const sorted = d === '75' ? rows.filter(r => r.arrondissement) : rows.slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    const others = DEPS_IDF.filter(x => x !== d)
      .map(x => `<a class="pill" href="/logement-social/chiffres/${DEP_SLUGS[x]}/">${esc(DEP_NOMS[x])} (${x})</a>`).join(' ');
    const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/logement-social/chiffres/">Logement social en chiffres</a> › ${esc(DEP_NOMS[d])}</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('demande-logement-social', t.c)}</span>
  <div>
    <p class="kicker">Données officielles</p>
    <h1>${h1}</h1>
    <p class="lead">Parc social, loyers au m², vacance et statut SRU ${d === '75' ? 'des 20 arrondissements parisiens' : `des ${sorted.length} communes du département couvertes par les données publiques`}. Repérez les communes où le parc est important et la rotation réelle.</p>
  </div>
</header>
${parisNote}
${(() => {
  const tn = depTension(d);
  if (!tn || tn.delaiMois == null) return '';
  const reg = TENSION._meta.region;
  const cmp = reg && reg.delaiMois != null
    ? (tn.delaiMois < reg.delaiMois ? `, soit moins que la médiane francilienne (${fmt(reg.delaiMois)} mois)`
      : tn.delaiMois > reg.delaiMois ? `, soit plus que la médiane francilienne (${fmt(reg.delaiMois)} mois)`
        : `, comme la médiane francilienne`) : '';
  return `<p>Dans ce département, la moitié des ménages logés en ${TENSION._meta.millesime} avaient déposé leur demande depuis <strong>${fmt(tn.delaiMois)} mois ou moins</strong>${cmp}. On y compte <strong>${fmt(tn.tension, 1)} demandes en cours pour une attribution</strong>. Le détail commune par commune figure dans les colonnes «&nbsp;Délai médian&nbsp;» et «&nbsp;Demandes / attribution&nbsp;» du tableau, et <a href="/logement-social/delais/">l'Observatoire des délais</a> situe ces chiffres dans la région.</p>`;
})()}
<p><label for="filtre"><strong>Filtrer&nbsp;:</strong></label> <input id="filtre" type="search" placeholder="Nom de ${d === '75' ? "l'arrondissement" : 'la commune'}…" class="search-input search-inline"></p>
<div class="table-wrap"><table class="data">
  <caption class="visually-hidden">Logement social par ${d === '75' ? 'arrondissement' : 'commune'} : ${esc(DEP_NOMS[d])} (${d})</caption>
  ${tableHead}
  <tbody>${sorted.map(rowOf).join('')}</tbody>
</table></div>
${sorted.filter(r => r.note).map(r => `<p class="maj">* ${esc(r.nom)}&nbsp;: ${esc(r.note)}</p>`).join('')}
${filterScript}
${legende}
${PLAFONDS && LS_COMMUNES ? rappelBloc(`<p>Ce parc est soumis à des plafonds de revenus&nbsp;: <a href="/guides/plafond-ressources-logement-social/#simulateur">vérifiez votre éligibilité avec le simulateur</a>, d'après votre commune, votre foyer et votre revenu fiscal.</p>`) : rappelBloc(RAPPELS_MILIEU[0])}
${ressourcesDep(d, 'logement-social/chiffres')}
<p class="pills"><strong>Autres départements&nbsp;:</strong> ${others}</p>`;
    for (const r of sorted) {
      pushIndex(r.nom + (r.arrondissement ? '' : ` (${r.dep})`), `${urlPath}#c-${r.code}`,
        `Logement social : ${r.nbLogementsSociaux != null ? fmt(r.nbLogementsSociaux) + ' logements' : 'chiffres'}${r.loyerMedian != null ? `, loyer médian ${fmt(r.loyerMedian, 2)} €/m²` : ''}${r.tauxSRU != null ? `, taux SRU ${fmt(r.tauxSRU, 1)} %` : ''}.`, 'Commune');
    }
    addPage(urlPath, layout({
      /* Le nom du département fait varier la longueur : on garde la version
       * riche quand elle tient dans les 65 caractères, sinon on abrège. */
      title: (() => {
        const riche = `Logement social ${DEP_PREP[d]} (${d}) : parc, loyers, délais`;
        return riche.length <= 65 ? riche : `Logement social ${DEP_PREP[d]} (${d}) : parc et délais`;
      })(),
      metaDescription: `Le logement social ${DEP_PREP[d]} : parc, loyer médian au m², vacance et taux SRU ${d === '75' ? 'par arrondissement' : 'commune par commune'}. Données officielles au 1ᵉʳ janvier 2024.`,
      urlPath,
      content,
      breadcrumbs: [{ name: 'Logement social en chiffres', url: '/logement-social/chiffres/' }, { name: DEP_NOMS[d], url: urlPath }],
    }), '0.6');
  }

  /* ---- Observatoire des délais : classement des communes ----
   * Seuil d'attributions obligatoire : un délai calculé sur une poignée de
   * ménages logés n'est pas un signal. Le seuil est affiché, pas caché. */
  if (TENSION && TENSION._meta.region) {
    const SEUIL = SEUIL_CLASSEMENT;
    const reg = TENSION._meta.region;
    const nomDe = new Map(recs.map(r => [r.code, r.nom]));
    /* Le critère annoncé au lecteur (au moins SEUIL attributions) est le critère
     * appliqué : pas de restriction cachée au périmètre du join RPLS, qui ne
     * couvre pas toute l'Île-de-France. Liste partagée avec le bloc d'accueil. */
    const classables = TENSION_CLASSABLES;
    const depDe = (code) => (recs.find(r => r.code === code) || {}).dep
      || (TENSION_BY_CODE.get(code) || {}).dep;
    const lien = (code, nom) => {
      const dep = depDe(code);
      if (!dep || !DEP_SLUGS_IDF[dep]) return esc(nom);
      /* Ancre vers la ligne seulement si la commune figure au tableau du
       * département (le join RPLS ne couvre pas toutes les communes). */
      return `<a href="/logement-social/chiffres/${DEP_SLUGS[dep]}/${nomDe.has(code) ? `#c-${code}` : ''}">${esc(nom)}</a>`;
    };
    /* Tri sur la valeur non arrondie : l'affichage reste en mois entiers. */
    const dExact = (t) => (t.delaiMoisExact != null ? t.delaiMoisExact : t.delaiMois);
    const rangee = (t, i) => `<tr role="row">
      <td role="cell" class="num rank">${i + 1}</td>
      <td role="cell">${lien(t.code, nomDe.get(t.code) || t.nom)}${t.dep ? `&nbsp;<small>(${esc(t.dep)})</small>` : ''}</td>
      <td role="cell" class="num">${fmt(t.delaiMois)}&nbsp;mois</td>
      <td role="cell" class="num">${fmt(t.tension, 1)}</td>
      <td role="cell" class="num">${fmt(t.attributions)}</td>
    </tr>`;
    const rapides = classables.slice().sort((a, b) => dExact(a) - dExact(b) || b.attributions - a.attributions).slice(0, 20);
    const lentes = classables.slice().sort((a, b) => dExact(b) - dExact(a) || b.attributions - a.attributions).slice(0, 20);
    const tete = `<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" class="num rank"><abbr title="Rang dans le classement par délai médian">Rang</abbr></th><th scope="col" role="columnheader">Commune</th><th scope="col" role="columnheader" class="num">Délai médian</th><th scope="col" role="columnheader" class="num">Demandes&nbsp;/ attribution</th><th scope="col" role="columnheader" class="num">Attributions ${TENSION._meta.millesime}</th></tr></thead>`;
    const depRowsDelai = (TENSION._meta.departements || []).slice()
      .sort((a, b) => (a.delaiMois ?? 999) - (b.delaiMois ?? 999))
      .map(x => `<tr>
        <td><a href="/logement-social/chiffres/${DEP_SLUGS[x.code]}/">${esc(x.nom)}&nbsp;(${esc(x.code)})</a></td>
        <td class="num">${x.delaiMois != null ? fmt(x.delaiMois) + '&nbsp;mois' : 'n.d.'}</td>
        <td class="num">${x.tension != null ? fmt(x.tension, 1) : 'n.d.'}</td>
        <td class="num">${fmt(x.demandes)}</td>
        <td class="num">${fmt(x.attributions)}</td>
      </tr>`).join('');
    const borneMin = rapides.length ? Math.round(dExact(rapides[0])) : null;
    const borneMax = lentes.length ? Math.round(dExact(lentes[0])) : null;
    /* Premier écran mobile (mesuré le 10/09/2026 à 375x812 : bas du champ à 1 089 px
     * pour un pli de 812 px, faute de Clarity sur mobile qui s'arrêtait à 38 %) : le titre,
     * puis l'action, puis le chiffre régional. Le lead SUIT le champ, il ne le précède plus,
     * et le kicker tient sur une ligne. Invariant mesuré après build : #dl-q entièrement
     * visible à 375x812 et à 1 280x900. */
    const contenu = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/logement-social/">Logement social</a> › <a href="/logement-social/chiffres/">Chiffres</a> › Observatoire des délais</nav>
<header class="page-head page-head-compact" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('demande-logement-social', t.c)}</span>
  <div>
    <p class="kicker">L'observatoire ${esc(SITE.name)}</p>
    <h1>L'Observatoire des délais du logement social en Île-de-France</h1>
  </div>
</header>
<section id="votre-commune">
  <h2>Combien de temps dans votre commune&nbsp;?</h2>
  <div id="delai-lookup" data-clarity-mask="true">
    <label for="dl-q">Tapez le nom de votre commune</label>
    <input id="dl-q" type="text" inputmode="search" autocomplete="off" spellcheck="false" placeholder="Meaux, Créteil, Argenteuil…" aria-describedby="dl-aide">
    <p id="dl-aide" class="dl-aide">Délai médian et pression de la demande, d'après le socle DRIHL (millésime ${TENSION._meta.millesime}). Tout s'affiche ici&nbsp;: votre saisie n'est ni stockée ni envoyée.</p>
    <div id="dl-sugg" class="pills" role="group" aria-label="Communes correspondantes"></div>
    <div id="dl-out" aria-live="polite" aria-atomic="true"></div>
    <div id="dl-fiche"></div>
  </div>
  <p class="lead">En Île-de-France, la moitié des ménages logés en ${TENSION._meta.millesime} avaient déposé leur demande depuis <strong>${fmt(reg.delaiMois)} mois ou moins</strong>, et l'on compte <strong>${fmt(reg.tension, 1)} demandes en cours pour une attribution</strong>. Mais ce chiffre régional cache tout&nbsp;: ${borneMin != null && borneMax != null ? `d'une commune à l'autre, le délai médian va de ${fmt(borneMin)} à ${fmt(borneMax)} mois` : "l'attente varie fortement d'une commune à l'autre"}.</p>
</section>
${PUBLICATION.delais.length ? '<p class="pills"><a class="pill" href="/logement-social/delais/france/">Ailleurs en France : les délais par département</a></p>' : ''}
<section>
  <h2>Ce que disent les chiffres</h2>
  <ul>
    <li>Délai médian francilien&nbsp;: <strong>${fmt(reg.delaiMois)} mois</strong> (demandes déposées, ménages logés en ${TENSION._meta.millesime}).</li>
    <li><strong>${fmt(reg.tension, 1)} demandes en cours pour une attribution</strong> dans l'année, soit ${fmt(reg.demandes)} demandes en premier choix pour ${fmt(reg.attributions)} attributions.</li>
    <li><strong>${fmt(reg.partAnc5ans, 1)}&nbsp;%</strong> des ménages en attente ont déposé leur demande il y a au moins 5 ans.</li>
    <li>La pression n'est pas la même selon la typologie&nbsp;: <strong>${fmt(reg.tensionT1, 1)} demandes par attribution pour un studio</strong>, contre ${fmt(reg.tensionT3, 1)} pour un trois-pièces. Attention à la lecture&nbsp;: la source classe chaque ménage dans la <em>plus petite</em> typologie qu'il a demandée, et la taille du logement attribuable dépend de la composition du foyer. Ce n'est donc pas un levier libre.</li>
  </ul>
</section>
${CARTE_DELAIS ? `<section>
  <h2>La carte des délais, commune par commune</h2>
  <figure class="carte-delais" id="carte-delais"><div class="carte-cadre">
    <img src="/${CARTE_DELAIS_FICHIER}" alt="Carte des communes d'Île-de-France colorées selon le délai médian d'attribution d'un logement social (millésime ${TENSION._meta.millesime}) : du beige clair pour moins de 20 mois au brun foncé pour 40 mois et plus. Les communes sans donnée fiable sont en gris. Le détail chiffré figure dans les tableaux de cette page." width="1000" height="${CARTE_DELAIS.H}" loading="lazy">
    <span class="dl-pin" hidden aria-hidden="true"></span></div>
    <figcaption>Délai médian d'attribution par commune (${esc(dateRef)}). En gris&nbsp;: moins de ${SEUIL} attributions dans l'année ou valeurs masquées par la source, un délai médian n'y serait pas un signal fiable. Paris est représenté par sa valeur départementale. La carte est <a href="/${CARTE_DELAIS_FICHIER}" download>téléchargeable en SVG</a> et librement réutilisable avec la mention «&nbsp;${esc(SITE.name)}&nbsp;» (fond de carte&nbsp;: IGN-Insee via l'API Géo, Etalab).</figcaption>
  </figure>
</section>` : ''}
<section>
  <h2>Les 20 communes où l'attente est la plus courte</h2>
  <p>Communes ayant attribué au moins ${SEUIL} logements en ${TENSION._meta.millesime}, classées par délai médian croissant. À délai affiché identique, les communes sont ordonnées par nombre d'attributions décroissant.</p>
  <div class="table-wrap"><table class="data" data-classement role="table">
    <caption class="visually-hidden">Communes d'Île-de-France où le délai médian d'attribution est le plus court (${TENSION._meta.millesime})</caption>
    ${tete}<tbody role="rowgroup">${rapides.map(rangee).join('')}</tbody>
  </table></div>
</section>
<section>
  <h2>Les 20 communes où l'attente est la plus longue</h2>
  <div class="table-wrap"><table class="data" data-classement role="table">
    <caption class="visually-hidden">Communes d'Île-de-France où le délai médian d'attribution est le plus long (${TENSION._meta.millesime})</caption>
    ${tete}<tbody role="rowgroup">${lentes.map(rangee).join('')}</tbody>
  </table></div>
</section>
${PLAFONDS && LS_COMMUNES ? rappelBloc(`<p>Pendant l'attente, sécurisez le dossier&nbsp;: <a href="/guides/plafond-ressources-logement-social/#simulateur">vérifiez vos plafonds avec le simulateur</a>, et gardez votre demande à jour.</p>`) : rappelBloc(RAPPELS_MILIEU[0])}
<section>
  <h2>Département par département</h2>
  ${enFiches(`<div class="table-wrap"><table class="data">
    <caption class="visually-hidden">Délai médian et pression de la demande par département francilien (${TENSION._meta.millesime})</caption>
    <thead><tr><th scope="col">Département</th><th scope="col" class="num">Délai médian</th><th scope="col" class="num">Demandes / attribution</th><th scope="col" class="num">Demandes en cours</th><th scope="col" class="num">Attributions</th></tr></thead>
    <tbody>${depRowsDelai}</tbody>
  </table></div>`, 'lignes')}
</section>
<section class="notice">
  <h2>Comment lire ces chiffres (et ce qu'ils ne disent pas)</h2>
  <ul>
    <li>Le <strong>délai médian</strong> partage en deux les ménages logés dans l'année&nbsp;: la moitié a attendu moins, l'autre moitié plus. Il décrit ceux qui ont obtenu un logement, pas ceux qui attendent encore.</li>
    <li>Le nombre de <strong>demandes pour une attribution</strong> est un rapport de pression, <strong>pas une durée</strong>&nbsp;: ${fmt(reg.tension, 1)} demandes par attribution ne veut pas dire ${fmt(reg.tension, 1)} années d'attente. Les deux indicateurs se lisent ensemble, jamais l'un déduit de l'autre.</li>
    <li>Un délai court peut refléter un parc qui tourne vite, mais aussi une commune moins demandée. À croiser avec le parc et la vacance des <a href="/logement-social/chiffres/">pages chiffres</a>.</li>
    <li>Un délai court n'est pas un accès facile&nbsp;: une commune qui livre un programme neuf dans l'année loge des demandeurs récemment inscrits et voit son délai médian chuter, alors que la pression y reste très forte. ${rapides[0] ? `${esc(nomDe.get(rapides[0].code) || rapides[0].nom)} affiche ${fmt(rapides[0].delaiMois)} mois avec ${fmt(rapides[0].tension, 1)} demandes pour une attribution. ` : ''}<strong>Lisez toujours les deux colonnes ensemble</strong>&nbsp;: un délai court associé à une pression élevée signale un afflux ponctuel d'offre, pas une commune ouverte.</li>
    <li>Les communes sous le seuil de ${SEUIL} attributions ne sont pas classées&nbsp;: sur de petits effectifs, un délai médian n'est pas un signal fiable. La source masque par ailleurs les valeurs des territoires de moins de 10 demandes ou attributions.</li>
    <li>Ce champ (attributions réglementées) n'est comparable ni au parc RPLS ni à l'inventaire SRU&nbsp;: ces chiffres ne s'additionnent pas.</li>
  </ul>
  <p class="maj">${esc(TENSION._meta.attribution)} · ${esc(TENSION._meta.license)} · ${esc(TENSION._meta.dateReference)} · extraction du ${esc(dateFrOf(TENSION._meta.collectedAt))}.</p>
</section>
<section class="notice">
  <h2>Citer l'observatoire</h2>
  <p>Ces chiffres sont librement réutilisables. Formule prête à l'emploi, exacte et sourcée&nbsp;:</p>
  <p>«&nbsp;Selon l'Observatoire des délais de ${esc(SITE.name)}, construit sur les données publiques du SNE (DRIHL, millésime ${TENSION._meta.millesime}), le délai médian d'attribution d'un logement social est de ${fmt(reg.delaiMois)}&nbsp;mois en Île-de-France, et va de ${fmt(statsMin)} à ${fmt(statsMax)}&nbsp;mois selon la commune.&nbsp;»</p>
  <p>Mention souhaitée&nbsp;: «&nbsp;${esc(SITE.name)}&nbsp;» avec un lien vers cette page. Les données sources restent sous ${esc(TENSION._meta.license)}. Journalistes&nbsp;: chiffres à façon, méthodologie et visuels sur demande via <a href="/presse/">l'espace presse</a>, réponse le jour même en semaine.</p>
</section>
<section>
  <h2>Améliorer vos chances</h2>
  <p>Ces écarts décrivent des territoires, pas des trajectoires individuelles&nbsp;: votre délai dépend d'abord de votre situation, des priorités reconnues et du parc réellement libéré près de chez vous. Ces chiffres servent à situer une commune, pas à promettre un délai. Nos guides détaillent la marche à suivre.</p>
  <p class="pills"><a class="pill" href="/guides/demande-logement-social/">Déposer et renouveler sa demande</a> <a class="pill" href="/guides/recours-dalo/">Le recours DALO</a> <a class="pill" href="/diagnostic/">Faire le diagnostic</a> <a class="pill" href="/logement-social/chiffres/">Les chiffres commune par commune</a></p>
</section>
<script>
(function(){
var q=document.getElementById('dl-q'),sg=document.getElementById('dl-sugg'),out=document.getElementById('dl-out');
if(!q||!sg||!out)return;
var D=null,enCharge=false,tm=null,F=null,fEnCharge=false,fAttente=null,fiche=document.getElementById('dl-fiche');
function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[-']/g,' ').replace(/\\s+/g,' ').trim()}
function fnb(n,dec){return n.toLocaleString('fr-FR',{minimumFractionDigits:dec||0,maximumFractionDigits:dec||0})}
function charger(){
  if(D||enCharge)return;enCharge=true;
  fetch('/data/delais-communes.json').then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){
    for(var i=0;i<j.communes.length;i++)j.communes[i].k=norm(j.communes[i].n);
    D=j;maj();
  }).catch(function(){enCharge=false;out.innerHTML='<div class="dl-verdict"><p>Impossible de charger les données pour le moment. Réessayez, ou consultez les tableaux ci-dessous.</p></div>'});
}
function verdict(c){
  var R=D.reg,M=D.mil,S=D.seuil,h='';
  var nom=c.n+(c.d?' ('+c.d+')':'');
  if(c.m==null){
    h='<p><strong>'+nom+'</strong>&nbsp;: valeurs masquées par la source (secret statistique&nbsp;: moins de 10 demandes ou attributions dans l\\'année). Le délai n\\'est pas publiable pour cette commune.</p>';
  }else if(c.a!=null&&c.a<S){
    h='<p><strong>'+nom+'</strong> a compté <strong>'+fnb(c.a)+' attribution'+(c.a>1?'s':'')+'</strong> en '+M+', sous le seuil de '+S+' du classement&nbsp;: à cet effectif, un délai médian n\\'est pas un signal fiable, nous ne l\\'affichons pas (même règle que le classement et la carte).</p>';
  }else{
    var diff=c.m-R.m,comp;
    if(Math.abs(diff)<=1)comp='dans la médiane régionale ('+fnb(R.m)+' mois)';
    else if(diff<0)comp=fnb(-diff)+' mois de moins que la médiane régionale ('+fnb(R.m)+' mois)';
    else comp=fnb(diff)+' mois de plus que la médiane régionale ('+fnb(R.m)+' mois)';
    h='<p>À <strong>'+nom+'</strong>, la moitié des ménages logés en '+M+' avaient déposé leur demande depuis <strong>'+fnb(c.m)+' mois ou moins</strong>, soit '+comp+'.</p>'
     +'<p><strong>'+fnb(c.t,1)+' demandes en cours pour une attribution</strong> ('+fnb(c.a)+' attributions dans l\\'année&nbsp;; Île-de-France&nbsp;: '+fnb(R.t,1)+').</p>';
    if(c.m<R.m&&c.t>R.t)h+='<p class="dl-garde">Attention à la lecture&nbsp;: un délai court associé à une pression élevée signale un afflux ponctuel d\\'offre, pas une commune ouverte.</p>';
    if(c.c==='75056')h+='<p class="dl-garde">Valeur de l\\'ensemble de Paris (arrondissements agrégés)&nbsp;: tapez «&nbsp;Paris 11e&nbsp;» pour un arrondissement précis.</p>';
  }
  if(c.d&&D.deps[c.d]){var lien='/logement-social/chiffres/'+D.deps[c.d]+'/';h+='<p><a href="'+lien+'">Le détail du département&nbsp;: parc, loyers, vacance <span aria-hidden="true">→</span></a></p>'}
  out.innerHTML='<div class="dl-verdict">'+h+'</div>';
  rendreFiche(c);
  sg.innerHTML='';
}
function e(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;')}
function km(a,b){var R=6371,p=Math.PI/180,x=Math.sin((b.la-a.la)*p/2),y=Math.sin((b.lo-a.lo)*p/2),h=x*x+Math.cos(a.la*p)*Math.cos(b.la*p)*y*y;return 2*R*Math.asin(Math.sqrt(h))}
function viderFiche(){if(fiche)fiche.innerHTML='';var pin=document.querySelector('.dl-pin');if(pin)pin.hidden=true}
function chargerFiche(){
  if(F||fEnCharge)return;fEnCharge=true;
  fetch('/data/fiche-communes.json').then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){F=j;if(fAttente)rendreFiche(fAttente)}).catch(function(){fEnCharge=false});
}
function rendreFiche(c){
  if(!fiche)return;
  if(!F){fAttente=c;chargerFiche();return}
  fAttente=null;
  var o=F.communes[c.c]||{},nom=e(c.n),dep=c.d,slug=F.deps[dep],uCh='/logement-social/chiffres/'+slug+'/',h='';
  h+='<h3>Le parc social à '+nom+'</h3>';
  if(o.p!=null||o.s!=null){
    h+='<ul>';
    if(o.p!=null)h+='<li><strong>'+fnb(o.p)+' logements sociaux</strong> (RPLS)'+(o.lm!=null?', loyer médian <strong>'+fnb(o.lm,2)+' €/m²</strong>':'')+(o.v!=null?', vacance '+fnb(o.v,1)+'&nbsp;%':'')+'.</li>';
    if(o.s!=null)h+='<li>Taux SRU&nbsp;: <strong>'+fnb(o.s,1)+'&nbsp;%</strong> de logements sociaux'+(o.ca?', commune <strong>carencée</strong> (inventaire SRU au 1er&nbsp;janvier 2024)':(o.df?', commune <strong>déficitaire</strong> (sous les 25&nbsp;% attendus)':''))+'.</li>';
    h+='<li><a href="'+uCh+(c.c==='75056'?'':'#c-'+c.c)+'">Le détail dans les chiffres du département</a></li></ul>';
  }else{
    h+='<p>Pas de ligne RPLS pour cette commune dans nos données&nbsp;: voir <a href="'+uCh+'">les chiffres du département</a>.</p>';
  }
  var fam=[['crous','Résidences CROUS','residences-crous'],['fjt','Foyers de jeunes travailleurs','foyers-jeunes-travailleurs'],['aut','Résidences autonomie (seniors)','residences-autonomie']];
  h+='<h3>Se loger près de '+nom+'</h3>';
  if(o.lo==null){
    h+='<p>Centre de la commune inconnu dans nos données&nbsp;: consultez les annuaires du département&nbsp;: '+fam.map(function(f){var u='/'+f[2]+'/'+slug+'/';return '<a href="'+u+'">'+f[1]+'</a>'}).join(', ')+'.</p>';
  }else{
    for(var i=0;i<fam.length;i++){
      var t=fam[i][0],liste=[];
      for(var j=0;j<F.res.length;j++)if(F.res[j].t===t){var r=F.res[j];liste.push({r:r,d:km(o,r)})}
      liste.sort(function(a,b){return a.d-b.d});
      var proches=liste.filter(function(x){return x.d<=5}).length,top=liste.slice(0,3);
      h+='<p class="dl-fam"><strong>'+fam[i][1]+'</strong>&nbsp;: '+(proches?proches+' à moins de 5&nbsp;km':'aucune à moins de 5&nbsp;km')+'. Les plus proches&nbsp;:</p><ul>';
      for(var k=0;k<top.length;k++){var x=top[k];h+='<li><a href="'+x.r.u+'">'+e(x.r.n)+'</a>, '+e(x.r.c)+' ('+(x.d<1?'moins d\\'1&nbsp;km':fnb(x.d,1)+'&nbsp;km')+')</li>'}
      h+='</ul>';
    }
  }
  var zone=(c.c.indexOf('75')===0||F.lim.indexOf(c.c)>=0)?'paris':'idf',P=F.plaf;
  h+='<h3>Vos aides ici</h3>';
  h+='<details><summary>Plafonds de ressources du logement social</summary><p>'+nom+' relève de la zone «&nbsp;'+e(P.zones[zone])+'&nbsp;»&nbsp;: plafond PLUS de <strong>'+fnb(P.hlm[zone][1])+'&nbsp;€</strong> pour une personne seule et <strong>'+fnb(P.hlm[zone][3])+'&nbsp;€</strong> pour trois personnes ('+e(F.mil.rfr)+', barème '+e(F.mil.plaf)+'). <a href="/guides/plafond-ressources-logement-social/#simulateur">Vérifier votre éligibilité</a></p></details>';
  if(o.z&&P.lli[o.z]!=null)h+='<details><summary>Logement intermédiaire (LLI)</summary><p>'+e(P.lliZones[o.z]||o.z)+'&nbsp;: plafond de <strong>'+fnb(P.lli[o.z])+'&nbsp;€</strong> pour une personne seule (barème '+e(F.mil.lli)+'). <a href="/guides/logement-intermediaire/">Le guide du logement intermédiaire</a></p></details>';
  var f=F.fsl[dep];
  if(f)h+='<details><summary>Le fonds de solidarité logement '+e(F.depPrep[dep])+'</summary><p>'+e(f.nom)+'. <a href="'+e(f.url)+'" rel="noopener">'+e(f.label)+'</a> · <a href="/guides/fonds-solidarite-logement/">Comment ça marche</a></p></details>';
  if(dep==='75')h+='<details><summary>Encadrement des loyers et aides de la Ville</summary><p>À Paris, les loyers du parc privé sont plafonnés quartier par quartier&nbsp;: <a href="/guides/encadrement-des-loyers-paris/#verifier">vérifier un loyer</a>. La Ville verse ses propres allocations&nbsp;: <a href="/guides/aides-logement-ville-de-paris/">Paris Logement et l\\'AILE</a>.</p></details>';
  h+='<p>Les aides qui dépendent de vous plutôt que du lieu (Visale, Mobili-Jeune, APL, Loca-Pass)&nbsp;: <a href="/diagnostic/">le diagnostic logement</a> les trie en 7 questions.</p>';
  if(o.x!=null)h+='<p><a href="#carte-delais">Voir '+nom+' sur la carte</a></p>';
  h+='<p class="dl-src">Sources&nbsp;: '+e(F.mil.rpls)+'&nbsp;; résidences CROUS (CNOUS) et établissements FINESS, extraction du '+e(F.mil.res).replace(' ','&nbsp;')+'&nbsp;; barèmes '+e(F.mil.bar)+'. Distances à vol d\\'oiseau depuis le centre de la commune ou de l\\'arrondissement, approximatives.</p>';
  fiche.innerHTML='<div class="dl-fiche">'+h+'</div>';
  poserPin(o);
}
function poserPin(o){
  var pin=document.querySelector('.dl-pin');if(!pin)return;
  if(o.x==null){pin.hidden=true;return}
  pin.style.left=o.x+'%';pin.style.top=o.y+'%';pin.hidden=false;
  pin.classList.remove('pop');void pin.offsetWidth;pin.classList.add('pop');
}
var uFr='/logement-social/delais/france/';
function maj(){
  if(!D)return;
  var v=norm(q.value);
  if(v.length<2){sg.innerHTML='';return}
  var pre=[],inc=[];
  for(var i=0;i<D.communes.length;i++){var c=D.communes[i];
    if(c.k.indexOf(v)===0)pre.push(c);else if(c.k.indexOf(v)>0)inc.push(c)}
  var tri=function(a,b){return (b.a||0)-(a.a||0)};pre.sort(tri);inc.sort(tri);
  var res=pre.concat(inc).slice(0,8);
  if(!res.length){sg.innerHTML='';viderFiche();out.innerHTML='<div class="dl-verdict"><p>Aucune commune d\\'Île-de-France ne correspond à cette saisie. Hors de la région, <a href="'+uFr+'">voir les délais par département</a>.</p></div>';return}
  if(res.length===1&&res[0].k===v){verdict(res[0]);return}
  sg.innerHTML=res.map(function(c){return '<button type="button" class="pill" data-c="'+c.c+'">'+c.n+' ('+c.d+')</button>'}).join(' ');
}
sg.addEventListener('click',function(e){
  var b=e.target.closest('button[data-c]');if(!b||!D)return;
  for(var i=0;i<D.communes.length;i++)if(D.communes[i].c===b.getAttribute('data-c')){q.value=D.communes[i].n;verdict(D.communes[i]);break}
});
q.addEventListener('input',function(){charger();clearTimeout(tm);tm=setTimeout(maj,150)});
q.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();var b=sg.querySelector('button');if(b)b.click()}});
})();
</script>`;
    pushIndex("L'Observatoire des délais du logement social", '/logement-social/delais/',
      `Délai médian ${fmt(reg.delaiMois)} mois en Île-de-France : le classement des communes et la carte.`, 'Chiffres');
    addPage('/logement-social/delais/', layout({
      title: `Observatoire des délais du logement social en Île-de-France`,
      metaDescription: `Combien de temps attend-on un logement social ? L'observatoire ${SITE.name} : délai médian ${fmt(reg.delaiMois)} mois en Île-de-France, carte et classement des communes.`,
      urlPath: '/logement-social/delais/',
      content: contenu,
      breadcrumbs: [
        { name: 'Logement social & situations spécifiques', url: '/logement-social/' },
        { name: 'Les chiffres', url: '/logement-social/chiffres/' },
        { name: 'Observatoire des délais', url: '/logement-social/delais/' },
      ],
      jsonLd: [datasetLd(TENSION._meta, {
        name: `Observatoire des délais du logement social en Île-de-France (${TENSION._meta.millesime}) : délais d'attribution et pression de la demande`,
        description: `Délai médian d'attribution et nombre de demandes pour une attribution, par commune et par département d'Île-de-France, d'après le socle DRIHL (Infocentre SNE).`,
        urlPath: '/logement-social/delais/',
      })],
    }), '0.8');
  }
}

/* --------- Outil : simulateur de plafonds de ressources ---------------
 * Verdict d'éligibilité (PLAI / PLUS / PLS / LLI / au-dessus), jamais un
 * montant d'aide : les barèmes sont publics et exacts, un calcul d'APL ne
 * le serait pas. La commune détermine les DEUX zonages, qui ne se
 * recouvrent pas : « Paris et communes limitrophes », reste de l'Île-de-France
 * ou autres régions pour le logement social, zonage A/B/C pour le logement
 * intermédiaire. Les communes franciliennes sont dans la page ; celles des
 * autres régions se chargent à la frappe (/data/communes-plafonds.json), avec
 * la recherche de assistant/regles.mjs, reprise telle quelle. */
function regleCommunes() {
  const m = fs.readFileSync(path.join(__dirname, 'assistant', 'regles.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const bloc = (m.match(/\/\/ partage:debut[^\n]*\n([\s\S]*?)\/\/ partage:fin/) || [])[1];
  const norme = (m.match(/^export (function norm\(t\) \{[\s\S]*?^\})/m) || [])[1];
  const signes = (m.match(/^const DIACRITIQUES = .*$/m) || [])[0];
  if (!bloc || !norme || !signes) throw new Error('Simulateur : recherche de commune introuvable dans assistant/regles.mjs');
  return [signes, norme, bloc].join('\n').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').trim();
}
function plafondsWidget() {
  const P = PLAFONDS;
  const lim = new Set(Object.keys(P.hlm.communesLimitrophes));
  /* Une entrée par commune : libellé désambiguïsé (des noms se répètent
   * d'un département à l'autre), zone HLM, zone LLI. */
  const communes = LS_COMMUNES
    ? LS_COMMUNES.records
      .filter(r => !r.arrondissement)
      .map(r => [`${r.nom} (${r.dep})`, (r.code === '75056' || lim.has(r.code)) ? 1 : 0, r.zone || ''])
      .sort((a, b) => a[0].localeCompare(b[0], 'fr'))
    : [];
  const dataJson = JSON.stringify({
    communes,
    hlm: { plafonds: P.hlm.plafonds, maj: P.hlm.majorationParPersonneSupp, types: P.hlm.types },
    lli: { plafonds: P.lli.plafonds, maj: P.lli.majorationParPersonneSupp, mil: P.lli.millesime,
      note: P.lli.millesime === P._meta.millesime ? '' : ` Le barème ${P._meta.millesime} du logement intermédiaire n'est pas encore publié : si vous dépassez de peu, posez la question à l'opérateur.` },
  }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  /* Deux questions, pas une : le barème distingue « deux personnes sans
   * personne à charge » (catégorie 2) de « une personne seule avec une
   * personne à charge » (catégorie 3), à nombre d'occupants identique. Ne
   * demander que le nombre d'occupants déclasserait toutes les familles
   * monoparentales d'un cran, soit plus de 12 000 € de plafond en moins. */
  const optN = Array.from({ length: 12 }, (_, i) => i + 1)
    .map(n => `<option value="${n}">${n} personne${n > 1 ? 's' : ''}</option>`).join('');
  const optK = Array.from({ length: 11 }, (_, i) => i)
    .map(k => `<option value="${k}">${k === 0 ? 'Aucune' : k}</option>`).join('');
  const listOpts = communes.map(c => `<option value="${esc(c[0])}"></option>`).join('');
  return `
<section class="tool" id="simulateur" data-clarity-mask="true">
  <h2>Avez-vous droit à un logement social&nbsp;? Vérifiez en 30 secondes</h2>
  <p>Renseignez votre commune, partout en France métropolitaine, la taille de votre foyer et votre revenu fiscal de référence&nbsp;: l'outil compare aux barèmes officiels ${esc(BAREMES)} et vous dit à quelle catégorie vous pouvez prétendre.</p>
  <div class="tool-form">
    <div><label for="pl-c">Commune visée</label>
      <input id="pl-c" list="pl-communes" type="text" placeholder="Ex. : Massy, Lyon, Rennes" autocomplete="off">
      <datalist id="pl-communes">${listOpts}</datalist></div>
    <div><label for="pl-n">Personnes qui occuperont le logement</label>
      <select id="pl-n"><option value="">Choisir…</option>${optN}</select></div>
    <div><label for="pl-k">Dont personnes à charge (enfants rattachés, ascendant à charge)</label>
      <select id="pl-k"><option value="">Choisir…</option>${optK}</select></div>
    <div><label for="pl-r">Revenu fiscal de référence du foyer (€)</label>
      <input id="pl-r" type="number" inputmode="numeric" min="0" step="1" placeholder="Ex. : 28000" aria-describedby="pl-r-aide">
      <span id="pl-r-aide" class="pl-aide">Ligne « revenu fiscal de référence » de votre avis d'impôt ${esc(String(+P._meta.rfrAnnee + 1))}. Ni le salaire net, ni le revenu imposable.</span></div>
  </div>
  <fieldset class="pl-cas">
    <legend>Cas particuliers prévus par le barème</legend>
    <label><input type="checkbox" id="pl-jm"> Jeune ménage&nbsp;: couple sans personne à charge dont la somme des âges ne dépasse pas 55 ans</label>
    <label><input type="checkbox" id="pl-ph"> Une personne du foyer a la carte mobilité inclusion «&nbsp;invalidité&nbsp;»</label>
  </fieldset>
  <noscript><p class="pl-note">Le simulateur a besoin de JavaScript. Les barèmes complets restent consultables dans <a href="#baremes">les tableaux ci-dessous</a>.</p></noscript>
  <p class="maj">Le revenu à saisir est la <strong>somme des revenus fiscaux de référence</strong> de toutes les personnes qui occuperont le logement, sur l'avis d'impôt ${esc(String(+P._meta.rfrAnnee + 1))} portant sur les revenus ${esc(P._meta.rfrAnnee)}.</p>
  <!-- aria-atomic : sans lui, seule la portion modifiée est annoncée, donc un
       verdict tronqué et incompréhensible. La région existe avant l'injection. -->
  <div id="pl-out" class="tool-result" aria-live="polite" aria-atomic="true"></div>
  <p class="maj">Résultat indicatif&nbsp;: seul l'organisme instructeur décide, au vu de votre dossier complet. Des règles particulières existent (jeune ménage, situation de handicap, changement de situation)&nbsp;: elles figurent dans les libellés officiels du tableau ci-dessous.</p>
</section>
<script>
(function(){
var D=${dataJson};
var c=document.getElementById('pl-c'),n=document.getElementById('pl-n'),k=document.getElementById('pl-k'),
    r=document.getElementById('pl-r'),jm=document.getElementById('pl-jm'),ph=document.getElementById('pl-ph'),
    out=document.getElementById('pl-out');
if(!c||!n||!k||!r||!out)return;
${regleCommunes()}
var idx=Object.create(null),M=null,enCharge=false,echec=false;
D.communes.forEach(function(x){idx[x[0].toLowerCase()]={nom:x[0],zh:x[1]?'paris':'idf',zl:x[2]}});
function charger(){
 if(M||enCharge)return;enCharge=true;
 fetch('/data/communes-plafonds.json').then(function(x){if(!x.ok)throw 0;return x.json()})
  .then(function(j){M=j;proposer();calc(document.activeElement===c?{type:'input',target:c}:null)}).catch(function(){enCharge=false;echec=true;calc()})}
function proposer(){
 var l=document.getElementById('pl-communes');if(!M||!l)return;
 l.innerHTML=proposerMetropole(c.value,M,12).map(function(x){return '<option value="'+x.n.replace(/"/g,'&quot;')+' ('+x.d+')"></option>'}).join('')}
/* Une commune, ou la phrase qui dit pourquoi on ne sait pas laquelle. */
function lieu(saisie){
 var direct=idx[saisie.toLowerCase()];if(direct)return direct;
 if(!M)return {msg:echec?'La liste des communes n\\'a pas pu se charger. Vérifiez votre connexion, puis réessayez.':'Recherche de la commune…'};
 if(/^\\d{5}$/.test(saisie))return {msg:'Écrivez le nom de la commune, pas son code postal&nbsp;: plusieurs communes partagent souvent le même.'};
 var l=communesMetropole(saisie,M),v=l.length?communesVoisinesDeNom(saisie,l[0],M):proposerMetropole(saisie,M,4),nom=function(x){return x.n+' ('+x.d+')'};
 if(l.length===1&&!v.length)return {nom:nom(l[0]),zh:l[0].zh,zl:l[0].zl};
 if(l.length)return {msg:'Plusieurs communes répondent à ce nom&nbsp;: '+l.slice(0,5).concat(v).map(nom).join(', ')+(l.length>5?', et d\\'autres':'')+'. Écrivez le nom entier et le numéro du département.'};
 return {msg:'Commune non reconnue sous ce nom.'+(v.length?' Vouliez-vous dire '+v.map(nom).join(', ')+'&nbsp;?':' Choisissez-la dans la liste proposée, avec son département.')+' L\\'outil couvre la France métropolitaine.'}}
function eur(v){return v.toLocaleString('fr-FR')+' €'}
/* Catégorie officielle du barème : elle ne se déduit PAS du seul nombre
 * d'occupants. Une personne seule avec k personnes à charge relève de la
 * catégorie k+2, un jeune ménage sans charge de la 3. Si une personne du
 * foyer a la carte mobilité inclusion « invalidité », le foyer passe à la
 * catégorie au-dessus, de 1 à 5 personnes (Service-public F869, relue le
 * 13/12/2026 ; avant, seule une personne seule en bénéficiait ici, à tort). */
function categorie(occ,ch,jmC,phC){
 var adultes=occ-ch;
 var base=adultes===1&&ch>=1?ch+2:(occ===2&&ch===0&&jmC?3:occ);
 return phC&&occ<=5?Math.max(base,occ+1):base}
/* Le LLI compte des personnes à charge au sens fiscal, jamais des occupants. */
function catLli(occ,ch){return ch>0?ch+2:(occ<=1?1:2)}
/* Plafond d'une catégorie, avec majoration linéaire au-delà de la 6e. */
function plafHlm(t,z,cat){var g=D.hlm.plafonds[t][z];
 if(cat<=6)return g[String(cat)];
 return g['6']+(cat-6)*D.hlm.maj[t][z]}
var CATLLI=['','personne-seule','couple','1-personne-a-charge','2-personnes-a-charge','3-personnes-a-charge','4-personnes-a-charge'];
function plafLli(z,cat){var g=D.lli.plafonds[z];if(!g)return null;
 if(cat<=6)return g[CATLLI[cat]];
 return g[CATLLI[6]]+(cat-6)*D.lli.maj[z]}
function note(m){out.innerHTML='<p class="pl-note">'+m+'</p>'}
function calc(ev){
 var saisie=(c.value||'').trim(),com=saisie?lieu(saisie):null,
     occ=parseInt(n.value,10),ch=parseInt(k.value,10),rfr=parseFloat(r.value);
 if(com&&com.msg){if(ev&&ev.type==='input'&&ev.target===c){out.innerHTML='';return}return note(com.msg)}
 if(r.value&&isNaN(rfr)){return note('Saisissez un montant en chiffres, sans espace ni virgule. Exemple&nbsp;: 28000.')}
 if(!com||!occ||isNaN(ch)||isNaN(rfr)||rfr<0){out.innerHTML='';return}
 if(ch>occ-1){return note('Le foyer doit compter au moins une personne qui n\\'est pas à charge. Vérifiez les deux champs.')}
 var cat=categorie(occ,ch,jm&&jm.checked,ph&&ph.checked),
     zh=com.zh,zl=com.zl,h=D.hlm.types,i,res=null;
 for(i=0;i<h.length;i++){if(rfr<=plafHlm(h[i].id,zh,cat)){res=h[i];break}}
 var nom=com.nom,qui=occ+' personne'+(occ>1?'s':''),html='';
 if(res){
  html='<p class="pl-verdict pl-ok"><strong>Oui, vous êtes sous le plafond '+res.label+'.</strong></p>'
   +'<p>Avec '+eur(rfr)+' pour '+qui+' à '+nom+', vous passez sous le plafond '
   +res.label+' ('+eur(plafHlm(res.id,zh,cat))+'). '+res.desc+'</p>'
   +'<p class="pl-detail">Vos plafonds pour cette commune&nbsp;: '
   +h.map(function(t){var p=plafHlm(t.id,zh,cat);
     return '<span class="'+(rfr<=p?'pl-sous':'pl-sur')+'">'+t.label+' '+eur(p)+'</span>'}).join(' · ')+'</p>'
   +'<p class="pl-note">Être sous le plafond ouvre le droit à déposer une demande. Cela ne garantit pas l\\'attribution d\\'un logement, qui dépend du parc disponible et de la commission d\\'attribution.</p>';
 } else {
  var pl=plafLli(zl,catLli(occ,ch)),plsMax=plafHlm('PLS',zh,cat);
  html='<p class="pl-verdict pl-ko"><strong>Vos revenus dépassent les plafonds du logement social.</strong></p>'
   +'<p>Avec '+eur(rfr)+' pour '+qui+' à '+nom+', vous êtes au-dessus du plafond le plus élevé du parc social, le PLS ('+eur(plsMax)+').</p>';
  if(pl!=null){
   html+= rfr<=pl
    ? '<p class="pl-verdict pl-ok"><strong>En revanche, vous êtes éligible au logement intermédiaire (LLI).</strong></p><p>Le plafond LLI de cette commune est de '+eur(pl)+' (barème '+D.lli.mil+'). Loyers 10 à 15 % sous le marché, candidature directe auprès des opérateurs, sans numéro unique. <a href="/guides/logement-intermediaire/">Voir le guide du logement intermédiaire</a>.</p>'
    : '<p>Vous dépassez aussi le plafond du logement intermédiaire ('+eur(pl)+', barème '+D.lli.mil+') pour cette commune.'+D.lli.note+' Reste le parc privé&nbsp;: '+(zh==='autres'?'<a href="https://www.service-public.gouv.fr/particuliers/vosdroits/F1314" rel="noopener">vérifiez si les loyers y sont encadrés</a>':'<a href="/guides/encadrement-des-loyers-paris/">vérifiez l\\'encadrement des loyers</a>')+' avant de signer, et <a href="/guides/visale/">Visale</a> peut vous servir de garant.</p>';
  } else {
   html+='<p>Pour le logement intermédiaire, les plafonds que nous publions couvrent les zones A bis, A et B1, et cette commune est en zone '+zl+'. Demandez le plafond à l\\'opérateur qui propose le logement, ou à l\\'<a href="https://www.anil.org/qui-sommes-nous/reseau-des-adil/" rel="noopener">ADIL</a> si votre département en a une, avant d\\'écarter cette piste.</p>';
  }
 }
 out.innerHTML=html;
}
c.addEventListener('input',function(){charger();proposer()});
[c,n,k,r,jm,ph].forEach(function(el){if(el){el.addEventListener('input',calc);el.addEventListener('change',calc)}});
})();
</script>`;
}

/* Balisage d'un outil hébergé DANS une page rédactionnelle. L'entité principale
 * reste l'Article : déclarer WebApplication comme sujet d'une page à 90 % de
 * texte serait une fausse représentation au sens des règles Google. L'outil est
 * donc une entité distincte, ancrée sur son propre identifiant.
 * ⚠️ Ce balisage ne produit AUCUN rich result (aucun type « calculateur » dans
 * la galerie Google, et « Software app » exige une note tierce qu'on ne peut
 * pas s'auto-attribuer). Sa valeur est la compréhension par les machines. */
function outilLd({ nom, description, urlPath, ancre, fonctions }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    '@id': `${SITE.baseUrl}${urlPath}#${ancre}`,
    name: nom,
    description,
    url: `${SITE.baseUrl}${urlPath}#${ancre}`,
    applicationCategory: 'UtilityApplication',
    operatingSystem: 'Web',
    browserRequirements: 'JavaScript activé',
    inLanguage: 'fr-FR',
    isAccessibleForFree: true,
    featureList: fonctions,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    provider: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl },
  };
}

/* Tableaux complets des barèmes, sous le simulateur : la SERP de ce mot-clé
 * est tabulaire (snippets et PAA servent des tableaux extraits), l'outil seul
 * ne suffirait pas à s'y positionner. Marqués « nosort » : l'ordre des
 * catégories de ménage porte du sens et n'a pas à être réordonné. */
function plafondsTables() {
  const P = PLAFONDS;
  const lignes = (type) => P.hlm.categories.map(cat => `<tr>
      <td>${esc(cat.label)}</td>
      <td class="num">${fmt(P.hlm.plafonds[type].paris[cat.id])}&nbsp;€</td>
      <td class="num">${fmt(P.hlm.plafonds[type].idf[cat.id])}&nbsp;€</td>
      <td class="num">${fmt(P.hlm.plafonds[type].autres[cat.id])}&nbsp;€</td>
    </tr>`).join('') + `<tr>
      <td>Par personne supplémentaire au-delà</td>
      <td class="num">+&nbsp;${fmt(P.hlm.majorationParPersonneSupp[type].paris)}&nbsp;€</td>
      <td class="num">+&nbsp;${fmt(P.hlm.majorationParPersonneSupp[type].idf)}&nbsp;€</td>
      <td class="num">+&nbsp;${fmt(P.hlm.majorationParPersonneSupp[type].autres)}&nbsp;€</td>
    </tr>`;
  const tableHlm = (t) => `
<h3 id="bareme-${t.id.toLowerCase()}">${esc(t.label)} : ${esc(t.nom)}</h3>
<p>${esc(t.desc)}</p>
${enFiches(`<div class="table-wrap"><table class="data nosort">
  <caption class="visually-hidden">Plafonds de ressources ${esc(t.label)} en France métropolitaine, barème ${esc(P._meta.millesime)}</caption>
  <thead><tr><th scope="col">Composition du foyer</th><th scope="col" class="num">Paris et communes limitrophes</th><th scope="col" class="num">Reste de l'Île-de-France</th><th scope="col" class="num">Autres régions</th></tr></thead>
  <tbody>${lignes(t.id)}</tbody>
</table></div>`, 'lignes')}`;
  const lliRows = P.lli.categories.map(cat => `<tr>
      <td>${esc(cat.label)}</td>
      ${['Abis', 'A', 'B1'].map(z => `<td class="num">${fmt(P.lli.plafonds[z][cat.id])}&nbsp;€</td>`).join('')}
    </tr>`).join('') + `<tr>
      <td>Par personne supplémentaire au-delà</td>
      ${['Abis', 'A', 'B1'].map(z => `<td class="num">+&nbsp;${fmt(P.lli.majorationParPersonneSupp[z])}&nbsp;€</td>`).join('')}
    </tr>`;
  return `
<section id="baremes">
  <h2>Les barèmes ${esc(P._meta.millesime)} du logement social, catégorie par catégorie</h2>
  <p>Montants annuels de <strong>revenu fiscal de référence</strong> à ne pas dépasser, applicables à compter du ${esc(dateFrOf(P._meta.dateEffet))}, après une revalorisation de ${esc(P._meta.revalorisation)}. Le revenu pris en compte est celui de ${esc(P._meta.rfrAnnee)}, soit l'avis d'impôt reçu en ${esc(String(+P._meta.rfrAnnee + 1))}.</p>
  ${P.hlm.types.map((t2, i2) => tableHlm(t2) + (i2 === 1 ? rappelBloc(`<p>Inutile de chercher votre ligne&nbsp;: <a href="#simulateur">remontez au simulateur</a>, il choisit la catégorie et la zone pour vous.</p>`) : '')).join('')}
  ${rappelBloc(`<p>Au-dessus du PLS&nbsp;? Avant de lire le barème intermédiaire, <a href="#simulateur">le simulateur</a> vous dit si le LLI vous concerne.</p>`)}
  <h3 id="bareme-lli">Au-dessus des plafonds : le logement intermédiaire (LLI)</h3>
  <p>Si vous dépassez le PLS, le logement locatif intermédiaire prend le relais. Attention, il ne suit pas le même découpage géographique&nbsp;: c'est le zonage A/B/C qui s'applique, et Lyon, Marseille, Toulouse, Bordeaux, Lille ou Nantes sont en zone A comme une partie de la banlieue parisienne. Les montants ci-dessous sont ceux du barème ${esc(P.lli.millesime)}${P.lli.millesime === P._meta.millesime ? '' : `, le dernier publié à la date du ${esc(dateFrOf(P.lli.verifieLe))}`}.</p>
  ${enFiches(`<div class="table-wrap"><table class="data nosort">
    <caption class="visually-hidden">Plafonds de ressources du logement locatif intermédiaire, barème ${esc(P.lli.millesime)}</caption>
    <thead><tr><th scope="col">Composition du foyer</th><th scope="col" class="num">Zone A bis</th><th scope="col" class="num">Zone A</th><th scope="col" class="num">Zone B1</th></tr></thead>
    <tbody>${lliRows}</tbody>
  </table></div>`, 'lignes')}
  <p class="maj">Sources&nbsp;: ${P._meta.sources.map(s => `<a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a>`).join(' · ')}. Barème vérifié le ${esc(dateFrOf(P._meta.verifieLe))}. Les plafonds sont revalorisés par arrêté chaque 1ᵉʳ janvier.</p>
</section>`;
}

/* --------- Outil : vérificateur d'encadrement des loyers (Paris) -------- */

function encadrementWidget() {
  const m = ENCADREMENT._meta;
  const quartiers = [...new Map(ENCADREMENT.records.map(r => [r.quartierId, r.quartier])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  const optQ = quartiers.map(([id, nom]) => `<option value="${id}">${esc(nom)}</option>`).join('');
  const optE = EPOQUES.map((e, i) => `<option value="${i}">${esc(e.replace('Apres', 'Après'))}</option>`).join('');
  return `
<section class="tool" id="verifier" data-clarity-mask="true">
  <h2>Vérifiez votre loyer&nbsp;: les références ${esc(m.millesime)}, quartier par quartier</h2>
  <p>Les loyers de référence officiels (arrêté préfectoral, références ${esc(m.millesime)}) pour chacun des 80 quartiers de Paris. Sélectionnez les caractéristiques du logement&nbsp;:</p>
  ${encadrementPeriodeHtml(encadrementEchue())}
  <div class="tool-form">
    <div><label for="enc-q">Quartier</label><select id="enc-q"><option value="">Choisir…</option>${optQ}</select></div>
    <div><label for="enc-p">Pièces</label><select id="enc-p"><option value="">Choisir…</option><option value="1">1 pièce</option><option value="2">2 pièces</option><option value="3">3 pièces</option><option value="4">4 pièces et plus</option></select></div>
    <div><label for="enc-e">Construction</label><select id="enc-e"><option value="">Choisir…</option>${optE}</select></div>
    <div><label for="enc-m">Location</label><select id="enc-m"><option value="">Choisir…</option><option value="0">Non meublée</option><option value="1">Meublée</option></select></div>
    <div><label for="enc-s">Surface (m², optionnel)</label><input id="enc-s" type="number" min="6" max="400" step="0.5" placeholder="ex. 32"></div>
    <div><label for="enc-l">Loyer mensuel hors charges (€, optionnel)</label><input id="enc-l" type="number" min="1" step="1" placeholder="ex. 1200"></div>
  </div>
  <!-- Région live sur un parent JAMAIS masqué : un élément hidden sort de
       l'arbre d'accessibilité et ses annonces se perdent. -->
  <div aria-live="polite" aria-atomic="true"><div class="tool-result" id="enc-result" hidden></div></div>
  <noscript><p>Cet outil a besoin de JavaScript. Sans lui, consultez la grille officielle sur <a href="https://www.paris.fr/pages/l-encadrement-des-loyers-parisiens-en-vigueur-le-1er-aout-2712" rel="noopener" target="_blank">paris.fr</a>.</p></noscript>
  <p class="maj">${esc(m.attribution)} · références ${esc(m.millesime)}, extraites le ${esc(dateFrOf(m.collectedAt))}. Le quartier administratif peut différer du «&nbsp;quartier d'usage&nbsp;»&nbsp;: vérifiez sur la carte officielle en cas de doute.</p>
  <script>
(function(){
var G=null,Gq=false;
function $(i){return document.getElementById(i)}
/* Bascule du lendemain du dernier jour d'application, jugee sur la date CIVILE
 * de Paris du visiteur : la page servie peut dater d'avant l'echeance. Les deux
 * textes viennent du build (une seule source pour la page, le JSON et llms). */
var FIN=${ldEsc(ENCADREMENT_VIGUEUR.finIso)},APRES=${ldEsc(typoFr(encadrementPeriodeHtml(true)))},NOTE=${ldEsc(typoFr("Ce verdict compare votre loyer à la grille applicable du " + ENCADREMENT_VIGUEUR.debut + " au " + ENCADREMENT_VIGUEUR.fin + " : pour un bail signé après cette date, lisez l'avertissement au-dessus du formulaire."))};
function jourParis(){try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}catch(x){return new Date().toISOString().slice(0,10)}}
var ECHUE=jourParis()>FIN;
if(ECHUE){var per=$('enc-periode');if(per&&per.tagName==='P')per.outerHTML=APRES}
function num(v){var n=parseFloat(String(v).replace(',','.'));return isFinite(n)&&n>0?n:null}
function fr(n,d){return n.toLocaleString('fr-FR',{minimumFractionDigits:d,maximumFractionDigits:d})}
function upd(){
 var q=$('enc-q').value,p=$('enc-p').value,e=$('enc-e').value,mb=$('enc-m').value,res=$('enc-result');
 if(q===''||p===''||e===''||mb===''){res.hidden=true;return}
 if(!G){
  /* Skeleton seulement après 180 ms de latence réelle (sur cache disque, un
   * skeleton qui flashe 50 ms est pire que rien), et seulement si les champs
   * sont toujours complets quand le timer tombe. Le span masqué rend le
   * chargement audible aux lecteurs d'écran (région live parente, pas
   * d'aria-busy : il étoufferait justement cette annonce). */
  if(!Gq){Gq=true;
   var sk=setTimeout(function(){
    if($('enc-q').value===''||$('enc-p').value===''||$('enc-e').value===''||$('enc-m').value==='')return;
    res.hidden=false;
    res.innerHTML='<span class="visually-hidden">Chargement des références…</span><div class="sk"></div><div class="sk sk-2"></div>'},180);
   fetch('/data/encadrement-loyers-paris.json').then(function(r){return r.json()}).then(function(j){
    clearTimeout(sk);G=j;upd()})
   .catch(function(){Gq=false;clearTimeout(sk);
    res.hidden=false;res.innerHTML='Impossible de charger les références. Réessayez ou consultez paris.fr.'})}
  return}
 var v=G.grille[q+'|'+p+'|'+e+'|'+mb];
 if(!v){res.hidden=false;res.innerHTML='Référence introuvable pour cette combinaison.';return}
 var s=num($('enc-s').value),l=num($('enc-l').value);
 var verd=null,pm2=null;
 if(s&&l){pm2=l/s;verd=pm2<=v[1]?'ok':'ko'}
 var stamp=verd&&verd!==lastV?' stamp':'';
 var h='<p><strong>Plafond légal (référence majorée)&nbsp;: '+fr(v[1],2)+' €/m²</strong><br>Loyer de référence&nbsp;: '+fr(v[0],2)+' €/m² · référence minorée&nbsp;: '+fr(v[2],2)+' €/m²</p>';
 if(s){h+='<p>Pour '+fr(s,1)+' m²&nbsp;: plafond de <strong>'+fr(v[1]*s,0)+' € hors charges par mois</strong> (hors complément de loyer).</p>'}
 if(verd==='ok'){h+='<p class="enc-ok'+stamp+'">✓ Votre loyer ('+fr(pm2,2)+' €/m²) respecte le plafond.</p>'}
 if(verd==='ko'){h+='<p class="enc-ko'+stamp+'">✗ Votre loyer ('+fr(pm2,2)+' €/m²) dépasse le plafond d\\'environ '+fr(l-v[1]*s,0)+' € par mois. Sans complément de loyer justifié au bail, ce dépassement est contestable (voir les recours ci-dessous).</p>'}
 if(ECHUE){h+='<p class="enc-note">'+NOTE+'</p>'}
 lastV=verd;
 res.hidden=false;res.innerHTML=h;
}
var lastV=null;
['enc-q','enc-p','enc-e','enc-m'].forEach(function(i){$(i).addEventListener('input',upd)});
var deb;['enc-s','enc-l'].forEach(function(i){$(i).addEventListener('input',function(){clearTimeout(deb);deb=setTimeout(upd,150)})});
})();
  </script>
</section>`;
}

/* ----------------------- Recherche client-side ----------------------- */

/* ---- Diagnostic logement : assistant client-side ----
 * Moteur de règles déclaratif (site/data/diagnostic.json) : les réponses ne
 * quittent jamais le navigateur (aucun stockage, aucun envoi). Les critères
 * d'éligibilité reprennent les faits vérifiés des guides : toute évolution
 * d'un guide doit être répercutée dans diagnostic.json. */
(function buildDiagnostic() {
  if (!DIAG) return;
  const diagJson = JSON.stringify({ questions: DIAG.questions, blocs: DIAG.blocs, cartes: DIAG.cartes })
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  const couvre = [
    ['/guides/visale/', 'Visale'], ['/guides/aide-mobili-jeune/', 'Mobili-Jeune'],
    ['/guides/avance-loca-pass/', 'Loca-Pass'], ['/guides/demande-logement-social/', 'Logement social'],
    ['/guides/logement-intermediaire/', 'Logement intermédiaire'], ['/guides/fonds-solidarite-logement/', 'FSL'],
    ['/guides/siao-115-hebergement-urgence/', 'SIAO / 115'], ['/guides/solibail/', 'Solibail'],
    ['/guides/residence-sociale/', 'Résidence sociale'], ['/guides/logement-fonctionnaire/', 'Agents publics'],
    ['/guides/bail-mobilite/', 'Bail mobilité'], ['/foyers-jeunes-travailleurs/', 'FJT'],
    ['/residences-crous/', 'CROUS'], ['/guides/encadrement-des-loyers-paris/', 'Encadrement des loyers'],
  ].map(([u, l]) => `<a class="pill" href="${u}">${esc(l)}</a>`).join(' ');
  const content = `
<style>
.diag-box{border:1px solid var(--bord);border-radius:16px;padding:24px 22px;background:var(--surface);margin:1.4rem 0}
.diag-progress{font-size:.82rem;font-weight:650;text-transform:uppercase;letter-spacing:.06em;color:var(--bleu2);margin:0 0 1.1rem}
.diag-q{font-size:1.3rem;line-height:1.35;font-weight:650;margin:.1rem 0 .6rem;outline:none}
.diag-opts{display:grid;gap:10px}
.diag-opt{display:block;width:100%;text-align:left;padding:13px 12px;min-height:44px;border:1px solid #c5d3e0;border-radius:12px;background:#fff;font:inherit;font-size:1rem;color:var(--encre);cursor:pointer;transition:border-color .15s,background .15s}
.diag-opt:hover,.diag-opt:focus-visible{border-color:var(--bleu2);background:var(--ciel)}
.diag-back{background:none;border:none;padding:6px 0;font:inherit;font-size:.9rem;color:var(--bleu2);cursor:pointer;text-decoration:underline}
.diag-bloc{font-size:1.05rem;margin:1.6rem 0 .4rem;color:var(--bleu)}
.diag-carte{border:1px solid var(--bord);border-left:4px solid var(--bleu2);border-radius:12px;padding:14px 16px;margin:.7rem 0;background:#fff}
.diag-carte.urg{border-left-color:#b3261e;background:#fdf4f3}
.diag-carte p{margin:.35rem 0 0}
.diag-texte{font-size:.95rem}
.diag-pourquoi{font-size:.88rem;color:var(--bleu);font-weight:650}
.diag-lien{font-size:.92rem}
</style>
<nav class="breadcrumb"><a href="/">Accueil</a> › Diagnostic</nav>
<header class="page-head" style="${themeStyle(themeOf())}">
  <span class="page-head-icon">${icon('diagnostic', PAL.bleu2)}</span>
  <div>
    <p class="kicker">Outil gratuit · 2 minutes</p>
    <h1>Votre diagnostic logement</h1>
    <p class="lead">7 questions, et vous repartez avec votre feuille de route : les aides auxquelles vous pouvez prétendre, les pistes de logement adaptées à votre situation, et les démarches dans le bon ordre.</p>
  </div>
</header>
<div id="diag" class="diag-box" data-clarity-mask="true"></div>
<p class="maj">Ce diagnostic est indicatif : il oriente, chaque organisme reste seul juge des éligibilités. Vos réponses ne quittent pas votre navigateur : rien n'est envoyé, rien n'est conservé.</p>
<noscript><p class="notice">Le diagnostic a besoin de JavaScript. Sans lui, choisissez directement votre parcours : <a href="/etudiant/">étudiant et jeune actif</a>, <a href="/logement-social/">logement social et situations spécifiques</a>, ou <a href="/mobilite/">mobilité professionnelle</a>.</p></noscript>
<section>
  <h2>Comment ça marche</h2>
  <div class="steps">
    <div class="step"><h3>7 questions, zéro inscription</h3><p>Statut, âge, foyer, revenus, situation, zone, durée&nbsp;: chaque réponse se donne en un clic, et tout se passe dans votre navigateur.</p></div>
    <div class="step"><h3>Une feuille de route personnalisée</h3><p>Le diagnostic croise vos réponses avec les critères des dispositifs, partout en France métropolitaine&nbsp;: garanties, aides financières, pistes de logement et démarches, classées dans le bon ordre.</p></div>
    <div class="step"><h3>Chaque piste renvoie au guide complet</h3><p>Conditions détaillées, pièges à éviter et sources officielles&nbsp;: chaque carte de résultat pointe vers le guide correspondant, mis à jour avec les textes.</p></div>
  </div>
</section>
<section class="notice">
  <h2>Ce que le diagnostic couvre</h2>
  <p>Les critères reprennent ceux de nos guides, eux-mêmes sourcés sur les fiches officielles (Service-public, Légifrance, DRIHL, Action Logement)&nbsp;:</p>
  <p class="pills">${couvre}</p>
</section>
<script>
(function(){
var D=${diagJson};
var mount=document.getElementById('diag');
if(!mount)return;
var etat={},i=0;
function h(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function rendQ(){
 var q=D.questions[i];
 mount.innerHTML='<p class="diag-progress">Question '+(i+1)+' sur '+D.questions.length+'</p>'
  +'<h2 class="diag-q" id="diag-q" tabindex="-1">'+h(q.label)+'</h2>'
  +'<div class="diag-opts">'+q.options.map(function(o){return '<button type="button" class="diag-opt" data-v="'+h(o.v)+'">'+h(o.l)+'</button>'}).join('')+'</div>'
  +(i>0?'<p style="margin:.9rem 0 0"><button type="button" class="diag-back" id="diag-back">← Question précédente</button></p>':'');
 mount.querySelectorAll('.diag-opt').forEach(function(b){b.addEventListener('click',function(){
  etat[q.id]=b.getAttribute('data-v');i++;if(i<D.questions.length){rendQ()}else{rendRes()}})});
 var back=document.getElementById('diag-back');
 if(back){back.addEventListener('click',function(){i--;rendQ()})}
 if(i>0){document.getElementById('diag-q').focus()}
}
function okRegle(si){for(var k in si){if(si[k].indexOf(etat[k])<0)return false}return true}
function rendRes(){
 var parBloc={};
 D.cartes.forEach(function(c){
  for(var r=0;r<c.regles.length;r++){if(okRegle(c.regles[r].si)){
   (parBloc[c.bloc]=parBloc[c.bloc]||[]).push({c:c,p:c.regles[r].pourquoi});return}}
 });
 var html='<h2 class="diag-q" id="diag-q" tabindex="-1">Votre feuille de route</h2>';
 D.blocs.forEach(function(b){
  var l=parBloc[b.id];if(!l||!l.length)return;
  html+='<h3 class="diag-bloc">'+h(b.titre)+'</h3>'+l.map(function(x){
   return '<div class="diag-carte'+(b.id==='urgence'?' urg':'')+'"><strong>'+h(x.c.titre)+'</strong>'
    +'<p class="diag-texte">'+h(x.c.texte)+'</p>'
    +'<p class="diag-pourquoi">Pour vous : '+h(x.p)+'</p>'
    +'<p class="diag-lien"><a href="'+h(x.c.lien)+'">'+h(x.c.lienLabel)+' →</a></p></div>'}).join('');
 });
 html+='<p style="margin-top:1.5rem"><button type="button" class="btn btn-ghost" id="diag-redo">Refaire le diagnostic</button></p>';
 mount.innerHTML=html;
 document.getElementById('diag-redo').addEventListener('click',function(){etat={};i=0;rendQ()});
 document.getElementById('diag-q').focus();
}
rendQ();
})();
</script>`;
  pushIndex('Diagnostic logement en 2 minutes', '/diagnostic/', 'Vos aides, pistes et démarches selon votre situation.', 'Outil');
  addPage('/diagnostic/', layout({
    title: 'Diagnostic logement : vos aides et vos pistes en 2 minutes',
    metaDescription: 'Répondez à 7 questions et obtenez votre feuille de route : aides, garanties, pistes de logement et démarches dans le bon ordre. Gratuit, sans inscription.',
    urlPath: '/diagnostic/',
    content,
    breadcrumbs: [{ name: 'Diagnostic', url: '/diagnostic/' }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Diagnostic logement',
      url: `${SITE.baseUrl}/diagnostic/`,
      applicationCategory: 'UtilityApplication',
      operatingSystem: 'Web',
      inLanguage: 'fr-FR',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      provider: { '@type': 'Organization', name: SITE.name, url: SITE.baseUrl },
    }],
  }), '0.9');
})();

/* ---- Hub des outils ----
 * Rôle assumé : support de netlinking et porte d'entrée interne, PAS actif SEO
 * (« simulateur logement social » est à KD 26 avec 53 domaines référents en
 * moyenne, hors de portée à 0 backlink). Une ADIL, un CFA ou une mission locale
 * ne lie pas un guide de 3 000 mots ; ils lient une ressource utilitaire
 * gratuite et sans collecte de données. C'est l'ancre la plus facile à faire
 * accepter en outreach white hat.
 * Aucune duplication : le hub pointe vers les outils là où ils vivent. */
(function buildOutils() {
  const outils = [
    {
      url: '/diagnostic/', icone: 'diagnostic',
      titre: 'Diagnostic logement',
      accroche: '7 questions, votre feuille de route personnalisée',
      desc: "Statut, foyer, revenus, situation : l'outil croise votre situation avec les critères des dispositifs, où que vous cherchiez en France métropolitaine, et vous rend les aides, les pistes de logement et les démarches dans le bon ordre.",
      quoi: ['Aides et garanties auxquelles vous pouvez prétendre', 'Pistes de logement adaptées à votre profil', 'Démarches classées par ordre de priorité'],
    },
    PLAFONDS && LS_COMMUNES ? {
      url: '/guides/plafond-ressources-logement-social/#simulateur', icone: 'plafond-ressources-logement-social',
      titre: 'Simulateur de plafonds de ressources',
      accroche: 'Avez-vous droit au logement social ?',
      desc: `Indiquez votre commune, votre foyer et votre revenu fiscal de référence : le simulateur applique les barèmes ${esc(BAREMES)} et vous dit à quelle catégorie vous pouvez prétendre, du PLAI au logement intermédiaire.`,
      quoi: ['Verdict PLAI, PLUS, PLS ou logement intermédiaire', 'Zonage appliqué automatiquement selon la commune', 'Barèmes officiels, tableaux complets sous l\'outil'],
    } : null,
    ENCADREMENT ? {
      url: '/guides/encadrement-des-loyers-paris/#verifier', icone: 'encadrement-des-loyers-paris',
      titre: "Vérificateur d'encadrement des loyers",
      accroche: 'Votre loyer parisien est-il légal ?',
      desc: `Quartier, nombre de pièces, époque de construction, meublé ou non : l'outil compare votre loyer aux ${fmt(ENCADREMENT.records.length)} loyers de référence officiels de Paris et vous dit si le plafond est dépassé.`,
      quoi: ['Comparaison au loyer de référence majoré', 'Les 80 quartiers parisiens couverts', 'Ce qu\'il faut faire en cas de dépassement'],
    } : null,
  ].filter(Boolean);

  const donnees = [
    TENSION ? { url: '/logement-social/delais/', t: "Observatoire des délais du logement social", d: `Délai médian d'attribution et pression de la demande, commune par commune, avec la carte.` } : null,
    PUBLICATION.delais.length ? { url: '/logement-social/delais/france/', t: 'Délais du logement social par département', d: "L'attente et la demande dans toute la métropole, et commune par commune dans huit départements." } : null,
    LS_COMMUNES ? { url: '/logement-social/chiffres/', t: 'Le logement social en chiffres', d: `Parc, loyers au m², vacance et taux SRU pour ${fmt(LS_COMMUNES.records.filter(r => !r.arrondissement).length)} communes.` } : null,
    CROUS ? { url: '/residences-crous/', t: 'Résidences CROUS', d: `Les ${CROUS.records.length} résidences universitaires publiques d'Île-de-France.` } : null,
    FJT ? { url: '/foyers-jeunes-travailleurs/', t: 'Foyers de jeunes travailleurs', d: `Les ${FJT.records.length} FJT franciliens, adresses et contacts.` } : null,
    FJT_FRANCE ? { url: '/foyers-jeunes-travailleurs/france/', t: 'Foyers de jeunes travailleurs par ville', d: `${FJT_FRANCE.records.length} FJT vérifiés dans huit départements hors Île-de-France.` } : null,
    RES_AUTONOMIE ? { url: '/residences-autonomie/', t: 'Résidences autonomie', d: `Les ${RES_AUTONOMIE.records.length} résidences pour seniors autonomes.` } : null,
  ].filter(Boolean);

  const t = themeOf();
  const cartes = outils.map(o => {
    const th = themeOf(o.icone === 'diagnostic' ? undefined : 'logement-social');
    return `
  <a class="card card-outil" href="${o.url}" style="${themeStyle(th)}">
    <span class="card-icon card-icon-sm">${icon(o.icone, th.c)}</span>
    <div>
      <h3>${esc(o.titre)}</h3>
      <p class="outil-accroche">${esc(o.accroche)}</p>
      <p>${o.desc}</p>
      <ul class="outil-quoi">${o.quoi.map(q => `<li>${esc(q)}</li>`).join('')}</ul>
      <span class="card-cta">Ouvrir l'outil →</span>
    </div>
  </a>`;
  }).join('');

  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Outils</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('diagnostic', t.c)}</span>
  <div>
    <p class="kicker">Gratuit · sans inscription</p>
    <h1>Nos outils pour se loger</h1>
    <p class="lead">${outils.length} simulateurs gratuits, construits sur les barèmes et les données officiels. Aucun compte à créer, et vos réponses ne quittent jamais votre navigateur&nbsp;: rien n'est stocké ni envoyé, même si vous avez accepté la mesure d'audience (les outils lui sont masqués).</p>
  </div>
</header>
<h2 class="visually-hidden">Les trois outils</h2>
<div class="grid grid-outils">${cartes}</div>
<section class="notice">
  <h2>Comment nous les construisons</h2>
  <ul>
    <li><strong>Sources officielles uniquement</strong>&nbsp;: arrêtés, fiches Service-public, Légifrance, données publiques. Chaque outil affiche ses sources et la date de son barème.</li>
    <li><strong>Rien ne sort de votre navigateur</strong>&nbsp;: pas de compte, pas de formulaire envoyé, pas de traceur publicitaire. Vos réponses ne sont ni stockées ni transmises.</li>
    <li><strong>Résultats indicatifs</strong>&nbsp;: nos outils vous orientent, mais seul l'organisme instructeur décide au vu de votre dossier complet. Nous le disons sur chaque résultat.</li>
    <li><strong>Mis à jour avec les barèmes</strong>&nbsp;: les plafonds de ressources sont revalorisés chaque 1ᵉʳ janvier, les loyers de référence parisiens chaque été. Nous suivons ces échéances.</li>
  </ul>
</section>
<section>
  <h2>Nos données publiques en accès libre</h2>
  <p>Au-delà des simulateurs, le site publie des données consolidées que personne d'autre ne réunit à l'échelle francilienne&nbsp;:</p>
  <ul class="liens-data">${donnees.map(d => `<li><a href="${d.url}">${esc(d.t)}</a>&nbsp;: ${esc(/^\p{Lu}\p{Ll}/u.test(d.d) ? d.d.charAt(0).toLowerCase() + d.d.slice(1) : d.d)}</li>`).join('')}</ul>
</section>
<section class="notice">
  <h2>Vous accompagnez du public&nbsp;?</h2>
  <p>Ces outils sont libres d'accès et pensés pour être partagés. Si vous êtes école, CFA, mission locale, ADIL, CLLAJ, service social ou association, vous pouvez lier ces pages depuis vos ressources sans nous demander l'autorisation. Une seule chose compte&nbsp;: qu'elles servent aux personnes que vous accompagnez.</p>
</section>`;

  pushIndex('Nos outils gratuits', '/outils/', `${outils.length} simulateurs gratuits pour se loger.`, 'Outil');
  addPage('/outils/', layout({
    title: `Outils logement gratuits : aides et plafonds | ${SITE.name}`,
    metaDescription: `${outils.length} simulateurs gratuits : éligibilité au logement social, plafonds de ressources, encadrement des loyers à Paris. Sans inscription ni envoi de vos réponses.`,
    urlPath: '/outils/',
    content,
    breadcrumbs: [{ name: 'Outils', url: '/outils/' }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'Nos outils pour se loger',
      url: `${SITE.baseUrl}/outils/`,
      inLanguage: 'fr-FR',
      about: { '@type': 'Thing', name: 'Logement en France' },
      hasPart: outils.map(o => ({
        '@type': 'WebApplication',
        name: o.titre,
        url: SITE.baseUrl + o.url,
        applicationCategory: 'UtilityApplication',
        operatingSystem: 'Web',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      })),
    }],
  }), '0.9');
})();

(function buildRecherche() {
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Recherche</nav>
<header class="page-head" style="${themeStyle(themeOf())}">
  <span class="page-head-icon">${icon('annuaire', PAL.bleu2)}</span>
  <div>
    <h1>Rechercher sur ${esc(SITE.name)}</h1>
    <p class="lead">Une commune, une résidence, un foyer, un dispositif ou une aide&nbsp;: tout le contenu du site est cherchable ici, y compris les ${compteur(SEARCH_INDEX.filter(e => DATA_SEARCH_CATS.includes(e.c)).length)} entrées de nos annuaires de données publiques.</p>
  </div>
</header>
<p><input id="q" type="search" class="search-input" aria-label="Rechercher sur le site" placeholder="Ex. : Massy, CROUS, Visale…" autocomplete="off"></p>
<p class="pills"><small>Essayez&nbsp;:</small> <button type="button" class="pill ex" data-q="Massy">Massy</button> <button type="button" class="pill ex" data-q="garant Visale">garant Visale</button> <button type="button" class="pill ex" data-q="résidence CROUS">résidence CROUS</button> <button type="button" class="pill ex" data-q="encadrement des loyers">encadrement des loyers</button></p>
<p class="result-count" id="count" aria-live="polite" aria-atomic="true"></p>
<ul class="result-list" id="results"></ul>
<noscript><p>La recherche a besoin de JavaScript. Sans lui, parcourez les <a href="/annuaire/">annuaires</a> ou les <a href="/">parcours</a>.</p></noscript>
${/* Une page de recherche vide est un cul-de-sac : tant que le visiteur n'a
    * rien tapé, elle n'offrait aucune route. Ces trois portes restent
    * affichées en permanence, sous les résultats. */''}
<section class="notice">
  <h2>Vous ne savez pas par où commencer&nbsp;?</h2>
  <p>Trois portes d'entrée, selon ce que vous cherchez&nbsp;:</p>
  <ul>
    <li><a href="/diagnostic/">Le diagnostic logement en 2&nbsp;minutes</a> répond à «&nbsp;à quoi ai-je droit dans MA situation&nbsp;?&nbsp;» et rend une feuille de route personnalisée.</li>
    <li><a href="/guides/">Les ${GUIDES.length} guides pratiques</a> expliquent chaque dispositif&nbsp;: qui est concerné, quels montants, quelles démarches. Les <a href="/outils/">trois outils gratuits</a> vérifient vos plafonds et votre loyer.</li>
    <li>Les <a href="/annuaire/">annuaires de données publiques</a> listent les adresses réelles&nbsp;: résidences CROUS, foyers de jeunes travailleurs, résidences autonomie, ainsi que les <a href="/logement-social/chiffres/">chiffres du logement social commune par commune</a>.</li>
  </ul>
</section>
<script>
(function(){
var IDX=null,inp=document.getElementById('q'),out=document.getElementById('results'),cnt=document.getElementById('count');
function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function run(){
 var q=norm(inp.value.trim());
 if(q.length<2){out.innerHTML='';cnt.textContent='';return}
 if(!IDX){cnt.textContent='Chargement de l\\'index…';
  fetch('/search-index.json').then(function(r){return r.json()}).then(function(j){
   IDX=j.map(function(e){e.nt=norm(e.t);e.nd=norm(e.d||'');e.nc=norm(e.c||'');return e});run()})
  .catch(function(){cnt.textContent='Impossible de charger l\\'index de recherche.'});return}
 var toks=q.split(/\\s+/).filter(Boolean),res=[];
 for(var i=0;i<IDX.length;i++){var e=IDX[i],score=0,ok=true;
  for(var j=0;j<toks.length;j++){var t=toks[j];
   if(e.nt.indexOf(t)>=0){score+=e.nt.indexOf(t)===0?4:3}
   else if(e.nd.indexOf(t)>=0){score+=1}
   else if(e.nc.indexOf(t)>=0){score+=1}
   else{ok=false;break}}
  if(ok){res.push([score,e])}}
 res.sort(function(a,b){return b[0]-a[0]});
 cnt.textContent=res.length?res.length+' résultat'+(res.length>1?'s':''):'Aucun résultat. Essayez un nom de commune, de résidence ou de dispositif.';
 var vide=!out.children.length;
 out.innerHTML=res.slice(0,60).map(function(r,idx){var e=r[1];
  return '<li style="--i:'+(idx<8?idx:8)+'"><span class="badge-cat">'+esc(e.c)+'</span><div><a href="'+esc(e.u)+'">'+esc(e.t)+'</a>'+(e.d?'<br><small>'+esc(e.d)+'</small>':'')+'</div></li>'}).join('');
 /* Cascade au premier rendu (ou au passage vide -> rempli) seulement :
  * rejouer a chaque frappe ferait scintiller la liste. */
 if(vide&&res.length){out.classList.add('anim')}else{out.classList.remove('anim')}
}
var deb;inp.addEventListener('input',function(){clearTimeout(deb);deb=setTimeout(run,120)});
document.querySelectorAll('.pill.ex').forEach(function(b){b.addEventListener('click',function(){inp.value=b.getAttribute('data-q');run();inp.focus()})});
var m=location.search.match(/[?&]q=([^&]+)/);
if(m){inp.value=decodeURIComponent(m[1].replace(/\\+/g,' '));run()}
inp.focus();
})();
</script>`;
  addPage('/recherche/', layout({
    title: `Rechercher | ${SITE.name}`,
    metaDescription: `Recherchez une commune, une résidence CROUS, un FJT, une résidence autonomie, un dispositif ou une aide au logement. Communes et adresses d'Île-de-France.`,
    urlPath: '/recherche/',
    content,
    breadcrumbs: [{ name: 'Recherche', url: '/recherche/' }],
  }), '0.3');
})();

/* Check-list logement de la rentrée : page saisonnière permanente (URL sans
 * millésime), pensée pour l'outreach écoles/CFA (vague 1) et l'angle rentrée
 * de la vague 3 presse. Sa valeur ajoutée est L'ORDRE et les FENÊTRES des
 * démarches ; chaque fait (délai, montant, fenêtre) est repris MOT POUR MOT
 * du guide lié, même discipline que les tldr : zéro fait nouveau ici. Toute
 * correction d'un des 5 guides sources doit être répercutée sur cette page. */
(function buildRentree() {
  const t = themeOf('etudiant');
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › La rentrée</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('etudiant', t.c)}</span>
  <div>
    <p class="kicker">Étudiants &amp; alternants · spécial rentrée</p>
    <h1>La check-list logement de la rentrée&nbsp;étudiante</h1>
    <p class="lead">Les aides au logement ne se demandent pas «&nbsp;un jour&nbsp;»&nbsp;: chacune a son moment, et certaines fenêtres ne se rattrapent pas. Voici les démarches dans le bon ordre. Chaque étape renvoie au guide complet, vérifié sur les sources officielles.</p>
  </div>
</header>
${RAPPEL_HAUT}
<h2 class="visually-hidden">Les étapes, dans l’ordre</h2>
<div class="steps" style="${themeStyle(t)}">
  <div class="step"><h3>Avant les visites&nbsp;: le dossier certifié</h3><p><a href="/guides/dossierfacile/">DossierFacile</a>, le service public gratuit du ministère du Logement, vérifie votre dossier de location sous 72&nbsp;heures ouvrées au maximum. Constituez-le avant de commencer les visites, pas le soir où un bailleur réclame vos pièces.</p></div>
  <div class="step"><h3>Avant de candidater&nbsp;: le garant</h3><p>Sans garant familial, la garantie <a href="/guides/visale/">Visale</a> est gratuite et le visa se demande en ligne sur visale.fr avant de candidater. En Île-de-France, elle couvre un loyer jusqu'à 1&nbsp;940&nbsp;€ charges comprises selon la situation (1&nbsp;000&nbsp;€ pour un étudiant ou alternant de moins de 30&nbsp;ans sans justificatifs de ressources)&nbsp;; ailleurs, jusqu'à 1&nbsp;575&nbsp;€ ou 1&nbsp;365&nbsp;€ selon la commune (840&nbsp;€ ou 680&nbsp;€ sans justificatifs). Un garant classique reste possible&nbsp;: <a href="/guides/garant-location/">toutes les solutions</a>.</p></div>
  <div class="step"><h3>À la signature&nbsp;: le dépôt de garantie</h3><p>L'<a href="/guides/avance-loca-pass/">avance Loca-Pass</a> prête le dépôt de garantie à taux zéro, dans la limite de 1&nbsp;200&nbsp;€. La demande se dépose en ligne dès la signature du bail, et au plus tard 2&nbsp;mois après l'entrée dans le logement.</p></div>
  <div class="step"><h3>Dès l'emménagement&nbsp;: l'aide au logement</h3><p>L'<a href="/guides/aide-logement-etudiant/">aide au logement (APL)</a> se demande sur caf.fr après l'emménagement. Elle n'est pas rétroactive au-delà du mois de demande et n'est due qu'à partir du mois suivant&nbsp;: ne tardez pas, déposez le dossier dès l'emménagement.</p></div>
  <div class="step"><h3>Alternants&nbsp;: la fenêtre Mobili-Jeune</h3><p>L'<a href="/guides/aide-mobili-jeune/">aide Mobili-Jeune</a> prend en charge de 10 à 100&nbsp;€ de loyer par mois pendant l'alternance, à deux conditions&nbsp;: un salaire brut sous 120&nbsp;% du SMIC, et un déménagement qui vous rapproche de plus de 70&nbsp;km ou de plus de 40&nbsp;minutes de trajet. À défaut de ce rapprochement, la double charge de loyer ouvre la même porte, quand vous êtes signataire de deux baux sur la même période. Sa fenêtre de dépôt va de 3&nbsp;mois avant le début du contrat à 5&nbsp;mois après, et se rouvre à chaque date anniversaire, dans la limite de deux années de formation&nbsp;: notez-la, elle ne se rattrape pas entre-temps.</p></div>
</div>
<section>
  <h2>Pas encore de logement&nbsp;?</h2>
  <p>Trois pistes à prix maîtrisé, avec les adresses et contacts pour l'Île-de-France, issus des données publiques&nbsp;: les <a href="/residences-crous/">résidences CROUS</a>, les <a href="/foyers-jeunes-travailleurs/">foyers de jeunes travailleurs</a> (<a href="/foyers-jeunes-travailleurs/france/">adresses par ville hors Île-de-France</a>, et le guide <a href="/guides/foyer-jeune-travailleur/">FJT</a> pour les conditions et les redevances), et le <a href="/etudiant/">parcours étudiant complet</a> pour comparer toutes les options.</p>
</section>
<section class="notice">
  <h2>Si ça coince</h2>
  <p>Budget qui ne passe pas, dépôt impayable, situation qui se tend&nbsp;: le <a href="/guides/fonds-solidarite-logement/">FSL</a> est le dernier filet avant la rupture. Et pour savoir en 2 minutes à quoi votre situation ouvre droit, faites le <a href="/diagnostic/">diagnostic logement</a>&nbsp;: 7 questions, rien n'est stocké ni envoyé.</p>
</section>
<section class="notice">
  <h2>Vous accompagnez des étudiants ou des alternants&nbsp;?</h2>
  <p>Écoles, CFA, missions locales, services de vie étudiante&nbsp;: cette page est faite pour être partagée telle quelle à chaque rentrée. Elle est gratuite, sans compte, et suit les mises à jour de nos guides. Vous pouvez la lier depuis vos ressources sans nous demander l'autorisation.</p>
</section>`;
  pushIndex('La check-list logement de la rentrée', '/rentree/',
    "Les démarches dans le bon ordre : DossierFacile, Visale, Loca-Pass, APL, Mobili-Jeune.", 'Guide');
  addPage('/rentree/', layout({
    title: `Rentrée étudiante : la check-list logement, étape par étape`,
    metaDescription: `DossierFacile avant les visites, Visale avant de candidater, APL dès l'emménagement, Mobili-Jeune dans sa fenêtre : chaque démarche logement au bon moment.`,
    urlPath: '/rentree/',
    content,
    breadcrumbs: [{ name: 'La rentrée', url: '/rentree/' }],
  }), '0.7');
})();

/* Page 404 : sa présence désactive aussi le fallback SPA de Cloudflare Pages
 * (sans elle, toute URL inconnue renvoyait l'accueil en 200 : soft-404). */
const HTML_404 = layout({
  title: `Page introuvable | ${SITE.name}`,
  metaDescription: 'Cette page n\'existe pas ou plus.',
  urlPath: '/404/',
  content: `
<h1>Page introuvable</h1>
<p class="lead">Cette adresse ne correspond à aucune page du site. Le contenu a peut-être été déplacé.</p>
<p class="hero-actions"><a class="btn" href="/recherche/">Rechercher sur le site</a><a class="btn btn-ghost" href="/">Retour à l'accueil</a></p>
<p lang="en">In English: this page does not exist. <a href="/en/">See our housing guides in English</a>.</p>`,
}).replace('<link rel="canonical" href="https://trouve-ton-appart.fr/404/">', '<meta name="robots" content="noindex">');

/* Mentions légales */
(function buildMentions() {
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Mentions légales</nav>
<h1>Mentions légales</h1>
<p><strong>Éditeur du site</strong> : MKZ, société par actions simplifiée (SAS) au capital social de 1 000 €, dont le siège social est situé 1 rue Françoise Sagan, 77230 Dammartin-en-Goële. SIRET : 983 662 784 00013 · TVA intracommunautaire : FR44983662784.</p>
<p><strong>Directeur de la publication</strong> : Mickaël Leclerc, représentant légal.</p>
<p><strong>Contact</strong> : <a href="mailto:mickael@trouve-ton-appart.fr">mickael@trouve-ton-appart.fr</a></p>
<p><strong>Hébergement</strong> : Cloudflare Pages, Cloudflare Inc., 101 Townsend St, San Francisco, CA 94107, États-Unis.</p>
<p id="donnees-personnelles"><strong>Données personnelles</strong> : ce site ne collecte aucune donnée personnelle en dehors de la mesure d'audience soumise à votre consentement (voir <a href="#cookies">la section sur les cookies</a>)${PARTENAIRES.partenaires.some(p => p.montreNoms) ? ' et d\'un cas décrit à la fin de ce paragraphe' : ''}, et ne dépose aucun cookie sans votre accord. Ce que vous saisissez dans nos outils ne quitte pas votre navigateur${ASSISTANT_IA ? ', sauf les questions que vous choisissez d\'envoyer à l\'IA (voir <a href="#assistant">la section sur l\'assistant</a>)' : ''}.${PARTENAIRES.partenaires.some(p => p.montreNoms) ? ` Le cas à part&nbsp;: si vous déposez un dossier chez ${PARTENAIRES.partenaires.filter(p => p.montreNoms).map(p => esc(p.nom)).join(' ou ')} par un de nos liens, ce service nous montre votre nom, votre prénom et l'avancement de ce dossier dans son espace partenaire. Nous les consultons uniquement pour <a href="/financement/">facturer notre commission</a>, sur la base de notre intérêt légitime, et vous pouvez vous y opposer.` : ''} Pour exercer vos droits (accès, rectification, effacement, retrait du consentement), écrivez à <a href="mailto:mickael@trouve-ton-appart.fr">mickael@trouve-ton-appart.fr</a>.</p>
<p><strong>Nature du service</strong> : ${esc(SITE.name)} est un service d'information et d'orientation : nos <a href="/guides/">guides pratiques</a> expliquent les dispositifs, nos <a href="/annuaire/">annuaires</a> listent des adresses issues de données publiques. Les candidatures et démarches s'effectuent exclusivement sur les sites officiels et plateformes tierces vers lesquels nous renvoyons ; nous ne sommes ni bailleur, ni agent immobilier, ni intermédiaire de transaction. Qui paie le site et quels liens peuvent lui rapporter une commission&nbsp;: voir <a href="/financement/">comment ce site se finance</a>.</p>
${ASSISTANT_ACTIF && !ASSISTANT_IA ? `<h2 id="assistant">Fenêtre d'aide</h2>
<p>La fenêtre «&nbsp;Besoin d'aide&nbsp;?&nbsp;» est un parcours guidé, sans intelligence artificielle. Les situations, le délai par commune et les plafonds de ressources sont calculés dans votre navigateur&nbsp;: rien de ce que vous y choisissez ou saisissez n'est envoyé ni conservé. Vos avis «&nbsp;oui&nbsp;» ou «&nbsp;non&nbsp;» sont comptés sans identité.</p>
` : ''}${WEBMCP ? `<h2 id="agents">Agent IA de votre navigateur</h2>
<p>Certains navigateurs intègrent un agent, une intelligence artificielle qui lit les pages à votre place. Ce site lui propose quatre outils en lecture seule&nbsp;: délai d'un logement social, plafonds de ressources, loyer plafonné à Paris et recherche d'un guide. Le calcul se fait dans votre navigateur, et ni votre question ni la réponse ne nous sont transmises. L'agent, lui, dépend de l'éditeur que vous avez choisi&nbsp;: ce que vous lui écrivez et les réponses qu'il lit relèvent de ses propres règles. Si vous avez accepté la mesure d'audience, seul le nom de l'outil utilisé est compté.</p>
<p>Les mêmes outils existent en connecteur, à l'adresse <code class="adresse-mcp">https://trouve-ton-appart.fr/mcp</code>, pour les personnes qui l'ajoutent à leur assistant (Claude, ChatGPT). Dans ce cas seulement, la question arrive à notre hébergeur, Cloudflare, qui calcule la réponse&nbsp;: nous ne gardons ni la question ni la réponse, seulement le nom de l'outil et la durée du calcul. Ne donnez ni nom, ni adresse, ni numéro de dossier&nbsp;: aucun outil n'en a besoin.</p>
` : ''}${ASSISTANT_IA ? `<h2 id="assistant">Assistant et intelligence artificielle</h2>
<p>La fenêtre «&nbsp;Besoin d'aide&nbsp;?&nbsp;» fonctionne de deux façons. Les situations, le délai par commune et les plafonds de ressources sont calculés dans votre navigateur&nbsp;: rien n'est envoyé. Les questions libres, elles, ne partent qu'après votre accord, demandé avant la première question et oublié dès que vous quittez la page. Vous pouvez le retirer à tout moment par le lien «&nbsp;Arrêter l'IA&nbsp;» placé sous chaque réponse.</p>
<p>Votre question, le fil de la conversation et l'adresse de la page consultée sont alors transmis par notre hébergeur, Cloudflare, à <strong>Anthropic</strong> (Anthropic Ireland, Limited), qui fournit l'intelligence artificielle Claude. Les questions à l'IA sont réservées aux personnes de 18 ans et plus&nbsp;: la fenêtre le demande avant la première question. Le traitement repose sur votre consentement, qui couvre aussi ce que vous choisiriez d'écrire sur votre santé ou votre situation. Nous vous demandons de ne pas donner de nom, d'adresse ni de numéro de dossier&nbsp;; les adresses e-mail, les numéros de téléphone et les longs numéros sont retirés par notre serveur avant l'envoi à Anthropic.</p>
<p>Ce site ne conserve pas les conversations. Anthropic supprime les échanges dans les 30 jours, sauf obligation légale ou échange signalé comme contraire à ses règles d'usage, conservé jusqu'à 2 ans (et 7 ans pour les notes de modération associées)&nbsp;; ses conditions commerciales excluent de s'en servir pour entraîner ses modèles. Ces informations ont été relevées le 13 décembre 2026 sur <a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data" rel="noopener" target="_blank">la page d'Anthropic sur la conservation des données</a> (en anglais). Votre adresse IP sert uniquement à limiter le nombre de questions par minute&nbsp;: elle n'est pas enregistrée.</p>
<p>Les réponses de l'IA sont signalées comme telles. Elles peuvent contenir des erreurs, ne valent pas un conseil juridique et ne décident de rien&nbsp;: vérifiez toujours sur la page citée. Vos avis «&nbsp;oui&nbsp;» ou «&nbsp;non&nbsp;» sont comptés sans votre question ni votre identité.</p>
` : ''}<h2 id="cookies">Cookies et mesure d'audience</h2>
<p>Avec votre accord, et seulement avec lui, nous utilisons <strong>Microsoft Clarity</strong> (Microsoft Ireland Operations Limited) pour comprendre comment le site est utilisé : pages consultées, zones cliquées, parcours de navigation. Tant que vous n'avez pas cliqué sur «&nbsp;Accepter&nbsp;» dans le bandeau, le script de mesure ne se charge pas et aucun cookie de mesure n'est déposé. Refuser ne change rien à votre navigation.</p>
<p>Si vous acceptez, deux cookies internes sont déposés&nbsp;: <code>_clck</code> (identifiant pseudonyme propre à ce site, durée constatée de 12 mois) et <code>_clsk</code> (relie les pages d'une même visite, durée constatée de 1 jour). Nous refusons d'office le volet publicitaire de Microsoft (signal «&nbsp;ad storage&nbsp;» refusé). Ce que vous saisissez dans nos <a href="/outils/">outils</a> (<a href="/diagnostic/">diagnostic</a>, <a href="/guides/plafond-ressources-logement-social/#simulateur">simulateur de plafonds</a>, <a href="/guides/encadrement-des-loyers-paris/#verifier">vérificateur de loyer</a>) est masqué dans votre navigateur et n'est jamais transmis à Clarity. Pour en savoir plus&nbsp;: <a href="https://privacy.microsoft.com/fr-fr/privacystatement" rel="noopener" target="_blank">déclaration de confidentialité de Microsoft</a>.</p>
<p>Votre choix, accord comme refus, est conservé sur votre appareil pendant 6 mois, puis la question vous est reposée. Vous pouvez changer d'avis à tout moment&nbsp;: <button type="button" class="js-cookies">gérer les cookies</button>, aussi accessible en pied de chaque page. Le retrait de l'accord supprime immédiatement les cookies Clarity.</p>`;
  addPage('/mentions-legales/', layout({
    title: `Mentions légales | ${SITE.name}`,
    metaDescription: `Mentions légales du site ${SITE.name}.`,
    urlPath: '/mentions-legales/',
    content,
    breadcrumbs: [{ name: 'Mentions légales', url: '/mentions-legales/' }]
  }), '0.1');
})();

/* Comment ce site se finance (26/11/2026) : page de transparence qui
 * accompagne la décision d'accepter des liens rémunérés (LCEN art. 20, code de
 * la consommation L121-3 et L121-4 11°). Le tableau des services cités et de
 * leur statut est tiré de data/partenaires.json et des guides : la page ne
 * peut pas dire autre chose que ce que le build sert. Les règles de la
 * section « Ce qui ne s'achète pas » sont tenues par les gardes du build
 * (PAGES_SANS_PARTENAIRE, refus dans les tableaux), pas par la seule prose. */
(function buildFinancement() {
  const citations = (id) => {
    const cite = (g) => partenairesDe(g).some(p => p.id === id);
    return GUIDES.filter(cite).map(g => `<a href="/guides/${g.slug}/">${esc(titreCourt(g.h1))}</a>`)
      .concat(EN.guides.filter(cite).map(g => `<a href="/en/guides/${g.slug}/" lang="en" hreflang="en">${esc(titreCourt(g.h1))} (en anglais)</a>`));
  };
  const lignes = PARTENAIRES.partenaires.map(p => {
    const ou = citations(p.id);
    return { p, ou };
  }).filter(x => x.ou.length).sort((x, y) => x.p.nom.localeCompare(y.p.nom, 'fr'));
  const remuneres = lignes.filter(x => x.p.remunere);
  const verifie = PARTENAIRES.partenaires.map(p => p.verifie).sort().pop();
  const etat = remuneres.length
    ? `À ce jour, ${remuneres.length === 1 ? 'un service nous rémunère' : `${['', '', 'deux', 'trois', 'quatre'][remuneres.length] || remuneres.length} services nous rémunèrent`} : ${remuneres.map(x => esc(x.p.nom)).join(', ').replace(/, ([^,]+)$/, ' et $1')}.`
    : "À ce jour, aucun de ces liens n'est rémunéré : nous ne percevons aucune commission.";
  // Sans accord signé, la page décrit la règle sans promettre ni nommer personne.
  const servicesPrives = lignes.length
    ? `<p>Quand une démarche publique ne suffit pas, nos guides citent parfois des services privés, par exemple les garants payants pour un locataire qui n'a pas droit à Visale. Ces liens passent par une adresse de notre site qui compte les clics, sans cookie et sans savoir qui clique. Une fois chez le service, ce sont ses propres conditions qui s'appliquent.</p>
<p>Certains services rémunèrent les sites qui leur envoient des clients&nbsp;: une commission, versée par le service quand un lecteur souscrit par notre lien. Quand c'est le cas, le lien porte la mention «&nbsp;lien rémunéré&nbsp;» et la page l'annonce en tête. ${etat}</p>`
    : `<p><strong>À ce jour, aucun lien du site n'est rémunéré et nous ne percevons aucune commission.</strong> Nos guides expliquent aussi les solutions privées, par exemple les garants payants pour un locataire qui n'a pas droit à Visale, et notre <a href="/annuaire/">annuaire</a> présente des plateformes de location&nbsp;: aucune ne nous paie pour y figurer.</p>
<p>Certains services rémunèrent les sites qui leur envoient des clients&nbsp;: une commission, versée par le service quand un lecteur souscrit. Si nous signons un jour un tel accord, le lien portera la mention «&nbsp;lien rémunéré&nbsp;», la page l'annoncera en tête et le service figurera ici, avec la date de début.</p>`;
  /* Une liste et non un tableau : à 360 px, le tableau cachait la colonne « lien
   * rémunéré », la seule que le lecteur vient chercher. */
  const tableau = lignes.length ? `<ul>${lignes.map(({ p, ou }) => `<li><strong>${esc(p.nom)}</strong>, ${esc(p.categorie.toLowerCase())}&nbsp;: ${p.remunere ? `lien rémunéré depuis le ${dateFrOf(p.remunereDepuis)}` : 'lien non rémunéré'}. Cité dans nos guides ${ou.join(', ')}.${p.montreNoms ? ' Ce service nous montre le nom, le prénom et l\'avancement du dossier des personnes qui déposent une demande par notre lien. Nous ne nous en servons que pour établir nos factures.' : ''}</li>`).join('')}</ul>` : '';
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Comment ce site se finance</nav>
<h1>Comment ce site se finance</h1>
<p class="lead">${esc(SITE.name)} est gratuit, sans inscription et sans ${remuneres.length ? 'bannière publicitaire' : 'publicité'}. Voici qui le paie, ce qui peut nous rapporter de l'argent, et ce qui ne s'achète pas.</p>
<section>
<h2>Qui paie le site</h2>
<p>Le site est édité et financé par MKZ, une société de conseil (voir les <a href="/mentions-legales/">mentions légales</a>). Il ne reçoit ni subvention ni don, n'affiche aucune ${remuneres.length ? 'bannière publicitaire' : 'publicité'} et ne vend rien aux personnes qui cherchent un logement.</p>
</section>
<section>
<h2>Les liens vers des services privés</h2>
${servicesPrives}${lignes.length ? `
${tableau}
<p class="maj">Liste à jour au ${dateFrOf(verifie)}.</p>` : ''}
</section>
<section>
<h2>Ce qui ne s'achète pas</h2>
<ul>
<li><strong>L'ordre des solutions.</strong> Les dispositifs publics et gratuits passent toujours en premier. Quand un guide cite plusieurs services privés, c'est par ordre alphabétique&nbsp;: une commission ne fait jamais monter un service dans une liste.</li>
<li><strong>Le contenu.</strong> Aucun service ne rédige, ne relit ni ne paie nos guides. Nous ne publions ni article sponsorisé ni avis payé.</li>
<li><strong>Les pages d'urgence et de recours.</strong> Aucun lien vers un service privé sur nos guides d'urgence et de recours&nbsp;: <a href="/guides/siao-115-hebergement-urgence/">115 et SIAO</a>, <a href="/guides/recours-dalo/">recours DALO</a>, <a href="/guides/fonds-solidarite-logement/">fonds de solidarité pour le logement</a>, <a href="/guides/demande-logement-social/">demande de logement social</a>.</li>
<li><strong>Le classement des offres payantes.</strong> Nous expliquons comment fonctionne un garant payant&nbsp;; nous ne classons pas les offres et ne comparons pas leurs prix.</li>
<li><strong>Vos données.</strong> Ce que vous saisissez dans nos <a href="/outils/">outils</a> ne quitte pas votre navigateur. Nous ne vous demandons aucune coordonnée et n'en transmettons à personne.${lignes.some(x => x.p.montreNoms) ? ` En revanche, si vous déposez un dossier chez ${lignes.filter(x => x.p.montreNoms).map(x => esc(x.p.nom)).join(' ou ')} par notre lien, ce service nous montre votre nom.` : ''}</li>
</ul>
</section>
<section>
<h2>Un lien mal signalé, un contenu orienté&nbsp;?</h2>
<p>Écrivez à <a href="mailto:mickael@trouve-ton-appart.fr">mickael@trouve-ton-appart.fr</a>. Nous répondons et corrigeons sous 48 heures.</p>
</section>`;
  addPage('/financement/', layout({
    title: `Comment ce site se finance | ${SITE.name}`,
    metaDescription: `Qui paie ${SITE.name}, quels liens peuvent nous rapporter une commission, et ce qui ne s'achète pas : l'ordre des solutions, le contenu, vos données.`,
    urlPath: '/financement/',
    content,
    breadcrumbs: [{ name: 'Comment ce site se finance', url: '/financement/' }]
  }), '0.2');
})();

/* Qui fait ce site ? : voir le drapeau A_PROPOS_ACTIF (déclaré près des
 * constantes de gabarit) pour le statut de publication. */
(function buildAPropos() {
  if (!A_PROPOS_ACTIF) return;
  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Qui fait ce site&nbsp;?</nav>
<h1>Qui fait ce site&nbsp;?</h1>
<p class="lead">Un service d'orientation ne vaut que si l'on sait qui le fait, comment, et avec quel intérêt. Les trois réponses tiennent sur cette page.</p>
<h2>Qui l'édite</h2>
<p>${esc(SITE.name)} est édité par <strong>MKZ</strong>, société par actions simplifiée fondée et dirigée par <strong>Mickaël Leclerc</strong>, consultant en visibilité (SEO et GEO). Le site est indépendant&nbsp;: il ne publie pas d'annonces, ne vend rien aux candidats locataires et n'est l'intermédiaire de personne&nbsp;; il oriente vers les guichets officiels et les sources primaires. Les informations légales complètes figurent aux <a href="/mentions-legales/">mentions légales</a>.</p>
<h2>Pourquoi il existe</h2>
<p>Le site est né d'un cas très concret&nbsp;: aider une étudiante de l'entourage de son fondateur à s'y retrouver dans le logement francilien. Les informations existaient, mais éclatées entre des dizaines de guichets, de sigles et de sites officiels. Ce qui a servi à une personne pouvait servir à tous&nbsp;: ${esc(SITE.name)} rassemble ces parcours au même endroit, gratuitement.</p>
<h2>La méthode</h2>
<ul>
<li>Les chiffres viennent de <strong>données publiques officielles</strong> (CROUS, RPLS, DRIHL, arrêtés préfectoraux...), citées avec leur source et leur date sur chaque page.</li>
<li>Chaque guide est <strong>vérifié sur les textes et fiches officiels</strong> avant publication, puis relu de manière contradictoire&nbsp;; les corrections sont intégrées et datées.</li>
<li>Chaque guide affiche sa <strong>vraie date de dernière mise à jour</strong>&nbsp;: elle ne change que quand son contenu change.</li>
<li>Les outils (diagnostic, simulateur de plafonds, vérificateur de loyer) calculent <strong>dans votre navigateur</strong>&nbsp;: aucune réponse n'est stockée ni transmise.</li>
<li>Aucun contenu sponsorisé, aucune annonce payée par un bailleur ou une résidence.</li>
</ul>
<h2>L'engagement</h2>
<p>Une inexactitude, un chiffre périmé, un lien mort&nbsp;? Écrivez à <a href="mailto:mickael@trouve-ton-appart.fr">mickael@trouve-ton-appart.fr</a>&nbsp;: toute erreur avérée est corrigée sous 48&nbsp;heures, et la correction est datée sur la page concernée.</p>`;
  addPage('/a-propos/', layout({
    title: `Qui fait ce site ? | ${SITE.name}`,
    metaDescription: `Qui édite ${SITE.name}, avec quelle méthode et quel engagement de correction : la transparence complète sur la fabrication du site.`,
    urlPath: '/a-propos/',
    content,
    breadcrumbs: [{ name: 'Qui fait ce site ?', url: '/a-propos/' }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'AboutPage',
      name: 'Qui fait ce site ?',
      url: `${SITE.baseUrl}/a-propos/`,
      inLanguage: 'fr-FR',
      mainEntity: {
        '@type': 'Organization',
        name: SITE.name,
        url: SITE.baseUrl,
        foundingDate: '2026',
        founder: { '@type': 'Person', name: 'Mickaël Leclerc' },
        parentOrganization: { '@type': 'Organization', name: 'MKZ', url: 'https://mkz-consulting.fr' },
      },
    }],
  }), '0.3');
})();

/* Espace presse : dossier permanent pour les journalistes. Chaque chiffre
 * cité ici est calculé depuis les MÊMES données et les MÊMES règles que la
 * page qui le publie (tri du classement délais, filtre communes, min/max
 * encadrement) : jamais de valeur en dur qui pourrait dériver du site. */
(function buildPresse() {
  const reg = TENSION ? TENSION._meta.region : null;
  const dExact = (x) => (x.delaiMoisExact != null ? x.delaiMoisExact : x.delaiMois);
  const rapides = TENSION_CLASSABLES.slice().sort((a, b) => dExact(a) - dExact(b) || b.attributions - a.attributions);
  const nomDe = LS_COMMUNES ? new Map(LS_COMMUNES.records.map(r => [r.code, r.nom])) : new Map();
  const rapide1 = rapides.length ? rapides[0] : null;
  const nbCommunes = LS_COMMUNES ? LS_COMMUNES.records.filter(r => !r.arrondissement).length : 0;
  const majores = ENCADREMENT ? ENCADREMENT.records.map(r => r.refMajore) : null;
  const annuaires = [
    CROUS ? `<a href="/residences-crous/">les ${CROUS.records.length} résidences CROUS</a>` : null,
    FJT ? `<a href="/foyers-jeunes-travailleurs/">les ${FJT.records.length} foyers de jeunes travailleurs</a>` : null,
    RES_AUTONOMIE ? `<a href="/residences-autonomie/">les ${RES_AUTONOMIE.records.length} résidences autonomie</a>` : null,
  ].filter(Boolean);
  const annuairesTxt = annuaires.length > 1
    ? `${annuaires.slice(0, -1).join(', ')} et ${annuaires[annuaires.length - 1]}`
    : annuaires.join('');
  const nbAdresses = (CROUS ? CROUS.records.length : 0) + (FJT ? FJT.records.length : 0) + (RES_AUTONOMIE ? RES_AUTONOMIE.records.length : 0);
  const t = themeOf();

  const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › Presse</nav>
<header class="page-head" style="${themeStyle(t)}">
  <span class="page-head-icon">${icon('demande-logement-social', t.c)}</span>
  <div>
    <p class="kicker">Presse &amp; médias</p>
    <h1>Espace presse</h1>
    <p class="lead">Vous préparez un papier sur le logement en Île-de-France&nbsp;? Cette page rassemble nos chiffres prêts à citer, avec leur source primaire et leur date, notre méthode, nos visuels et un contact qui répond vite.</p>
  </div>
</header>
<section>
  <h2>${esc(SITE.name)} en une minute</h2>
  <p>${esc(SITE.name)} est un service d'orientation <strong>indépendant et gratuit</strong> sur le logement en France, avec des données détaillées sur l'Île-de-France, édité par MKZ (<a href="/mentions-legales/">mentions légales</a>). Pas d'annonces, pas de compte, aucune donnée collectée sans consentement&nbsp;: des guides vérifiés sur les textes officiels, des <a href="/outils/">outils qui calculent dans le navigateur</a> et des données publiques consolidées que personne d'autre ne réunit à l'échelle francilienne.</p>
  <ul>
    <li><strong>${GUIDES.length} <a href="/guides/">guides pratiques</a></strong> fact-checkés sur les sources primaires (Légifrance, fiches Service-public, arrêtés), chacun avec sa vraie date de mise à jour.</li>
    <li>Des <strong><a href="/outils/">outils gratuits</a></strong>&nbsp;: <a href="/diagnostic/">diagnostic logement</a>, <a href="/guides/plafond-ressources-logement-social/">simulateur de plafonds de ressources</a>, <a href="/guides/encadrement-des-loyers-paris/">vérificateur d'encadrement des loyers</a>.</li>
    ${nbAdresses ? `<li><strong>${fmt(nbAdresses)} adresses</strong> issues des données publiques${nbCommunes ? ` et les chiffres du logement social pour ${fmt(nbCommunes)} communes` : ''}.</li>` : ''}
  </ul>
</section>
<section>
  <h2>Chiffres clés prêts à citer</h2>
  <p>Chaque chiffre ci-dessous est calculé à partir d'une source publique officielle, citée avec sa date. Réutilisation libre&nbsp;: citez la source primaire, et ajoutez un lien vers la page détaillée si vous reprenez nos classements ou nos calculs.</p>
  ${reg ? `<h3>L'Observatoire des délais du logement social (${TENSION._meta.millesime})</h3>
  <ul>
    <li>Délai médian d'attribution en Île-de-France&nbsp;: <strong>${fmt(reg.delaiMois)}&nbsp;mois</strong>${statsMin != null && statsMax != null ? `, et d'une commune à l'autre il va de ${fmt(statsMin)} à ${fmt(statsMax)}&nbsp;mois` : ''}.</li>
    <li><strong>${fmt(reg.tension, 1)} demandes en cours pour une attribution</strong> (${fmt(reg.demandes)} demandes en premier choix pour ${fmt(reg.attributions)} attributions dans l'année).</li>
    <li><strong>${fmt(reg.partAnc5ans, 1)}&nbsp;%</strong> des ménages en attente ont déposé leur demande il y a au moins 5&nbsp;ans.</li>
    <li>Pression par typologie&nbsp;: <strong>${fmt(reg.tensionT1, 1)} demandes par attribution pour un studio</strong>, contre ${fmt(reg.tensionT3, 1)} pour un trois-pièces.</li>
  </ul>
  ${rapide1 ? `<p><strong>Le piège de lecture à éviter</strong>&nbsp;: un délai court n'est pas un «&nbsp;bon plan&nbsp;». ${esc(nomDe.get(rapide1.code) || rapide1.nom)} affiche ${fmt(rapide1.delaiMois)}&nbsp;mois de délai médian, mais ${fmt(rapide1.tension, 1)} demandes pour une attribution&nbsp;: un programme neuf livré dans l'année fait chuter le délai sans «&nbsp;ouvrir&nbsp;» la commune. Les deux indicateurs se lisent toujours ensemble.</p>` : ''}
  <p class="maj">Source&nbsp;: ${esc(TENSION._meta.attribution)} · ${esc(TENSION._meta.license)} · ${esc(TENSION._meta.dateReference)}. Classements, tableaux par département et précautions de lecture&nbsp;: <a href="/logement-social/delais/">l'observatoire des délais</a>.</p>` : ''}
  ${ENCADREMENT ? `<h3>L'encadrement des loyers à Paris (références ${esc(ENCADREMENT._meta.millesime)})</h3>
  <ul>
    <li><strong>${fmt(ENCADREMENT.records.length)} loyers de référence officiels</strong> (80 quartiers, 1 à 4 pièces, 4 époques de construction, meublé ou non).</li>
    <li>Plafond légal (loyer de référence majoré)&nbsp;: de <strong>${fmt(Math.min(...majores), 2)} à ${fmt(Math.max(...majores), 2)}&nbsp;€/m²</strong> hors charges selon le profil du logement.</li>
  </ul>
  <p class="maj">${esc(ENCADREMENT._meta.attribution)}. Grille complète en JSON&nbsp;: <a href="/data/encadrement-loyers-paris.json">encadrement-loyers-paris.json</a> · vérificateur interactif&nbsp;: <a href="/guides/encadrement-des-loyers-paris/">guide de l'encadrement des loyers</a>.</p>` : ''}
  ${LS_COMMUNES || nbAdresses ? `<h3>Le parc social et les adresses utiles</h3>
  <ul>
    ${LS_COMMUNES ? `<li>Parc, loyer médian au m², vacance et taux SRU pour <strong>${fmt(nbCommunes)} communes</strong> (RPLS au 01/01/2024, inventaire SRU, zonage ABC)&nbsp;: <a href="/logement-social/chiffres/">le logement social en chiffres</a>.</li>` : ''}
    ${annuaires.length ? `<li>Adresses et contacts, département par département&nbsp;: ${annuairesTxt}.</li>` : ''}
  </ul>` : ''}
</section>
<section>
  <h2>Trois angles prêts à travailler</h2>
  <ul>
    <li><strong>Votre commune, en chiffres</strong>&nbsp;: pour toute commune francilienne couverte, nous sortons le délai médian, la pression de la demande, le parc et le loyer médian, situés dans leur département et dans la région. De quoi nourrir un papier local à la donnée près.</li>
    <li><strong>La rentrée étudiante</strong>&nbsp;: les aides que les étudiants et alternants ne demandent pas (garantie <a href="/guides/visale/">Visale</a>, <a href="/guides/aide-mobili-jeune/">aide Mobili-Jeune</a>, <a href="/guides/avance-loca-pass/">avance Loca-Pass</a>)${CROUS ? `, et les résidences CROUS département par département` : ''}. Notre <a href="/rentree/">check-list de la rentrée</a> donne l'ordre et les fenêtres des démarches.</li>
    <li><strong>Ce que cachent les délais courts</strong>&nbsp;: pourquoi une commune en tête du classement n'est pas forcément une commune «&nbsp;ouverte&nbsp;», démonstration chiffrée à l'appui.</li>
  </ul>
  <p>Sur demande, nous fournissons <strong>chiffres, méthodologie et visuels sous 24&nbsp;heures</strong>, pour n'importe quelle commune ou n'importe quel dispositif couvert par le site.</p>
</section>
<section class="notice">
  <h2>Notre méthode, vérifiable</h2>
  <ul>
    <li><strong>Données publiques officielles uniquement</strong> (DRIHL, Insee, CNOUS, FINESS, préfecture d'Île-de-France)&nbsp;: chaque page de données affiche sa source, sa licence et sa date d'extraction.</li>
    <li><strong>Le secret statistique est respecté</strong>&nbsp;: les valeurs masquées par la source restent masquées («&nbsp;n.d.&nbsp;»), jamais recalculées.</li>
    <li><strong>Chaque guide est vérifié sur les textes officiels</strong>, puis relu de manière contradictoire avant publication.</li>
    <li><strong>Les dates affichées sont réelles</strong>&nbsp;: la date de mise à jour d'un guide ne change que quand son contenu change.</li>
    <li><strong>Les limites sont écrites</strong>&nbsp;: chaque page de chiffres documente ce que les données ne disent pas (voir les précautions de lecture de <a href="/logement-social/delais/">l'observatoire des délais</a>).</li>
  </ul>
  <p><strong>Engagement de correction</strong>&nbsp;: signalez une inexactitude, nous la vérifions&nbsp;; toute erreur avérée est corrigée sous 48&nbsp;heures, et la correction est datée sur la page concernée.</p>
</section>
<section>
  <h2>Visuels et réutilisation</h2>
  <ul>
    ${CARTE_DELAIS ? `<li>Carte des délais d'attribution par commune&nbsp;: <a href="/${CARTE_DELAIS_FICHIER}">${CARTE_DELAIS_FICHIER}</a> (SVG vectoriel, prêt à publier, mention «&nbsp;${esc(SITE.name)}&nbsp;»).</li>` : ''}
    <li>Bannière du site&nbsp;: <a href="/og-image.png">og-image.png</a> (PNG, 1200&nbsp;×&nbsp;630).</li>
    <li>Logo&nbsp;: <a href="/favicon.svg">favicon.svg</a> (vectoriel).</li>
    <li>Autres cartes, graphiques et tableaux à votre format&nbsp;: sur simple demande, envoyés sous 24&nbsp;heures.</li>
  </ul>
  <p>Les textes du site peuvent être cités librement avec la mention «&nbsp;${esc(SITE.name)}&nbsp;» et un lien vers la page citée. Pour les délais, la formule «&nbsp;selon l'Observatoire des délais de ${esc(SITE.name)} (données DRIHL/SNE)&nbsp;» est la plus précise. Les données sources restent sous leur licence d'origine&nbsp;: Licence Ouverte Etalab 2.0 (DRIHL, Insee, CNOUS, FINESS)&nbsp;; la grille de l'encadrement des loyers est reprise de l'arrêté préfectoral en vigueur, qui est un acte administratif.</p>
</section>
<section class="notice">
  <h2>Contact presse</h2>
  <p>Écrivez à <a href="mailto:mickael@trouve-ton-appart.fr">mickael@trouve-ton-appart.fr</a>&nbsp;: réponse le jour même en semaine. Interlocuteur&nbsp;: Mickaël Leclerc, directeur de la publication (MKZ).</p>
  <p>Pour vérifier un chiffre du site avant publication, citez-nous l'URL de la page concernée&nbsp;: nous confirmons la valeur, la source et la date.</p>
</section>`;

  addPage('/presse/', layout({
    title: `Espace presse : chiffres vérifiés et contact | ${SITE.name}`,
    metaDescription: `Chiffres sourcés sur le logement en Île-de-France, angles, méthode, visuels et contact : l'espace presse de ${SITE.name}. Réponse le jour même.`,
    urlPath: '/presse/',
    content,
    breadcrumbs: [{ name: 'Presse', url: '/presse/' }],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Espace presse',
      url: `${SITE.baseUrl}/presse/`,
      inLanguage: 'fr-FR',
      mainEntity: {
        '@type': 'Organization',
        name: SITE.name,
        url: SITE.baseUrl,
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'press',
          email: 'mickael@trouve-ton-appart.fr',
          availableLanguage: 'French',
        },
      },
    }],
  }), '0.3');
})();

/* ------------------------------ CSS --------------------------------- */

/* Déclaration de fonction (hoistée) : le CSS est inliné dans <head> par layout(),
 * appelé avant ce point du fichier. Il n'y a donc AUCUNE feuille de style
 * externe, et plus aucun /style.css écrit dans dist/ (il n'était chargé par
 * aucune page depuis le passage au CSS inline : 24 Ko servis à personne). */
function css() { return `:root{--bleu:${PAL.bleu};--bleu2:${PAL.bleu2};--accent:${PAL.accent};--accent2:${PAL.accentFonce};--cta:#b04a30;--encre:${PAL.encre};--gris:#5b6770;--fond:#fdfbf7;--surface:#ffffff;--fond2:#f2f6fa;--ciel:${PAL.cielClair};--creme:${PAL.creme};--bord:#dde5ec;color-scheme:light}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--encre);background:var(--fond);line-height:1.65}
.container{max-width:980px;margin:0 auto;padding:0 20px}
a{color:var(--bleu2)}h1,h2,h3{line-height:1.25;color:var(--bleu)}
h1{font-size:clamp(1.75rem,3.6vw,2.5rem);line-height:1.15;font-weight:800;letter-spacing:-.022em}
h2{font-size:clamp(1.32rem,2.2vw,1.55rem);line-height:1.25;font-weight:700;letter-spacing:-.012em;margin-top:2.6rem}
h3{font-size:1.08rem;line-height:1.35;font-weight:650}
.lead{font-size:1.14rem;line-height:1.6;color:var(--gris);max-width:54ch}
h1,h2,h3,.faq summary{text-wrap:pretty}
@media(max-width:480px){h1.titre-long{font-size:1.5rem}}
@media(max-width:375px){h1.titre-long{font-size:1.4rem}}
.kicker{font-size:.8125rem;font-weight:700;text-transform:uppercase;letter-spacing:.12em;color:var(--ttx,#2a6ca8);margin:0 0 .2rem}
small{font-size:.8125rem}
/* ---- Header ---- */
.site-header{background:linear-gradient(135deg,#163a5c,#1f4e79 60%,#26619a);padding:8px 0 0}
.site-header .container.header-lang{justify-content:flex-end;margin-bottom:2px}
.lang-link{display:inline-flex;align-items:center;min-height:44px;color:#fff;text-decoration:none;font-size:.82rem;opacity:.92;padding:0 14px;border:1px solid rgba(255,255,255,.38);border-radius:999px;transition:background .15s}
/* Lien d'évitement : premier arrêt de la touche Tab, visible seulement au focus. */
.evitement{position:absolute;left:12px;top:-80px;z-index:40;background:#fff;color:var(--bleu);font-weight:600;text-decoration:none;padding:12px 18px;border-radius:12px;box-shadow:0 1px 2px rgba(22,51,82,.05),0 6px 18px -12px rgba(22,51,82,.10)}
.evitement:focus{top:12px}
.evitement:hover{text-decoration:underline}
main:focus{outline:none}
.lang-link:hover{background:rgba(255,255,255,.14);opacity:1}
.lang-link:focus-visible{outline:2px solid #fff;outline-offset:2px}
.site-header::after{content:"";display:block;height:4px;margin-top:14px;background:linear-gradient(90deg,var(--bleu2) 0 34%,var(--accent) 34% 67%,#3d8b6e 67%)}
.main-nav a:focus-visible{outline:2px solid #fff;outline-offset:2px}
.site-header .container{display:flex;flex-wrap:wrap;gap:10px 24px;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:11px;color:#fff;text-decoration:none;transition:color .2s}
.brand:hover{color:#ffe3da}
.brand-mark{width:38px;height:38px;flex:none;transition:transform .25s}
.brand:hover .brand-mark{transform:rotate(-4deg) scale(1.06)}
.brand .brand-door{transition:fill .25s}
.brand:hover .brand-door{fill:#ffb39e}
.brand-text{font-weight:800;font-size:1.22rem;letter-spacing:-.015em;line-height:1.15}
.brand-text em{font-style:normal;color:#f3a18b}
.brand-a{height:.78em;width:auto;margin-right:.02em}
.brand-sub{display:block;margin-top:3px;font-size:.64rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#9fc1e0}
.main-nav{display:flex;flex-wrap:wrap;gap:4px 6px;margin-left:-12px}
.main-nav a{color:#fff;text-decoration:none;font-size:.93rem;opacity:.92;padding:6px 12px;border-radius:8px;transition:background .15s}
.main-nav a[aria-current]{background:rgba(255,255,255,.16);opacity:1;position:relative}
/* État de repos = barre visible ; l'animation ne fait qu'ARRIVER dessus
 * (from scaleX(0)) : sous reduced-motion, l'indicateur reste affiché. */
.main-nav a[aria-current]::after{content:"";position:absolute;left:12px;right:12px;bottom:2px;height:2px;border-radius:1px;background:#f3a18b;transform-origin:left;animation:nav-actif .26s ease-out .15s both}
.main-nav a:hover{background:rgba(255,255,255,.14);opacity:1}
/* ---- Hero ---- */
.hero{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:24px 36px;align-items:end;background:radial-gradient(420px 260px at 84% 22%,rgba(224,122,95,.12),transparent 70%),linear-gradient(160deg,#e8f1f9,#f7fbfe 60%,#fdfbf7 120%);border:1px solid #dbe7f1;border-radius:16px;box-shadow:0 18px 44px -28px rgba(31,78,121,.35);padding:40px 42px 28px;margin:1.6rem 0 .6rem}
.hero h1{margin:.2rem 0 .8rem}
.hero-actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:1.4rem}
.hero-illo svg{display:block;width:100%;max-width:330px;height:auto;margin:0 0 .2rem auto}
/* La porte s'éclaire au survol/focus du CTA principal (retour plus lent
 * que l'aller pour éviter le clignotement). Sans :has() : rien, aucun bris. */
/* Fenêtres qui s'allument une fois, de bas en haut (délais posés au build) ;
 * sous reduced-motion, la règle dédiée du bloc reduce les sert allumées. */
.w-lit{opacity:0;animation:allumer .35s ease-out both}
.soleil,.soleil-halo{transform-box:fill-box;transform-origin:center}
/* 6 itérations et non infinite : la respiration s'éteint d'elle-même après
 * ~1 min (WCAG 2.2.2, pas de mouvement parallèle au contenu sans fin). */
.soleil{animation:respire 9s ease-in-out 6 alternate}
.soleil-halo{animation:halo 9s ease-in-out 6 alternate}
/* Pause hors viewport (batterie) : seulement les boucles temporelles, pas
 * les plans scroll-driven ni les fenêtres déjà allumées (micro-saut sinon). */
.illo-skyline.pause :is(.soleil,.soleil-halo,g[fill="#fff"]){animation-play-state:paused}
.porte{transition:filter .4s ease-out}
.porte-lueur{opacity:0;transition:opacity .4s ease-out}
.hero:has(.hero-actions .btn:not(.btn-ghost):hover) .porte,.hero:has(.hero-actions .btn:not(.btn-ghost):focus-visible) .porte{filter:brightness(1.45) saturate(1.15);transition-duration:.25s}
.hero:has(.hero-actions .btn:not(.btn-ghost):hover) .porte-lueur,.hero:has(.hero-actions .btn:not(.btn-ghost):focus-visible) .porte-lueur{opacity:.5;transition-duration:.25s}
.btn{display:inline-block;background:var(--cta);color:#fff;font-weight:600;text-decoration:none;padding:11px 22px;border-radius:12px;font-size:.97rem;box-shadow:0 8px 20px -10px rgba(176,74,48,.55);transition:background .15s,transform .15s,box-shadow .15s}
.btn:hover{background:#9a3f27;transform:translateY(-1px)}
/* Press state : descente rapide (80 ms), remontée douce (150 ms de base). */
.btn:active{transform:translateY(1px) scale(.985);box-shadow:0 3px 8px -6px rgba(176,74,48,.55);transition-duration:.15s,.08s,.15s}
.btn-ghost{background:transparent;color:var(--bleu);box-shadow:inset 0 0 0 2px var(--bleu2)}
.btn-ghost:hover{background:var(--ciel);transform:translateY(-1px)}
.btn-ghost:active{transform:translateY(1px) scale(.985);box-shadow:inset 0 0 0 2px var(--bleu2)}
/* ---- Cartes ---- */
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:18px;margin:1.2rem 0 2.2rem}
.card{display:block;border:1px solid var(--bord);border-radius:16px;padding:22px;text-decoration:none;color:inherit;background:var(--surface);box-shadow:0 1px 2px rgba(22,51,82,.05),0 6px 18px -12px rgba(22,51,82,.10);transition:box-shadow .18s,transform .18s,border-color .18s;position:relative;overflow:hidden}
.card:hover{box-shadow:0 16px 36px -14px var(--ts,rgba(31,78,121,.30));transform:translateY(-3px);border-color:var(--t,var(--bleu2))}
.card h3{margin:0 0 .5rem;font-size:1.06rem}.card p{margin:0;color:var(--gris);font-size:.92rem}
.card-parcours::before{content:"";position:absolute;inset:0 0 auto 0;height:5px;background:var(--t,var(--bleu2));transform-origin:top left;transition:transform .22s cubic-bezier(.2,.7,.3,1)}
.card-parcours:hover::before,.card-parcours:focus-visible::before{transform:scaleY(1.8)}
/* Meme regle que les cartes outils : la grille egalise la HAUTEUR des cartes, elle ne pousse
 * pas leur pied de page. Colonne flex + margin-top:auto pour que les CTA tombent sur la meme
 * ligne, et padding-top a la place de la marge du .card-cta, que le auto mange. */
.card-parcours{display:flex;flex-direction:column}
.card-parcours .card-cta{margin-top:auto;padding-top:.9rem;align-self:flex-start}
/* Ouverture en escalier des 3 parcours (accueil). Fill BACKWARDS uniquement :
 * un fill forwards sur transform tuerait le lift et le scaleY du survol. */
.grid-accueil .card{animation:rise .5s cubic-bezier(.2,.7,.3,1) .32s backwards}
.grid-accueil .card:nth-child(2){animation-delay:.4s}
.grid-accueil .card:nth-child(3){animation-delay:.48s}
.grid-accueil .card-parcours::before{animation:drawx .35s ease-out .32s backwards}
.grid-accueil .card-parcours:nth-child(2)::before{animation-delay:.4s}
.grid-accueil .card-parcours:nth-child(3)::before{animation-delay:.48s}
.card-icon{display:inline-flex;width:42px;height:42px;border-radius:12px;background:var(--tbg,var(--ciel));padding:8px;margin-bottom:10px}
.card-icon svg{width:100%;height:100%}
.card-cta{display:inline-block;margin-top:.9rem;color:var(--ttx,var(--bleu2));font-weight:650;font-size:.9rem}
/* Flèche autonome : seule la flèche glisse, seul le LIBELLÉ (.cta-label) se
 * souligne (un background sur le span entier passerait sous la flèche). */
.cta-label{padding-bottom:2px;background:linear-gradient(currentColor,currentColor) no-repeat 0 100%/0 1.5px;transition:background-size .25s}
.card:hover .cta-label,.card:focus-visible .cta-label{background-size:100% 1.5px}
.cta-arrow{display:inline-block;transition:transform .24s cubic-bezier(.34,1.4,.5,1)}
.card:hover .cta-arrow,.card:focus-visible .cta-arrow,a:hover>.cta-arrow,a:focus-visible>.cta-arrow{transform:translateX(5px)}
.grid-suite .card:last-child:nth-child(odd){grid-column:1/-1}
@media(max-width:979px){.grid-outils .card:last-child:nth-child(odd){grid-column:1/-1}}
.guide-body .pills>strong{flex-basis:100%}
@media(min-width:680px) and (max-width:979px){.grid-guides .card:last-child:nth-child(odd){grid-column:1/-1}}
.grid-guides{grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.card-guide{display:flex;gap:14px;align-items:flex-start}
/* Dans la grille des guides (accueil, hub), l'icône passe au-dessus du titre :
 * à côté, elle laissait 210 px au titre, sur quatre lignes (TYP-06, 24/11/2026). */
.card-guide{flex-direction:column;gap:10px}
.card-icon-sm{flex:none;width:36px;height:36px;border-radius:12px;padding:7px;margin:2px 0 0}
/* ---- Têtes de page illustrées ---- */
.page-head{display:flex;gap:18px;align-items:flex-start;background:linear-gradient(135deg,var(--tbg,var(--ciel)),#fff 85%);border:1px solid var(--bord);border-left:6px solid var(--t,var(--bleu2));border-radius:16px;padding:22px 31px 22px 26px;margin:0 0 1.8rem;box-shadow:0 14px 34px -24px var(--ts,rgba(31,78,121,.30))}
.page-head-icon{flex:none;width:46px;height:46px;background:#fff;border-radius:12px;padding:9px;box-shadow:0 1px 2px rgba(22,51,82,.05),0 6px 18px -12px rgba(22,51,82,.10);margin-top:4px}
.page-head-icon svg{width:100%;height:100%}
.page-illu{flex:none;width:340px;max-width:38%;align-self:stretch;height:auto;object-fit:cover;border-radius:0 15px 15px 0;margin:-22px -31px -22px 8px;box-shadow:-14px 0 24px -18px rgba(31,78,121,.25)}
#votre-commune>h2,#votre-departement>h2{margin-top:0}
#delai-lookup,.dp-champ{margin:0 0 .8rem}
#votre-commune .lead,#votre-departement .lead{margin:1rem 0 0}
@media(max-width:600px){.page-head-compact .page-head-icon{display:none}}
#delai-lookup label,.dp-champ label{display:block;font-weight:650;margin-bottom:.35rem}
#delai-lookup input,.dp-champ input{width:100%;max-width:430px;min-height:48px;padding:.55rem .9rem;font-size:1.02rem;color:var(--encre);background:var(--surface);border:1.5px solid var(--bord);border-radius:12px}
#delai-lookup input:focus-visible,.dp-champ input:focus-visible{outline:2px solid var(--bleu2);outline-offset:1px}
.dl-aide{font-size:.88rem;color:var(--gris);margin:.45rem 0 .6rem}
.dl-verdict{background:var(--surface);border:1px solid var(--bord);border-radius:16px;padding:1rem 1.2rem;margin-top:.7rem}
.dl-verdict p{margin:.35rem 0}
.dl-garde{font-size:.92rem;color:var(--gris)}
#dl-fiche{margin-top:.6rem}
.dl-fiche{background:var(--surface);border:1px solid var(--bord);border-radius:16px;padding:1rem 1.2rem}
.dl-fiche h3{font-size:1.02rem;margin:.9rem 0 .35rem}
.dl-fiche h3:first-child{margin-top:0}
.dl-fiche ul{margin:.2rem 0 .5rem 1.1rem;padding:0}
.dl-fiche li,.dl-fiche p{margin:.25rem 0}
.dl-fiche .dl-fam{margin-top:.6rem}
.dl-fiche a{display:inline-block;padding:.3rem 0;margin:-.3rem 0}
.dl-fiche details{margin:.45rem 0;padding:6px 14px}
.dl-fiche summary{cursor:pointer;font-weight:650;min-height:44px;display:flex;align-items:center}
.dl-src{font-size:.85rem;color:var(--gris);margin-top:.7rem}
.carte-cadre{position:relative}
.dl-pin{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:var(--bleu2);border:2px solid #fff;box-shadow:0 0 0 2px var(--bleu),0 2px 6px rgba(0,0,0,.35);pointer-events:none}
.dl-pin.pop{animation:dl-pop .6s ease-out 2}
@keyframes dl-pop{50%{transform:scale(1.7)}}
.carte-delais{margin:1.2rem 0}
.carte-france img{max-width:640px;margin:0 auto;border:0;background:none}
.carte-legende{list-style:none;display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem 1.4rem;margin:.9rem 0 0;padding:0;font-size:.95rem}
.carte-legende li{display:flex;align-items:center;gap:.5rem;margin:0}
.carte-legende span{width:22px;height:16px;border-radius:4px;flex:none}
.dp-suite{text-align:center;margin:1rem 0}
.dp-suite .btn{min-height:48px;border:0;font-family:inherit;cursor:pointer}
.dir-gest{margin:.05rem 0 .3rem;font-size:.95rem;color:var(--gris)}
.dir-reserve{margin:.3rem 0;font-size:.92rem;font-weight:600}
.carte-delais img{display:block;width:100%;height:auto;max-height:85vh;object-fit:contain;border:1px solid var(--bord);border-radius:16px;background:#fff}
.carte-delais figcaption{font-size:.88rem;color:var(--gris);margin-top:.6rem;line-height:1.55}
.carte-delais figcaption a{display:inline-block;padding:.3rem 0;margin:-.3rem 0}
.page-head h1{margin:.1rem 0 .5rem}.page-head .lead{margin:0}
/* La colonne de texte remplit l'en-tête : sans cela, le chapeau borné à 62ch
 * la rétrécissait et décentrait le bloc (MEP-14 sur /outils/ à 1 280 px). */
.page-head>div{flex:1;min-width:0}
/* ---- Hub des outils ---- */
.grid-outils{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px;margin:1.6rem 0}
/* Les CTA des cartes outils tombent sur la meme ligne quelle que soit la longueur
 * du texte au-dessus : la carte et son bloc de contenu sont des colonnes flex, le
 * CTA est pousse en bas par margin-top:auto. Le padding-top remplace la marge du
 * .card-cta (sans lui, plus aucun espace quand la carte est seule sur sa ligne). */
.card-outil{display:flex;flex-direction:column;align-items:flex-start}
.card-outil>div{display:flex;flex-direction:column;flex:1 1 auto;width:100%}
.card-outil .card-cta{margin-top:auto;padding-top:.9rem;align-self:flex-start}
.card-outil h3{margin:0 0 .15rem}
.outil-accroche{font-weight:650;color:var(--ttx,var(--bleu2));margin:0 0 .5rem;font-size:.95rem}
.outil-quoi{margin:.7rem 0 0;padding-left:1.1rem;font-size:.9rem;color:#5a6b7c}
.outil-quoi li{margin:.2rem 0}
.liens-data{margin:.8rem 0 0;padding-left:1.2rem}
.liens-data li{margin:.4rem 0}

/* ---- Simulateur de plafonds ---- */
.pl-aide{display:block;font-size:.82rem;color:#5a6b7c;margin-top:.3rem;line-height:1.4}
.pl-cas{border:1px solid var(--bord);border-radius:12px;padding:0 16px 6px;margin:1rem 0 1.4rem;background:var(--surface)}
/* Un <legend> natif se place À CHEVAL sur la bordure du fieldset : sur un fond
 * de couleur, le texte chevauche le cadre. float+width le remet dans le flux,
 * en gardant la sémantique de groupe (utile aux lecteurs d'écran). */
.pl-cas legend{float:left;width:100%;font-size:.82rem;font-weight:650;color:var(--bleu);padding:14px 0 2px;margin:0}
.pl-cas legend+label{clear:both}
/* align-items:flex-start (et non center) : sur un libellé qui passe à la ligne,
 * la case doit rester sur la PREMIÈRE ligne de texte, pas flotter au milieu du
 * bloc. La marge haute de la case la centre optiquement sur cette ligne. */
.pl-cas label{display:flex;gap:.65em;align-items:flex-start;font-size:.92rem;line-height:1.45;padding:10px 0;cursor:pointer;min-height:44px}
.pl-cas label+label{border-top:1px solid var(--bord)}
/* 24 px : taille minimale d'une cible au sens du critère WCAG 2.5.8 (AA).
 * Le libellé entier reste cliquable, mais la case doit tenir seule le seuil. */
.pl-cas input{flex:none;width:24px;height:24px;margin:calc((1.45em - 24px)/2) 0 0;accent-color:var(--bleu2)}
.pl-verdict{font-size:1.06rem;margin:.2rem 0 .5rem}
.pl-ok strong{color:#2e7050}
.pl-ko strong{color:#b3261e}
.pl-detail{font-size:.9rem;margin:.6rem 0 0}
.pl-sous{color:#2e7050;font-weight:650}
.pl-sur{color:#8a94a0;text-decoration:line-through}
.pl-note{font-size:.88rem;color:#5a6b7c;margin:.7rem 0 0}

/* ---- Tri des tableaux (en-têtes cliquables, ajoutés par JS) ---- */
/* Le bouton reprend le padding de la cellule : toute la surface de l'en-tête
 * devient cliquable, et la cible tactile atteint les 44 px sur mobile.
 * Ciblé sur les seules cellules réellement transformées : une colonne hors
 * tri (rang, statut) garde son padding et n'affiche pas de curseur menteur. */
table.sortable thead th.th-triable{padding:0;cursor:pointer}
/* Hauteur finale réservée dès le HTML servi : le script est en fin de body et
 * peut peindre après un premier rendu sur les tableaux longs ; sans cela
 * l'en-tête grandit de 6 px et pousse tout le contenu qui suit (CLS). */
table.data:not(.nosort) thead th{height:44px}
.th-sort{display:flex;align-items:center;gap:.35em;width:100%;min-height:44px;background:none;border:0;padding:9px 10px;margin:0;font:inherit;color:inherit;text-align:inherit;text-transform:inherit;letter-spacing:inherit;white-space:inherit;line-height:inherit;cursor:pointer}
th.num .th-sort{justify-content:flex-end}
.th-sort:hover{color:var(--bleu2)}
/* Anneau vers l'intérieur : .table-wrap est en overflow auto avec un rayon,
 * un offset positif serait rogné sur le bord haut de tous les en-têtes. */
.th-sort:focus-visible{outline:2px solid var(--bleu2);outline-offset:-3px;border-radius:4px}
.th-ind{flex:none;width:.7em;height:.7em;opacity:.32;background:currentColor;transition:opacity .15s;
 -webkit-mask:var(--ind) center/contain no-repeat;mask:var(--ind) center/contain no-repeat;
 --ind:url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M6 1L9 5H3zM6 11L3 7h6z"/></svg>')}
.th-sort:hover .th-ind{opacity:.6}
th[aria-sort="ascending"] .th-ind{opacity:1;--ind:url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M6 2L10 8H2z"/></svg>')}
th[aria-sort="descending"] .th-ind{opacity:1;--ind:url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M6 10L2 4h8z"/></svg>')}
th[aria-sort="ascending"],th[aria-sort="descending"]{color:var(--bleu2)}

/* ---- Bloc de chiffres (Observatoire, accueil et hub parcours) ---- */
.stats-bloc{background:linear-gradient(160deg,#eef5fb,#fdfbf7 120%);border:1px solid #dbe7f1;border-radius:16px;padding:30px 32px 24px;margin:2rem 0}
.stats-head h2{margin:.2rem 0 .5rem}
.stats-head p{margin:0 0 1.2rem;max-width:62ch}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:18px;margin:1.2rem 0}
.stat{background:#fff;border:1px solid var(--bord);border-radius:16px;padding:16px 18px;display:flex;flex-direction:column;gap:2px}
.stat-n{font-size:2.3rem;line-height:1.05;font-weight:700;color:var(--bleu2);font-variant-numeric:tabular-nums}
.stat-sep{font-size:1.3rem;margin:0 .12em;color:var(--accent2)}
.stat-u{font-size:.9rem;font-weight:650;color:var(--bleu)}
.stat-l{font-size:.88rem;color:#5a6b7c;margin-top:.25rem}
.stats-cta{margin:1.2rem 0 .6rem}
@media(max-width:520px){.stats-bloc{padding:22px 18px 18px}.stat-n{font-size:2rem}}

/* ---- Étapes numérotées ---- */
.steps{counter-reset:etape}
.step{position:relative;border:1px solid var(--bord);border-radius:16px;padding:18px 22px 16px 64px;margin:1.2rem 0;counter-increment:etape;background:var(--surface)}
.step::before{content:counter(etape);position:absolute;left:18px;top:20px;width:30px;height:30px;border-radius:50%;background:var(--ttx,var(--bleu2));color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:.95rem;box-shadow:0 0 0 5px var(--tbg,var(--ciel))}
.step:not(:last-child)::after{content:"";position:absolute;left:31px;top:54px;bottom:-1.3rem;width:3px;border-radius:2px;background:linear-gradient(180deg,var(--ts,rgba(46,116,181,.30)),transparent)}
.step h2{margin:.1rem 0 .5rem;font-size:1.2rem}
.step h3{margin:.15rem 0 .5rem;font-size:1.08rem;color:var(--bleu)}
.maj{font-size:.82rem;color:var(--gris);margin:.4rem 0 0;font-style:italic}
/* ---- Divers ---- */
.notice{background:var(--creme);border:1px solid #efe5d6;border-radius:16px;padding:8px 24px 20px;margin:2.2rem 0}
.pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
/* Toute pill est une vraie cible tactile : 44 px de haut minimum, standard du
 * projet (au-delà des 24 px du critère WCAG 2.5.8). Les pills lien mesuraient
 * 36 px : conformes au critère, sous notre propre règle. Le centrage passe par
 * inline-flex, la taille du texte ne bouge pas. */
.pill{display:inline-flex;align-items:center;min-height:44px;background:var(--surface);border:1px solid var(--bord);border-radius:999px;padding:6px 15px;font-size:.85rem;text-decoration:none;transition:border-color .15s,background .15s}
button.pill{font:inherit;font-size:.85rem;color:var(--encre);cursor:pointer;padding:6px 16px}
.compte{font-variant-numeric:tabular-nums}
.pill:hover{border-color:var(--t,var(--bleu2));background:var(--tbg,var(--ciel))}
.sources{padding-left:1.1rem}.sources li{margin:.5rem 0}
/* Liens de prose : le soulignement s'épaissit et passe au terracotta.
 * :not([class]) exclut pills, boutons et CTA de composants. */
main p a:not([class]),main li a:not([class]){text-decoration-thickness:1px;text-underline-offset:2px;transition:text-decoration-color .18s,text-decoration-thickness .18s,text-underline-offset .18s}
main p a:not([class]):hover,main li a:not([class]):hover,main p a:not([class]):focus-visible,main li a:not([class]):focus-visible{text-decoration-color:var(--accent);text-decoration-thickness:2px;text-underline-offset:3px}
.breadcrumb{font-size:.85rem;color:var(--gris);margin:1.3rem 0 1rem}.breadcrumb a{color:var(--gris)}
/* Cibles tactiles : zone cliquable élargie SANS décalage du texte (padding
 * compensé par une marge négative, motif déjà toléré par check-rendu). Fil
 * d'Ariane à ~44 px, rangées de listes de liens à >= 30 px. */
.breadcrumb a{display:inline-block;padding:.8rem 0;margin:-.8rem 0}
/* Sur deux lignes, la zone élargie d'un lien recouvrait le lien de la ligne
 * voisine (CMP-11, 24/11/2026) : l'interligne porte la hauteur de la cible. */
.breadcrumb{line-height:1.9}.breadcrumb a{padding:.3rem 0;margin:-.3rem 0}
main .js-cookies{padding:8px 0;margin:-8px 0;color:var(--bleu2)}
.dl-aide,.carte-delais figcaption{max-width:60ch}
.card-outil h3+.outil-accroche{margin-top:.35rem}
@media(max-width:767px){.data td:first-child:not(.rank),.data th:first-child:not(.rank){min-width:8.5rem}.data[data-code] td:first-child,.data[data-code] th:first-child{min-width:0;width:1%}}
/* Un numéro de téléphone ne se coupe pas (« 09 70 25 10 / 16 », 28/12/2026). */
main a[href^="tel:"]{white-space:nowrap}
table[data-classement] td a{display:inline}
.js-cookies:hover,.consent-txt a:hover,.carte-delais figcaption a:hover{text-decoration-thickness:2px;text-decoration-color:var(--accent)}
li a:not(.pill):not(.btn),td a,.dir-links a,.dir-meta a,.result-list a{display:inline-block;padding:.3rem 0;margin:-.3rem 0}
/* Mesure de ligne. Piège de l'unité ch mesuré ici : le « 0 » de Segoe UI est
 * large (72ch ≈ 634 px, soit la largeur du conteneur, règle sans effet) ;
 * 62ch ≈ 547 px donnent 75-78 caractères réels par ligne (mesurés 93-99
 * avant, cible 60-80). Les boîtes à cadre (tldr, rappel) gardent leur
 * largeur. Ramené à 60ch le 24/11/2026 : un paragraphe riche en lettres
 * étroites montait à 82 caractères (contrôle TYP-03, plafond de 80). */
.guide-body p,.guide-body ul,.guide-body ol,.step p,.notice p,.stats-head p,.section-intro,.sources li,.maj{max-width:60ch}
/* Même mesure pour la prose des autres pages (Observatoire, chiffres, outils,
 * mentions, rentrée : lignes de 117 à 136 caractères, 24/11/2026). Les
 * éléments à classe (cartes, fiches, pastilles) gardent leur largeur. */
main p:not([class]),main li:not([class]){max-width:60ch}
main p,main li{text-wrap:pretty}
.tldr ul{max-width:none}
/* Le texte des boîtes pleine largeur garde la mesure de 62ch (le contrôle
 * design relevait 89 caractères par ligne dans L'essentiel et 82 dans un
 * rappel à 1 280 px, au-delà des 80 du critère WCAG 1.4.8). */
.tldr li,.rappel p{max-width:62ch}
/* Une puce ou un numéro suit la PREMIÈRE ligne d'un lien sur plusieurs
 * lignes : un inline-block posé sur la ligne de base y mettait le marqueur
 * sur sa dernière ligne (sources, sommaire). */
li a:not(.pill):not(.btn){vertical-align:top}
/* Un inline-block se laisse couper de ses voisins, même après « ( » ou « l' » :
 * le lien collé à un signe (repéré par typoFr) redevient un lien de texte et
 * garde sa zone à toucher (78 coupures mesurées de 320 à 430 px, 24/12/2026). */
li a[data-phrase]:not(.pill):not(.btn){display:inline;vertical-align:baseline}
/* Rappels d'action (cadence du parcours, tenue par les gabarits). */
.rappel{background:var(--fond2);border-left:4px solid var(--bleu2);border-radius:12px;padding:12px 22px 12px 18px;margin:1.7rem 0;max-width:72ch}
.rappel p{margin:0}
.avert{border-left-color:#b4573c;background:#fff6f3}
/* Dans un outil, l'avertissement prend la largeur du formulaire (le plafond de
 * 72ch le faisait finir 100 px avant les champs a 768 px, vu au controle design). */
.tool .rappel{max-width:none}
/* Liens sur le fond bleu ciel de l'outil : bleu foncé (le bleu des liens n'y
 * contrastait qu'à 4,29 pour 1, sous les 4,5 du critère WCAG 1.4.3). */
.tool a:not([class]){color:var(--bleu)}
/* Téléphone : texte de lecture à 16 px. Le contrôle design mesurait 20 % des
 * mots sous 16 px (période de la grille, libellés du formulaire, cartes de
 * suite, pied de page), au-delà du plafond de 15 %. */
@media(max-width:767px){.tool .maj,.card p,.tool-form label,html .site-footer,html .consent-txt{font-size:1rem}
/* Pages de données (24/11/2026) : tableaux, notes de source, pastilles, fiches
 * d'annuaire et légendes faisaient 26 à 58 % des mots sous 16 px. */
html table.data,html .data small,html .maj,html .pill,html .dir-meta,html .dir-gest,html .dir-reserve,html .dir-tags span,html .dir-links,html .dir-compte,html .cta-label,html .cta-arrow,html .carte-delais figcaption,html .dl-aide,html .outil-quoi li,html .diag-progress,html .search-inline{font-size:1rem}}
.rappel-haut{margin:1.1rem 0 0}
.guide-body .mention-remuneration,.guide-body .rappel,.guide-body .encadre-prive{max-width:none}
.mention-remuneration{background:var(--fond2);border-left:4px solid var(--bleu2);border-radius:12px;padding:12px max(18px,calc(100% - 64ch)) 12px 18px;margin:0 0 1.4rem}
.lien-remunere{color:var(--gris);white-space:nowrap}
.encadre-prive{background:var(--surface);border:1px solid var(--bord);border-radius:12px;padding:18px 22px;margin:1.7rem 0;max-width:72ch}
.encadre-prive .ep-etiquette{margin:0 0 .5rem;font-size:.875rem;font-weight:600;color:var(--gris)}
.encadre-prive h3{margin:0 0 .6rem}
.encadre-prive ul{margin:0 0 .9rem;padding-left:1.25rem}
.encadre-prive p{margin:0 0 1rem;max-width:62ch}
.encadre-prive .ep-action{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;margin:0}
.encadre-prive .btn{text-align:center}
.encadre-prive .ep-action+.ep-action{margin-top:20px}
.encadre-prive:has(.ep-action+.ep-action) .btn{min-width:12.5rem}
.encadre-prive .ep-note{font-size:.875rem;color:var(--gris)}
.encadre-prive .ep-code{flex-basis:100%}
@media(max-width:767px){.encadre-prive{padding:16px}.encadre-prive .ep-etiquette,.encadre-prive .ep-note{font-size:1rem}.encadre-prive .btn{width:100%}}
/* Sommaire des annuaires groupés + intertitres de commune. */
.dir-sommaire{margin:1.2rem 0 0}
.dir-commune{font-size:1.06rem;margin:2.2rem 0 .2rem}
.dir-compte{color:var(--gris);font-weight:400;font-size:.9rem}
/* Retour en haut (guides) : caché tant qu'on n'a pas défilé 2 écrans. */
.haut-page{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:15;width:48px;height:48px;border-radius:50%;border:1px solid var(--bord);background:var(--encre);color:var(--fond);font-size:1.3rem;line-height:1;cursor:pointer;box-shadow:0 8px 22px -10px rgba(28,39,51,.55)}
.haut-page:hover{transform:translateY(-2px);background:var(--bleu)}
body:has(.consent:not([hidden])) .haut-page{display:none}${ASSISTANT_ACTIF ? `
.aide-lanceur{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:16;display:inline-flex;align-items:center;gap:9px;min-height:54px;padding:0 20px 0 16px;border:2px solid #fff;border-radius:27px;background:var(--cta);color:#fff;font:inherit;font-size:1rem;font-weight:700;cursor:pointer}
.aide-lanceur svg{width:26px;height:26px;flex:none}
.aide-lanceur:hover{background:#963d26}
.aide-lanceur[hidden]{display:none}
.aide-lanceur.aide-range{visibility:hidden}
.aide-lanceur[aria-busy=true]{cursor:wait}
.haut-page{bottom:calc(82px + env(safe-area-inset-bottom))}
html .site-footer{padding-bottom:calc(88px + env(safe-area-inset-bottom))}
body:has(.consent:not([hidden])) .aide-lanceur{display:none}
html.aide-ouverte .haut-page{display:none}
@media print{.aide-lanceur{display:none}}` : ''}
.faq details{border:1px solid var(--bord);border-radius:12px;padding:12px 18px;margin:.7rem 0;background:var(--surface);transition:border-color .15s}
.faq details[open]{border-color:var(--bleu2);background:linear-gradient(180deg,var(--ciel),#fff 140%)}
/* Chevron accent commun FAQ + sommaire de guide (le marker natif saute). */
.faq summary,.toc-box summary{cursor:pointer;font-weight:600;color:var(--bleu);list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px}
.faq summary::-webkit-details-marker,.toc-box summary::-webkit-details-marker{display:none}
.faq summary,.toc-box summary,.foot-acc summary{transition:color .15s}
.faq summary:hover,.toc-box summary:hover{color:var(--bleu2)}
.foot-acc summary:hover{color:#cfe3f4}
.faq summary::after,.toc-box summary::after{content:"";flex:none;width:9px;height:9px;border-right:2px solid var(--accent);border-bottom:2px solid var(--accent);transform:rotate(45deg);transition:transform .25s ease-out}
.faq details[open] summary::after,.toc-box[open] summary::after{transform:rotate(225deg)}
/* ---- Sommaire de guide + barre de lecture ---- */
.guide-toc{margin:0 0 1.4rem}
.toc-box{border:1px solid var(--bord);border-radius:12px;background:var(--surface);padding:2px 18px}
.toc-box summary{font-size:.92rem;padding:11px 0}
.toc-box ol{margin:.15rem 0 .8rem;padding-left:1.3rem;font-size:.88rem}
.toc-box li{margin:.32rem 0}
.toc-box a{color:var(--gris);text-decoration:none;display:inline-block;padding:1px 7px;margin-left:-7px;border-radius:8px;transition:background .2s,color .2s}
/* La règle des cibles de listes (padding .3rem 0) annulait le retrait de 7 px :
 * le texte de l'entrée active touchait le bord de sa pastille (MEP-16). */
.toc-box li a:not(.pill):not(.btn){padding:.3rem 7px;margin:-.3rem 0}
.toc-box a:hover{color:var(--bleu2)}
.toc-box a.on{background:var(--ciel);color:var(--bleu);font-weight:600}
.toc-box a.on:hover{color:var(--bleu2)}
/* Filet de progression de lecture (guides) : scroll-driven, Chromium.
 * Ailleurs (et sous reduced-motion) : scaleX(0), invisible, assumé. */
.lecture-bar{position:fixed;top:0;left:0;width:100%;height:3px;background:var(--accent);transform:scaleX(0);transform-origin:left;pointer-events:none;z-index:9}
@supports(animation-timeline:scroll()){.lecture-bar{animation:lecture linear both;animation-timeline:scroll(root)}}
@media(min-width:1020px){
.guide-layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:0 36px;align-items:start}
.guide-toc{position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto}
body:has(.consent:not([hidden])) .guide-toc{position:static;max-height:none}
}
/* ---- Footer ---- */
.roofline{display:block;width:100%;height:22px;margin-top:3.5rem}
.site-footer{background:linear-gradient(180deg,#1c2733,#16202a);color:#cdd6de;margin-top:0;padding:2.4rem 0 1rem;font-size:.88rem}
${WEBMCP ? `/* Champ « Trouver un guide » : la réponse s'affiche dessous, sans quitter la page. */
.adresse-mcp{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.foot-recherche{margin-bottom:2.4rem}
.foot-recherche label{display:block;color:#fff;font-weight:700;font-size:1.05rem;margin-bottom:.5rem}
.foot-ligne{display:flex;flex-wrap:wrap;gap:10px;max-width:560px}
.foot-ligne input{flex:1 1 220px;min-width:0;min-height:48px;padding:10px 14px;font:inherit;font-size:1rem;color:var(--encre);background:#fff;border:2px solid #fff;border-radius:12px}
.foot-ligne input::placeholder{color:#5b6672;opacity:1}
.foot-ligne .btn{border:2px solid #fff;background:transparent;min-height:48px;font-family:inherit;cursor:pointer;box-shadow:none}
.foot-ligne .btn:hover{background:#fff;color:#1c2733}
.foot-ligne :focus-visible{outline:3px solid #9fc1e0;outline-offset:2px}
.foot-reponse{max-width:72ch;font-size:1rem}
.foot-reponse p{margin:.8rem 0 0}
.site-footer .foot-reponse ul{margin:.9rem 0 0}
.site-footer .foot-reponse a{display:inline-block;padding:.35rem 0;text-decoration:underline;text-underline-offset:3px}
.site-footer .foot-reponse a[href^="tel:"],.site-footer .foot-reponse a[href^="sms:"]{display:inline;padding:0;color:#fff;font-weight:700}
` : ''}.footer-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:24px}
/* La longue liste des guides passe sur deux colonnes : seule, elle laissait un
 * grand vide sous les deux autres groupes (vu au contrôle design). */
.site-footer .foot-guides li{break-inside:avoid;margin:0;padding:.19rem 0}
@media(min-width:768px) and (max-width:1019px){.footer-grid:has(.foot-guides)>div{grid-column:1/-1}.footer-grid:has(.foot-guides)>div:nth-child(2){display:grid;grid-template-columns:1fr 1fr;gap:0 24px}}
/* Téléphone : groupes repliés empilés à intervalle régulier (l'écart de grille
 * s'ajoutait à la marge des accordions entre deux colonnes). */
@media(max-width:767px){.footer-grid{row-gap:0}}
@media(min-width:768px) and (max-width:1019px){.foot-guides{grid-column:1/-1}.foot-guides ul{columns:2;column-gap:24px}}
@media(min-width:1020px){.footer-grid:has(.foot-guides){grid-template-columns:1fr 1fr 2fr}.foot-guides ul{columns:2;column-gap:24px}}
.footer-brand{color:#fff;font-weight:700;font-size:1.05rem;margin-top:0}
.footer-grid>div>.footer-title:first-child{margin-top:0}
@media(max-width:767px){.footer-grid>div+div>.footer-title{padding-top:.9rem}}
.footer-title{font-size:.8125rem;font-weight:650;text-transform:uppercase;letter-spacing:.08em;color:#9fb3c8;margin-bottom:.4rem}
/* Groupes du pied de page en accordéons sous 768 px (le footer mesurait
 * 1 879 px à 375 px, 2,3 écrans de liens) : le HTML reste complet pour les
 * crawlers, seul l'attribut open est retiré par le micro-script mobile. */
.foot-acc{margin:0 0 .9rem}
.foot-acc summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;margin-bottom:0}
.foot-acc summary::-webkit-details-marker{display:none}
.foot-acc summary::after{content:"▾";font-size:.9rem;color:#9fb3c8;transition:transform .2s}
.foot-acc[open] summary::after{transform:rotate(180deg)}
.site-footer ul{list-style:none;padding:0;margin:0}.site-footer li{margin:.38rem 0}.site-footer a{color:#9fc1e0;text-decoration:none}.site-footer a:hover{text-decoration:underline;color:#cfe3f4}
.footer-legal{border-top:1px solid #33414e;margin-top:1.6rem;padding-top:1rem;color:#8a98a5;display:flex;flex-wrap:wrap;gap:.3rem 1.4rem;justify-content:space-between}
/* Liens en ligne dans une phrase : soulignés en permanence (WCAG 1.4.1, ils ne
 * contrastent qu'à 1,6:1 avec le texte autour). Marges à zéro : les deux
 * paragraphes partagent la ligne et se décaleraient de quelques pixels. */
.footer-legal a{text-decoration:underline;text-underline-offset:2px}
.footer-legal p{margin:0}
/* Liens légaux en rangée souple : l'écart entre deux lignes (.9rem) tient à
 * distance la zone élargie du bouton des cookies, qui recouvrait le lien de la
 * ligne voisine à 360 px (CMP-11) ; les liens, hors d'une phrase, prennent
 * 37 px de cible (CMP-04) sans empiéter sur la ligne voisine (1.2rem d'écart). */
.footer-legal p:first-child{display:flex;flex-wrap:wrap;align-items:baseline;gap:1.2rem 1.1rem}
.footer-legal .js-cookies{color:#9fc1e0}
.footer-legal p:first-child a{display:inline-block;padding:.45rem 0;margin:-.45rem 0}
.consent{position:fixed;left:0;right:0;bottom:0;z-index:20;background:var(--surface);border-top:2px solid var(--bord);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.6rem 1.6rem;padding:14px 16px calc(14px + env(safe-area-inset-bottom))}
.consent[hidden]{display:none}
.consent-txt{margin:0;font-size:.95rem;max-width:62ch}
.consent-actions{margin:0;display:flex;gap:.8rem;flex-wrap:wrap}
.consent-btn{background:#fff;color:var(--bleu);font:inherit;font-weight:600;font-size:.97rem;border:0;box-shadow:inset 0 0 0 2px var(--bleu2);border-radius:12px;padding:11px 22px;min-height:44px;min-width:110px;cursor:pointer}
.consent-btn:hover{background:var(--ciel)}
.js-cookies{background:none;border:0;font:inherit;color:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer;padding:8px 4px;margin:-8px -4px}
.barre-ia{display:flex;flex-wrap:wrap;align-items:center;gap:.55rem .7rem;margin:1.1rem 0 .3rem;padding:.65rem .9rem;background:var(--fond2);border:1px solid var(--bord);border-radius:12px}
.barre-ia-titre{font-size:.92rem;color:var(--gris);font-weight:600}
/* Sous 850 px la phrase prend sa ligne : sinon la dernière puce tombe seule dessous (mesuré à 768 px). */
@media(max-width:850px){.barre-ia-titre{flex-basis:100%}}
.chip-ia{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:var(--surface);color:var(--bleu);font-weight:600;font-size:.93rem;text-decoration:none;border-radius:999px;box-shadow:inset 0 0 0 2px var(--bleu2)}
.chip-ia:hover{background:var(--ciel)}
.tldr{background:var(--creme);border:1px solid var(--bord);border-left:4px solid var(--accent);border-radius:12px;padding:.9rem 1.1rem;margin:0 0 1.4rem}
.tldr-titre{margin:0 0 .35rem;font-weight:700;font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:var(--encre)}
.tldr ul{margin:0;padding-left:1.1rem}
.tldr li{margin:.25rem 0}
/* ---- Annuaires de données (Phase 2) ---- */
[id]{scroll-margin-top:16px}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.dir-list{list-style:none;padding:0;margin:1.2rem 0}
.dir-item{position:relative;border:1px solid var(--bord);border-left:5px solid var(--t,var(--bleu2));border-radius:16px;padding:14px 24px 14px 20px;margin:.8rem 0;background:var(--surface)}
/* Projecteur : halo 1,5 s sur la fiche visée en arrivant de la recherche.
 * z-index:0 sur le parent crée le stacking context qui place le ::after
 * z-index:-1 AU-DESSUS du fond du parent mais SOUS son texte. */
.dir-item:target{z-index:0}
.dir-item:target::after{content:"";position:absolute;inset:-2px;border-radius:16px;background:var(--tbg,var(--ciel));opacity:0;pointer-events:none;z-index:-1;animation:spot 1.5s ease-out .15s both}
.dir-item h3{margin:.05rem 0 .3rem;font-size:1.05rem}
.dir-voie{font-weight:500;color:var(--gris)}
.dir-addr{margin:.15rem 0;color:var(--gris)}
.dir-meta{margin:.15rem 0;font-size:.92rem}
.dir-tags{margin:.4rem 0 .1rem}
.dir-tags span{display:inline-block;background:var(--fond2);border:1px solid var(--bord);border-radius:999px;padding:2px 10px;font-size:.84rem;margin:2px 5px 2px 0;color:var(--gris)}
.dir-links{margin:.4rem 0 .1rem;font-size:.92rem}
/* ---- Tableaux de données ---- */
.table-wrap{overflow-x:auto;margin:1.2rem 0;border:1px solid var(--bord);border-radius:16px;box-shadow:0 1px 2px rgba(22,51,82,.05),0 6px 18px -12px rgba(22,51,82,.10)}
.table-wrap.deborde::before{content:"Faites glisser le tableau pour voir toutes les colonnes";display:block;position:sticky;left:0;font-size:.8rem;color:var(--gris);padding:6px 12px;border-bottom:1px solid var(--bord)}
table.data{border-collapse:collapse;width:100%;font-size:.92rem;background:var(--surface)}
.data th{background:linear-gradient(#edf4fa,#dfecf7);border-bottom:2px solid #c9dcec;color:var(--bleu);text-align:left;padding:9px 10px;white-space:normal;vertical-align:bottom;line-height:1.2;font-size:.8125rem;text-transform:uppercase;letter-spacing:.05em}
.data td{border-top:1px solid var(--bord);padding:7px 10px}
.data tbody tr:nth-child(even) td{background:#f8fbfd}
.data tbody tr:hover td{background:var(--fond2)}
.data td.num,.data th.num{text-align:right;font-variant-numeric:tabular-nums}
.data td.bar{background-image:linear-gradient(90deg,var(--tbg,var(--ciel)) var(--pct,0%),transparent 0);background-origin:content-box;background-repeat:no-repeat}
/* Petite tablette, téléphone couché : en-têtes en minuscules, assez étroits
 * pour que six colonnes tiennent encore. */
@media(min-width:640px) and (max-width:767px){.data th{text-transform:none;letter-spacing:0}}
@media(min-width:640px){table[data-classement] td:nth-child(2){white-space:nowrap}table[data-classement] th.rank{padding-bottom:14px}}
/* Téléphone : fiches (enFiches) et classement sur deux lignes. Les cellules se
 * touchent et portent seules les marges, sinon le fond alterné se troue. */
@media(max-width:639px){
table[data-fiches],table[data-fiches] tbody,table[data-fiches] tr,table[data-fiches] td{display:block}
table[data-fiches] thead{display:none}
table[data-fiches] tr{border-top:1px solid var(--bord)}
table[data-fiches] tr:first-child{border-top:0}
table[data-fiches] td,table[data-fiches] td:first-child{border-top:0;min-width:0;padding:3px 14px}
table[data-fiches] td:first-child{padding-top:12px;font-weight:650}
table[data-fiches] td:last-child{padding-bottom:12px}
table[data-fiches] td[data-colonne]::before{content:attr(data-colonne);color:var(--gris);font-weight:400;text-align:left}
table[data-fiches=lignes] td[data-colonne]{display:flex;justify-content:space-between;align-items:baseline;gap:14px;text-align:right;white-space:nowrap}
table[data-fiches=lignes] td[data-colonne]::before{white-space:normal}
table[data-fiches=blocs] td[data-colonne]::before{display:block}
table[data-fiches=blocs] td[data-colonne]{padding-top:5px;padding-bottom:5px}
table[data-fiches=blocs] td:last-child{padding-bottom:12px}
/* Délais hors Île-de-France : nom et délai sur la première ligne, le reste en trois colonnes légendées. */
table[data-delais],table[data-delais] tbody{display:block}
table[data-delais] thead{display:none}
table[data-delais] tr:not([hidden]){display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--bord);padding:12px 14px}
table[data-delais] tbody tr:nth-child(even){background:#f8fbfd}
table[data-delais] tbody tr td,table[data-delais] tbody tr td.num,table[data-delais] tbody tr:nth-child(even) td,table[data-delais] tbody tr:hover td{border:0;padding:0;text-align:left;background:none}
table[data-delais] tbody tr td:first-child{grid-column:1/3;font-weight:650;padding-right:10px}
table[data-delais] tbody tr td.num:nth-child(2),table[data-delais] tbody tr:nth-child(even) td.num:nth-child(2){text-align:right;font-weight:650;white-space:nowrap}
table[data-delais] tbody tr td:nth-child(n+3){margin-top:8px;padding-right:8px}
table[data-delais] td:nth-child(n+3)::before{content:attr(data-colonne);display:block;font-size:.8125rem;line-height:1.25;color:var(--gris)}
table[data-delais] td[data-vide]:nth-child(n+3){display:none}
table[data-classement],table[data-classement] thead,table[data-classement] tbody{display:block}
table[data-classement] tr{display:grid;grid-template-columns:2.6rem minmax(4.5rem,.8fr) minmax(0,1.15fr) minmax(0,1.15fr);border-top:1px solid var(--bord)}
table[data-classement] thead tr{border-top:0}
table[data-classement] td{border-top:0;padding:0 8px 10px}
table[data-classement] .rank{grid-row:1/3}
table.data[data-classement] thead th.rank{height:auto}
table[data-classement] td.rank{padding:10px 0 0;color:var(--gris);text-align:center}
table[data-classement] td:nth-child(2){grid-column:2/-1;padding:10px 8px 2px;font-weight:650}
table[data-classement] td:nth-child(3){grid-column:2/3;font-weight:650;text-align:left;padding-right:0;white-space:nowrap}
table[data-classement] th{display:flex;align-items:center;text-transform:none;letter-spacing:0;border-bottom:0;background:var(--fond2)}
table[data-classement] th.rank{justify-content:center;align-items:flex-start;padding-top:14px;padding-left:0;padding-right:0}
table[data-classement] th:nth-child(2){grid-column:2/-1}
table[data-classement] th:nth-child(3){grid-column:2/3}
table[data-classement] .th-sort{padding:6px 8px;gap:.25em}
table[data-classement] th:nth-child(n+4) .th-sort{padding-left:0}
table[data-classement] th:nth-child(3) .th-sort{justify-content:flex-start;text-align:left;padding-right:5px}
}
@media(max-width:339px){table[data-classement] .th-ind{display:none}}
/* Jauges animées : --pct enregistrée pour être interpolable ; la classe
 * jauge-anim (posée par JS, donc jamais en no-JS ni reduced-motion) met les
 * barres à zéro et in-view les libère. Le !important est nécessaire pour
 * primer sur le style inline --pct posé par le build. Sans @property
 * (vieux navigateurs) : remplissage instantané, aucun bris. */
@property --pct{syntax:'<percentage>';initial-value:0%;inherits:false}
.jauge-anim tbody tr.in-view td.bar{transition:--pct .8s cubic-bezier(.25,.7,.3,1)}
.jauge-anim tbody tr:not(.in-view) td.bar{--pct:0%!important}
.jauge-anim tbody tr:not(.in-view) .badge{opacity:0}
.jauge-anim tbody tr.in-view .badge{animation:badgepop .45s .5s cubic-bezier(.34,1.56,.64,1) backwards}
.badge{display:inline-block;border-radius:8px;padding:1px 8px;font-size:.8125rem;font-weight:650;white-space:nowrap}
.badge-def{background:#fdecdd;color:#a8492f}
.badge-car{background:#b04a30;color:#fff}
/* ---- Outil encadrement ---- */
.tool{background:var(--ciel);border:1px solid var(--bord);border-radius:16px;padding:10px 24px 18px;margin:0 0 2rem}
.tool-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:1rem 0}
@media(min-width:600px){#simulateur .tool-form{grid-template-columns:1fr 1fr}}
.tool-form label{font-size:.82rem;font-weight:650;color:var(--bleu);display:block;margin-bottom:3px}
/* Les libellés font 1, 2 ou 3 lignes selon les champs : sans cela les champs
 * descendent en escalier. Repli universel : la cellule est étirée par la
 * grille et le champ poussé en bas, ce qui aligne les champs d'une rangée. */
.tool-form>div{display:flex;flex-direction:column}
.tool-form>div>select,.tool-form>div>input{margin-top:auto}
/* Mieux quand le navigateur le permet : chaque cellule partage les rangées de
 * la grille parente (libellé, champ, aide), donc les trois s'alignent même
 * quand un seul champ porte un texte d'aide sous lui. */
@supports (grid-template-rows:subgrid){
  .tool-form>div{display:grid;grid-template-rows:subgrid;grid-row:span 3;align-content:start}
  .tool-form>div>select,.tool-form>div>input{margin-top:0;align-self:start}
}
.tool-form select,.tool-form input{width:100%;min-height:44px;padding:8px 10px;border:1px solid var(--bord);border-radius:8px;font:inherit;background:#fff}
.tool-result{background:#fff;border:1px solid var(--bord);border-left:5px solid var(--accent);border-radius:12px;padding:12px 18px;margin:.8rem 0}
/* Skeleton du widget (affiché après 180 ms de latence réelle seulement) ;
 * min-height : le passage skeleton -> verdict ne doit pas décaler la page. */
#enc-result:not([hidden]){min-height:74px}
.sk{height:18px;border-radius:8px;background:var(--ciel);margin:8px 0;position:relative;overflow:hidden}
.sk-2{width:70%;height:12px}
.sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.65),transparent);animation:reflet 1.2s linear infinite}
/* Verdict « tampon » : ne rejoue qu'au CHANGEMENT de verdict (classe stamp
 * posée par le JS), pas à chaque frappe, sinon clignotement pendant la saisie.
 * Jamais de count-up sur un plafond légal : le chiffre s'affiche entier. */
.enc-ok,.enc-ko{font-weight:650;padding:8px 14px;border-radius:12px;transform-origin:left center}
.enc-ok.stamp,.enc-ko.stamp{animation:tampon .38s cubic-bezier(.2,.8,.3,1.1) both}
.enc-ok{color:#2e7050;background:#e9f4ef}.enc-ko{color:#b3261e;background:#fdecdd}
/* ---- Recherche ---- */
.search-input{width:100%;min-height:44px;font-size:1.02rem;padding:11px 16px;border:2px solid var(--bleu2);border-radius:12px;font-family:inherit}
.search-inline{max-width:340px;display:inline-block;padding:8px 12px;font-size:.95rem;border-width:1px;border-color:var(--bord)}
.result-count{color:var(--gris);font-size:.88rem}
.result-list{list-style:none;padding:0}
.result-list li{display:flex;gap:12px;align-items:flex-start;border:1px solid var(--bord);border-radius:12px;padding:10px 16px;margin:.55rem 0;background:var(--surface)}
.result-list small{color:var(--gris)}
.badge-cat{flex:none;background:var(--ciel);color:var(--bleu);border-radius:8px;padding:2px 8px;font-size:.8125rem;font-weight:650;margin-top:2px;white-space:nowrap}
/* ---- Animations (CSS pur, désactivées si reduced-motion) ---- */
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes fadein{from{opacity:0}to{opacity:1}}
@keyframes drift{from{transform:translateX(-6px)}to{transform:translateX(10px)}}
@keyframes nav-actif{from{transform:scaleX(0)}}
@keyframes tampon{from{opacity:0;transform:scale(.94)}70%{transform:scale(1.015)}to{opacity:1;transform:none}}
@keyframes lecture{0%{transform:scaleX(0);opacity:0}4%{opacity:1}100%{transform:scaleX(1);opacity:1}}
@keyframes allumer{to{opacity:.95}}
@keyframes respire{to{transform:scale(1.03)}}
@keyframes halo{to{transform:scale(1.18);opacity:.1}}
@keyframes drawx{from{transform:scaleX(0)}}
@keyframes trace{from{transform:scaleY(0)}}
/* ignite : transform seul. Interpoler le fond clair vers le bleu croisait la
 * couleur du chiffre (contraste 1:1 à mi-course, état gelable au scroll). */
@keyframes ignite{from{transform:scale(.85)}}
@keyframes badgepop{from{opacity:0;transform:scale(.55)}60%{transform:scale(1.12)}}
@keyframes spot{20%{opacity:.55}}
@keyframes reflet{to{transform:translateX(100%)}}
@keyframes par-ciel{to{transform:translateY(-6px)}}
@keyframes par-fac{to{transform:translateY(-16px)}}
.hero-text h1{animation:rise .55s .05s cubic-bezier(.2,.7,.3,1) both}
.hero-text .lead{animation:rise .55s .15s cubic-bezier(.2,.7,.3,1) both}
.hero-actions{animation:rise .55s .25s cubic-bezier(.2,.7,.3,1) both}
.hero-illo{animation:rise .6s .2s cubic-bezier(.2,.7,.3,1) both}
.illo-skyline g[fill="#fff"]{animation:drift 16s ease-in-out infinite alternate}
.page-head-icon{animation:rise .45s cubic-bezier(.2,.7,.3,1) both}
.page-head>div{animation:rise .5s .08s cubic-bezier(.2,.7,.3,1) both}
.page-illu{animation:fadein .6s .15s ease-out both}
.card-icon{transition:transform .2s}
.card:hover .card-icon{transform:scale(1.07) rotate(-3deg)}
.faq details[open] p{animation:rise .3s ease-out both}
/* Cascade des résultats : premier rendu seulement (classe anim posée par le
 * JS de recherche), plafonnée à 8 items via la variable --i posée inline. */
.result-list.anim li{animation:rise .22s ease-out both;animation-delay:calc(var(--i,0)*25ms)}
/* La région d'annonce existe avant le résultat : vide, elle ne dessine rien (jamais display:none, l'annonce serait perdue). */
.tool-result:empty{padding:0;border:0;margin:0;background:none}
.tool-result{animation:rise .35s ease-out both}
/* Révélation au défilement (Chromium ; statique ailleurs). Opacité seule sur
 * .card : un transform en fill bloquerait le translateY du survol. */
@supports(animation-timeline:view()){
/* La grille de l'accueil est EXCLUE : son escalier a ses propres délais,
 * que le shorthand animation de cette règle réinitialiserait. */
.grid:not(.grid-accueil) .card{animation:fadein both;animation-timeline:view();animation-range:entry 0% entry 35%}
.steps .step,.dir-item{animation:rise both;animation-timeline:view();animation-range:entry 0% entry 32%}
/* « Dans le bon ordre » : la ligne se trace et chaque pastille s'allume au
 * fil du scroll. Fallback (autres moteurs, reduced-motion) : état plein. */
.step:not(:last-child)::after{transform-origin:top;animation:trace both;animation-timeline:view();animation-range:entry 10% entry 75%}
.step::before{animation:ignite both;animation-timeline:view();animation-range:entry 15% entry 45%}
}
@supports(animation-timeline:scroll()){
/* Parallaxe de la skyline sur les 600 premiers px de scroll : le proche
 * (façades) bouge plus que le lointain (ciel), 16 px et 6 px, plafonds durs
 * (risque vestibulaire). La tour Eiffel vit avec les façades : ligne de sol. */
.plan-ciel{animation:par-ciel linear both;animation-timeline:scroll(root);animation-range:0px 600px}
.plan-facades{animation:par-fac linear both;animation-timeline:scroll(root);animation-range:0px 600px}
}
/* ---- Global a11y ---- */
:focus-visible{outline:3px solid var(--bleu2);outline-offset:2px}
@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
::selection{background:var(--ciel)}
/* Kill switch : le sélecteur * seul ne matche PAS les pseudo-éléments
 * (chevron FAQ, barre du menu, liserets) : ils continueraient d'animer.
 * La barre de lecture reste à scaleX(0) : invisible sous reduced-motion, assumé. */
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}.card:hover,.btn:hover,.btn:active,.card:hover .card-icon,.card:hover .cta-arrow,.card:focus-visible .cta-arrow,a:hover>.cta-arrow,a:focus-visible>.cta-arrow,.brand:hover .brand-mark,.card-parcours:hover::before,.card-parcours:focus-visible::before{transform:none}
/* Les états finaux portés par une animation doivent être servis en statique. */
.w-lit{opacity:.95}}
/* ---- Responsive ---- */
@media(max-width:760px){
.hero{grid-template-columns:1fr;padding:24px 22px 20px;gap:8px}
.hero-illo{margin-top:.6rem}
.page-head{flex-direction:column;gap:12px;padding:20px 25px 20px 20px}
.page-illu{width:calc(100% + 45px);max-width:none;margin:0 -25px -20px -20px;border-radius:0 0 15px 15px;max-height:240px}
.step{padding-left:58px}
.step:not(:last-child)::after{display:none}
}
/* ---- Mode sombre (prefers-color-scheme, sans bascule manuelle) ---- */
/* La palette bascule par variables : contrastes AA vérifiés par script sur
 * 19 paires avant écriture (aucune sous 4,5:1, titres ≥ 3:1). Le chrome déjà
 * sombre (header, footer, roofline) ne bouge pas. Les pastilles à fond clair
 * (badges, verdicts encadrement) restent claires : lisibles telles quelles.
 * Les thèmes pastel inline (--tbg/--ttx) sont neutralisés uniquement là où
 * ils porteraient du texte sombre sur fond sombre (kicker, CTA de cartes) ;
 * la skyline du héros garde ses couleurs : fenêtres blanches sur fond
 * nocturne, lecture « ville le soir » assumée. */
@media(prefers-color-scheme:dark){
:root{--bleu:#93c1e8;--bleu2:#82b5e6;--accent2:#f0967c;--encre:#e7edf3;--gris:#a9b6c2;--fond:#131b23;--surface:#1c2632;--fond2:#232f3c;--ciel:#243447;--creme:#2a2620;--bord:#354453;color-scheme:dark}
.hero{background:radial-gradient(420px 260px at 84% 22%,rgba(224,122,95,.10),transparent 70%),linear-gradient(160deg,#182534,#131b23 60%);border-color:var(--bord)}
.page-head{background:linear-gradient(135deg,var(--fond2),var(--surface) 85%)}
html .diag-opt{background:var(--surface);border-color:var(--bord)}html .diag-carte{background:var(--surface)}
.page-head-icon{background:var(--surface)}
.kicker,.card-cta,.outil-accroche{color:var(--bleu2)}
.pill:hover{background:var(--fond2)}
.stats-bloc{background:linear-gradient(160deg,#182534,#131b23 120%);border-color:var(--bord)}
.stat{background:var(--surface)}
.avert{background:#2d2220;border-left-color:var(--accent2)}
.stat-l,.outil-quoi,.pl-aide,.pl-note{color:var(--gris)}
.data th{background:linear-gradient(var(--fond2),var(--surface));border-bottom-color:var(--bord)}
.data tbody tr:nth-child(even) td{background:#19232e}
table[data-delais] tbody tr:nth-child(even){background:#19232e}
.data tbody tr:hover td{background:var(--ciel)}
.tool-form select,.tool-form input{background:var(--surface);color:var(--encre)}
.tool-result{background:var(--surface)}
.consent-btn{background:var(--surface)}
.sk::after{background:linear-gradient(90deg,transparent,rgba(255,255,255,.10),transparent)}
.faq details[open]{background:linear-gradient(180deg,var(--ciel),var(--surface) 140%)}
.notice{border-color:var(--bord)}
.pl-ok strong,.pl-sous{color:#7fd0a8}
.pl-ko strong{color:#ff9d94}
.pl-sur{color:#8a94a0}
.page-illu{opacity:.88}
}`; }

/* --------------------------- Écriture ------------------------------- */

/* OneDrive ou l'antivirus peuvent tenir un verrou sur le dossier dist/ lui-même
 * (EPERM Windows) : on retente, puis on se rabat sur un vidage du contenu. */
try {
  fs.rmSync(DIST, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
} catch {
  for (const f of fs.readdirSync(DIST)) {
    fs.rmSync(path.join(DIST, f), { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}
fs.mkdirSync(DIST, { recursive: true });

/* Carte des délais : écrite après le vidage de dist/ (une écriture avant le
 * vidage serait supprimée en silence, mode de panne payé le 12/08/2026). Si
 * les pages la référencent, son absence doit faire échouer le build. */
if (CARTE_DELAIS) {
  fs.writeFileSync(path.join(DIST, CARTE_DELAIS_FICHIER), CARTE_DELAIS.svg);
}
if (PAGES_FRANCE) for (const [nom, contenu] of Object.entries(PAGES_FRANCE.fichiers)) fs.writeFileSync(path.join(DIST, nom), contenu);

/* Les commentaires du source documentent le POURQUOI du code : ils n'ont rien à
 * faire dans la sortie servie (même règle que le raisonnement du crédit MKZ).
 * Le CSS et le JS étant inline, 56 blocs partaient dans CHAQUE page : 6,9 Ko par
 * page, environ 500 Ko sur le site, et la stratégie exposée dans le source
 * public. On les retire à l'écriture, ils restent intacts dans build.js.
 * Seuls les blocs qui COMMENCENT une ligne sont retirés : une ouverture de
 * commentaire au milieu d'une ligne de code peut vivre dans une chaîne, on n'y
 * touche pas. Les blocs à attribut (JSON-LD) ne sont pas visés.
 * Même règle pour les commentaires HTML <!-- --> des gabarits (06/08/2026) :
 * la passe du 26/07 ne couvrait que style/script et deux « pourquoi »
 * partaient encore dans le source public de deux guides. Un <!-- en milieu
 * de ligne (chaîne JS, exemple dans du texte) n'est pas touché ; le site
 * n'émet aucun commentaire conditionnel. */
/* Tableau lisible sur téléphone sans le faire glisser (28/12/2026) : sous 640 px,
 * chaque ligne devient une fiche, la première cellule en titre, chaque autre
 * valeur précédée du nom de sa colonne (attribut lu par le CSS). Mode
 * « lignes » : nom à gauche et valeur à droite, pour des valeurs courtes. Mode
 * « blocs » : nom au-dessus, pour du texte. Mesuré à 360 px avant : 23 tableaux
 * sur 26 cachaient de 36 à 544 px, montants et délais compris. */
function enFiches(table, mode) {
  const noms = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(m => typoFr(m[1].replace(/<[^>]+>/g, '').trim()));
  const corps = table.indexOf('<tbody>');
  if (corps < 0 || !noms.length) throw new Error('enFiches : tableau sans en-tête ou sans corps.');
  return table.slice(0, corps).replace(/<table class="([^"]*)"/, (_, c) => `<table class="${c}" data-fiches="${mode}"`)
    + table.slice(corps).replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (tr) => {
      let i = -1;
      return tr.replace(/<td\b/g, (td) => {
        i++;
        if (i >= noms.length) throw new Error('enFiches : cellule sans colonne.');
        return i ? `${td} data-colonne="${noms[i]}"` : td;
      });
    });
}
/* Un tableau de guide reste un tableau s'il tient à 320 px : deux colonnes, ou
 * des cellules toutes courtes. La règle vaut pour les guides à venir. */
function tableauGuide(html, rows) {
  const net = (c) => c.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const court = (cellules) => cellules.every(c => net(c).length <= 20);
  html = html.replace(/(<td\b[^>]*>)\+ (?=\d)/g, '$1+&nbsp;');
  // Première colonne réduite à un code (« P1 ») : elle rend sa largeur au texte voisin sur téléphone.
  if (rows[0].length === 2 && rows.every(r => net(r[0]).length <= 4)) html = html.replace('<table ', '<table data-code ');
  if (rows[0].length < 3 || rows.every(court)) return html;
  return enFiches(html, rows.every(r => court(r.slice(1))) ? 'lignes' : 'blocs');
}
/* Typographie française du texte servi (16/11/2026, contrôle design TYP-07) :
 * insécable avant « ? ! ; : », à l'intérieur des guillemets, entre un nombre
 * et « % » ou « € », dans les milliers ; apostrophe typographique entre deux
 * lettres. Appliquée aux seuls NŒUDS DE TEXTE du HTML écrit, jamais aux
 * attributs (URL, meta), ni à script, style, title, textarea, pre, code, svg :
 * les données (guides.json, llms-full.txt, JSON-LD, index de recherche)
 * gardent leur forme, donc ni empreinte de guide ni titre de page ne bougent.
 * Règle MKZ du 28/10/2026 : la ponctuation haute ne prend l'insécable que si
 * elle est suivie d'une espace ou de la fin, ce qui épargne URL et heures. */
function typoFr(html) {
  const NB = '&nbsp;';
  const APOS = String.fromCharCode(0x2019);
  // Trait d'union insécable dans « existe-t-il » : la question ne se coupe plus
  // en « existe- » et « t-il » (vu à la lecture des captures à 360 px).
  const TI = String.fromCharCode(0x2011);
  // Apostrophe de Windows-1252 (code 0x92) restée dans des noms FINESS : elle
  // s'affichait en carré (« Résidence D[carré]Antony »).
  const C1_APOS = new RegExp(String.fromCharCode(0x92), 'g');
  // Même famille, code 0x96 (tiret de Windows-1252) : « FJT [carré] Esperem ».
  const C1_TIRET = new RegExp(String.fromCharCode(0x96), 'g');
  // Un nombre reste collé à son unité ou à son mois, un intervalle à ses bornes,
  // un pronom à son verbe, un point médian au mot qui le précède (lecture des
  // captures du 24/11/2026 : « 36 / mois », « 16- / 25 ans », « est- / il »).
  const UNITES = /(\d) (?=(?:mois|jours?|ans|semaines|heures|minutes|points|questions|guides|communes|logements|places|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|à )(?!\p{L}))/gu;
  // Un jour ne quitte pas son mois : « 1er » (la règle ci-dessus attend un chiffre
  // juste avant l'espace) et les dates des pages anglaises (24/12/2026).
  const JOUR_MOIS = /(?<![\p{L}\d])(1er|\d{1,2}) (?=(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|January|February|March|April|May|June|July|August|September|October|November|December)(?!\p{L}))/gu;
  const texte = (t) => !/\S/.test(t) ? t : t
    .replace(JOUR_MOIS, '$1' + NB)
    .replace(/(\p{L})'(?=\p{L}|$)/gu, '$1' + APOS)
    .replace(/(^|\S) ([?!;:])(?=\s|$)/g, '$1' + NB + '$2')
    .replace(/« /g, '«' + NB).replace(/ »/g, NB + '»')
    .replace(/(\d) (?=%|€|\d{3}(?!\d))/g, '$1' + NB)
    .replace(/(\p{L})-t-(?=(il|elle|on)s?(?!\p{L}))/gu, '$1' + TI + 't' + TI)
    .replace(/(\p{L})-(?=(?:il|elle|on|ils|elles|je|tu|nous|vous)(?!\p{L}))/gu, '$1' + TI)
    .replace(/(^|[^\d-])(\d{1,3})-(\d{1,3})(?![\d-])/g, '$1$2' + TI + '$3')
    .replace(UNITES, '$1' + NB)
    .replace(/n° (?=\d)/g, 'n°' + NB)
    .replace(/ ·/g, NB + '·')
    .replace(C1_TIRET, '-')
    .replace(/(^|\s)([àÀ]) (?=\S)/g, '$1$2' + NB)
    .replace(/Île-de-France|Seine-et-Marne|Hauts-de-Seine|Seine-Saint-Denis|Val-de-Marne|Val-d.Oise/g, (n) => n.split('-').join(TI))
    .replace(C1_APOS, APOS);
  const PROTEGE = /^(script|style|title|textarea|pre|code|svg)$/;
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)[^>]*>/g;
  // Dans une balise protégée, on saute directement à sa balise fermante : un
  // « i<j.communes » de script ressemble à une balise et avalait le </script>
  // (pied de page de l'Observatoire resté sans typographie, vu à la lecture).
  let out = '', dernier = 0, listes = 0, m;
  while ((m = re.exec(html))) {
    const nom = m[2] && m[2].toLowerCase();
    if (nom === 'li') listes += m[1] ? -1 : 1;
    // Lien de liste collé au signe qui le précède ou qui le suit : marqué pour
    // la règle CSS a[data-phrase], qui l'empêche d'en être séparé.
    const colle = nom === 'a' && !m[1] && listes > 0 && (/[^\s>]/.test(html[m.index - 1])
      || /^(?:&nbsp;|[^\s<]| [?!;:·])/.test(html.slice(html.indexOf('</a>', re.lastIndex) + 4, re.lastIndex + 4000)));
    out += texte(html.slice(dernier, m.index)) + (colle ? m[0].replace(/>$/, ' data-phrase>') : m[0]);
    dernier = re.lastIndex;
    if (nom && !m[1] && PROTEGE.test(nom) && !m[0].endsWith('/>')) {
      const fin = html.toLowerCase().indexOf('</' + nom, dernier);
      const borne = fin < 0 ? html.length : fin;
      out += html.slice(dernier, borne);
      dernier = borne;
      re.lastIndex = borne;
    }
  }
  return out + texte(html.slice(dernier));
}
/* Liste de guide : des puces toutes numérotées « 1. », « 2. »… dans les
 * données deviennent une liste ordonnée sans le numéro écrit (la page
 * montrait une puce ET un numéro, vu au contrôle design du 16/11/2026). */
function listeHtml(bullets, rendre) {
  const ordonnee = bullets.length > 1 && bullets.every((b, i) => b.startsWith((i + 1) + '. '));
  return ordonnee
    ? `<ol>${bullets.map((b, i) => `<li>${rendre(b.slice(String(i + 1).length + 2))}</li>`).join('')}</ol>`
    : `<ul>${bullets.map(b => `<li>${rendre(b)}</li>`).join('')}</ul>`;
}
const RE_COMMENTAIRE = /^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\r?\n?/gm;
const RE_COMMENTAIRE_HTML = /^[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n?/gm;
const sansCommentaires = (html) => html
  .replace(/<(style|script)>([\s\S]*?)<\/\1>/g,
    (_, balise, corps) => `<${balise}>${corps.replace(RE_COMMENTAIRE, '')}</${balise}>`)
  .replace(RE_COMMENTAIRE_HTML, '');

for (const { urlPath, html } of pages) {
  const dir = path.join(DIST, ...urlPath.split('/').filter(Boolean));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), typoFr(sansCommentaires(html)));
}

/* Données consommées côté client (outil encadrement, recherche) */
if (ENCADREMENT) {
  const grille = {};
  for (const r of ENCADREMENT.records) {
    grille[`${r.quartierId}|${r.pieces}|${EPOQUES.indexOf(r.epoque)}|${r.meuble ? 1 : 0}`] = [r.ref, r.refMajore, r.refMinore];
  }
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DIST, 'data', 'encadrement-loyers-paris.json'), JSON.stringify({
    millesime: ENCADREMENT._meta.millesime,
    attribution: ENCADREMENT._meta.attribution,
    avertissement: encadrementAvertissement(),
    arreteEnVigueur: { nom: ENCADREMENT_VIGUEUR.arrete, debut: ENCADREMENT_VIGUEUR.debut, fin: ENCADREMENT_VIGUEUR.fin, url: ENCADREMENT_VIGUEUR.arreteUrl },
    grille,
  }));
}
if (TENSION && TENSION._meta.region) {
  /* Lookup « votre commune » de l'Observatoire : mêmes enregistrements que
   * le socle ingéré (y compris la ligne Paris 75056 aux valeurs
   * départementales et les 20 arrondissements), champs réduits au besoin
   * du widget. Le seuil embarqué est CELUI du classement : le client
   * applique la même règle que la page, jamais une règle à lui. */
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DIST, 'data', 'delais-communes.json'), JSON.stringify({
    mil: TENSION._meta.millesime,
    seuil: SEUIL_CLASSEMENT,
    reg: { m: TENSION._meta.region.delaiMois, t: TENSION._meta.region.tension },
    deps: DEP_SLUGS_IDF,
    communes: TENSION.records.map((r) => ({
      c: r.code, n: r.nom, d: r.dep, m: r.delaiMois, t: r.tension, a: r.attributions,
    })),
  }));
}
/* Délais hors Île-de-France, lus par la fenêtre d'aide et les outils pour agents. */
if (PAGES_FRANCE) fs.writeFileSync(path.join(DIST, 'data', 'delais-departements.json'), JSON.stringify(PAGES_FRANCE.donnees));
/* Communes de métropole pour les plafonds de ressources, chargées seulement à
 * la frappe : la zone du logement intermédiaire est celle du ministère, la
 * zone du logement social se déduit du département et de la liste des communes
 * limitrophes de Paris. Les communes franciliennes sont comparées au jeu déjà
 * publié : deux sources qui se contrediraient arrêtent le build. */
if (PLAFONDS && METROPOLE) {
  const Z = METROPOLE._meta.zones;
  const deps = {};
  for (const [d, liste] of Object.entries(METROPOLE.communes)) {
    if (liste.some((c) => c[0].includes('|') || !Z[c[1]])) throw new Error(`Communes de métropole : nom ou zone illisible dans le ${d}`);
    deps[d] = Z.map((_, i) => liste.filter((c) => c[1] === i).map((c) => c[0]).join('|'));
  }
  const nomDe = new Map(LS_COMMUNES.records.map((r) => [r.code, `${r.nom} (${r.dep})`]));
  const lim = Object.keys(PLAFONDS.hlm.communesLimitrophes).map((c) => nomDe.get(c) || `${PLAFONDS.hlm.communesLimitrophes[c]} (${c.slice(0, 2)})`);
  const connues = new Map(Object.entries(METROPOLE.communes).flatMap(([d, l]) => l.map((c) => [`${c[0]} (${d})`, Z[c[1]]])));
  for (const l of lim) if (!connues.has(l)) throw new Error(`Communes de métropole : « ${l} », limitrophe de Paris, est absente`);
  for (const r of LS_COMMUNES.records) {
    if (r.arrondissement || !connues.has(`${r.nom} (${r.dep})`)) continue;
    if (connues.get(`${r.nom} (${r.dep})`) !== (r.zone || '')) throw new Error(`${r.nom} (${r.dep}) : zone ${r.zone} dans un jeu, ${connues.get(`${r.nom} (${r.dep})`)} dans l'autre`);
  }
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DIST, 'data', 'communes-plafonds.json'), JSON.stringify({ zonageDu: METROPOLE._meta.zonageDu, zones: Z, idf: Object.keys(DEP_SLUGS_IDF), lim, deps }));
}
/* ---------------- Fiche commune du lookup de l'Observatoire (10/09/2026) ----
 * Le verdict « Combien de temps dans votre commune ? » s'étend en fiche :
 * parc RPLS et SRU de la commune, résidences CROUS, FJT et autonomie les
 * plus proches (distance à vol d'oiseau depuis le centre de la commune,
 * calculé sur les contours simplifiés : suffisant pour un ordre de grandeur,
 * jamais pour une adjacence), aides qui dépendent du lieu (zone des
 * plafonds HLM, zone LLI, FSL du département, Paris). Zéro fait nouveau :
 * chaque valeur vient d'un jeu déjà publié sur le site, avec sa date. Le
 * fichier n'est chargé qu'au premier verdict. Les liens des résidences
 * visent la carte de l'annuaire (ancre r-<id>) : la fiche ne duplique
 * aucune adresse. Le FSL est LU dans la table du guide, jamais recopié. */
if (TENSION && TENSION._meta.region && CONTOURS) {
  const centroide = (rings) => {
    let meilleur = null, aireMax = -1;
    for (const ring of rings) {
      let a = 0, cx = 0, cy = 0;
      for (let i = 0, n = ring.length; i < n; i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % n];
        const f = x1 * y2 - x2 * y1;
        a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
      }
      const aire = Math.abs(a) / 2;
      if (a !== 0 && aire > aireMax) { aireMax = aire; meilleur = [cx / (3 * a), cy / (3 * a)]; }
    }
    return meilleur;
  };
  const communes = {};
  for (const c of CONTOURS.records) {
    const p = centroide(c.rings);
    if (p) communes[c.code] = { lo: +p[0].toFixed(4), la: +p[1].toFixed(4) };
  }
  for (const r of LS_COMMUNES.records) {
    const o = communes[r.code] || (communes[r.code] = {});
    o.p = r.nbLogementsSociaux; o.lm = r.loyerMedian; o.v = r.txVacance;
    o.s = r.tauxSRU; o.ls = r.llsSRU; o.df = !!r.deficitaire; o.ca = !!r.carencee; o.z = r.zone;
  }
  const res = [];
  const pousser = (jeu, t, base, idOf) => {
    for (const r of jeu.records) {
      if (r.lat == null || r.lon == null || !DEP_SLUGS_IDF[r.dep]) continue;
      res.push({ t, n: r.nom, c: r.commune, cp: r.cp, d: r.dep, la: +(+r.lat).toFixed(4), lo: +(+r.lon).toFixed(4), u: `/${base}/${DEP_SLUGS[r.dep]}/#r-${idOf(r)}` });
    }
  };
  pousser(CROUS, 'crous', 'residences-crous', (r) => r.id);
  pousser(FJT, 'fjt', 'foyers-jeunes-travailleurs', (r) => r.finess);
  pousser(RES_AUTONOMIE, 'aut', 'residences-autonomie', (r) => r.finess);
  /* Arrondissements : pas de contour dans le fond de carte ; le centre
   * retenu est la moyenne des résidences qui portent le code postal. */
  for (const rec of TENSION.records) {
    if (!/^751\d\d$/.test(rec.code)) continue;
    const pts = res.filter((r) => r.cp === '750' + rec.code.slice(3));
    if (!pts.length) continue;
    const o = communes[rec.code] || (communes[rec.code] = {});
    o.lo = +(pts.reduce((s, r) => s + r.lo, 0) / pts.length).toFixed(4);
    o.la = +(pts.reduce((s, r) => s + r.la, 0) / pts.length).toFixed(4);
    o.arr = 1;
  }
  if (CARTE_DELAIS_PROJ) for (const o of Object.values(communes)) if (o.lo != null) { o.x = CARTE_DELAIS_PROJ.xPct(o.lo); o.y = CARTE_DELAIS_PROJ.yPct(o.la); }
  const fsl = {};
  const gFsl = GUIDES.find((g) => g.slug === 'fonds-solidarite-logement');
  for (const s of (gFsl ? gFsl.sections : [])) {
    const tables = [s.table].concat(s.blocs || [], s.blocks || [], s.contenu || []).filter((b) => b && Array.isArray(b.rows));
    for (const b of tables) for (const row of b.rows) {
      const dep = (String(row[0]).match(/\((\d{2})\)/) || [])[1];
      const lien = String(row[2]).match(/^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/);
      if (dep && lien) fsl[dep] = { nom: row[1], label: lien[1], url: lien[2] };
    }
  }
  if (Object.keys(fsl).length !== 8) throw new Error(`Fiche commune : ${Object.keys(fsl).length} FSL lus dans le guide, 8 attendus`);
  const H = PLAFONDS.hlm, L = PLAFONDS.lli;
  const fiche = {
    mil: { rpls: LS_COMMUNES._meta.millesime, res: dateFrOf(CROUS._meta.collectedAt), plaf: PLAFONDS._meta.millesime, lli: PLAFONDS.lli.millesime, bar: BAREMES, rfr: PLAFONDS._meta.rfrLibelle },
    lim: Object.keys(H.communesLimitrophes),
    plaf: {
      hlm: { paris: { 1: H.plafonds.PLUS.paris['1'], 3: H.plafonds.PLUS.paris['3'] }, idf: { 1: H.plafonds.PLUS.idf['1'], 3: H.plafonds.PLUS.idf['3'] } },
      zones: Object.fromEntries(H.zones.map((z) => [z.id, z.label])),
      lli: Object.fromEntries(Object.keys(L.plafonds).map((z) => [z, L.plafonds[z]['personne-seule']])),
      lliZones: Object.fromEntries(L.zones.map((z) => [z.id, z.label])),
    },
    fsl, deps: DEP_SLUGS_IDF, depPrep: DEP_PREP_IDF, communes, res,
  };
  fs.writeFileSync(path.join(DIST, 'data', 'fiche-communes.json'), JSON.stringify(fiche));
}
fs.writeFileSync(path.join(DIST, 'search-index.json'), JSON.stringify(SEARCH_INDEX));

fs.writeFileSync(path.join(DIST, '404.html'), typoFr(sansCommentaires(HTML_404)));

/* ---------------- GEO : llms.txt et llms-full.txt -------------------- */
/* llms.txt (llmstxt.org) : index du site pour les moteurs IA : qui nous
 * sommes, ce qui fait foi, et où aller chercher quoi. llms-full.txt : le
 * contenu intégral en texte brut, citable, avec sources et dates. */
const B = SITE.baseUrl;
const llms = [];
llms.push(`# ${SITE.name}`);
llms.push('');
llms.push(`> ${SITE.tagline}. ${SITE.description}`);
llms.push('');
llms.push(`Service d'orientation indépendant et gratuit (éditeur : MKZ SAS) : pas d'annonces, des parcours par profil de vie et des liens vers les guichets officiels où candidater. Périmètre : France métropolitaine pour le diagnostic, le simulateur de plafonds et les guides, sauf trois guides locaux (encadrement des loyers à Paris, aides de la Ville de Paris, Solibail en Île-de-France) ; les délais d'attente couvrent toute la métropole par département, et chaque commune d'Île-de-France et de huit départements (Rhône, Haute-Garonne, Gironde, Hérault, Nord, Bouches-du-Rhône, Loire-Atlantique, Ille-et-Vilaine) ; les foyers de jeunes travailleurs, l'Île-de-France et ces huit départements ; les résidences CROUS, les résidences autonomie et les chiffres du parc social, l'Île-de-France seule ; le vérificateur de loyer, Paris. Nos annuaires et chiffres sont construits sur les données publiques (Licence Ouverte Etalab ; encadrement des loyers : arrêté préfectoral). Citez la source et la date en cas de réutilisation. Contenu mis à jour le ${DATE_FR}.`);
llms.push('');
llms.push('## Parcours par profil');
for (const p of PARCOURS) llms.push(`- [${p.h1}](${B}/${p.slug}/): ${p.metaDescription}`);
llms.push('');
llms.push('## Guides pratiques');
for (const g of GUIDES) llms.push(`- [${g.h1}](${B}/guides/${g.slug}/): ${g.metaDescription}`);
llms.push('');
llms.push('## In English');
llms.push(`- [${EN.home.h1}](${B}/en/): ${EN.home.metaDescription}`);
for (const g of EN.guides) llms.push(`- [${g.h1}](${B}/en/guides/${g.slug}/): ${g.metaDescription}`);
llms.push('');
llms.push('## Annuaires et chiffres (données publiques)');
if (CROUS) llms.push(`- [Résidences CROUS d'Île-de-France](${B}/residences-crous/): les ${CROUS.records.length} résidences universitaires publiques, adresses et contacts par département (source : CNOUS).`);
if (FJT) llms.push(`- [Foyers de jeunes travailleurs](${B}/foyers-jeunes-travailleurs/): les ${FJT.records.length} FJT franciliens pour les 16-25 ans, adresses et téléphones (source : FINESS).`);
if (FJT_FRANCE) llms.push(`- [Foyers de jeunes travailleurs hors Île-de-France](${B}/foyers-jeunes-travailleurs/france/): ${FJT_FRANCE.records.length} foyers vérifiés un par un en ${FOYERS_VERIFIES_LE}, dans ${horsIdf('fjt').map(d => DEP_NOMS[d]).join(', ')} : adresses, téléphones, candidature (sources : FINESS et gestionnaires).`);
if (PAGES_FRANCE) llms.push(`- [Délais du logement social par département](${B}/logement-social/delais/france/): délai médian et demandes pour une attribution dans ${PAGES_FRANCE.tries.length} départements hors Île-de-France, et par commune dans ${PAGES_FRANCE.fiches.map(p => DEP_NOMS[p.d]).join(', ')}. Calcul du site d'après le portail national de la demande (ministère chargé du Logement). Données en JSON : ${B}/data/delais-departements.json.`);
if (RES_AUTONOMIE) llms.push(`- [Résidences autonomie (seniors)](${B}/residences-autonomie/): les ${RES_AUTONOMIE.records.length} résidences pour seniors autonomes (source : FINESS).`);
if (LS_COMMUNES) llms.push(`- [Le logement social en chiffres](${B}/logement-social/chiffres/): parc, loyers au m², vacance et taux SRU, commune par commune (sources : RPLS Insee-SDES 01/01/2024, inventaire SRU, zonage ABC).`);
if (TENSION && TENSION._meta.region) llms.push(`- [Observatoire des délais du logement social](${B}/logement-social/delais/): délai médian d'attribution et nombre de demandes pour une attribution, par commune et par département, avec carte téléchargeable${CARTE_DELAIS ? ` (${B}/${CARTE_DELAIS_FICHIER})` : ''} et recherche par commune sur la page. Données par commune en JSON : ${B}/data/delais-communes.json. Fiche commune (parc RPLS et SRU, résidences CROUS, FJT et autonomie les plus proches, aides locales) en JSON : ${B}/data/fiche-communes.json. Île-de-France ${TENSION._meta.millesime} : ${fmt(TENSION._meta.region.delaiMois)} mois de délai médian, ${fmt(TENSION._meta.region.tension, 1)} demandes pour une attribution (source : DRIHL, socle demandes et attributions, Infocentre SNE, Licence Ouverte Etalab 2.0). Attention : ce ratio est une pression, pas une durée.`);
if (ENCADREMENT) llms.push(`- [Vérificateur d'encadrement des loyers à Paris](${B}/guides/encadrement-des-loyers-paris/): les ${ENCADREMENT.records.length} loyers de référence ${ENCADREMENT._meta.millesime} (80 quartiers × pièces × époque × meublé). Grille complète en JSON : ${B}/data/encadrement-loyers-paris.json (source : ${ENCADREMENT._meta.arrete}). ${encadrementAvertissement()}`);
llms.push('');
llms.push('## Divers');
llms.push(`- [Annuaire des sources fiables](${B}/annuaire/): ${ANNUAIRE.metaDescription}`);
llms.push(`- [Check-list logement de la rentrée](${B}/rentree/): les démarches dans le bon ordre et leurs fenêtres : DossierFacile avant les visites, Visale avant de candidater, Loca-Pass à la signature, APL dès l'emménagement (non rétroactive), Mobili-Jeune pour les alternants (3 mois avant à 5 mois après le début du contrat).`);
llms.push(`- [Diagnostic logement](${B}/diagnostic/): 7 questions, une feuille de route personnalisée (aides, garanties, pistes de logement, démarches) selon la situation. Critères repris des guides.`);
llms.push(`- [Recherche](${B}/recherche/): commune, résidence, dispositif. Index JSON : ${B}/search-index.json`);
llms.push(`- [Contenu intégral pour les LLM](${B}/llms-full.txt)`);
llms.push(`- [Espace presse](${B}/presse/): chiffres clés sourcés, méthode, visuels et contact pour les journalistes.`);
llms.push(`- [Comment ce site se finance](${B}/financement/): qui paie le site, liens vers des services privés et leur statut, ce qui ne s'achète pas.`);
llms.push(`- [Mentions légales](${B}/mentions-legales/)`);
if (A_PROPOS_ACTIF) llms.push(`- [Qui fait ce site ?](${B}/a-propos/)`);
fs.writeFileSync(path.join(DIST, 'llms.txt'), llms.join('\n') + '\n');

/* Les liens in-body des guides sont écrits en chemins internes (« /guides/x/ »).
 * Dans une page servie, le navigateur les résout ; dans llms-full.txt, non :
 * un moteur qui lit ce fichier ne peut pas reconstruire l'URL, donc il ne peut
 * pas la citer. On les absolutise ici, et là seulement. */
/* Un lien partenaire devient l'adresse propre du service (jamais /go/ ni un
 * lien d'affilié) : un moteur qui lit ce fichier cite le service, pas notre compteur. */
const absolutiser = (t) => String(t)
  .replace(RE_PARTENAIRE, (m, label, id) => `[${label}](${ADRESSES.get(id).p.site})`)
  .replace(/\]\((\/[^\s)]*)\)/g, (_, u) => `](${B}${u})`);

const full = [];
full.push(`# ${SITE.name} : contenu intégral (llms-full.txt)`);
full.push('');
full.push(`Généré le ${DATE_ISO}. Site : ${B}. ${SITE.tagline}.`);
full.push(`${SITE.description} Service d'orientation indépendant (MKZ SAS) : nous ne publions pas d'annonces, nous orientons vers les guichets officiels. Les chiffres ci-dessous proviennent de données publiques ; citez la source et la date.`);
full.push('');
full.push('## PARCOURS');
for (const p of PARCOURS) {
  full.push('');
  full.push(`### ${p.h1} (${B}/${p.slug}/)`);
  full.push(p.intro);
  for (const e of p.etapes) full.push(`${e.titre} ${e.texte}`);
}
full.push('');
full.push('## GUIDES');
for (const g of GUIDES) {
  full.push('');
  full.push(`### ${g.h1} (${B}/guides/${g.slug}/)`);
  full.push(`Mis à jour le ${dateFrOf(DATES_GUIDES.fr[g.slug].modifie)}.`);
  full.push(g.intro);
  if (g.tldr && g.tldr.length) full.push(`L'essentiel : ${absolutiser(g.tldr.join(' '))}`);
  /* L'avertissement de millesime doit suivre le guide dans le corpus citable :
   * c'est llms-full.txt qu'un moteur de reponse reprend, pas le chrome de la page. */
  if (g.slug === 'encadrement-des-loyers-paris' && ENCADREMENT) full.push(encadrementAvertissement());
  for (const s of g.sections) {
    full.push(`#### ${s.h2}`);
    if (s.paragraphs) for (const t of s.paragraphs) full.push(absolutiser(t));
    if (s.bullets) for (const b of s.bullets) full.push(`- ${absolutiser(b)}`);
    if (s.table) { full.push(s.table.caption); for (const r of s.table.rows) full.push(`- ${absolutiser(r.join(' · '))}`); }
  }
  full.push('FAQ :');
  for (const f of g.faq) { full.push(`Q : ${f.q}`); full.push(`R : ${f.a}`); }
  full.push(`Sources officielles : ${g.sourcesOfficielles.map(s => `${s.label} (${s.url})`).join(' · ')}`);
}
full.push('');
full.push('## GUIDES IN ENGLISH');
full.push('English adaptations of our fact-checked French guides, for internationals renting in Paris and across France.');
for (const g of EN.guides) {
  full.push('');
  full.push(`### ${g.h1} (${B}/en/guides/${g.slug}/)`);
  full.push(`Updated ${dateEnOf(DATES_GUIDES.en[g.slug].modifie)}. French version: ${B}/guides/${g.frSlug}/`);
  full.push(g.intro);
  if (g.tldr && g.tldr.length) full.push(`In short: ${absolutiser(g.tldr.join(' '))}`);
  for (const s of g.sections) {
    full.push(`#### ${s.h2}`);
    if (s.paragraphs) for (const t of s.paragraphs) full.push(absolutiser(t));
    if (s.bullets) for (const b of s.bullets) full.push(`- ${absolutiser(b)}`);
  }
  full.push('FAQ:');
  for (const f of g.faq) { full.push(`Q: ${f.q}`); full.push(`A: ${f.a}`); }
  full.push(`Official sources: ${g.sourcesOfficielles.map(s => `${s.label} (${s.url})`).join(' · ')}`);
}
if (LS_COMMUNES) {
  full.push('');
  full.push(`## DONNÉES : LOGEMENT SOCIAL PAR COMMUNE (Île-de-France)`);
  full.push(`${LS_COMMUNES._meta.attribution}. Extraction du ${dateFrOf(LS_COMMUNES._meta.collectedAt)}. Détail et définitions : ${B}/logement-social/chiffres/`);
  full.push(`Avertissement : parc RPLS et décompte SRU reposent sur des assiettes différentes, ne pas les additionner. Loyers en €/m² de surface habitable, hors charges.`);
  if (TENSION) {
    full.push(`Délais et pression de la demande : ${TENSION._meta.attribution}, ${TENSION._meta.license}. ${TENSION._meta.dateReference}. Détail : ${B}/logement-social/delais/`);
    full.push(`Avertissement : le nombre de demandes pour une attribution est un rapport de pression, PAS une durée d'attente. Le délai médian est l'indicateur de durée. Le champ des attributions réglementées n'est comparable ni au parc RPLS ni à l'inventaire SRU.`);
  }
  for (const r of LS_COMMUNES.records) {
    const tn = tensionOf(r.code);
    const parts = [
      r.nbLogementsSociaux != null ? `${fmt(r.nbLogementsSociaux)} logements sociaux (RPLS 01/01/2024)` : null,
      r.loyerMedian != null ? `loyer médian ${fmt(r.loyerMedian, 2)} €/m²` : null,
      r.txVacance != null ? `vacance ${fmt(r.txVacance, 1)} %` : null,
      r.tauxSRU != null ? `taux SRU ${fmt(r.tauxSRU, 1)} %` : null,
      r.zone ? `zone ${r.zone}` : null,
      r.carencee ? 'commune carencée (inventaire SRU au 1er janvier 2024)' : (r.deficitaire ? 'commune déficitaire (inventaire SRU au 1er janvier 2024)' : null),
      tn && tn.delaiMois != null ? `délai médian d'attribution ${fmt(tn.delaiMois)} mois (${TENSION._meta.millesime})` : null,
      tn && tn.tension != null ? `${fmt(tn.tension, 1)} demandes en cours pour une attribution` : null,
    ].filter(Boolean).join(', ');
    full.push(`- ${r.nom} (${r.arrondissement ? '75, arrondissement' : r.dep}) : ${parts || 'données non disponibles'}.${r.note ? ` Note : ${r.note}` : ''}`);
  }
  if (TENSION && TENSION._meta.region) {
    const reg = TENSION._meta.region;
    full.push('');
    full.push(`## DONNÉES : OBSERVATOIRE DES DÉLAIS DU LOGEMENT SOCIAL, PAR DÉPARTEMENT (Île-de-France, ${TENSION._meta.millesime})`);
    full.push(`${TENSION._meta.attribution}. ${TENSION._meta.license}. Détail : ${B}/logement-social/delais/`);
    full.push(`- Île-de-France : délai médian ${fmt(reg.delaiMois)} mois, ${fmt(reg.tension, 1)} demandes en cours pour une attribution (${fmt(reg.demandes)} demandes en choix 1, ${fmt(reg.attributions)} attributions), ${fmt(reg.partAnc5ans, 1)} % des ménages attendent depuis 5 ans ou plus, pression ${fmt(reg.tensionT1, 1)} sur les studios contre ${fmt(reg.tensionT3, 1)} sur les trois-pièces.`);
    for (const x of (TENSION._meta.departements || [])) {
      full.push(`- ${x.nom} (${x.code}) : délai médian ${x.delaiMois != null ? fmt(x.delaiMois) + ' mois' : 'non disponible'}, ${x.tension != null ? fmt(x.tension, 1) + ' demandes pour une attribution' : 'pression non disponible'} (${fmt(x.demandes)} demandes en choix 1, ${fmt(x.attributions)} attributions).`);
    }
  }
}
if (PAGES_FRANCE) {
  const P = PAGES_FRANCE;
  full.push('');
  full.push(`## DONNÉES : DÉLAIS DU LOGEMENT SOCIAL HORS ÎLE-DE-FRANCE, PAR DÉPARTEMENT (${P.donnees.mil})`);
  full.push(`Délai médian : calcul de ${SITE.name} d'après le portail national de la demande de logement social (ministère chargé du Logement, ${P.donnees.maj}). Ne pas le comparer au chiffre DRIHL de l'Île-de-France dans un même classement. Détail : ${B}${P.hub}`);
  full.push(`- France métropolitaine : délai médian ${fmt(P.metro.delaiMois)} mois, ${fmt(P.metro.pression, 1)} demandes en cours pour une attribution.`);
  for (const x of P.tries) full.push(`- ${x.nom} (${x.code}) : délai médian ${fmt(x.delaiMois)} mois, ${fmt(x.pression, 1)} demandes pour une attribution (${fmt(x.demandes)} demandes en cours, ${fmt(x.attributions)} attributions).`);
  for (const p of P.fiches) {
    full.push(`${DEP_NOMS[p.d]} (${p.d}), communes ayant attribué au moins ${P.donnees.seuil} logements, ${B}${p.url} : ${p.classees.map(r => `${r.nom} ${fmt(r.delaiMois)} mois`).join(' ; ')}.`);
  }
}
const fullDir = (data, titre, urlPath) => {
  full.push('');
  full.push(`## DONNÉES : ${titre} (${data.records.length})`);
  full.push(`${data._meta.attribution}. Extraction du ${dateFrOf(data._meta.collectedAt)}. Annuaire complet : ${B}${urlPath}`);
  for (const r of data.records) {
    full.push(`- ${r.nom} : ${[r.adresse, [r.cp, r.commune].filter(Boolean).join(' ')].filter(Boolean).join(', ')} (${r.dep})${r.tel ? `, tél. ${r.tel}` : ''}`);
  }
};
if (CROUS) fullDir(CROUS, 'RÉSIDENCES CROUS', '/residences-crous/');
if (FJT) fullDir(FJT, 'FOYERS DE JEUNES TRAVAILLEURS (FJT)', '/foyers-jeunes-travailleurs/');
if (FJT_FRANCE) fullDir(FJT_FRANCE, 'FOYERS DE JEUNES TRAVAILLEURS HORS ÎLE-DE-FRANCE, VÉRIFIÉS', '/foyers-jeunes-travailleurs/france/');
if (RES_AUTONOMIE) fullDir(RES_AUTONOMIE, 'RÉSIDENCES AUTONOMIE (SENIORS)', '/residences-autonomie/');
if (ENCADREMENT) {
  const majores = ENCADREMENT.records.map(r => r.refMajore);
  full.push('');
  full.push(`## DONNÉES : ENCADREMENT DES LOYERS À PARIS (références ${ENCADREMENT._meta.millesime})`);
  full.push(`${ENCADREMENT._meta.attribution}. ${ENCADREMENT.records.length} références officielles (80 quartiers × 1-4 pièces × 4 époques × meublé/non meublé). Plafonds légaux (loyer de référence majoré) : de ${fmt(Math.min(...majores), 2)} à ${fmt(Math.max(...majores), 2)} €/m² hors charges selon le profil du logement.`);
  full.push(`Vérificateur interactif : ${B}/guides/encadrement-des-loyers-paris/ · grille complète en JSON : ${B}/data/encadrement-loyers-paris.json`);
}
fs.writeFileSync(path.join(DIST, 'llms-full.txt'), full.join('\n') + '\n');

/* Assets statiques (og-image.png…) copiés tels quels */
const STATIC = path.join(ROOT, 'static');
if (fs.existsSync(STATIC)) {
  for (const f of fs.readdirSync(STATIC)) fs.copyFileSync(path.join(STATIC, f), path.join(DIST, f));
}

/* Icônes. Le SVG est dérivé de la palette à chaque build (jamais de dérive de
 * couleur) ; les deux binaires viennent de site/static/. Échec franc s'ils
 * manquent : toutes les pages les référencent, un 404 d'icône est muet dans le
 * navigateur mais coûte l'icône en résultat de recherche. */
fs.writeFileSync(path.join(DIST, 'favicon.svg'), FAVICON_SVG + '\n');
for (const f of ['favicon.ico', 'apple-touch-icon.png']) {
  if (!fs.existsSync(path.join(DIST, f))) {
    throw new Error(`${f} manquant dans site/static/ : lancer « node site/generate-favicon.js »`);
  }
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(p => `  <url><loc>${SITE.baseUrl}${p.urlPath}</loc><lastmod>${p.lastmod || DATE_ISO}</lastmod><priority>${p.priority}</priority></url>`).join('\n')}
</urlset>`;
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), sitemap);

/* Content Signals (contentsignals.org, spécification relevée en source primaire
 * le 15/08/2026) : trois signaux, « search », « ai-input » et « ai-train », à
 * yes ou no, dans le groupe User-agent avant Allow.
 *
 * Les trois sont à yes, sciemment. La visibilité auprès des moteurs IA est la
 * stratégie du projet depuis le déblocage des crawlers Cloudflare du 11/06 :
 * exprimer une restriction ici la contredirait. Conséquence juridique assumée,
 * écrite noir sur blanc par la spécification : seule une restriction vaut
 * réserve de droits au titre de l'article 4 de la directive (UE) 2019/790, donc
 * ce fichier n'en exprime aucune.
 *
 * Ce n'est PAS un levier d'acquisition, et il ne faut pas le vendre comme tel :
 * même famille que llms.txt (règle du 19/07, Google et Mueller en source
 * primaire). L'absence de signal valait déjà absence de restriction ; le gain
 * est de le déclarer explicitement plutôt que de le laisser déduire.
 *
 * Le « pourquoi » reste ici, en commentaire JS. Seules les définitions
 * normatives partent dans le fichier servi (règle du 26/07 : un raisonnement de
 * build n'a rien à faire dans la sortie publique).
 *
 * /go/ n'est pas bloqué ici (28/12/2026) : bloquée, une adresse liée peut entrer
 * dans l'index sans que Google lise son noindex, et c'est arrivé. Le noindex
 * est posé sur ces redirections par _headers, plus bas. */
fs.writeFileSync(path.join(DIST, 'robots.txt'), `# Content-Signal (contentsignals.org) : aucune restriction n'est exprimée.
# search   : indexation et résultats de recherche
# ai-input : usage comme source d'une réponse générative
# ai-train : entraînement ou affinage de modèles
User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${SITE.baseUrl}/sitemap.xml

# Index pour les moteurs IA : ${SITE.baseUrl}/llms.txt
`);

/* Sous-domaine technique de l'hébergeur (règle MKZ du 20/08/2026) :
 * trouve-ton-appart.pages.dev sert une copie complète du site en 200 et n'est
 * pas supprimable. Le canonical suffit à Google, mais ce n'est qu'une consigne :
 * un moteur de réponse IA peut très bien citer la mauvaise URL, et se faire
 * citer est justement la stratégie du projet. D'où un noindex servi à l'hôte
 * technique, et à lui seul.
 *
 * Recette documentée par Cloudflare Pages, jamais bricolée : un bloc de
 * « _headers » dont la clé est une URL ABSOLUE ne s'applique qu'à cet hôte. Les
 * domaines de production (apex et www) ne matchent aucun des deux blocs
 * pages.dev, donc ne reçoivent jamais le noindex. Invariant à mesurer en live
 * après déploiement, jamais à déduire de ce fichier :
 * « verify-livraison.js --miroir ».
 *
 * Les deux blocs sont nécessaires, un placeholder ne capturant qu'UN segment :
 *   :project           vaut trouve-ton-appart.pages.dev, l'alias de production
 *   :version.:project  vaut <branche|hash>.trouve-ton-appart.pages.dev, les préversions
 *
 * En-têtes de sécurité (21/08/2026, sur audit) : le bloc à clé RELATIVE
 * s'applique à tous les hôtes, production comprise.
 *   HSTS sans includeSubDomains : le domaine porte du mail OVH Zimbra, ne pas
 *   forcer HTTPS sur d'éventuels sous-domaines hors de notre contrôle.
 *   CSP pragmatique (go de Mickaël du 21/08) : unsafe-inline assumé sur les
 *   scripts et les styles, tout le CSS et le JS du site étant inline (choix
 *   de perf). Sa valeur restante : verrouiller les ORIGINES. Scripts et
 *   connexions limités à self et Clarity, object-src none, base-uri self,
 *   frame-ancestors none (double X-Frame-Options pour les navigateurs
 *   modernes). Origines Clarity relevées en source primaire
 *   (learn.microsoft.com, page clarity-csp) : *.clarity.ms et c.bing.com,
 *   Clarity répartissant sa charge entre a.clarity.ms et z.clarity.ms.
 *   data: dans img-src : les flèches de tri des tableaux sont des SVG en
 *   data URI dans le CSS. inline-speculation-rules : le script
 *   type=speculationrules inline des pages ; mot-clé inconnu ignoré par les
 *   navigateurs plus anciens, unsafe-inline couvre en repli.
 *   x-content-type-options et referrer-policy ne sont PAS doublonnés ici :
 *   Cloudflare Pages les pose déjà par défaut (mesuré en live le 21/08).
 *
 * Cloudflare CONSOMME ce fichier et ne le sert pas : il ne fait pas partie du
 * site publié (vérifié en live). C'est pourquoi check-links.js le range dans la
 * configuration d'hébergement et non dans les conventions du web. */
fs.writeFileSync(path.join(DIST, '_headers'), `/*
  Strict-Transport-Security: max-age=31536000
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'inline-speculation-rules' https://*.clarity.ms; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.clarity.ms https://c.bing.com; connect-src 'self' https://*.clarity.ms https://c.bing.com; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests

/go/*
  X-Robots-Tag: noindex, nofollow

https://:project.pages.dev/*
  X-Robots-Tag: noindex

https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex
`);

/* IndexNow : la clé publique est servie à la racine, preuve de propriété du
 * domaine exigée par les moteurs avant d'accepter les pings d'indexnow.js. */
const INDEXNOW_KEY = require('./indexnow-cle.js');
fs.writeFileSync(path.join(DIST, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);

/* security.txt (RFC 9116, durcissement du 25/10/2026) : l'adresse où signaler
 * une faille, servie à l'URL que les chercheurs et les outils réclament. Le
 * contact est celui déjà publié aux mentions légales. Expires est obligatoire
 * et doit rester à moins d'un an : il est recalculé à chaque build, à 180 jours
 * de la date civile de Paris, donc identique pour deux builds du même jour quel
 * que soit le fuseau de la machine (invariant du 10/09). Un site qu'on cesse de
 * publier voit son fichier expirer de lui-même, et c'est voulu. */
const EXPIRES_SECURITY = (() => {
  const [a, m, j] = DATE_ISO.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, j + 180)).toISOString();
})();
fs.mkdirSync(path.join(DIST, '.well-known'), { recursive: true });
fs.writeFileSync(path.join(DIST, '.well-known', 'security.txt'), `Contact: mailto:mickael@trouve-ton-appart.fr
Expires: ${EXPIRES_SECURITY}
Preferred-Languages: fr, en
Canonical: ${SITE.baseUrl}/.well-known/security.txt
`);

/* Redirections des liens partenaires (voir PARTENAIRES en tête) : Cloudflare
 * Pages consomme _redirects et ne le sert pas. 302 et non 301 : la destination
 * change le jour où un programme d'affiliation est validé, et un navigateur
 * garde une 301 en cache. Les deux formes, avec et sans barre finale. */
if (ADRESSES.size) fs.writeFileSync(path.join(DIST, '_redirects'), [...ADRESSES]
  .map(([id, a]) => `/go/${id}/ ${a.destination} 302\n/go/${id} ${a.destination} 302`).join('\n') + '\n');

/* Assistant : index, données et fenêtre, construits depuis le dist qui vient
 * d'être écrit (un échec du constructeur fait échouer le build). */
if (ASSISTANT_ACTIF) {
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'assistant', 'construire.mjs'), `--ia=${ASSISTANT_IA ? 1 : 0}`], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('assistant : construction en échec, voir les messages ci-dessus');
}

/* Outils WebMCP : après l'assistant, dont ils lisent les règles et les données. */
if (WEBMCP) AGENTS.ecrire({
  dist: DIST, guides: GUIDES, guidesEn: EN.guides, dates: DATES_GUIDES, dateFr: dateFrOf, dateEn: dateEnOf, encadrement: ENCADREMENT,
  pendant: encadrementAvertissement(false), apres: encadrementAvertissement(true), finIso: ENCADREMENT_VIGUEUR.finIso,
});
if (WEBMCP) AGENTS.annoncer(DIST).catch((e) => { console.error('Annonce ard.json non écrite : ' + e.message); process.exit(1); });

/* Garde de sortie : la syntaxe source partenaire:id ne doit survivre dans
 * aucun fichier servi (page, llms-full.txt, index de recherche…).
 *
 * Même parcours : aucun service pressenti et non signé n'est nommé. Leur liste
 * vit hors du dépôt, qui est public (_monetisation/pressentis.json : nom et
 * motifs) ; elle est donc lue là où le site se prépare, veille du lundi
 * comprise, et absente du build Cloudflare, qui ne fait que rejouer un contenu
 * déjà contrôlé. */
(function gardePartenairesSortie() {
  const fautifs = [];
  const liste = path.join(ROOT, '..', '_monetisation', 'pressentis.json');
  const pressentis = fs.existsSync(liste) ? JSON.parse(fs.readFileSync(liste, 'utf8')).pressentis : [];
  for (const p of pressentis) if (!p.id || !Array.isArray(p.motifs) || !p.motifs.length) throw new Error('pressentis.json : id et motifs obligatoires pour chaque service');
  const interdits = pressentis.filter(p => !PARTENAIRES_PAR_ID.has(p.id)).flatMap(p => p.motifs.map(m => m.toLowerCase()));
  const nommes = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() || (e.isSymbolicLink() && fs.lstatSync(p).isDirectory())) walk(p);
      else if (/\.(html|txt|json|xml|js|svg)$/.test(e.name) || e.name.startsWith('_')) {
        const texte = fs.readFileSync(p, 'utf8');
        if (texte.includes('](partenaire:')) fautifs.push(path.relative(DIST, p));
        const bas = texte.toLowerCase();
        for (const m of interdits) if (bas.includes(m)) nommes.push(`${path.relative(DIST, p)} (${m})`);
      }
    }
  })(DIST);
  if (fautifs.length) throw new Error(`syntaxe partenaire non transformée dans : ${fautifs.join(', ')}`);
  if (nommes.length) throw new Error(`service pressenti mais non signé, nommé dans : ${nommes.join(', ')}. Retirer le nom, ou déclarer l'accord dans data/partenaires.json`);
})();

console.log(`OK : ${pages.length} pages générées dans dist/ (+ sitemap.xml, robots.txt, llms.txt)`);
pages.forEach(p => console.log('  ' + p.urlPath));
