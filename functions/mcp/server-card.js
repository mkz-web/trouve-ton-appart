// Pages Function : GET /mcp/server-card, la carte du serveur MCP (identité et adresse de connexion).
// Runtime minimal : Node 18 (ou Cloudflare Workers). Dépendances : aucune.
// Une fonction plutôt qu'un fichier : le format demande son propre type de contenu, l'accès depuis
// une autre origine et un ETag (modelcontextprotocol/ext-server-card, docs/discovery.md).

import { CARTE } from "../../site/agents/serveur.mjs";

const ENTETES = {
  "Content-Type": "application/mcp-server-card+json",
  "Cache-Control": "public, max-age=3600",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET",
  "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

export async function onRequest({ request }) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { ...ENTETES, Allow: "GET, HEAD, OPTIONS" } });

  const corps = JSON.stringify(CARTE, null, 2);
  const empreinte = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(corps));
  const etag = '"' + [...new Uint8Array(empreinte)].slice(0, 8).map((o) => o.toString(16).padStart(2, "0")).join("") + '"';
  const entetes = { ...ENTETES, ETag: etag };
  // Cloudflare affaiblit l'ETag quand il compresse : « W/"…" » désigne la même carte.
  const connu = (request.headers.get("If-None-Match") || "").split(",").map((v) => v.trim().replace(/^W\//, ""));
  if (connu.includes(etag) || connu.includes("*")) return new Response(null, { status: 304, headers: entetes });
  return new Response(request.method === "HEAD" ? null : corps, { headers: entetes });
}
