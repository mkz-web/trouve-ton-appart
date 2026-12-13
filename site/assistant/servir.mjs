#!/usr/bin/env node
/*
 * Sert site/dist avec la vraie route de l'assistant, pour l'essayer sur ce poste sans Cloudflare.
 * Exécution : TTA_ASSISTANT=1 node site/build.js, puis node site/assistant/servir.mjs [port]   (8788 par défaut)
 * Runtime : Node >= 18. Dépendances : aucune. Écoute 127.0.0.1 seulement.
 *
 * L'IA est SIMULÉE : aucune requête ne part, rien n'est facturé. La réponse simulée recopie le premier passage du site
 * trouvé pour la question : elle éprouve la fenêtre et la route, jamais la qualité d'une réponse.
 * --sans-cle : la route répond comme si le secret manquait (503).
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as chat from "../../functions/api/chat.js";
import * as avis from "../../functions/api/avis/[[avis]].js";
import * as prive from "../../functions/_assistant/[[chemin]].js";

const DIST = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "dist");
const args = process.argv.slice(2);
const PORT = Number(args.find((a) => /^\d+$/.test(a))) || 8788;
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8" };
const env = {
  ASSETS: { fetch: async (r) => { const f = fichier(new URL(r.url).pathname); return f ? new Response(fs.readFileSync(f)) : new Response("absent", { status: 404 }); } },
  ...(args.includes("--sans-cle") ? {} : { ANTHROPIC_API_KEY: "simulation" }),
};
function fichier(chemin) {
  let f = path.normalize(path.join(DIST, decodeURIComponent(chemin)));
  if (!f.startsWith(DIST)) return null;
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  return fs.existsSync(f) ? f : null;
}
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith("https://api.anthropic.com/")) throw new Error("appel réseau refusé par le serveur d'essai : " + url);
  const m = JSON.parse(init.body).messages.at(-1).content;
  await new Promise((ok) => setTimeout(ok, 900));
  const commune = m.match(/Données du site pour ([^,]+),[^\n]*\n[^\n]*\n- ([^\n]+)/);
  const passage = m.match(/Passage de la page « ([^»]+) » \(([^)]+)\)[^\n]*\n([^\n]+)/);
  const texte = commune ? `À ${commune[1]} : ${commune[2]} (/logement-social/delais)` : passage ? `${passage[3].replace(/^#+ /, "").slice(0, 300)} (${passage[2]})` : "Le site ne donne pas cette information. L'ADIL de votre département conseille gratuitement (/annuaire).";
  return new Response(JSON.stringify({ content: [{ type: "text", text: texte }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }));
};
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const route = url.pathname === "/api/chat" ? chat : url.pathname.startsWith("/api/avis/") ? avis : url.pathname.startsWith("/_assistant/") ? prive : null;
  if (route) {
    const morceaux = [];
    for await (const m of req) morceaux.push(m);
    const r = await route.onRequest({ request: new Request(url, { method: req.method, headers: req.headers, body: morceaux.length ? Buffer.concat(morceaux) : undefined }), env });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const f = fichier(url.pathname);
  res.writeHead(f ? 200 : 404, { "content-type": f ? MIME[path.extname(f)] || "application/octet-stream" : "text/plain", "cache-control": "no-store" });
  res.end(f ? fs.readFileSync(f) : "404");
}).listen(PORT, "127.0.0.1", () => console.log(`Assistant en essai (IA simulée) : http://localhost:${PORT}`));
