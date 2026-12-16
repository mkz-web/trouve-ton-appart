/*
 * Outils WebMCP du site : balises d'essai des pages et fichiers servis. Appelé par build.js, jamais seul.
 * Runtime : Node >= 14. Dépendances : aucune.
 *
 * ecrire() dépose /agents/*.js (sans leurs commentaires), /.well-known/ard.json (annonce du connecteur) et /data/agents.json, qui ne contient aucun fait écrit à la
 * main : titres, essentiels et questions viennent des guides, titres et résumés des autres pages sont lus dans leur
 * HTML, quartiers et période viennent de la grille des loyers.
 */
'use strict';
const fs = require('fs');
const path = require('path');

/* Pages utiles qui ne sont pas des guides. Les noms d'usage servent à la recherche, ils ne sont jamais affichés. */
const PAGES = {
  '/residences-crous/': ['crous', 'chambre universitaire', 'cite universitaire', 'residence etudiante'],
  '/foyers-jeunes-travailleurs/': ['adresse fjt', 'annuaire foyers'],
  '/residences-autonomie/': ['senior', 'seniors', 'personne agee', 'retraite', 'foyer logement', 'residence autonomie'],
  '/logement-social/delais/': ['attente', 'combien de temps', 'duree'],
  '/logement-social/chiffres/': ['sru', 'parc social', 'statistiques'],
  '/rentree/': ['rentree', 'check list', 'calendrier'],
  '/diagnostic/': ['diagnostic', 'par ou commencer', 'perdu'],
  '/mobilite/': ['mutation', 'mission', 'expatrie', 'stage'],
  '/etudiant/': ['etudiant', 'jeune actif'],
};

/* Mots de visiteurs absents des noms d'usage de la fenêtre d'aide (assistant/config.json), par adresse. */
const MOTS = {
  '/guides/solibail/': ['louer a une association'],
  '/guides/encadrement-des-loyers-paris/': ['trop cher', 'abusif', 'illegal'],
  '/guides/aide-mobili-jeune/': ['apprentissage', 'apprenti', 'alternance'],
  '/guides/logement-intermediaire/': ['gagner trop'],
  '/guides/dossierfacile/': ['dossier de location'],
  '/guides/bail-reel-solidaire/': ['acheter', 'accession'],
  '/en/guides/mobility-lease/': ['short term', 'temporary', 'internship', 'furnished'],
  '/en/guides/visale-guarantee/': ['guarantor', 'guarantee'],
  '/en/guides/paris-rent-control/': ['legal rent', 'overpriced', 'rent cap'],
};

/* ---- Jetons d'essai (origin trials) ----
 * Chrome et Edge n'activent WebMCP chez les visiteurs que sur un site inscrit à leur essai. Le jeton se pose par
 * data/webmcp.json (skill mcp-webmcp-ard, poser-jeton.mjs) et se sert en balise meta, JAMAIS en en-tête HTTP : avec
 * l'en-tête, un script qui écrit un cookie au tout début du chargement laisse la page inerte (mesuré le 12/12/2026
 * sur un autre site). Un jeton expiré est retiré avec un avertissement, il n'arrête pas une publication ; un jeton
 * illisible, d'une autre adresse ou d'une autre fonction l'arrête. */
function balisesEssai(jetons, origine, maintenant = Date.now()) {
  return jetons.map(({ navigateur, jeton }) => {
    let charge;
    try {
      const brut = Buffer.from(jeton, 'base64');
      charge = JSON.parse(brut.subarray(69, 69 + brut.readUInt32BE(65)).toString('utf8'));
    } catch (e) { throw new Error(`webmcp.json : jeton ${navigateur} illisible`); }
    if (new URL(charge.origin).origin !== origine || charge.feature !== 'WebMCP') throw new Error(`webmcp.json : jeton ${navigateur} délivré pour ${charge.origin}, fonction ${charge.feature}`);
    const jours = Math.floor((charge.expiry * 1000 - maintenant) / 864e5);
    if (jours < 0) { console.warn(`WebMCP, attention : jeton ${navigateur} expiré, balise retirée. À renouveler.`); return ''; }
    if (jours < 21) console.warn(`WebMCP, attention : jeton ${navigateur} à renouveler, il expire dans ${jours} jour(s).`);
    return `<meta http-equiv="origin-trial" content="${jeton}">\n`;
  }).join('');
}

const ROMAINS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
const simple = (t) => String(t).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
const ENTITES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const texteHtml = (t) => t.replace(/<[^>]+>/g, ' ').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITES[m]).replace(/\s+/g, ' ').trim();

function ecrire({ dist, guides, guidesEn, dates, dateFr, dateEn, encadrement, pendant, apres, finIso }) {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assistant', 'config.json'), 'utf8'));
  const page = (g, langue, url, d) => ({
    titre: g.h1, url, langue, resume: g.metaDescription, essentiel: (g.tldr || []).map(simple), questions: (g.faq || []).map((f) => simple(f.q)),
    noms: (langue === 'fr' ? config.noms[g.slug] || [] : []).concat(MOTS[url] || []), modifie: d ? (langue === 'fr' ? dateFr(d.modifie) : dateEn(d.modifie)) : '',
  });
  const pages = guides.map((g) => page(g, 'fr', `/guides/${g.slug}/`, dates.fr[g.slug])).concat(guidesEn.map((g) => page(g, 'en', `/en/guides/${g.slug}/`, dates.en[g.slug])));
  for (const [url, noms] of Object.entries(PAGES)) {
    const html = fs.readFileSync(path.join(dist, ...url.split('/').filter(Boolean), 'index.html'), 'utf8');
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/), meta = html.match(/<meta name="description" content="([^"]*)"/);
    if (!h1 || !meta) throw new Error(`agents : titre ou description introuvable sur ${url}`);
    pages.push({ titre: texteHtml(h1[1]), url, langue: 'fr', resume: texteHtml(meta[1]), essentiel: [], questions: [], noms, modifie: '' });
  }
  for (const url of Object.keys(MOTS)) if (!pages.some((p) => p.url === url)) throw new Error(`agents : MOTS vise ${url}, page inconnue`);
  const quartiers = {};
  for (const r of encadrement.records) {
    const arr = ROMAINS.indexOf(r.arrondissement) + 1;
    if (!arr) throw new Error(`agents : arrondissement illisible pour le quartier ${r.quartier}`);
    quartiers[r.quartierId] = [(r.quartierArrete || r.quartier).split(String.fromCharCode(0x2019)).join("'"), arr];
  }
  fs.writeFileSync(path.join(dist, 'data', 'agents.json'), JSON.stringify({ pages, synonymes: config.synonymes, quartiers, encadrement: { finIso, pendant, apres } }));
  const sansBlocs = (t) => t.replace(/\r\n/g, '\n').replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\n?/gm, '').replace(/^[ \t]*\/\/.*\n/gm, '');
  fs.mkdirSync(path.join(dist, 'agents'), { recursive: true });
  for (const f of ['webmcp', 'catalogue', 'outils', 'pied']) fs.writeFileSync(path.join(dist, 'agents', f + '.js'), sansBlocs(fs.readFileSync(path.join(__dirname, f + '.mjs'), 'utf8')).split('.mjs"').join('.js"'));
  console.log(`Outils pour agents (WebMCP) : ${pages.length} pages cherchables, ${Object.keys(quartiers).length} quartiers.`);
}

/* Annonce du connecteur aux annuaires d'agents. À part : serveur.mjs et catalogue.mjs sont des modules, lus en différé. */
async function annoncer(dist) {
  const [{ annonceArd }, { OUTILS }] = await Promise.all([import('./serveur.mjs'), import('./catalogue.mjs')]);
  fs.mkdirSync(path.join(dist, '.well-known'), { recursive: true });
  fs.writeFileSync(path.join(dist, '.well-known', 'ard.json'), JSON.stringify(annonceArd(OUTILS), null, 2) + '\n');
}

/* Champ « Trouver un guide » de chaque pied de page. Sans JavaScript, il ouvre la recherche du site. */
const CHAMP = {
  fr: { libelle: 'Trouver un guide', exemple: 'Ex. : je n’ai pas de garant', bouton: 'Chercher', outil: 'Trouve les guides du site qui répondent à une question de logement en Île-de-France et affiche leurs liens. Rien n\'est envoyé.', champ: 'La question ou le sujet, avec les mots de la personne.' },
  en: { libelle: 'Find a guide', exemple: 'E.g. I have no guarantor', bouton: 'Search', outil: 'Finds the housing guides of this site (Paris region) that answer a question and shows their links. Nothing is sent.', champ: 'The question or topic, in the words of the person.' },
};
const champGuide = (langue) => { const c = CHAMP[langue]; return `
  <form class="container foot-recherche" action="/recherche/" method="get" data-clarity-mask="true" toolname="trouver_un_guide" tooldescription="${c.outil}" toolautosubmit>
    <label for="foot-q">${c.libelle}</label>
    <div class="foot-ligne"><input id="foot-q" name="q" type="search" maxlength="300" autocomplete="off" placeholder="${c.exemple}" toolparamdescription="${c.champ}"><button type="submit" class="btn">${c.bouton}</button></div>
    <div class="foot-reponse" role="status"></div>
  </form>`; };
const CHAMP_JS = `
<script>document.querySelector('.foot-recherche').addEventListener('submit',function(e){e.preventDefault();var f=e.target,r=import('/agents/pied.js').then(function(m){return m.repondre(f)}).catch(function(){f.submit()});if(e.agentInvoked&&e.respondWith)e.respondWith(r)})</script>`;

module.exports = { annoncer, champGuide, CHAMP_JS, balisesEssai, ecrire };
