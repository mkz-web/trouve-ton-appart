#!/usr/bin/env node
/*
 * Banc des outils WebMCP, sans réseau ni navigateur. Une étape de la barrière check-tout.js.
 * Exécution : node site/build.js, puis node site/agents/banc.mjs [--questions]
 * Runtime : Node >= 18. Dépendances : aucune. Code 0 = tout est vert, 1 = au moins un cas en défaut.
 *
 * Les valeurs attendues viennent des jeux ingérés (site/data), jamais des fichiers servis ni des outils.
 * --questions : joue aussi les séries de questions.json. Hors barrière : un guide neuf peut légitimement prendre la tête
 * d'une question. --racine=<dossier> : rejoue le banc sur une copie (saboter.mjs).
 * Ce banc ne dit pas que le navigateur voit les outils : c'est essai-webmcp.mjs (skill mcp-webmcp-ard) qui le montre.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const option = process.argv.find((a) => a.startsWith("--racine="));
const SITE = option ? path.resolve(option.slice(9)) : path.dirname(ICI);
const DIST = path.join(SITE, "dist");
const charger = (f) => import(pathToFileURL(path.join(SITE, f)).href);
const lire = (...p) => JSON.parse(fs.readFileSync(path.join(SITE, ...p), "utf8"));
const { OUTILS } = await charger("agents/catalogue.mjs");
const O = await charger("agents/outils.mjs");
const W = await charger("agents/webmcp.mjs");
const C = (await charger("agents/construire.js")).default;

let bons = 0;
const rates = [];
const cas = (nom, ok, detail) => { if (ok) bons++; else rates.push(`${nom}${detail === undefined ? "" : " : " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`); };
const nb = (n, d = 0) => Number(n).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/\s/g, " ");

const fichiers = new Map();
const demandes = [];
const acces = {
  async json(c) { demandes.push(c); if (!fichiers.has(c)) fichiers.set(c, JSON.parse(fs.readFileSync(path.join(DIST, ...c.split("/")), "utf8"))); return fichiers.get(c); },
  maintenant: () => new Date("2026-12-15T12:00:00Z"),
};
const invisibles = new RegExp("[" + String.fromCharCode(160, 0x202f, 0x2013, 0x2014) + "]");
const adresses = new Set();
async function appeler(nom, e, a = acces) {
  const r = await O.appelerOutil(nom, e, a);
  if (typeof r.texte !== "string" || !r.texte || r.texte.length > 1500 || r.texte.endsWith("…") || invisibles.test(r.texte) || /undefined|NaN|Infinity|\[object/.test(r.texte)) cas(`${nom} ${JSON.stringify(e)} : réponse entière, sous 1 500 caractères, lisible`, false, r.texte);
  for (const m of r.texte.matchAll(/https:\/\/trouve-ton-appart\.fr(\/[^\s,;)]*)/g)) adresses.add(m[1]);
  return r;
}

// ---------- 1. Catalogue
cas("quatre outils au plus, noms uniques", OUTILS.length <= 4 && new Set(OUTILS.map((o) => o.name)).size === OUTILS.length);
for (const o of OUTILS) {
  const p = Object.entries(o.inputSchema.properties);
  cas(`${o.name} : budgets de Chrome`, o.name.length <= 30 && o.description.length <= 500 && p.every(([k, v]) => k.length <= 30 && v.description && v.description.length <= 150), p.map(([k, v]) => k + " " + (v.description || "").length));
  cas(`${o.name} : obligatoires déclarés, rien d'autre accepté`, o.inputSchema.required.every((k) => k in o.inputSchema.properties) && o.inputSchema.additionalProperties === false);
  cas(`${o.name} : lecture seule déclarée`, o.annotations.readOnlyHint === true);
  for (const e of [undefined, null, [], "x", {}, { commune: {}, lieu: [], question: 3 }, { commune: "Meaux", occupants: "beaucoup", personnes_a_charge: 0, lieu: "Belleville", pieces: "x", question: "" }]) {
    const r = await appeler(o.name, e);
    if (o.name !== "chercher_guide_logement" || !e || e.question !== 3) cas(`${o.name} : entrée ${JSON.stringify(e)} refusée ou répondue sans panne`, r.erreur === (o.name === "delai_logement_social" && e && e.commune === "Meaux" ? false : true) && !/illisibles pour le moment/.test(r.texte), r);
  }
  const panne = await appeler(o.name, { commune: "Meaux", occupants: 1, personnes_a_charge: 0, lieu: "Belleville", pieces: 1, meuble: true, question: "garant" }, { json: async () => { throw new Error("réseau"); }, maintenant: acces.maintenant });
  cas(`${o.name} : une panne dit quelle page ouvrir`, panne.erreur && /https:\/\/trouve-ton-appart\.fr\//.test(panne.texte) && !/réseau|Error/.test(panne.texte), panne);
}

// ---------- 2. Loyers : les 2 560 références de l'arrêté, une par une
const L = lire("data", "open", "encadrement-loyers-paris.json");
const ANNEES = { "Avant 1946": [1945, 1800], "1946-1970": [1946, 1970], "1971-1990": [1971, 1990], "Apres 1990": [1991, 2024] };
{
  const faux = [];
  for (const r of L.records) for (const annee of ANNEES[r.epoque]) {
    const t = (await appeler("loyer_plafond_paris", { lieu: r.quartier, pieces: r.pieces, meuble: r.meuble, annee_construction: annee })).texte;
    if (!t.includes(`${nb(r.refMajore, 2)} € par m² hors charges ; loyer de référence : ${nb(r.ref, 2)} €`)) faux.push([r.quartier, r.pieces, annee, r.meuble, t.slice(0, 200)]);
  }
  cas(`loyers : ${L.records.length} références identiques à l'arrêté`, L.records.length === 2560 && !faux.length, faux.slice(0, 2));
  const r = L.records.find((x) => x.quartier === "Belleville" && x.pieces === 2 && x.epoque === "Avant 1946" && !x.meuble);
  const e = { lieu: "Belleville", pieces: 2, meuble: false, annee_construction: 1900, surface: 50 };
  cas("loyers : au plafond, conforme", /: sous le plafond/.test((await appeler("loyer_plafond_paris", { ...e, loyer: Math.floor(r.refMajore * 50 + 1e-6) })).texte));
  cas("loyers : un euro au-dessus, dépassement", /au-dessus du plafond/.test((await appeler("loyer_plafond_paris", { ...e, loyer: Math.floor(r.refMajore * 50 + 1e-6) + 1 })).texte));
  cas("loyers : montant écrit à la française", (await appeler("loyer_plafond_paris", { ...e, surface: "50 m²", loyer: "2 400,50 €" })).texte.includes("au-dessus du plafond"));
  for (const [lieu, arr] of [["Paris 11e", "XI"], ["75011", "XI"], ["11ème arrondissement", "XI"], ["paris 1er", "I"], ["75001", "I"], ["20e", "XX"], ["Paris 2", "II"]]) {
    const l = L.records.filter((x) => x.arrondissement === arr && x.pieces === 1 && !x.meuble).map((x) => x.refMajore);
    cas(`loyers : « ${lieu} » rend la fourchette de tout l'arrondissement`, (await appeler("loyer_plafond_paris", { lieu, pieces: 1, meuble: false })).texte.includes(`${nb(Math.min(...l), 2)} à ${nb(Math.max(...l), 2)} €`));
  }
  for (const lieu of ["gare de Lyon", "Saint-Denis", "Montreuil", "Marais", "Lyon", "Paris", "Belleville Paris 11e", "75116x"]) cas(`loyers : « ${lieu} » n'est pas deviné`, (await appeler("loyer_plafond_paris", { lieu, pieces: 1, meuble: false })).erreur);
  const le = async (iso) => (await appeler("loyer_plafond_paris", e, { ...acces, maintenant: () => new Date(iso) })).texte;
  const P = lire("data", "encadrement-periode.json");
  const mois = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(" ");
  const [, j, m, a] = P.fin.match(/^(\d+)\S* (\S+) (\d{4})$/);
  const fin = Date.UTC(a, mois.indexOf(m), j);
  cas("loyers : dernier jour de la grille, pas d'avertissement", !/a pris fin/.test(await le(new Date(fin + 12 * 36e5).toISOString())));
  cas("loyers : lendemain, heure de Paris, avertissement", /a pris fin/.test(await le(new Date(fin + 24 * 36e5 - 30 * 6e4).toISOString())) && /a pris fin/.test(await le(new Date(fin + 36 * 36e5).toISOString())));
}

// ---------- 3. Délais : chaque commune du jeu DRIHL
const T = lire("data", "open", "tension-communes.json");
{
  const faux = [], secrets = [];
  for (const r of T.records) {
    const t = (await appeler("delai_logement_social", { commune: r.nom })).texte;
    if (!t.split("\n")[0].includes(r.nom)) { if (!t.includes(r.nom)) faux.push([r.nom, t.slice(0, 120)]); continue; }
    if (T.records.some((x) => x !== r && x.nom === r.nom)) continue;
    const publie = r.delaiMois != null && r.attributions >= 50;
    if (publie !== t.includes(`depuis ${nb(r.delaiMois ?? -1)} mois ou moins`)) secrets.push([r.nom, r.delaiMois, r.attributions, t.slice(0, 200)]);
  }
  cas(`délais : les ${T.records.length} communes retrouvées par leur nom`, T.records.length > 1200 && !faux.length, faux.slice(0, 3));
  cas("délais : valeur du jeu au-dessus de 50 attributions, aucun délai en dessous", !secrets.length, secrets.slice(0, 3));
  cas("délais : une lecture double du nom est dite", (await appeler("delai_logement_social", { commune: "Marly" })).texte.includes("Marly-le-Roi"));
  // Hors Île-de-France : chaque commune des départements détaillés rend sa valeur, relue dans le jeu ingéré.
  const X = lire("data", "open", "france", "delais-communes.json"), ouverts = lire("data", "departements.json").publication.delais, mauvaises = [];
  const dep = new Map(X._meta.departements.map((d) => [d.code, d]));
  let lues = 0;
  const { delaiHorsIdf } = await import(new URL("../assistant/regles.mjs", import.meta.url).href), servis = await acces.json("/data/delais-departements.json");
  for (const r of X.records.filter((x) => ouverts.includes(x.dep))) {
    // Le calcul pour toutes, l'outil entier pour une sur trente : la recherche du nom est déjà jouée sur les 34 746 communes.
    const direct = delaiHorsIdf({ n: r.nom, d: r.dep }, servis);
    const t = lues % 30 ? [`Logement social, ${r.nom} (${r.dep}) :`, ...direct.lignes, direct.source].join("\n") : (await appeler("delai_logement_social", { commune: `${r.nom} (${r.dep})` })).texte;
    const publie = r.attributions >= 50 && r.delaiMois != null, attendu = publie ? r.delaiMois : dep.get(r.dep).delaiMois;
    lues++;
    if (!t.startsWith(`Logement social, ${r.nom} (${r.dep})`) || !t.includes(`depuis ${nb(attendu)} mois ou moins`) || (!publie && !(r.attributions ? /trop peu/ : /trop petite/).test(t)) || (publie && /trop p/.test(t)) || !/calcul du site/.test(t)) mauvaises.push([r.nom, t.slice(0, 220)]);
  }
  cas(`délais hors Île-de-France : ${lues} communes des départements détaillés, valeur du jeu`, lues > 700 && !mauvaises.length, mauvaises.slice(0, 3));
  for (const [commune, d] of [["Strasbourg", "67"], ["Nice", "06"], ["Brest", "29"], ["Vitry-le-François", "51"], ["Boulogne-sur-Mer", "62"], ["Montreuil-sur-Mer", "62"]]) {
    const r = await appeler("delai_logement_social", { commune });
    cas(`délais : « ${commune} » rend le chiffre de son département, dit comme tel`, !r.erreur && r.texte.includes(`(${d})`) && /ne détaille pas encore/.test(r.texte) && r.texte.includes(`depuis ${nb(dep.get(d).delaiMois)} mois ou moins`), r);
  }
  for (const [commune, attendu] of [["Lyon 69003", "Lyon (69)"], ["Montpellier 34000", "Montpellier (34)"], ["Valence (26000)", "Valence (26)"], ["Bastia 20200", "Bastia"], ["Meaux 77100", "Meaux"]]) { const r = await appeler("delai_logement_social", { commune }); cas(`délais : « ${commune} », code postal accolé`, !r.erreur && r.texte.includes(attendu), r); }
  for (const [commune, motif] of [["Valence", "Valence (26)"], ["77100", "code postal"], ["zzz", "France métropolitaine"], ["Saint-Denis (974)", "n'est pas reconnue"]]) { const r = await appeler("delai_logement_social", { commune }); cas(`délais : « ${commune} » refusée avec son motif`, r.erreur && r.texte.includes(motif), r); }
}

// ---------- 4. Plafonds : barème relu dans plafonds.json
const B = lire("data", "plafonds.json");
for (const [commune, zone] of [["Paris 20e", "paris"], ["Montreuil", "paris"], ["Meaux", "idf"], ["Versailles", "idf"], ["Lyon", "autres"], ["Saint-Denis (11)", "autres"], ["Lyon 3e", "autres"]]) {
  for (const [occupants, charges, plus, cat] of [[1, 0, {}, "1"], [2, 0, { jeune_menage: false }, "2"], [2, 0, { jeune_menage: true }, "3"], [2, 1, {}, "3"], [3, 1, {}, "3"], [3, 2, {}, "4"], [4, 2, {}, "4"], [1, 0, { carte_invalidite: true }, "2"], [6, 4, {}, "6"]]) {
    const e = { commune, occupants, personnes_a_charge: charges, ...plus };
    const g = (t) => B.hlm.plafonds[t][zone][cat];
    const nom = `plafonds ${commune} ${JSON.stringify(e)}`;
    const t = (await appeler("plafonds_logement_social", e)).texte;
    cas(nom + " : trois montants du barème", B.hlm.types.every((x) => t.includes(`- ${x.label} : ${nb(g(x.id))} €`)), t);
    cas(nom + " : au plafond PLS, sous les plafonds", /: sous les plafonds du logement social/.test((await appeler("plafonds_logement_social", { ...e, revenu_fiscal_reference: g("PLS") })).texte));
    cas(nom + " : un euro de plus, au-dessus", /: au-dessus des plafonds du logement social/.test((await appeler("plafonds_logement_social", { ...e, revenu_fiscal_reference: g("PLS") + 1 })).texte));
  }
}
// Zone du logement intermédiaire : attendue dans le jeu ingéré, une commune par zone et hors d'Île-de-France.
{
  const M = lire("data", "open", "communes-metropole.json");
  for (const [nom, dep] of [["Nice", "06"], ["Toulouse", "31"], ["Limoges", "87"], ["Guéret", "23"], ["Annecy", "74"]]) {
    const z = M._meta.zones[M.communes[dep].find((c) => c[0] === nom)[1]];
    const t = (await appeler("plafonds_logement_social", { commune: nom, occupants: 1, personnes_a_charge: 0, revenu_fiscal_reference: 32000 })).texte;
    const lli = (B.lli.plafonds[z] || {})["personne-seule"];
    cas(`plafonds : ${nom} (${dep}), zone ${z}`, lli ? t.includes(`(LLI) : ${nb(lli)} €`) : t.includes("ne publie pas de plafond dans cette commune"), t);
  }
  // Chaque commune de métropole, demandée par son nom et son département, rend une seule réponse et la bonne zone.
  const { communesMetropole } = await import(new URL("../assistant/regles.mjs", import.meta.url).href);
  const servi = await acces.json("/data/communes-plafonds.json"), perdues = [];
  let vues = 0;
  for (const [d, l] of Object.entries(M.communes)) for (const [nom, z] of l) {
    const r = communesMetropole(`${nom} (${d})`, servi);
    vues++;
    if (r.length !== 1 || r[0].n !== nom || r[0].d !== d || r[0].zl !== M._meta.zones[z]) perdues.push(`${nom} (${d})`);
  }
  cas(`communes : les ${vues} de métropole retrouvées par leur nom et leur département`, vues > 34000 && !perdues.length, perdues.slice(0, 5));
  const s = await appeler("plafonds_logement_social", { commune: "Valence", occupants: 1, personnes_a_charge: 0 });
  cas("plafonds : nom porté par plusieurs communes, le département est demandé", s.erreur && /Plusieurs communes/.test(s.texte) && /Précisez le département/.test(s.texte), s);
  cas("plafonds : Saint-Denis reste celle d'Île-de-France, les autres sont dites", /Saint-Denis \(93\)/.test((await appeler("plafonds_logement_social", { commune: "Saint-Denis", occupants: 1, personnes_a_charge: 0 })).texte) && /Saint-Denis \(11\)/.test((await appeler("plafonds_logement_social", { commune: "Saint-Denis", occupants: 1, personnes_a_charge: 0 })).texte));
  const evry = await appeler("plafonds_logement_social", { commune: "Évry", occupants: 1, personnes_a_charge: 0 });
  cas("plafonds : « Évry » a deux lectures, les deux sont dites", evry.erreur && /Évry-Courcouronnes \(91\)/.test(evry.texte) && /Évry \(89\)/.test(evry.texte), evry);
  // Le département donné l'emporte sur les noms d'usage franciliens (Boulogne, Vitry, Montigny, Neuilly).
  for (const [saisie, propose] of [["Boulogne (62)", "Boulogne-sur-Mer (62)"], ["Vitry (51)", "Vitry-le-François (51)"], ["Neuilly 03", "(03)"], ["Saint-Denis (974)", "non reconnue"]]) {
    const r = await appeler("plafonds_logement_social", { commune: saisie, occupants: 1, personnes_a_charge: 0 });
    cas(`plafonds : « ${saisie} » ne répond pas pour l'Île-de-France`, r.erreur && !/\((92|93|94)\)/.test(r.texte) && (propose === "non reconnue" || r.texte.includes(propose)), r);
  }
  // Une commune d'ailleurs n'est jamais remplacée par une francilienne de même nom.
  for (const saisie of ["Boulogne (62)", "Boulogne-sur-Mer", "Vitry-le-François", "Montreuil (62)", "Saint-Denis (974)", "Saint-Denis (11)"]) {
    const r = await appeler("delai_logement_social", { commune: saisie });
    cas(`délais : « ${saisie} » ne répond pas pour l'Île-de-France`, !/\((92|93|94)\) :|DRIHL/.test(r.texte), r);
  }
  for (const [saisie, nom] of [["Vitry", "Vitry-sur-Seine"], ["Évry", "Évry-Courcouronnes"], ["Montreuil", "Montreuil"], ["Boulogne", "Boulogne-Billancourt"], ["Saint-Denis (93)", "Saint-Denis"]]) {
    const r = await appeler("delai_logement_social", { commune: saisie });
    cas(`délais : « ${saisie} » reste compris`, !r.erreur && r.texte.includes(`Logement social, ${nom}`), r);
  }
  cas("plafonds : « Nogent-sur-Seine » répond du premier coup", /Nogent-sur-Seine \(10\)/.test((await appeler("plafonds_logement_social", { commune: "Nogent-sur-Seine", occupants: 1, personnes_a_charge: 0 })).texte.split("\n")[0]));
  cas("plafonds : « Vitry (94) » reste compris", /Vitry-sur-Seine \(94\)/.test((await appeler("plafonds_logement_social", { commune: "Vitry (94)", occupants: 1, personnes_a_charge: 0 })).texte));
  cas("plafonds : « Aix » village, Aix-en-Provence est signalée", /Aix-en-Provence \(13\)/.test((await appeler("plafonds_logement_social", { commune: "Aix", occupants: 1, personnes_a_charge: 0 })).texte));
  cas("plafonds : nom d'usage francilien compris", /Vitry-sur-Seine \(94\)/.test((await appeler("plafonds_logement_social", { commune: "Vitry", occupants: 1, personnes_a_charge: 0 })).texte));
}
cas("plafonds : couple sans précision, le cas du jeune ménage est signalé", /55 ans/.test((await appeler("plafonds_logement_social", { commune: "Meaux", occupants: 2, personnes_a_charge: 0 })).texte));
for (const e of [{ occupants: 2, personnes_a_charge: 2 }, { occupants: 0, personnes_a_charge: 0 }, { occupants: 1.5, personnes_a_charge: 0 }, { occupants: 1, personnes_a_charge: 0, revenu_fiscal_reference: -5 }, { occupants: 3, personnes_a_charge: 1, jeune_menage: true }, { occupants: 1 }]) { const r = await appeler("plafonds_logement_social", { commune: "Meaux", ...e }); cas(`plafonds : ${JSON.stringify(e)} refusé avec son motif`, r.erreur && !/pour le moment/.test(r.texte), r); }

// ---------- 5. Guides
for (const [q, numero] of [["je dors dans ma voiture ce soir", "115"], ["mon mari me bat", "3919"], ["je veux mourir", "3114"], ["i am homeless", "115"]]) {
  demandes.length = 0;
  const t = (await appeler("chercher_guide_logement", { question: q })).texte;
  cas(`guides : « ${q} » rend d'abord le ${numero}`, t.includes(numero) && !demandes.length, t);
}
for (const g of lire("data", "guides.json")) {
  const t = (await appeler("chercher_guide_logement", { question: g.h1 })).texte;
  cas(`guides : ${g.slug} trouvé par son titre, avec son essentiel`, t.split("\n")[1].endsWith(`/guides/${g.slug}/`) && t.includes(g.tldr[0].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").slice(0, 60)), t);
}
if (process.argv.includes("--questions")) {
  const Q = lire("agents", "questions.json"), A = await acces.json("/data/agents.json");
  for (const [serie, minimum] of [["reglage", 1], ["neuves", 1], ["controle", 0.9]]) {
    const manques = Q[serie].filter(([q, ...att]) => { const l = O.classerPages(A.pages, q, A.synonymes).slice(0, 3).map((p) => p.url); return att[0] === null ? l.length : !att.some((a) => l.includes(a)); });
    console.log(`Questions, série ${serie} : ${Q[serie].length - manques.length} sur ${Q[serie].length} avec la bonne page dans les trois.`);
    cas(`questions ${serie}`, manques.length <= Q[serie].length * (1 - minimum), manques);
  }
}

// ---------- 6. Enregistrement dans un faux navigateur
{
  const evenements = [], gardes = {};
  const monter = (registerTool, plus = {}) => { globalThis.document = { modelContext: { registerTool }, ...plus }; };
  Object.assign(globalThis, { window: { clarity: (...a) => evenements.push(a) }, localStorage: { getItem: (k) => gardes[k] ?? null } });
  globalThis.fetch = async (c) => ({ ok: true, json: () => acces.json(c) });
  const vus = [];
  monter(async (o, { signal }) => { vus.push({ o, signal }); });
  await W.demarrer();
  cas("navigateur : tous les outils enregistrés", vus.map((v) => v.o.name).join() === OUTILS.map((o) => o.name).join() && vus.every((v) => !v.signal.aborted));
  const texte = await vus[3].o.execute({ question: "je n'ai pas de garant" }, {});
  cas("navigateur : l'outil rend un texte", typeof texte === "string" && texte.includes("/guides/visale/"), texte);
  cas("mesure : rien sans accord", !evenements.length);
  gardes["tta-consent"] = JSON.stringify({ c: "denied", t: 1 }); await vus[3].o.execute({ question: "garant" }, {});
  cas("mesure : rien après un refus", !evenements.length);
  gardes["tta-consent"] = JSON.stringify({ c: "granted", t: 1 }); await vus[3].o.execute({ question: "secret" }, {});
  cas("mesure : après accord, le nom de l'outil et rien d'autre", JSON.stringify(evenements) === '[["event","agent_chercher_guide_logement"]]', evenements);
  const avert = console.warn; console.warn = () => {};
  const signaux = [];
  monter(async (o, { signal }) => { signaux.push(signal); if (o.name === OUTILS[2].name) throw new Error("refusé"); });
  await W.demarrer();
  console.warn = avert;
  cas("navigateur : un refus retire tous les outils", signaux.length === 4 && signaux.every((s) => s.aborted));
  let affichee; const tard = [];
  monter(async (o) => { tard.push(o.name); }, { prerendering: true, addEventListener: (n, f) => { affichee = f; } });
  const attente = W.demarrer();
  await new Promise((ok) => setTimeout(ok, 10));
  const avant = tard.length; if (affichee) affichee(); await attente;
  cas("navigateur : une page pré-rendue attend d'être affichée", avant === 0 && tard.length === 4);
  globalThis.document = {}; await W.demarrer();
  cas("navigateur sans WebMCP : rien ne casse", true);
}

// ---------- 6 bis. Connecteur MCP, annonce et champ du pied de page
{
  const SRV = await charger("agents/serveur.mjs"), mcp = await charger("../functions/mcp/index.js"), carte = await charger("../functions/mcp/server-card.js");
  const ouvertes = [];
  const ASSETS = { fetch: async (u) => { const c = new URL(u.url || u).pathname; ouvertes.push(c); const f = path.join(DIST, ...c.split("/").filter(Boolean)); return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response("absent", { status: 404 }); } };
  const journal = [], dire = console.log;
  const post = async (corps, env = { ASSETS }) => { console.log = (t) => journal.push(String(t)); try { return await (await mcp.onRequest({ request: new Request(SRV.ADRESSE_MCP, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...corps }) }), env })).json(); } finally { console.log = dire; } };
  const outil = async (name, args, env) => (await post({ method: "tools/call", params: { name, arguments: args } }, env)).result;
  cas("connecteur : s'ouvre sous son nom", (await post({ method: "initialize", params: { protocolVersion: "2025-06-18" } })).result?.serverInfo?.name === SRV.SERVEUR.name);
  cas("connecteur : mêmes outils que le navigateur", (await post({ method: "tools/list" })).result?.tools?.map((o) => o.name).join() === OUTILS.map((o) => o.name).join());
  for (const [n, e] of [["delai_logement_social", { commune: "Saint-Denis" }], ["plafonds_logement_social", { commune: "Créteil", occupants: 3, personnes_a_charge: 1 }], ["chercher_guide_logement", { question: "je n'ai pas de garant" }]]) {
    const r = await outil(n, e), nav = (await O.appelerOutil(n, e, acces)).texte;
    cas(`connecteur : ${n} répond comme dans le navigateur, au moins aussi complet`, !r.isError && r.content[0].text.length >= nav.length && r.content[0].text.split("\n")[0] === nav.split("\n")[0] && !r.content[0].text.endsWith("…"), r.content[0].text);
  }
  const longue = (await O.appelerOutil("delai_logement_social", { commune: "Paris 11e" }, { ...acces, max: 20000 })).texte, courte = (await O.appelerOutil("delai_logement_social", { commune: "Paris 11e" }, acces)).texte;
  cas("connecteur : le budget du navigateur ne retire aucun lien", longue.split("https://").length >= courte.split("https://").length && longue.split("\n").filter((l) => /^- .*à vol|^- .*adresse/.test(l)).every((l) => l.includes("https://")), longue);
  cas("connecteur : une détresse reçoit les numéros", /\b115\b/.test((await outil("chercher_guide_logement", { question: "je dors dehors ce soir" })).content[0].text));
  journal.length = 0; await outil("chercher_guide_logement", { question: "secret de famille" });
  cas("connecteur : journal sans question ni réponse", journal.length === 1 && !/secret|famille|https/.test(journal[0]) && journal[0].includes("chercher_guide_logement"), journal);
  const panne = await outil("delai_logement_social", { commune: "Meaux" }, { ASSETS: { fetch: async () => new Response("x", { status: 500 }) } });
  cas("connecteur : une panne dit quelle page ouvrir", panne.isError === true && /logement-social\/delais/.test(panne.content[0].text), panne);
  cas("connecteur : ne lit que des données publiées", ouvertes.every((c) => /^\/data\/[a-z-]+\.json$/.test(c)), ouvertes);
  cas("carte : mène au connecteur", (await (await carte.onRequest({ request: new Request(SRV.ADRESSE_CARTE) })).json()).remotes[0].url === SRV.ADRESSE_MCP);
  const ard = JSON.parse(fs.readFileSync(path.join(DIST, ".well-known", "ard.json"), "utf8")).entries[0];
  cas("annonce : mène à la carte, nomme les outils", ard.url === SRV.ADRESSE_CARTE && ard.capabilities.join() === OUTILS.map((o) => o.name).join() && ard.representativeQueries.length >= 2 && ard.version === SRV.SERVEUR.version, ard);

  const trouver = (q, l) => O.chercherPages(acces, q, l);
  const fr = await trouver("je n'ai pas de garant", "fr"), en = await trouver("guarantor", "en");
  cas("champ : trois pages au plus, dans la langue de la page d'abord", fr.pages.length > 0 && fr.pages.length <= 3 && fr.pages[0].langue === "fr" && en.pages[0].langue === "en", [fr.pages.map((p) => p.url), en.pages.map((p) => p.url)]);
  const rue = await trouver("je dors dehors ce soir", "fr");
  cas("champ : une détresse reçoit les numéros, pas des guides", rue.urgence?.appels.includes("115") && !rue.pages.length, rue);
  cas("champ : rien trouvé, rien d'inventé", !(await trouver("xqzt", "fr")).pages.length);

  // Le champ rendu, avec un faux document : textes et liens produits
  const noeud = (nom) => ({ nom, attributs: {}, enfants: [], setAttribute(k, v) { this.attributs[k] = v; }, append(...e) { this.enfants.push(...e); }, replaceChildren(...e) { this.enfants = e; }, get innerText() { return this.enfants.map((e) => (typeof e === "string" ? e : e.innerText)).join(" "); } });
  const liens = (n) => (typeof n === "string" ? [] : [...(n.nom === "a" ? [n.attributs.href] : []), ...n.enfants.flatMap(liens)]);
  const P = await charger("agents/pied.mjs"), garde = { document: globalThis.document, fetch: globalThis.fetch };
  const jouer = async (q, lang) => { const zone = noeud("div"); globalThis.document = { createElement: noeud, documentElement: { lang } }; globalThis.fetch = async (c) => ({ ok: true, json: () => acces.json(c) }); await P.repondre({ querySelector: () => zone, elements: { q: { value: q } } }); return { texte: zone.innerText, liens: liens(zone) }; };
  const a = await jouer("je n'ai pas de garant", "fr"), b = await jouer("je dors dehors ce soir", "fr"), c = await jouer("  ", "fr"), d = await jouer("guarantor", "en");
  cas("champ affiché : des guides puis la recherche complète", a.liens.includes("/guides/visale/") && a.liens.at(-1).startsWith("/recherche/?q=je"), a);
  cas("champ affiché : chaque numéro s'appelle d'un toucher", ["tel:115", "tel:17", "tel:112", "tel:15"].every((x) => b.liens.includes(x)) && !b.liens.includes("tel:24"), b);
  cas("champ affiché : apostrophes courbes, pas de ponctuation seule en début de ligne", !/'| [:;!?]/.test(a.texte + b.texte) && a.texte.includes(String.fromCharCode(0x2019)), [a.texte, b.texte]);
  cas("champ affiché : question vide, une aide et aucun lien", /Écrivez votre question/.test(c.texte) && !c.liens.length, c);
  cas("champ affiché : page anglaise, mots anglais", /Search the whole site/.test(d.texte) && d.liens[0].startsWith("/en/"), d);
  globalThis.fetch = garde.fetch; if (garde.document === undefined) delete globalThis.document; else globalThis.document = garde.document;
}

// ---------- 7. Jetons d'essai
{
  const jeton = (o) => { const t = Buffer.from(JSON.stringify({ origin: "https://trouve-ton-appart.fr:443", feature: "WebMCP", expiry: Math.floor(Date.now() / 1000) + 90 * 86400, ...o })); const l = Buffer.alloc(4); l.writeUInt32BE(t.length); return Buffer.concat([Buffer.alloc(65, 3), l, t]).toString("base64"); };
  const poser = (j) => C.balisesEssai([{ navigateur: "Chrome", jeton: j }], "https://trouve-ton-appart.fr");
  const jette = (f) => { try { f(); return false; } catch { return true; } };
  const avert = console.warn; let dit = 0; console.warn = () => { dit++; };
  cas("jeton valable : servi en balise", poser(jeton({})).startsWith('<meta http-equiv="origin-trial"') && !dit);
  cas("jeton expiré : retiré avec un avertissement", poser(jeton({ expiry: 1 })) === "" && dit === 1);
  console.warn = avert;
  cas("jeton d'une autre adresse, d'une autre fonction ou illisible : build arrêté", jette(() => poser(jeton({ origin: "https://exemple.fr:443" }))) && jette(() => poser(jeton({ feature: "Autre" }))) && jette(() => poser("abc")));
}

// ---------- 8. Ce qui est servi
{
  const pages = [];
  (function parcourir(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory() || (e.isSymbolicLink() && fs.lstatSync(p).isDirectory())) parcourir(p); else if (e.name.endsWith(".html")) pages.push(p); } })(DIST);
  const sans = pages.filter((p) => fs.readFileSync(p, "utf8").split('import("/agents/webmcp.js")').length !== 2);
  cas(`les ${pages.length} pages chargent les outils une fois`, pages.length > 70 && !sans.length, sans);
  const champ = pages.filter((p) => { const h = fs.readFileSync(p, "utf8"), n = h.split('toolname="trouver_un_guide"').length; const l = (h.match(/<html lang="(\w+)"/) || [])[1]; return n !== 2 || !h.includes(l === "en" ? ">Find a guide</label>" : ">Trouver un guide</label>") || !h.includes('class="container foot-recherche" action="/recherche/" method="get" data-clarity-mask="true"'); });
  cas("champ « Trouver un guide » : une fois par page, dans sa langue, masqué à la mesure", !champ.length, champ);
  for (const f of ["webmcp", "catalogue", "outils", "pied"]) { const t = fs.readFileSync(path.join(DIST, "agents", f + ".js"), "utf8"); cas(`agents/${f}.js : sans commentaire ni import en .mjs`, !/^\s*(\/\/|\/\*)/m.test(t) && !t.includes('.mjs"')); }
  const ancres = new Map(), mortes = [];
  for (const a of adresses) {
    const [chemin, ancre] = a.split("#");
    const f = path.join(DIST, ...chemin.split("/").filter(Boolean), "index.html");
    if (!ancres.has(f)) ancres.set(f, fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
    const h = ancres.get(f);
    if (h === null || (ancre && !h.includes(`id="${ancre}"`))) mortes.push(a);
  }
  cas(`les ${adresses.size} adresses données dans les réponses existent, ancres comprises`, adresses.size > 100 && !mortes.length, mortes.slice(0, 5));
}

for (const r of rates) console.log("ROUGE " + r);
console.log(`Outils pour agents : ${bons} cas verts, ${rates.length} en défaut.`);
process.exit(rates.length ? 1 : 0);
