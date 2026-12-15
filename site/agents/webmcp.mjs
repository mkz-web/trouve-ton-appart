/*
 * WebMCP : déclare les outils du site à l'agent IA du navigateur (document.modelContext).
 * Runtime : navigateur, jamais Node (cible de contrôle déclarée Node 18 pour fetch). Dépendances : aucune.
 *
 * Chargé par une ligne de chaque page, et seulement si le navigateur connaît WebMCP : les autres ne téléchargent rien.
 * Les outils s'enregistrent tous ou aucun. Une page pré-rendue attend d'être affichée.
 */
import { OUTILS } from "./catalogue.mjs";
import { appelerOutil } from "./outils.mjs";

const lus = new Map();
// Un fichier lu une fois sert aux appels suivants de la page ; un échec n'est pas gardé.
function json(chemin) {
  if (!lus.has(chemin)) {
    lus.set(chemin, fetch(chemin).then((r) => { if (!r.ok) throw new Error("lecture " + r.status); return r.json(); }).catch((e) => { lus.delete(chemin); throw e; }));
  }
  return lus.get(chemin);
}

// Seulement le nom de l'outil, jamais la question, et seulement si la personne a accepté la mesure d'audience. Une panne
// de la mesure n'empêche jamais une réponse.
function compter(nom) {
  try {
    if (window.clarity && JSON.parse(localStorage.getItem("tta-consent")).c === "granted") window.clarity("event", "agent_" + nom);
  } catch {}
}

export async function demarrer() {
  const contexte = document.modelContext;
  if (!contexte || typeof contexte.registerTool !== "function") return;
  if (document.prerendering) await new Promise((ok) => document.addEventListener("prerenderingchange", ok, { once: true }));
  const controleur = new AbortController();
  const pret = Promise.all(OUTILS.map((o) => contexte.registerTool({
    name: o.name,
    title: o.title,
    description: o.description,
    inputSchema: o.inputSchema,
    annotations: o.annotations,
    execute: async (entree, options) => {
      const signal = options && options.signal;
      compter(o.name);
      return (await appelerOutil(o.name, entree, { json, maintenant: () => new Date(), annule: () => !!(signal && signal.aborted) })).texte;
    },
  }, { signal: controleur.signal }))).catch((e) => {
    controleur.abort();
    console.warn("WebMCP : outils non enregistrés", e);
  });
  if (typeof contexte.waitForToolsUntil === "function") contexte.waitForToolsUntil(pret);
  await pret;
}
