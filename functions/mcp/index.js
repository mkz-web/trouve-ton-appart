/*
 * Pages Function : /mcp, le connecteur public du site (serveur MCP) pour Claude, ChatGPT et les autres assistants.
 * Runtime : Cloudflare Pages Functions, ou Node >= 18 pour le banc (site/agents/banc.mjs). Dépendances : aucune.
 *
 * Mêmes quatre outils que dans le navigateur (site/agents/), tous en lecture seule. Les données se lisent dans les
 * fichiers publiés (liaison ASSETS), sans passer par le réseau : rien de payant n'est joignable d'ici, surtout pas l'IA
 * de /api/chat. Le journal ne porte que le nom de l'outil et sa durée, jamais la question ni la réponse.
 * Le débit se règle dans la zone Cloudflare : les Pages Functions n'ont pas de liaison de limitation de débit.
 */
import { servirMcp } from "./_protocole.mjs";
import { OUTILS } from "../../site/agents/catalogue.mjs";
import { appelerOutil } from "../../site/agents/outils.mjs";
import { ADRESSE_MCP, CONSIGNES, SERVEUR, VERSIONS_ACTUELLES, VERSIONS_ANCIENNES } from "../../site/agents/serveur.mjs";

const REPONSE_MAX = 20000; // le budget de 1 500 caractères ne vaut que pour l'agent du navigateur

export function onRequest({ request, env }) {
  const lus = new Map();
  const acces = {
    max: REPONSE_MAX,
    maintenant: () => new Date(),
    json(chemin) {
      if (!lus.has(chemin)) lus.set(chemin, env.ASSETS.fetch(new URL(chemin, request.url)).then((r) => { if (!r.ok) throw new Error("lecture " + r.status); return r.json(); }));
      return lus.get(chemin);
    },
  };
  return servirMcp(request, {
    adresse: ADRESSE_MCP, serveur: SERVEUR, consignes: CONSIGNES, outils: OUTILS, actuelles: VERSIONS_ACTUELLES, anciennes: VERSIONS_ANCIENNES,
    appeler: async (nom, entree) => {
      const debut = Date.now();
      const r = await appelerOutil(nom, entree, acces);
      console.log(JSON.stringify({ event: "mcp", outil: nom, erreur: r.erreur, ms: Date.now() - debut }));
      return r;
    },
  });
}
