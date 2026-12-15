#!/usr/bin/env node
/*
 * Sabotages du banc des outils WebMCP : chaque défaut planté sur une copie doit faire rougir le cas qui le vise.
 * Exécution : node site/agents/saboter.mjs   (après node site/build.js)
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
  ["homonymes tus", "agents/outils.mjs", "autres: l.omises.concat(l.homonymes)", "autres: []", "lecture double"],
  ["code postal deviné", "agents/outils.mjs", 'if (code && !code[1].startsWith("75"))', "if (false)", "77100"],
  ["jeune ménage ignoré", "agents/outils.mjs", "jeuneMenage: !!jeune", "jeuneMenage: false", "trois montants"],
  ["carte invalidité ignorée", "agents/outils.mjs", "handicap: !!carte", "handicap: false", "trois montants"],
  ["zone toujours hors Paris", "agents/outils.mjs", "zone = zoneHlm(c.c, F)", 'zone = "idf"', "trois montants"],
  ["revenu négatif accepté", "agents/outils.mjs", "rfr === null || rfr < 0", "rfr === null", "refusé avec son motif"],
  ["détresse cherchée comme un guide", "agents/outils.mjs", "const type = urgenceDe(question);", "const type = null;", "rend d'abord le 115"],
  ["trace technique rendue", "agents/outils.mjs", "return refus(`Données illisibles pour le moment.", "return refus(e.message + ` Données illisibles pour le moment.", "quelle page ouvrir"],
  ["adresse morte", "agents/outils.mjs", "${SITE}/guides/demande-logement-social/`;", "${SITE}/guides/demande-logement/`;", "existent, ancres comprises"],
  ["insécables rendues", "agents/outils.mjs", 'borner(r.texte.replace(INSECABLES, " "))', "borner(r.texte)", "réponse entière"],
  ["réponse sans plafond de longueur", "agents/outils.mjs", "if (texte.length > SORTIE_MAX) texte =", "if (false) texte =", "réponse entière"],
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

const copie = fs.mkdtempSync(path.join(os.tmpdir(), "saboter-agents-"));
const jouer = () => spawnSync(process.execPath, [path.join(ICI, "banc.mjs"), "--questions", "--racine=" + copie], { encoding: "utf8" });
let passes = 0;
try {
  for (const d of ["agents", "assistant", "data", "dist"]) fs.cpSync(path.join(SITE, d), path.join(copie, d), { recursive: true });
  const temoin = jouer();
  if (temoin.status !== 0) { console.error("Témoin rouge, aucun sabotage ne prouverait rien :\n" + temoin.stdout + temoin.stderr); process.exitCode = 1; }
  else for (const [nom, fichier, ancre, neuf, attendu] of SABOTAGES) {
    const f = path.join(copie, fichier), sain = fs.readFileSync(f, "utf8");
    const n = sain.split(ancre).length - 1;
    if (n !== 1) { console.log(`ANCRE vue ${n} fois : ${nom}`); passes++; continue; }
    fs.writeFileSync(f, sain.replace(ancre, () => neuf));
    const r = jouer();
    fs.writeFileSync(f, sain);
    const vu = r.status === 1 && r.stdout.split("\n").some((l) => l.startsWith("ROUGE") && l.includes(attendu));
    if (!vu) { passes++; console.log(`PASSÉ INAPERÇU : ${nom}\n${(r.stdout + r.stderr).slice(0, 600)}`); }
  }
  console.log(`${SABOTAGES.length - passes} défauts vus sur ${SABOTAGES.length}.`);
  if (passes) process.exitCode = 1;
} finally { fs.rmSync(copie, { recursive: true, force: true, maxRetries: 5 }); }
