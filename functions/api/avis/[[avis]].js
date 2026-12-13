/*
 * Pages Function : POST /api/avis/<genre>/<utile|inutile>, l'avis donné sous une réponse de l'assistant.
 * Runtime : Cloudflare Pages Functions, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Rien n'est enregistré : la route répond 204, et le compte se lit dans les statistiques de requêtes de Cloudflare, par
 * adresse, comme les clics partenaires (/go/). Ni question, ni réponse, ni identifiant dans l'adresse.
 */
export const GENRES = ["commune", "plafonds", "guide", "repli", "parcours"];

export function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const vide = (statut) => new Response(null, { status: statut, headers: { "cache-control": "no-store" } });
  if (request.method !== "POST") return vide(405);
  if (request.headers.get("origin") !== url.origin) return vide(403);
  const m = url.pathname.match(/^\/api\/avis\/([a-z]+)\/(utile|inutile)$/);
  return vide(m && GENRES.includes(m[1]) ? 204 : 404);
}
