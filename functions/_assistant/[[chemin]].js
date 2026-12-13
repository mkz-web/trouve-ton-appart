/*
 * Pages Function : /_assistant/index.json ne se propose pas au public.
 * Runtime : Cloudflare Pages Functions. Dépendances : aucune.
 *
 * L'index de l'assistant (consignes, fiche, recherche) est un fichier de site/dist lu par /api/chat à travers ASSETS.
 * Une route de fonction passe avant les fichiers statiques. Ce n'est pas une protection : une adresse écrite autrement
 * (« /%5fassistant/index.json ») sert encore le fichier, mesuré le 13/12/2026 sur Cloudflare Pages. Il ne porte que les
 * pages publiées et les consignes de config.json, déjà publiques dans ce dépôt : ne jamais y mettre un secret.
 */
export function onRequest() {
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
