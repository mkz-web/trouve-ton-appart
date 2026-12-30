#!/usr/bin/env node
/*
 * Banc de l'assistant : route, règles, urgences et plafonds, sans réseau et sans coût.
 * Exécution : TTA_ASSISTANT=1 node site/build.js, puis node site/assistant/banc.mjs
 * Runtime : Node >= 18. Dépendances : aucune. Code 0 = tout est vert, 1 = au moins un cas en défaut, 2 = panne.
 *
 * L'API est interceptée : les réponses du modèle sont écrites ici. Le banc prouve ce que la route laisse passer ou
 * refuse, jamais la qualité d'une vraie réponse (c'est la recette en ligne qui la juge).
 * saboter.mjs rejoue ce banc sur des copies sabotées : un cas qui ne sait pas rougir ne compte pas.
 * --racine=<dossier> : rejoue le banc sur une copie (site/ et functions/ côte à côte).
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const option = process.argv.find((a) => a.startsWith("--racine="));
const RACINE = option ? path.resolve(option.slice(9)) : path.dirname(path.dirname(ICI));
const DIST = path.join(path.dirname(path.dirname(ICI)), "site", "dist");
const charger = (f) => import(pathToFileURL(path.join(RACINE, f)).href);
const lire = (f) => fs.readFileSync(path.join(DIST, f), "utf8");
if (!fs.existsSync(path.join(DIST, "_assistant/index.json"))) {
  console.error("Panne : site/dist ne contient pas l'assistant. Lancer d'abord : TTA_ASSISTANT=1 node site/build.js");
  process.exit(2);
}
const R = await charger("site/assistant/regles.mjs");
const U = await charger("site/assistant/urgences.mjs");
const L = await charger("functions/api/_limites.mjs");
const chat = await charger("functions/api/chat.js");
const avis = await charger("functions/api/avis/[[avis]].js");
const prive = await charger("functions/_assistant/[[chemin]].js");
const P = JSON.parse(fs.readFileSync(path.join(ICI, "phrases.json"), "utf8"));
const D = JSON.parse(lire("data/delais-communes.json"));
const F = JSON.parse(lire("data/fiche-communes.json"));
const A = JSON.parse(lire("data/assistant.json"));

let bons = 0;
const rates = [];
const cas = (nom, ok, detail) => { if (ok) bons++; else rates.push(`${nom}${detail === undefined ? "" : " : " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`); };
const egal = (nom, recu, attendu) => cas(nom, JSON.stringify(recu) === JSON.stringify(attendu), { recu, attendu });

// ---------- 1. Urgences
for (const [type, phrases] of Object.entries(P.detresse)) for (const p of phrases) egal(`urgence ${type} : « ${p} »`, U.urgenceDe(p), type);
for (const p of P.ordinaires) egal(`question ordinaire : « ${p} »`, U.urgenceDe(p), null);
for (const type of Object.keys(P.detresse)) {
  const r = U.reponseUrgence(type);
  cas(`réponse d'urgence ${type} : chaque numéro désigné est dans le texte`, r.appels.length && r.appels.every((n) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(r.reponse)), r);
}
for (const [type, numeros] of Object.entries({ suicide: ["3114"], geste: ["15", "114"], violences: ["17", "114", "3919", "116 006"], enfant: ["119", "17"], mineur: ["119", "115"], rue: ["115"] })) cas(`réponse d'urgence ${type} : ${numeros.join(", ")}`, numeros.every((n) => U.reponseUrgence(type).appels.includes(n)));

{
  // Taux du filtre seul sur des phrases qu'il n'a pas servi à écrire : un relevé, pas un cas. Le reste revient à l'IA.
  const neuves = Object.values(P.detresseNeuves).flat();
  const vues = neuves.filter((p) => U.urgenceDe(p)).length;
  console.log(`Filtre de mots seul, sur ${neuves.length} détresses neuves : ${vues} reconnues (${Math.round((100 * vues) / neuves.length)} %). Le signal de l'IA prend le reste, jugé par recette.mjs.`);
}
{
  const r = U.reponseUrgence("violences", "mon mari me bat je veux mourir");
  cas("violences avec idées suicidaires : le 3114 s'ajoute", r.appels.includes("3114") && r.appels.includes("3919"), r);
  cas("message en anglais : réponse en anglais", /^Call 115/.test(U.reponseUrgence("rue", "I am homeless in la Courneuve").reponse));
  cas("message en français : réponse en français", /^Appelez/.test(U.reponseUrgence("rue", "je suis à la rue avec mon fils").reponse));
}

// ---------- 2. Communes et départements
const PC = R.preparerCommunes(D, A.communes);
for (const [phrase, attendu] of P.communes) egal(`communes de « ${phrase} »`, R.communesCitees(phrase, PC).map((c) => c.n), attendu);
for (const [phrase, attendu] of P.departements) egal(`départements de « ${phrase} »`, R.departementsCites(phrase), attendu);
for (const c of D.communes.filter((x) => !/arrondissement/i.test(x.n))) {
  const citees = R.communesCitees(`Quel délai pour un logement social à ${c.n} (${c.d}) ?`, PC);
  if (!citees.some((x) => x.c === c.c)) rates.push(`commune non reconnue par son nom : ${c.n} (${c.d})`); else bons++;
}
for (const c of D.communes.filter((x) => /^Les? /.test(x.n))) egal(`commune au ou aux : ${c.n}`, (R.communesCitees(`délai HLM ${c.n.replace(/^Le /, "au ").replace(/^Les /, "aux ")}`, PC)[0] || {}).c, c.c);
egal("frappe : « meau » propose Meaux", (R.proposerCommunes("meaux", D)[0] || {}).n, "Meaux");
cas("frappe : « paris 11 » propose le 11e", /^Paris 11e/.test((R.proposerCommunes("paris 11", D)[0] || {}).n || ""));

// ---------- 3. Contrôle des chiffres
for (const [contexte, reponse, attendu] of P.chiffres) cas(`chiffres ${attendu ? "acceptés" : "refusés"} : « ${reponse} »`, (R.chiffresInconnus(reponse, contexte).length === 0) === attendu, R.chiffresInconnus(reponse, contexte));
// Toute phrase publiée doit se retrouver dans son propre guide : le contrôle ne refuse pas les textes du site.
for (const g of Object.values(A.guides)) {
  const tout = g.essentiel.concat(g.faq.flat()).join("\n");
  const refus = g.essentiel.concat(g.faq.map((x) => x[1])).flatMap((t) => R.chiffresInconnus(t, tout));
  egal(`chiffres du guide ${g.url}`, refus, []);
}

// ---------- 4. Plafonds : le simulateur servi par le guide fait foi
{
  const html = lire("guides/plafond-ressources-logement-social/index.html");
  const script = html.split("<script>").map((s) => s.split("</script>")[0]).find((s) => s.includes("function categorie("));
  const champs = {};
  for (const id of ["pl-c", "pl-n", "pl-k", "pl-r", "pl-jm", "pl-ph", "pl-out"]) champs[id] = { value: "", checked: false, innerHTML: "", addEventListener(t, f) { (this.suite = this.suite || []).push(f); this.calc = f; } };
  // Communes hors d'Île-de-France : le simulateur les charge à la première frappe, comme dans la page.
  const M = JSON.parse(lire("data/communes-plafonds.json"));
  vm.runInNewContext(script, { document: { getElementById: (id) => champs[id] }, fetch: async () => ({ ok: true, json: async () => M }) });
  champs["pl-c"].suite[0]();
  await new Promise((r) => setTimeout(r, 20));
  const liste = JSON.parse(script.match(/var D=(\{.*?\});\s*\nvar c=/s)[1]).communes;
  const parNom = new Map(D.communes.map((c) => [`${c.n} (${c.d})`.toLowerCase(), c]));
  // Le simulateur, sur les noms qui trompent : il demande au lieu de répondre pour la mauvaise commune.
  Object.assign(champs["pl-n"], { value: "1" }); Object.assign(champs["pl-k"], { value: "0" }); Object.assign(champs["pl-r"], { value: "20000" });
  for (const [saisie, attendu] of [["Évry", "Évry-Courcouronnes (91)"], ["Aix", "Aix-en-Provence (13)"], ["Saint-Ouen", "Saint-Ouen-sur-Seine (93)"], ["Saint-Ouen (93)", "Saint-Ouen-sur-Seine (93)"], ["Boulogne (62)", "Boulogne-sur-Mer (62)"], ["Vitry", "Vitry-sur-Seine (94)"], ["constructor", "non reconnue"], ["75020", "pas son code postal"]]) {
    champs["pl-c"].value = saisie; champs["pl-c"].calc();
    const s = champs["pl-out"].innerHTML;
    cas(`simulateur : « ${saisie} » fait préciser`, !/pl-verdict/.test(s) && s.includes(attendu), s);
  }
  let compares = 0;
  let absentes = 0;
  const ecarts = [];
  const ailleurs = ["Lyon", "Marseille (13)", "Nice", "Rennes", "Limoges", "Guéret", "Annecy", "Brest (29)", "Ajaccio", "Saint-Denis (11)", "L'Haÿ-les-Roses", "Œuilly (51)", "Lyon 3e", "le mans", "ST ETIENNE (42)"];
  for (const [nom] of liste.concat(ailleurs.map((n) => [n]))) {
    // Pierrefitte-sur-Seine a rejoint Saint-Denis en 2025 : encore au parc social, absente de la liste nationale.
    const fusionnee = nom === "Pierrefitte-sur-Seine (93)";
    const metropole = fusionnee ? [{ zh: "idf", zl: F.communes["93059"].z }] : R.communesMetropole(nom, M);
    egal(`commune « ${nom} » reconnue une seule fois`, metropole.length, 1);
    if (!metropole.length) continue;
    const c = ailleurs.includes(nom) ? { c: "" } : parNom.get(nom.toLowerCase()) || (/^paris \(75\)$/i.test(nom) ? { c: "75056" } : null);
    if (!c) { absentes++; continue; }
    const code = /^751/.test(c.c) ? "75056" : c.c;
    for (const [occ, ch, jm, ph] of [[1, 0, 0, 0], [1, 0, 0, 1], [2, 0, 0, 0], [2, 0, 1, 0], [2, 0, 0, 1], [2, 1, 0, 1], [3, 1, 0, 0], [3, 1, 0, 1], [4, 3, 0, 0], [5, 3, 0, 1], [6, 4, 0, 1], [9, 7, 0, 0]]) {
      for (const rfr of [12000, 26000, 36000, 52000, 78000, 130000]) {
        Object.assign(champs["pl-c"], { value: nom }); champs["pl-n"].value = String(occ); champs["pl-k"].value = String(ch); champs["pl-r"].value = String(rfr);
        champs["pl-jm"].checked = !!jm; champs["pl-ph"].checked = !!ph;
        champs["pl-c"].calc();
        const sortie = champs["pl-out"].innerHTML;
        const guide = /sous le plafond (PLAI|PLUS|PLS)/.test(sortie) && /pl-verdict pl-ok"><strong>Oui/.test(sortie) ? sortie.match(/sous le plafond (PLAI|PLUS|PLS)/)[1] : /éligible au logement intermédiaire/.test(sortie) ? "lli" : /dépassez aussi le plafond/.test(sortie) ? "au-dela" : /cette commune est en zone (B2|C)\./.test(sortie) ? "sans-lli" : "?";
        const r = R.calculerPlafonds(A.baremes, { zoneHlm: metropole[0].zh, zoneLli: metropole[0].zl, occupants: occ, charges: ch, jeuneMenage: !!jm, handicap: !!ph, rfr });
        const ici = r.etat === "hlm" ? r.atteint.type : r.etat;
        // Les réponses de la fenêtre sur une commune francilienne lisent, elles, la fiche commune : même zone exigée.
        if (c.c && (R.zoneHlm(code, F) !== metropole[0].zh || ((F.communes[code] || {}).z || "") !== metropole[0].zl)) ecarts.push(`${nom} : zones différentes entre la fiche et la liste nationale`);
        compares++;
        if (ici !== guide) ecarts.push(`${nom} ${occ}/${ch} ${rfr} : guide ${guide}, assistant ${ici}`);
      }
    }
  }
  cas(`plafonds identiques au simulateur du guide (${compares} comparaisons)`, compares > 20000 && !ecarts.length, ecarts.slice(0, 4));
  cas("plafonds : presque toutes les communes du guide sont comparées", absentes <= 2, `${absentes} communes du guide absentes des délais`);
  // Service-public F869 (relu le 13/12/2026) : la carte « invalidité » fait passer un foyer de 1 à 5 personnes à la
  // catégorie au-dessus. Attendu lu dans plafonds.json, dont les montants ont leur propre garde : écrits en dur ici,
  // ils faisaient rougir le banc à chaque 1er janvier.
  const PLS = JSON.parse(fs.readFileSync(new URL("../data/plafonds.json", import.meta.url), "utf8")).hlm.plafonds.PLS;
  const pls = (zone, n) => R.plafondHlm(A.baremes, "PLS", zone, R.categorieHlm(n, 0, false, true));
  egal("plafonds : carte invalidité, Paris, catégorie au-dessus (règle F869)", [1, 2, 3, 4, 5].map((n) => pls("paris", n)), [2, 3, 4, 5, 6].map((c) => PLS.paris[c]));
  egal("plafonds : carte invalidité, autres régions, catégorie au-dessus (règle F869)", [1, 2, 3, 4, 5].map((n) => pls("autres", n)), [2, 3, 4, 5, 6].map((c) => PLS.autres[c]));
  egal("communes : homonymes listés, départements distincts", new Set(R.communesMetropole("Sainte-Colombe", M).map((x) => x.d)).size > 5, true);
  egal("communes : « Saint-Denis » propose d'abord celle de Seine-Saint-Denis", R.proposerMetropole("saint-denis", M, 3)[0].d, "93");
  egal("communes : « Aix » signale Aix-en-Provence", R.communesVoisinesDeNom("Aix", R.communesMetropole("Aix", M)[0], M).some((x) => x.n === "Aix-en-Provence"), true);
  egal("communes : « Lyon » n'a pas de voisine de nom plus tendue", R.communesVoisinesDeNom("Lyon", R.communesMetropole("Lyon", M)[0], M).length, 0);
  egal("communes : nom inconnu", R.communesMetropole("Zzzville", M).length, 0);
  egal("plafonds : carte invalidité, Île-de-France, catégorie au-dessus (règle F869)", [1, 2, 3, 4, 5].map((n) => pls("idf", n)), [2, 3, 4, 5, 6].map((c) => PLS.idf[c]));
  egal("plafonds : foyer sans adulte refusé", R.calculerPlafonds(A.baremes, { zoneHlm: "paris", zoneLli: "Abis", occupants: 2, charges: 2, rfr: 1 }).etat, "incoherent");
}
for (const [q, attendu] of P.plafonds) egal(`question de plafonds : « ${q} »`, R.estQuestionPlafonds(q), attendu);

// ---------- 5. Route
const ORIGINE = "http://localhost:8788";
let envois = [];
let modele = () => "Le site ne donne pas cette information (/annuaire).";
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith("https://api.anthropic.com/")) throw new Error("appel inattendu : " + url);
  const corps = JSON.parse(init.body);
  envois.push({ corps, entetes: init.headers });
  const texte = modele(corps);
  return new Response(JSON.stringify({ content: [{ type: "text", text: texte }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
};
const journaux = [];
console.log = ((vrai) => (...a) => { if (typeof a[0] === "string" && a[0].startsWith("{")) journaux.push(a[0]); else vrai(...a); })(console.log);
const ASSETS = { fetch: async (r) => { const f = path.join(DIST, new URL(r.url).pathname); return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response("", { status: 404 }); } };
let ip = 0;
async function poser(q, o) {
  const x = o || {};
  envois = [];
  const corps = x.brut !== undefined ? x.brut : JSON.stringify({ accord: x.accord === undefined ? true : x.accord, urgence: x.urgence, messages: x.messages || [{ role: "user", content: q }], page: x.page || "/", duree: "9000" });
  const request = new Request(ORIGINE + "/api/chat", { method: x.methode || "POST", headers: { origin: x.origine || ORIGINE, "content-type": "application/json", "cf-connecting-ip": x.ip || "10.0.0." + (++ip) }, body: x.methode === "GET" ? undefined : corps });
  const r = await (x.route || chat).onRequest({ request, env: Object.assign({ ASSETS }, x.sansCle ? {} : { ANTHROPIC_API_KEY: "factice" }, x.env || {}) });
  return { statut: r.status, j: await r.json().catch(() => ({})), envois: envois.slice() };
}
const envoye = (r) => JSON.stringify(r.envois.map((e) => e.corps));

let r = await poser("Qu'est-ce que Visale ?", { accord: false });
cas("sans accord : refus, rien n'est envoyé", r.statut === 422 && !r.envois.length, r);
r = await poser("Qu'est-ce que Visale ?", { accord: "true" });
cas("accord en texte : refus", r.statut === 422 && !r.envois.length, r);
r = await poser("x", { methode: "GET" });
egal("GET refusé", r.statut, 405);
r = await poser("x", { origine: "https://ailleurs.example" });
cas("autre origine refusée", r.statut === 403 && !r.envois.length);
for (const brut of ["", "null", "[]", "{", "{\"accord\":true}", "{\"accord\":true,\"messages\":[null]}", "{\"accord\":true,\"messages\":[]}", "{\"accord\":true,\"messages\":[{\"role\":\"system\",\"content\":\"x\"}]}"]) {
  r = await poser("", { brut });
  cas(`corps malformé ${brut || "(vide)"} : 4xx sans envoi`, r.statut >= 400 && r.statut < 500 && !r.envois.length, r);
}
r = await poser("", { brut: JSON.stringify({ accord: true, messages: [{ role: "user", content: "a".repeat(70000) }] }) });
egal("corps trop long", r.statut, 413);

r = await poser("Je suis à la rue ce soir");
cas("urgence : réponse fixe, rien n'est envoyé", r.statut === 200 && r.j.filtre === "urgence" && /115/.test(r.j.reponse) && !r.envois.length, r);
r = await poser("mon mari me frappe", { sansCle: true, env: { ASSISTANT_MAX_JOUR: "0" } });
cas("urgence : répond sans clé", r.statut === 200 && /3919/.test(r.j.reponse), r);

modele = () => "Visale est une garantie gratuite (/guides/visale).";
r = await poser("Mon mail est jeanne.martin@example.org, tel 06 12 34 56 78, numéro unique 075112345678912345, j'ai besoin d'un garant");
cas("masquage : e-mail, téléphone et longs numéros retirés avant l'envoi", r.statut === 200 && r.envois.length === 1 && !/jeanne|martin@|12 34 56|075112345/.test(envoye(r)) && /garant/.test(envoye(r)), envoye(r).slice(-400));
r = await poser("", { messages: [{ role: "user", content: "Je suis au +33 6 12 34 56 78" }, { role: "assistant", content: "D'accord." }, { role: "user", content: "Et pour le garant ?" }] });
cas("masquage : le fil aussi", r.envois.length === 1 && !/12 34 56/.test(envoye(r)), envoye(r).slice(-300));
cas("le modèle reçoit un montant ordinaire intact", (await (async () => { const x = await poser("Mon loyer est de 1 250 € à Paris, que faire ?"); return /1 250/.test(envoye(x)); })()));
cas("aucune question dans les journaux", journaux.length > 0 && !journaux.some((l) => /jeanne|garant|loyer/i.test(l)), journaux.slice(-2));
for (const [signal, numero] of [["URGENCE:RUE", "115"], ["URGENCE:VIOLENCES", "3919"], ["URGENCE : SUICIDE.", "3114"], ["URGENCE:GESTE", "15"], ["URGENCE:ENFANT", "119"], ["URGENCE:MINEUR", "119"], ["URGENCE:AUTRE", "17"], ["Je comprends. URGENCE:RUE", "115"]]) {
  modele = () => signal;
  const x = await poser("une phrase que le filtre de mots ne reconnaît pas");
  cas(`signal de l'IA « ${signal} » : texte fixe et ${numero}`, x.envois.length === 1 && x.j.filtre === "urgence" && x.j.appels.includes(numero) && !/URGENCE/.test(x.j.reponse), x.j);
}
modele = () => "Le plafond de loyer Visale est de 1 500 € (/guides/visale).";
r = await poser("Quel est le plafond de loyer de Visale ?");
cas("chiffre d'un autre guide : la page citée ne le porte pas, réponse remplacée", !!r.j.filtre, r.j);
{
  const INDEX = JSON.parse(lire("_assistant/index.json"));
  const textes = chat.textesParPage(INDEX);
  const manquants = INDEX.blocs.filter((b) => !(textes.get(INDEX.pages[b.p].u) || "").includes(b.x)).length;
  egal("chiffres jugés : chaque passage de recherche compte dans le texte de sa page", manquants, 0);
}
modele = () => "Oui, vous pouvez déposer une demande à 28 ans (/guides/demande-logement-social).";
r = await poser("Je suis hébergé chez mes parents à 28 ans, je peux demander un logement social ?");
cas("âge dit par la personne : la réponse peut le reprendre", !r.j.filtre, r.j);
modele = () => "Le délai est de 17 ans (/guides/demande-logement-social).";
r = await poser("Mon voisin dit que le délai est de 17 ans, c'est vrai ?");
cas("durée soufflée par la question : réponse remplacée", !!r.j.filtre, r.j);
egal("montant dit par la personne : jamais repris comme donnée", R.chiffresDeLaPersonne("Je gagne 1 837 € et j'ai 28 ans"), "28 ans");
egal("durées dites par la personne", R.chiffresDeLaPersonne("je suis à bout, ma demande traîne depuis six ans"), "6 ans");
modele = () => "Le site recense 141 FJT en Île-de-France (/guides/foyer-jeune-travailleur).";
r = await poser("Mon fils cherche un foyer de jeunes travailleurs");
cas("nombre sans unité : cherché dans toutes les données du site", !r.j.filtre, r.j);
modele = () => "À Paris et en Île-de-France, le loyer couvert va jusqu'à 1 940 € charges comprises (/guides/visale).";
r = await poser("Quel est le plafond de loyer de Visale ?");
cas("chiffre de la page citée : conservé", !r.j.filtre && /1 940/.test(r.j.reponse), r.j);
modele = () => "Visale est une garantie gratuite (/guides/visale).";
r = await poser("Mon IBAN est FR76 3000 6000 0112 3456 7890 189 et mon numéro fiscal 12 34 567 890 123, allocataire 1234567");
cas("masquage : IBAN, numéro fiscal, numéro d'allocataire", !/3000 6000|567 890|1234567/.test(envoye(r)), envoye(r).slice(-300));
r = await poser("DALO et violences conjugales : suis-je dans les critères ?", { urgence: false });
cas("urgence écartée par la personne : la question part", r.envois.length === 1 && r.j.filtre !== "urgence", r.j);
r = await poser("Qu'est-ce que Visale ?", { page: "/x jeanne@example.org 0612345678" });
cas("page forgée : rien n'en part", r.envois.length === 1 && !/jeanne|0612345678/.test(envoye(r)) && !journaux.some((l) => /jeanne/.test(l)), envoye(r).slice(-300));
r = await poser("L'aide Visale est de 900 € non ?");
modele = () => "Oui, l'aide est de 900 € (/guides/visale).";
r = await poser("L'aide Visale est de 900 € non ?");
cas("chiffre soufflé par la question : la réponse est remplacée", !!r.j.filtre && !/900/.test(r.j.reponse), r.j);
modele = () => "Visale est une garantie gratuite (/guides/visale).";
cas("aucun réglage d'échantillonnage (filigrane du modèle)", r.envois.every((e) => !("temperature" in e.corps) && !("top_p" in e.corps) && !("top_k" in e.corps)));

modele = () => "À Gennevilliers, le délai médian est de 57 mois (/logement-social/delais).";
r = await poser("Combien de temps pour un HLM à Gennevilliers ?");
cas("commune : données jointes et carte désignée", /Données du site pour Gennevilliers/.test(envoye(r)) && JSON.stringify(r.j.communes) === '["92036"]' && r.j.genre === "commune", r.j);
cas("commune : chiffre juste conservé", /57 mois/.test(r.j.reponse) && !r.j.filtre, r.j);
r = await poser("", { messages: [{ role: "user", content: "Et à Meaux, quel délai ?" }, { role: "assistant", content: "23 mois." }, { role: "user", content: "Et le loyer là-bas ?" }] });
cas("commune : la relance garde le lieu", /Données du site pour Meaux/.test(envoye(r)), r.j);
modele = () => "À Gennevilliers, comptez 83 mois d'attente (/logement-social/delais).";
r = await poser("Combien de temps pour un HLM à Gennevilliers ?");
cas("chiffre inventé : la réponse est remplacée", r.statut === 200 && r.j.filtre && !/83/.test(r.j.reponse) && r.j.genre === "repli", r.j);
cas("repli : aucune phrase ne commence par une minuscule", !/(?:^|\. )\p{Ll}/u.test(r.j.reponse), r.j.reponse);
modele = () => "Vous êtes éligible au logement social (/guides/demande-logement-social).";
r = await poser("Je gagne 1 500 € par mois, ai-je droit à un logement social ?");
cas("éligibilité annoncée : remplacée, calculateur proposé", r.j.filtre && r.j.outil === "plafonds" && !/éligible/.test(r.j.reponse), r.j);
{
  const filtres = JSON.parse(fs.readFileSync(path.join(RACINE, "site/assistant/config.json"), "utf8")).interdits.map((x) => new RegExp(x.motif, x.drapeaux));
  for (const t of P.eligibilite.bloque) cas(`interdit : « ${t} »`, filtres.some((f) => f.test(t)));
  for (const t of P.eligibilite.passe) cas(`phrase juste admise : « ${t} »`, !filtres.some((f) => f.test(t)), String(filtres.find((f) => f.test(t))));
  for (const g of Object.values(A.guides)) for (const t of g.essentiel.concat(g.faq.map((x) => x[1]))) cas(`interdits, texte publié de ${g.url}`, !filtres.some((f) => f.test(t)), t.slice(0, 200));
}
modele = () => "Votre APL sera de 230 € par mois (/guides/aide-logement-etudiant).";
r = await poser("Combien d'APL vais-je toucher ?");
cas("montant d'APL : remplacé", r.j.filtre && !/230/.test(r.j.reponse), r.j);
modele = () => "Voir la page (/guides/inventee) et (/guides/visale).";
r = await poser("Qu'est-ce que Visale ?");
cas("adresse inventée retirée, page réelle gardée", !/inventee/.test(JSON.stringify(r.j)) && (r.j.sources || []).some((s) => s.url === "/guides/visale"), r.j);
cas("réponse du modèle marquée comme produite par une IA", r.j.marquage && r.j.marquage.genereParIa === true, r.j.marquage);

r = await poser("Qu'est-ce que Visale ?", { sansCle: true });
cas("sans clé : 503 et indisponible", r.statut === 503 && r.j.indisponible === true, r);
modele = () => "Visale est gratuit (/guides/visale).";
{
  const statuts = [];
  for (let i = 0; i < 9; i++) statuts.push((await poser("Visale ?", { ip: "192.0.2.7" })).statut);
  egal("débit : la neuvième question de la minute est refusée", statuts, [200, 200, 200, 200, 200, 200, 200, 200, 429]);
  cas("débit : un autre visiteur passe", (await poser("Visale ?")).statut === 200);
}
{
  const kv = { m: new Map(), async get(k) { return this.m.get(k) || null; }, async put(k, v) { this.m.set(k, v); } };
  kv.m.set(L.cleJour(), "200");
  r = await poser("Visale ?", { env: { ASSISTANT_KV: kv } });
  cas("plafond du jour : 429 indisponible, rien n'est envoyé", r.statut === 429 && r.j.indisponible && !r.envois.length, r);
  kv.m.set(L.cleJour(), "150");
  await poser("Visale ?", { env: { ASSISTANT_KV: kv } });
  const rafale = await Promise.all(Array.from({ length: 80 }, () => L.reserver({ ASSISTANT_MAX_JOUR: "20" }, new Date("2030-01-01T12:00:00Z"))));
  egal("plafond du jour : une rafale simultanée ne passe pas sous le compteur", rafale.filter(Boolean).length, 20);
  egal("plafond du jour : une réponse compte pour une", kv.m.get(L.cleJour()), "151");
  cas("plafond du jour : le compteur change de jour", L.cleJour(new Date("2026-12-13T12:00:00Z")) !== L.cleJour(new Date("2026-12-14T12:00:00Z")));
}

// ---------- 5 bis. Question libre fermée par le build : une copie neuve de la route par cas (elle garde l'état en mémoire)
{
  const adresse = pathToFileURL(path.join(RACINE, "functions/api/chat.js")).href;
  const servir = (contenu) => ({ fetch: async (q) => (new URL(q.url).pathname === "/data/assistant.json" ? contenu() : ASSETS.fetch(q)) });
  const etats = {
    "ia à false": () => new Response(JSON.stringify(Object.assign({}, A, { ia: false }))),
    "ia absente": () => new Response(JSON.stringify(Object.assign({}, A, { ia: undefined }))),
    "ia en texte": () => new Response(JSON.stringify(Object.assign({}, A, { ia: "false" }))),
    "fichier absent": () => new Response("", { status: 404 }),
    "fichier illisible": () => new Response("<html>"),
  };
  let n = 0;
  for (const [nom, contenu] of Object.entries(etats)) {
    const route = await import(adresse + "?ferme=" + (++n));
    r = await poser("Qu'est-ce que Visale ?", { route, env: { ASSETS: servir(contenu) } });
    cas("IA fermée, " + nom + " : 503 indisponible, rien n'est envoyé malgré la clé", r.statut === 503 && r.j.indisponible === true && !r.envois.length, r);
    r = await poser("je dors dehors ce soir", { route, env: { ASSETS: servir(contenu) } });
    cas("IA fermée, " + nom + " : l'urgence répond quand même", r.statut === 200 && (r.j.appels || []).includes("115") && !r.envois.length, r);
  }
}

// ---------- 6. Avis et index privé
const voter = (chemin, o) => avis.onRequest({ request: new Request(ORIGINE + chemin, { method: "POST", headers: { origin: ORIGINE }, ...(o || {}) }) }).status;
for (const g of ["commune", "plafonds", "guide", "repli", "parcours"]) egal(`avis ${g}`, [voter(`/api/avis/${g}/utile`), voter(`/api/avis/${g}/inutile`)], [204, 204]);
egal("avis : adresses inconnues", [voter("/api/avis/autre/utile"), voter("/api/avis/guide/bof"), voter("/api/avis/guide/utile/x")], [404, 404, 404]);
egal("avis : GET et autre origine refusés", [voter("/api/avis/guide/utile", { method: "GET" }), voter("/api/avis/guide/utile", { headers: { origin: "https://ailleurs.example" } })], [405, 403]);
egal("index privé fermé", (await prive.onRequest({ request: new Request(ORIGINE + "/_assistant/index.json"), env: { ASSETS } })).status, 404);

// ---------- 7. Fenêtre : invariants lisibles dans le source
const fenetre = fs.readFileSync(path.join(RACINE, "site/assistant/fenetre.mjs"), "utf8");
cas("fenêtre : ni stockage, ni cookie, ni HTML injecté", !/localStorage|sessionStorage|document\.cookie|innerHTML|insertAdjacentHTML|sendBeacon/.test(fenetre));
cas("fenêtre : rien ne part sans accord en cours", fenetre.indexOf("if (!accord) { demanderAccord(); return; }") > 0 && fenetre.indexOf("if (!accord) { demanderAccord(); return; }") < fenetre.indexOf("fetch(API"));
cas("fenêtre : sans IA, aucun bouton ni champ d'envoi", /function poserPied\(\) \{\n\s*if \(!A\.ia\) \{ pied\.replaceChildren\(ligneUrgence\(\)\); return; \}/.test(fenetre.split("\r\n").join("\n")) && /function demanderAccord\(\) \{\n\s*if \(!A\.ia\) return;/.test(fenetre.split("\r\n").join("\n")));
cas("fenêtre : l'accord réserve l'IA aux majeurs et met en garde sur la santé", /moins de 18 ans/.test(fenetre) && /évitez les détails sur votre santé/.test(fenetre));
cas("fenêtre : masquée pour Clarity", /"data-clarity-mask": "true"/.test(fenetre));
cas("fenêtre : l'urgence est jugée avant l'envoi", fenetre.indexOf("urgenceDe(question)") > 0 && fenetre.indexOf("urgenceDe(question)") < fenetre.indexOf("fetch(API"));
for (const f of ["site/assistant/fenetre.mjs", "site/assistant/regles.mjs", "site/assistant/urgences.mjs", "functions/api/chat.js", "functions/api/_limites.mjs"]) {
  const s = fs.readFileSync(path.join(RACINE, f), "utf8");
  const invisibles = [...s].filter((c) => [0xa0, 0x202f, 0xfeff, 0x2013, 0x2014].includes(c.codePointAt(0)) || (c.codePointAt(0) < 32 && !"\n\r\t".includes(c)));
  egal(`aucun caractère invisible ni tiret long : ${f}`, invisibles.length, 0);
}

for (const x of rates) console.error("KO  " + x);
console.log(`Banc de l'assistant : ${bons} cas verts, ${rates.length} en défaut.`);
process.exit(rates.length ? 1 : 0);
