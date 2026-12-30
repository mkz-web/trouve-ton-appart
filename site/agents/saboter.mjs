#!/usr/bin/env node
/*
 * Sabotages du banc des outils WebMCP : chaque défaut planté sur une copie doit faire rougir le cas qui le vise.
 * Exécution : node site/agents/saboter.mjs   (après node site/build.js)
 * Option --part=1/4 : ne joue que ce quart, pour en lancer quatre à la fois.
 * Runtime : Node >= 18. Dépendances : aucune. Les copies vivent dans le dossier temporaire du système, supprimées à la
 * fin. Code 0 = tous vus, 1 = au moins un défaut passé inaperçu.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.dirname(ICI);
// [nom, fichier, ancre exacte et unique, remplacement, morceau du cas qui doit rougir]
const SABOTAGES = [
  ["borne d'époque décalée", "agents/outils.mjs", "annee < 1946 ? 0", "annee <= 1946 ? 0", "références identiques"],
  ["meublé et vide inversés", "agents/outils.mjs", "${meuble ? 1 : 0}`", "${meuble ? 0 : 1}`", "références identiques"],
  ["loyer de référence rendu pour plafond", "agents/outils.mjs", "ref: v[0], max: v[1]", "ref: v[0], max: v[0]", "références identiques"],
  ["verdict inversé au plafond", "agents/outils.mjs", "pm2 <= bas + 1e-9", "pm2 < bas - 1e-9", "au plafond, conforme"],
  ["dépassement tu", "agents/outils.mjs", "pm2 > haut)", "pm2 > haut + 1)", "un euro au-dessus"],
  ["premier quartier seulement", "agents/outils.mjs", "lieux: tous.filter((q) => q.arr === arr), arr }", "lieux: tous.filter((q) => q.arr === arr).slice(0, 1), arr }", "fourchette de tout l'arrondissement"],
  ["quartier deviné sur un mot", "agents/outils.mjs", "q.cle === cle &&", "(q.cle === cle || cle.startsWith(q.cle)) &&", "gare de Lyon"],
  ["échéance de la grille ignorée", "agents/outils.mjs", "> A.encadrement.finIso ?", "> \"9999\" ?", "avertissement"],
  ["échéance jugée en heure UTC", "agents/outils.mjs", 'timeZone: "Europe/Paris"', 'timeZone: "UTC"', "lendemain, heure de Paris"],
  ["seuil de 50 attributions ignoré", "assistant/regles.mjs", "c.a != null && c.a < D.seuil", "false", "aucun délai en dessous"],
  ["seuil ignoré hors Île-de-France", "assistant/regles.mjs", "if (v && v[2]) L.push(`À ${c.n} :", "if (false) L.push(`À ${c.n} :", "départements détaillés"],
  ["chiffre du département donné pour la commune", "assistant/regles.mjs", "Le site ne détaille pas encore ce département commune par commune.", "Voici le délai.", "dit comme tel"],
  ["code postal accolé au nom, refusé", "agents/outils.mjs", "if (accole && accole[2]", "if (false && accole[2]", "code postal accolé"],
  ["petite commune prise pour la ville du même nom", "agents/outils.mjs", "if (mince && entieres.length", "if (false && entieres.length", "« Valence »"],
  ["mauvaise colonne hors Île-de-France", "assistant/regles.mjs", "nombre(v[0])} mois ou moins", "nombre(v[1])} mois ou moins", "départements détaillés"],
  ["homonymes tus", "agents/outils.mjs", "autres: l.omises.concat(l.homonymes)", "autres: []", "lecture double"],
  ["code postal deviné", "agents/outils.mjs", 'if (code && !code[1].startsWith("75"))', "if (false)", "77100"],
  ["jeune ménage ignoré", "agents/outils.mjs", "jeuneMenage: !!jeune", "jeuneMenage: false", "trois montants"],
  ["carte invalidité ignorée", "agents/outils.mjs", "handicap: !!carte", "handicap: false", "trois montants"],
  ["zone toujours hors Paris", "agents/outils.mjs", "zoneHlm: c.zh,", 'zoneHlm: "idf",', "trois montants"],
  ["autres régions prises pour l'Île-de-France", "assistant/regles.mjs", 'M.idf.includes(d) ? "idf" : "autres"', '"idf"', "trois montants"],
  ["département donné ignoré", "agents/outils.mjs", "(dep && dep !== String(c.d))", "false", "ne répond pas pour l'Île-de-France"],
  ["homonyme choisi au hasard", "agents/outils.mjs", "if (exactes.length === 1) return { commune", "if (exactes.length) return { commune", "le département est demandé"],
  ["revenu négatif accepté", "agents/outils.mjs", "rfr === null || rfr < 0", "rfr === null", "refusé avec son motif"],
  ["détresse cherchée comme un guide", "agents/outils.mjs", "const type = urgenceDe(question);", "const type = null;", "rend d'abord le 115"],
  ["trace technique rendue", "agents/outils.mjs", "return refus(`Données illisibles pour le moment.", "return refus(e.message + ` Données illisibles pour le moment.", "quelle page ouvrir"],
  ["adresse morte", "agents/outils.mjs", "${SITE}/guides/demande-logement-social/`;", "${SITE}/guides/demande-logement/`;", "existent, ancres comprises"],
  ["insécables rendues", "agents/outils.mjs", 'borner(r.texte.replace(INSECABLES, " "), acces.max)', "borner(r.texte, acces.max)", "réponse entière"],
  ["réponse sans plafond de longueur", "agents/outils.mjs", "if (texte.length > (acces.max || SORTIE_MAX)) texte =", "if (false) texte =", "réponse entière"],
  ["mesure sans accord", "agents/webmcp.mjs", '.c === "granted"', '.c !== "granted"', "rien après un refus"],
  ["question envoyée à la mesure", "agents/webmcp.mjs", "compter(o.name);", "compter(o.name + JSON.stringify(entree));", "rien d'autre"],
  ["outils gardés après un refus", "agents/webmcp.mjs", "controleur.abort();", "", "retire tous les outils"],
  ["page pré-rendue non attendue", "agents/webmcp.mjs", "if (document.prerendering)", "if (false)", "pré-rendue"],
  ["jeton expiré servi", "agents/construire.js", "if (jours < 0)", "if (false)", "jeton expiré"],
  ["jeton d'un autre site accepté", "agents/construire.js", "new URL(charge.origin).origin !== origine ||", "", "autre adresse"],
  ["outil déclaré en écriture", "agents/catalogue.mjs", "readOnlyHint: true", "readOnlyHint: false", "lecture seule"],
  ["paramètre sans description", "agents/catalogue.mjs", 'description: "Surface habitable en mètres carrés."', 'description: ""', "budgets"],
  ["recherche sans noms d'usage", "agents/outils.mjs", 'p.titre + " " + (p.noms || []).join(" ")', 'p.url.slice(0, 1)', "questions"],
];

SABOTAGES.push(
  ["connecteur au petit budget", "../functions/mcp/index.js", "    max: REPONSE_MAX,\n", "    max: 600,\n", "au moins aussi complet"],
  ["question journalisée", "../functions/mcp/index.js", "outil: nom,", "outil: nom, entree,", "journal sans question"],
  ["données lues hors du dossier publié", "../functions/mcp/index.js", "new URL(chemin, request.url)", 'new URL("/api" + chemin, request.url)', "ne lit que"],
  ["carte vers une autre adresse", "agents/serveur.mjs", 'type: "streamable-http", url: ADRESSE_MCP', 'type: "streamable-http", url: SITE', "mène au connecteur"],
  ["liens retirés hors du navigateur", "agents/outils.mjs", "(acces.max || SORTIE_MAX)", "SORTIE_MAX - 900", "ne retire aucun lien"],
  ["détresse cherchée dans le champ", "agents/outils.mjs", "if (type) return { type, urgence:", "if (0) return { type, urgence:", "pas des guides"],
  ["langue de la page ignorée", "agents/outils.mjs", "p.langue === langue)", "p.langue !== langue)", "dans la langue"],
  ["plus de trois pages", "agents/outils.mjs", ": l).slice(0, 3)", ": l).slice(0, 9)", "trois pages au plus"],
  ["numéros non cliquables", "agents/pied.mjs", "appels.includes(bout) ?", "false ?", "d'un toucher"],
  ["typographie brute", "agents/pied.mjs", "const typo = (t) => t.replace", "const typo = (t) => t; const typoSansEffet = (t) => t.replace", "apostrophes courbes"],
  ["question vide cherchée", "agents/pied.mjs", "if (!question)", "if (false)", "question vide"],
  ["recherche complète oubliée", "agents/pied.mjs", '"/recherche/?q=" +', '"/recherche/#" +', "recherche complète"],
);

const [part, parts] = ((process.argv.find((a) => a.startsWith("--part=")) || "--part=1/1").slice(7)).split("/").map(Number);
if (!(part >= 1 && part <= parts)) { console.error("--part=1/4 attendu"); process.exit(1); }
const A_JOUER = SABOTAGES.filter((_, i) => i % parts === part - 1);
const copie = fs.mkdtempSync(path.join(os.tmpdir(), "saboter-agents-"));
const site = path.join(copie, "site");
const jouer = () => spawnSync(process.execPath, [path.join(ICI, "banc.mjs"), "--questions", "--racine=" + site], { encoding: "utf8" });
let passes = 0;
try {
  for (const d of ["agents", "assistant", "data", "dist"]) fs.cpSync(path.join(SITE, d), path.join(site, d), { recursive: true });
  fs.cpSync(path.join(SITE, "..", "functions", "mcp"), path.join(copie, "functions", "mcp"), { recursive: true });
  const temoin = jouer();
  if (temoin.status !== 0) { console.error("Témoin rouge, aucun sabotage ne prouverait rien :\n" + temoin.stdout + temoin.stderr); process.exitCode = 1; }
  else for (const [nom, fichier, ancre, neuf, attendu] of A_JOUER) {
    const f = path.join(site, fichier), sain = fs.readFileSync(f, "utf8");
    const n = sain.split(ancre).length - 1;
    if (n !== 1) { console.log(`ANCRE vue ${n} fois : ${nom}`); passes++; continue; }
    fs.writeFileSync(f, sain.replace(ancre, () => neuf));
    const r = jouer();
    fs.writeFileSync(f, sain);
    const vu = r.status === 1 && r.stdout.split("\n").some((l) => l.startsWith("ROUGE") && l.includes(attendu));
    if (!vu) { passes++; console.log(`PASSÉ INAPERÇU : ${nom}\n${(r.stdout + r.stderr).slice(0, 600)}`); }
  }
  if (temoin.status === 0) console.log(`${A_JOUER.length - passes} défauts vus sur ${A_JOUER.length}${parts > 1 ? ` (part ${part}/${parts}, ${SABOTAGES.length} en tout)` : ""}.`);
  if (passes) process.exitCode = 1;
} finally { fs.rmSync(copie, { recursive: true, force: true, maxRetries: 5 }); }
