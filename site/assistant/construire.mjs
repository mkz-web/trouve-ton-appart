#!/usr/bin/env node
/*
 * Construit les fichiers de l'assistant dans site/dist, après le build du site (appelé par build.js).
 * Exécution : node site/assistant/construire.mjs [--fiche]   (--fiche : affiche ce que le modèle sait toujours)
 * Runtime : Node >= 18 (modules ES). Dépendances : aucune.
 *
 * Écrit :
 *   _assistant/index.json     consignes, fiche et index de recherche (lu par la route, jamais servi au public) ;
 *   data/assistant.json       situations guidées, barèmes et noms de communes ambigus (lu par la fenêtre et la route) ;
 *   assistant/*.js, .css      la fenêtre et les règles partagées.
 * Zéro fait nouveau : situations et réponses guidées reprennent mot pour mot les champs tldr et faq des guides.
 * Refuse d'écrire (code 1) sur toute erreur du constructeur d'index, une situation sans guide, un nom sans guide.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { construireIndex, dateLocale } from "./index-skill.mjs";
import { norm, preparerCommunes } from "./regles.mjs";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.dirname(ICI);
const DIST = path.join(SITE, "dist");
const lire = (...p) => JSON.parse(fs.readFileSync(path.join(SITE, ...p), "utf8"));
const config = lire("assistant", "config.json");
const GUIDES = lire("data", "guides.json");
const PARCOURS = lire("data", "parcours.json");
const PLAFONDS = lire("data", "plafonds.json");
const delais = lire("dist", "data", "delais-communes.json");
const erreurs = [];
const avertis = [];

// ---------- Texte d'une page servie (hubs et annuaires) : le <main>, sans script, navigation ni tableau
const ENTITES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", rsquo: "'", euro: "€" };
const decoder = (t) => t.replace(/&([a-z]+|#\d+);/gi, (m, k) => (ENTITES[k.toLowerCase()] != null ? ENTITES[k.toLowerCase()] : /^#\d+$/.test(k) ? String.fromCharCode(Number(k.slice(1))) : m));
function pageServie(url) {
  const html = fs.readFileSync(path.join(DIST, ...url.split("/").filter(Boolean), "index.html"), "utf8");
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  const main = (html.match(/<main[^>]*>([\s\S]*?)<\/main>/) || [])[1];
  if (!h1 || !main) { erreurs.push(`page ${url} : h1 ou main introuvable`); return { titre: url, texte: "" }; }
  const propre = (t) => decoder(t.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").replace(/ ([,.])/g, "$1").trim();
  const texte = main
    .replace(/<(script|style|nav|table|svg|select|form|button|aside|noscript|fieldset|figure)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<h1[\s\S]*?<\/h1>/i, " ")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (m, t) => `\n\n## ${propre(t)}\n`)
    .replace(/<h[3-6][^>]*>([\s\S]*?)<\/h[3-6]>/gi, (m, t) => `\n### ${propre(t)}\n`)
    .replace(/<li[^>]*>/gi, "\n- ").replace(/<\/(p|li|div|section|ul|ol|details|summary)>/gi, "\n");
  return { titre: propre(h1[1]), texte: texte.split("\n").map((l) => (/^(## |### |- )/.test(l) ? l.slice(0, l.indexOf(" ") + 1) + propre(l.slice(l.indexOf(" ") + 1)) : propre(l))).filter((l) => l && !/^(- |## |### )?$/.test(l)).join("\n") };
}

// ---------- Pages de l'index
const pages = [];
for (const g of GUIDES) {
  const L = [g.intro, "## L'essentiel", ...(g.tldr || [])];
  for (const s of g.sections) {
    L.push("## " + s.h2, ...(s.paragraphs || []), ...(s.bullets || []).map((b) => "- " + b));
    if (s.table) L.push(s.table.caption, ...s.table.rows.map((r) => "- " + r.map((c, i) => (s.table.head && s.table.head[i] ? `${s.table.head[i]} : ${c}` : c)).join(" ; ")));
  }
  L.push("## Questions fréquentes");
  for (const f of g.faq) L.push("### " + f.q, f.a);
  // Un guide publié par la veille ne bloque pas le site : sans noms déclarés, les mots de son adresse en tiennent lieu.
  if (!config.noms[g.slug]) { config.noms[g.slug] = [g.slug.replace(/-/g, " ")]; avertis.push(`guide ${g.slug} : aucun nom dans config.noms, les mots de l'adresse servent de nom`); }
  pages.push({ url: "/guides/" + g.slug, titre: g.h1, texte: L.join("\n"), noms: config.noms[g.slug] || [] });
}
for (const slug of Object.keys(config.noms)) if (!GUIDES.some((g) => g.slug === slug)) erreurs.push(`config.noms : guide ${slug} inconnu`);
for (const p of PARCOURS) pages.push({ url: "/" + p.slug, titre: p.h1, texte: [p.intro, ...p.etapes.map((e) => `- ${e.titre} : ${e.texte}`)].join("\n") });
for (const u of ["/logement-social/delais", "/logement-social/chiffres", "/residences-crous", "/foyers-jeunes-travailleurs", "/residences-autonomie", "/annuaire", "/rentree", "/outils", "/financement"]) pages.push(Object.assign({ url: u }, pageServie(u)));
// Pages citables sans texte propre dans l'index : leurs données sont jointes par commune ou par département.
for (const u of ["/diagnostic", "/recherche", "/guides", "/mentions-legales"]) pages.push({ url: u, titre: pageServie(u).titre, texte: "" });
for (const base of ["residences-crous", "foyers-jeunes-travailleurs", "residences-autonomie", "logement-social/chiffres"]) {
  for (const d of Object.values(delais.deps)) { const u = `/${base}/${d}`; if (fs.existsSync(path.join(DIST, ...u.split("/").filter(Boolean), "index.html"))) pages.push({ url: u, titre: pageServie(u).titre, texte: "" }); }
}

const r = construireIndex(pages, config, dateLocale());
// L'index ne sert qu'à l'IA : tant que la question libre est fermée, ses limites préviennent sans arrêter le build.
if (process.argv.includes("--ia=0")) avertis.push(...r.erreurs); else erreurs.push(...r.erreurs);

// ---------- Données de la fenêtre
const guideDe = (slug, ou) => { const g = GUIDES.find((x) => x.slug === slug); if (!g) erreurs.push(`${ou} : guide ${slug} inconnu`); return g; };
const simple = (t) => String(t).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
const guides = {};
for (const s of config.situations) {
  for (const slug of [s.guide, ...s.aussi]) {
    const g = guideDe(slug, `situation ${s.id}`);
    if (!g || guides[slug]) continue;
    if (!(g.tldr || []).length) erreurs.push(`guide ${slug} : pas d'essentiel (tldr), la situation ${s.id} n'aurait rien à dire`);
    guides[slug] = { titre: g.h1, url: `/guides/${slug}/`, essentiel: (g.tldr || []).map(simple), faq: g.faq.map((f) => [simple(f.q), simple(f.a)]) };
  }
}
// Noms de communes qui sont aussi des mots courants : relevés dans le texte du site, en minuscules, plus les noms courts.
const corpus = new Set((GUIDES.map((g) => JSON.stringify(g)).join(" ") + " " + JSON.stringify(PARCOURS)).match(/(?<![\p{L}])\p{Ll}[\p{L}'-]+/gu).map(norm));
for (const [usage, officiel] of Object.entries(config.communes.alias)) if (!delais.communes.some((c) => c.n === officiel)) erreurs.push(`config.communes.alias : ${usage} vise ${officiel}, commune inconnue`);
const tous = preparerCommunes(delais, { sansDiminutif: config.communes.sansDiminutif });
const ambigus = [...tous.noms.keys()].filter((k) => !k.includes(" ") && (corpus.has(k) || config.communes.motsCourants.includes(k)));
const IA = !process.argv.includes("--ia=0");
const donnees = {
  genere: dateLocale(),
  ia: IA, // la fenêtre propose la question libre et la route appelle le modèle seulement si vrai
  situations: config.situations.map((s) => ({ id: s.id, libelle: s.libelle, guide: s.guide, aussi: s.aussi })),
  guides,
  communes: { ambigus, sansDiminutif: config.communes.sansDiminutif, alias: config.communes.alias },
  baremes: {
    // Un millésime par barème : le logement intermédiaire paraît des semaines après le logement social.
    millesime: PLAFONDS._meta.millesime, millesimeLli: PLAFONDS.lli.millesime, rfr: PLAFONDS._meta.rfrLibelle, anneeAvis: String(Number(PLAFONDS._meta.rfrAnnee) + 1),
    zones: Object.fromEntries(PLAFONDS.hlm.zones.map((z) => [z.id, z.label])),
    hlm: { plafonds: PLAFONDS.hlm.plafonds, maj: PLAFONDS.hlm.majorationParPersonneSupp, types: PLAFONDS.hlm.types.map((t) => ({ id: t.id, label: t.label, desc: t.desc })) },
    lli: { plafonds: PLAFONDS.lli.plafonds, maj: PLAFONDS.lli.majorationParPersonneSupp },
  },
};

// Les mentions légales disent exactement ce qui est ouvert : elles ont parlé d'envoi à l'IA dans la version sans IA.
{
  const mentions = fs.readFileSync(path.join(DIST, "mentions-legales", "index.html"), "utf8").replace(/&nbsp;|\s+/g, " ");
  const parleDEnvoi = /Anthropic|envoyer à l['’]IA/.test(mentions);
  if (parleDEnvoi !== IA) erreurs.push(IA ? "mentions légales : l'envoi des questions à Anthropic n'y figure pas" : "mentions légales : elles parlent d'envoi à l'IA alors que la question libre est fermée");
}

for (const a of avertis.concat(r.avertissements)) console.log("assistant, attention : " + a);
if (erreurs.length) { for (const e of erreurs) console.error("assistant, ERREUR : " + e); console.error(`assistant : ${erreurs.length} erreur(s), rien n'est écrit.`); process.exit(1); }
if (process.argv.includes("--fiche")) { console.log(r.index.consignes + "\n\n" + r.index.connaissances); process.exit(0); }

// Sans IA, l'index n'est pas écrit : la route n'aurait de toute façon rien à envoyer.
if (IA) {
  fs.mkdirSync(path.join(DIST, "_assistant"), { recursive: true });
  fs.writeFileSync(path.join(DIST, "_assistant", "index.json"), JSON.stringify(r.index));
}
fs.writeFileSync(path.join(DIST, "data", "assistant.json"), JSON.stringify(donnees));
fs.mkdirSync(path.join(DIST, "assistant"), { recursive: true });
// Servis en .js (type MIME sûr partout) et sans leurs commentaires : le pourquoi reste dans les sources.
const sansBlocs = (t) => t.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\r?\n?/gm, "").replace(/^[ \t]*\/\/.*\r?\n/gm, "");
for (const f of ["fenetre", "regles", "urgences"]) fs.writeFileSync(path.join(DIST, "assistant", f + ".js"), sansBlocs(fs.readFileSync(path.join(ICI, f + ".mjs"), "utf8")).split('.mjs"').join('.js"'));
fs.writeFileSync(path.join(DIST, "assistant", "fenetre.css"), sansBlocs(fs.readFileSync(path.join(ICI, "fenetre.css"), "utf8")));
const s = r.stats;
console.log(`Assistant ${IA ? "avec" : "SANS"} question libre : ${s.pages} pages, ${s.blocs} blocs, préfixe ${s.prefixeCaracteres} caractères (environ ${s.jetonsPrefixe} jetons), pire requête ${s.jetonsPire} jetons, ${ambigus.length} communes au nom ambigu.`);
