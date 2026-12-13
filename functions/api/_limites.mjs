/*
 * Limites de l'assistant : débit par adresse IP et plafond de réponses du jour.
 * Runtime : Cloudflare Pages Functions, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Le débit vit en mémoire de l'isolat (les Pages Functions n'ont pas de liaison de limitation de débit) : il freine une
 * rafale, il ne la bloque pas à coup sûr. L'adresse IP n'est ni journalisée ni écrite, elle s'oublie après une minute.
 * Le plafond du jour borne la facture. Avec ASSISTANT_KV, il est partagé par tous les centres de données ; sans lui, il
 * vaut par isolat. L'unité est réservée AVANT l'appel au modèle (une rafale simultanée ne passe donc pas sous le
 * compteur d'un isolat), et rendue seulement quand la route sait que rien n'a été demandé au modèle. Entre plusieurs
 * centres de données, un dépassement reste possible : la vraie borne de dépense est la limite posée chez Anthropic.
 */
const FENETRE_MS = 60000;
const PAR_MINUTE = 8;
export const MAX_DEFAUT = 200;
const passages = new Map();
const memoire = new Map();

export function accepterDebit(ip, maintenant) {
  const t = maintenant || Date.now();
  if (passages.size > 5000) passages.clear();
  const recents = (passages.get(ip) || []).filter((x) => t - x < FENETRE_MS);
  if (recents.length >= PAR_MINUTE) { passages.set(ip, recents); return false; }
  recents.push(t);
  passages.set(ip, recents);
  return true;
}

export const cleJour = (date) => "assistant:" + (date || new Date()).toISOString().slice(0, 10);
export function maxJour(env) {
  const n = Number(env && env.ASSISTANT_MAX_JOUR);
  return Number.isInteger(n) && n > 0 ? n : MAX_DEFAUT;
}
async function lire(env, cle) {
  const local = memoire.get(cle) || 0;
  const kv = env && env.ASSISTANT_KV;
  if (!kv || typeof kv.get !== "function") return local;
  try { return Math.max(local, Number(await kv.get(cle)) || 0); } catch (e) { return local; }
}
// Réserve une réponse du jour. Rend null si le plafond est atteint, sinon { ecrire, rendre }.
export async function reserver(env, date) {
  const cle = cleJour(date);
  const partage = await lire(env, cle);
  // Rien d'asynchrone entre cette lecture et l'écriture : deux requêtes du même isolat ne prennent pas la même unité.
  const n = Math.max(partage, memoire.get(cle) || 0);
  if (n >= maxJour(env)) return null;
  for (const k of memoire.keys()) if (k !== cle) memoire.delete(k);
  memoire.set(cle, n + 1);
  return {
    async ecrire() {
      const kv = env && env.ASSISTANT_KV;
      if (kv && typeof kv.put === "function") { try { await kv.put(cle, String(memoire.get(cle) || n + 1), { expirationTtl: 172800 }); } catch (e) { /* le compteur de l'isolat tient */ } }
    },
    rendre() { memoire.set(cle, Math.max(0, (memoire.get(cle) || 0) - 1)); },
  };
}
