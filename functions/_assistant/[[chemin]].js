/*
 * Pages Function : /_assistant/* n'est jamais servi au public.
 * Runtime : Cloudflare Pages Functions. Dépendances : aucune.
 *
 * L'index de l'assistant (consignes, fiche, recherche) est un fichier de site/dist lu par /api/chat à travers ASSETS.
 * Une route de fonction passe avant les fichiers statiques : sans elle, il serait téléchargeable.
 */
export function onRequest() {
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
