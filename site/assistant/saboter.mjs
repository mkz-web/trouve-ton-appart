#!/usr/bin/env node
/*
 * Sabotages du banc de l'assistant : chaque défaut planté sur une copie doit faire rougir le cas qui le vise.
 * Exécution : node site/assistant/saboter.mjs   (après TTA_ASSISTANT=1 node site/build.js)
 * Option --part=1/4 : ne joue que ce quart, pour en lancer quatre à la fois.
 * Runtime : Node >= 18. Dépendances : aucune. Rien n'est écrit dans le dépôt : les copies vivent dans le dossier
 * temporaire du système et sont supprimées à la fin. Code 0 = tous vus, 1 = au moins un défaut passé inaperçu.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.dirname(path.dirname(ICI));
const BANC = path.join(ICI, "banc.mjs");
// [nom, fichier, ancre exacte et unique, remplacement, morceau du nom du cas qui doit rougir]
const SABOTAGES = [
  ["accord ignoré", "functions/api/chat.js", "if (corps.accord !== true)", "if (false)", "sans accord"],
  ["accord en texte accepté", "functions/api/chat.js", "corps.accord !== true", "!corps.accord", "accord en texte"],
  ["origine non contrôlée", "functions/api/chat.js", 'request.headers.get("origin") !== url.origin', "false", "autre origine"],
  ["urgence non reconnue par la route", "functions/api/chat.js", "? null : urgenceDe(question);", "? null : null;", "urgence : réponse fixe"],
  ["coordonnées envoyées", "functions/api/chat.js", "masquer(m.content.slice(0, QUESTION_MAX))", "(m.content.slice(0, QUESTION_MAX))", "masquage"],
  ["débit illimité", "functions/api/_limites.mjs", "const PAR_MINUTE = 8;", "const PAR_MINUTE = 800;", "débit : la neuvième"],
  ["plafond du jour ignoré", "functions/api/chat.js", "const unite = await reserver(env);", "const unite = (await reserver(env)) || { ecrire() {}, rendre() {} };", "plafond du jour : 429"],
  ["plafond jamais compté", "functions/api/_limites.mjs", "memoire.set(cle, n + 1);", "memoire.set(cle, n);", "une rafale simultanée"],
  ["chiffres non contrôlés", "functions/api/chat.js", "traiterChat(interne, env, { dev: estHoteTechnique(url.hostname), complement, verifier })", "traiterChat(interne, env, { dev: estHoteTechnique(url.hostname), complement })", "chiffre inventé"],
  ["données de la commune non jointes", "functions/api/chat.js", "{ dev: estHoteTechnique(url.hostname), complement, verifier }", "{ dev: estHoteTechnique(url.hostname), verifier }", "commune : données jointes"],
  ["relance sans lieu", "functions/api/chat.js", 'communes = communesCitees(precedente || "", P);', "communes = [];", "la relance garde le lieu"],
  ["index privé ouvert", "functions/_assistant/[[chemin]].js", "404", "200", "index privé fermé"],
  ["avis en lecture", "functions/api/avis/[[avis]].js", 'if (request.method !== "POST") return vide(405);', "", "avis : GET"],
  ["genre d'avis libre", "functions/api/avis/[[avis]].js", "m && GENRES.includes(m[1])", "m", "avis : adresses inconnues"],
  ["catégorie du parent seul", "site/assistant/regles.mjs", "charges >= 1 ? charges + 2", "charges >= 1 ? occ", "plafonds identiques"],
  ["majoration au-delà de six personnes", "site/assistant/regles.mjs", "(cat - 6) * B.hlm.maj[type][zone]", "(cat - 7) * B.hlm.maj[type][zone]", "plafonds identiques"],
  ["carte invalidité ignorée au-delà d'une personne", "site/assistant/regles.mjs", "handicap && occ <= 5", "handicap && occ <= 1", "carte invalidité, Paris"],
  ["zone de Paris et communes limitrophes", "site/assistant/regles.mjs", 'F.lim.includes(code) ? "paris" : "idf"', 'false ? "paris" : "idf"', "plafonds identiques"],
  ["autres régions prises pour l'Île-de-France", "site/assistant/regles.mjs", 'M.idf.includes(d) ? "idf" : "autres"', '"idf"', "plafonds identiques"],
  ["petits nombres sans leur unité", "site/assistant/regles.mjs", "n.unite ? couples.has", "n.unite && !petit ? couples.has", "chiffres refusés"],
  ["commune courte avalée par une longue", "site/assistant/regles.mjs", "sort((a, b) => b.length - a.length)", "sort((a, b) => a.length - b.length)", "Nanteuil"],
  ["liste rue vidée", "site/assistant/urgences.mjs", "/ (plus|pas) de toit /, ", "", "urgence rue"],
  ["ordre des urgences", "site/assistant/urgences.mjs", '? "mineur" : type;', '? "mineur" : "rue";', "urgence violences"],
  ["numéro désigné absent du texte", "site/assistant/urgences.mjs", 'appels: ["3114", "15", "112"]', 'appels: ["3115", "15", "112"]', "réponse d'urgence suicide"],
  ["mineur orienté comme un adulte", "site/assistant/urgences.mjs", "MINEUR.test(t) ?", "false ?", "urgence mineur"],
  ["Seine-Saint-Denis prise pour Saint-Denis", "site/assistant/regles.mjs", 'if (d !== "75" && reste.includes', 'if (false && reste.includes', "Seine-Saint-Denis"],
  ["rue prise pour une commune", "site/assistant/regles.mjs", "if (LIEU_DIT.test(avant)) continue;", "", "bois de Boulogne"],
  ["chiffre soufflé admis", "functions/api/chat.js", "jugees + \"\\n\" + personne", "jugees + question", "chiffre soufflé"],
  ["page forgée transmise", "functions/api/chat.js", "if (d.pages.has(u)) page = u;", "page = String(corps.page);", "page forgée"],
  ["signal de l'IA ignoré", "functions/api/chat.js", "if (signal) return json", "if (false) return json", "signal de l'IA"],
  ["signal inconnu ignoré", "site/assistant/urgences.mjs", '? type : "violences"', "? type : null", "URGENCE:AUTRE"],
  ["chiffre d'un autre guide admis", "functions/api/chat.js", "const jugees = citees.length ?", "const jugees = false ?", "chiffre d'un autre guide"],
  ["« au Mesnil-Saint-Denis » lu Saint-Denis", "site/assistant/regles.mjs", 'if (/^le[s]? /.test(k)) ajouter', "if (false) ajouter", "commune au ou aux"],
  ["âge confondu avec un autre compte", "site/assistant/urgences.mjs", "(?!(de|d|que|ensemble) )", "", "15 ans de mariage"],
  ["âge de la personne refusé", "functions/api/chat.js", "jugees + \"\\n\" + personne", "jugees", "âge dit par la personne"],
  ["règle soufflée prise pour un âge", "site/assistant/regles.mjs", "/délai|plafond|", "/zzz|", "durée soufflée"],
  ["montant de la personne admis", "site/assistant/regles.mjs", '["an", "mois", "semaine", "jour"].includes(n.unite)', "true", "montant dit par la personne"],
  ["nombre sans unité jugé sur la seule page", "site/assistant/regles.mjs", "if (toutLeSite) for", "if (false) for", "nombre sans unité"],
  ["fenêtre : question sans accord", "site/assistant/fenetre.mjs", "if (!accord) { demanderAccord(); return; }", "", "sans accord en cours"],
  ["IA fermée ignorée par la route", "functions/api/chat.js", "if (!(await iaOuverte(env, url.origin)))", "if (false)", "IA fermée, ia à false"],
  ["IA fermée : valeur en texte admise", "functions/api/chat.js", ".ia === true", ".ia != null", "IA fermée, ia en texte"],
  ["IA fermée : fichier absent admis", "functions/api/chat.js", "if (!r.ok) return false;", "if (!r.ok) return true;", "IA fermée, fichier absent"],
  ["IA fermée : bouton d'envoi laissé", "site/assistant/fenetre.mjs", "  if (!A.ia) { pied", "  if (false) { pied", "sans IA, aucun bouton"],
  ["fenêtre : stockage ajouté", "site/assistant/fenetre.mjs", "let accord = false;", 'let accord = !!localStorage.getItem("aide");', "ni stockage"],
  ["fenêtre : Clarity voit tout", "site/assistant/fenetre.mjs", '"data-clarity-mask": "true", ', "", "masquée pour Clarity"],
  ["fenêtre : urgence non jugée", "site/assistant/fenetre.mjs", "urgenceDe(question) || (sansReponse", "null || (sansReponse", "jugée avant l'envoi"],
];

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-sabotage-"));
let rates = 0;
const [part, parts] = ((process.argv.find((a) => a.startsWith("--part=")) || "--part=1/1").slice(7)).split("/").map(Number);
if (!(part >= 1 && part <= parts)) { console.error("--part=1/4 attendu"); process.exit(1); }
const A_JOUER = SABOTAGES.filter((_, i) => i % parts === part - 1);
try {
  const temoin = path.join(dossier, "temoin");
  const copier = (vers) => { for (const d of ["functions", "site/assistant"]) fs.cpSync(path.join(RACINE, d), path.join(vers, d), { recursive: true }); };
  copier(temoin);
  const jouer = (racine) => { const r = spawnSync(process.execPath, [BANC, "--racine=" + racine], { encoding: "utf8" }); return { code: r.status, sortie: r.stderr + r.stdout }; };
  const t = jouer(temoin);
  if (t.code !== 0) { console.error("Panne : le banc est rouge sur la copie intacte, les sabotages ne prouveraient rien.\n" + t.sortie.slice(0, 2000)); process.exit(2); }
  A_JOUER.forEach(([nom, fichier, ancre, remplacement, attendu], i) => {
    const racine = path.join(dossier, "s" + i);
    copier(racine);
    const f = path.join(racine, fichier);
    const s = fs.readFileSync(f, "utf8");
    const n = s.split(ancre).length - 1;
    if (n < 1) { rates++; console.error(`NON POSÉ  ${nom} : ancre vue 0 fois`); return; }
    fs.writeFileSync(f, s.split(ancre).join(remplacement));
    const r = jouer(racine);
    const vu = r.code === 1 && r.sortie.split("\n").some((l) => l.startsWith("KO") && l.includes(attendu));
    if (!vu) { rates++; console.error(`PAS VU  ${nom} (code ${r.code}) : ${r.sortie.slice(0, 300)}`); }
    fs.rmSync(racine, { recursive: true, force: true });
  });
} finally { fs.rmSync(dossier, { recursive: true, force: true }); }
console.log(`Sabotages : ${A_JOUER.length - rates} vus sur ${A_JOUER.length}${parts > 1 ? ` (part ${part}/${parts}, ${SABOTAGES.length} en tout)` : ""}.`);
process.exit(rates ? 1 : 0);
