// Protocole MCP sur HTTP (« Streamable HTTP »), sans session et sans dépendance.
// Runtime minimal : Node 18 (ou Cloudflare Workers). Dépendances : aucune.
// Rien n'est propre au site ici : ce fichier se copie tel quel, l'identité vit dans catalogue.mjs.
//
// Deux générations de clients sur la même adresse (spécification, « Versioning and Compatibility ») :
// - actuelle (2026-07-28) : chaque demande porte sa version dans `_meta` et dans les en-têtes, et
//   tout écart entre les deux est refusé (codes -32020 et -32022) ;
// - anciennes (2025-11-25 et avant) : poignée de main `initialize`, puis demandes simples. Aucune
//   session n'est ouverte, le serveur n'en a pas besoin : ses outils ne gardent rien en mémoire.
// Toujours une réponse JSON simple, jamais de flux : aucun outil n'envoie d'étape intermédiaire.
//
// L'en-tête Origin est vérifié comme la spécification le demande. Le serveur est public, sans
// compte ni cookie : une page web qui l'appelle n'obtient rien de plus que n'importe qui. On refuse
// donc seulement les origines qui ne peuvent pas être celles d'un client web normal.

const CORPS_MAX = 16384;
const META = "io.modelcontextprotocol/";
const DUREE_LISTE_MS = 3600000;

const ENTETES = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

const reponse = (corps, statut = 200) =>
  new Response(JSON.stringify(corps), { status: statut, headers: { ...ENTETES, "Content-Type": "application/json" } });

const erreur = (id, code, message, statut, data) =>
  reponse({ jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message, ...(data ? { data } : {}) } }, statut);

function origineAdmise(origine) {
  if (origine === null) return true;
  try {
    const u = new URL(origine);
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

/** Valeur d'en-tête, décodée si le client l'a passée en base64 (`=?base64?…?=`). null si illisible. */
function decoder(valeur) {
  const m = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(valeur);
  if (!m) return valeur;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

const estObjet = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Sert une demande HTTP.
 * config : { serveur, consignes, outils, actuelles, anciennes, appeler(nom, arguments) }
 * où `appeler` rend { texte, erreur } pour un outil du catalogue.
 */
export async function servirMcp(request, config) {
  const { serveur, consignes, outils, actuelles, anciennes, appeler } = config;
  const versions = [...actuelles, ...anciennes];

  if (!origineAdmise(request.headers.get("Origin"))) return erreur(undefined, -32600, "Origin refusée", 403);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...ENTETES,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID",
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  if (request.method !== "POST") {
    return new Response(
      `Serveur MCP : ${serveur.title}.\nAjoutez cette adresse comme connecteur dans Claude, ChatGPT ou un autre client MCP : ${config.adresse}\nAucun compte, aucune clé.\n`,
      { status: 405, headers: { ...ENTETES, Allow: "POST, OPTIONS", "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  const brut = await request.text();
  if (brut.length > CORPS_MAX) return erreur(undefined, -32600, "Demande trop longue", 413);
  let demande;
  try {
    demande = JSON.parse(brut);
  } catch {
    return erreur(undefined, -32700, "JSON illisible", 400);
  }
  if (!estObjet(demande) || demande.jsonrpc !== "2.0" || typeof demande.method !== "string")
    return erreur(undefined, -32600, "Une seule demande JSON-RPC 2.0 par appel", 400);

  const { id, method } = demande;
  // Notification (pas d'identifiant) : rien à répondre.
  if (id === undefined) return new Response(null, { status: 202, headers: ENTETES });
  if (typeof id !== "string" && !Number.isInteger(id)) return erreur(undefined, -32600, "Identifiant de demande invalide", 400);
  if (demande.params !== undefined && !estObjet(demande.params)) return erreur(id, -32602, "params doit être un objet", 400);

  const params = demande.params || {};
  const meta = estObjet(params._meta) ? params._meta : {};
  const versionCorps = meta[META + "protocolVersion"];
  const versionEntete = request.headers.get("MCP-Protocol-Version");

  const actuelle =
    versionCorps !== undefined ||
    method === "server/discover" ||
    (versionEntete !== null && !anciennes.includes(versionEntete) && method !== "initialize");

  if (actuelle) {
    const refus = controlerDemandeActuelle();
    if (refus) return refus;
  }

  function controlerDemandeActuelle() {
    const ecart = (m) => erreur(id, -32020, "Header mismatch: " + m, 400);
    if (versionEntete === null) return ecart("MCP-Protocol-Version header is missing");
    if (versionCorps !== undefined && versionCorps !== versionEntete)
      return ecart(`MCP-Protocol-Version header value '${versionEntete}' does not match body value '${versionCorps}'`);
    if (!actuelles.includes(versionEntete))
      return erreur(id, -32022, "Unsupported protocol version", 400, { supported: versions, requested: versionEntete });
    if (typeof versionCorps !== "string" || !estObjet(meta[META + "clientCapabilities"]))
      return erreur(id, -32602, `Invalid params: _meta must carry ${META}protocolVersion and ${META}clientCapabilities`, 400);
    const methodeEntete = request.headers.get("Mcp-Method");
    if (methodeEntete !== method) return ecart(`Mcp-Method header value '${methodeEntete}' does not match body value '${method}'`);
    if (method === "tools/call") {
      const nomEntete = request.headers.get("Mcp-Name");
      if (nomEntete === null || decoder(nomEntete) !== params.name)
        return ecart(`Mcp-Name header value '${nomEntete}' does not match body value '${params.name}'`);
    }
    return null;
  }

  const identite = { name: serveur.name, title: serveur.title, version: serveur.version, websiteUrl: serveur.websiteUrl, icons: serveur.icons };
  const resultat = (r, { liste = false } = {}) =>
    reponse({
      jsonrpc: "2.0",
      id,
      result: actuelle
        ? { resultType: "complete", ...r, ...(liste ? { ttlMs: DUREE_LISTE_MS, cacheScope: "public" } : {}), _meta: { [META + "serverInfo"]: identite } }
        : r,
    });

  switch (method) {
    case "server/discover":
      return resultat({ supportedVersions: versions, capabilities: { tools: {} }, instructions: consignes }, { liste: true });
    case "initialize":
      if (actuelle) break;
      return resultat({
        protocolVersion: anciennes.includes(params.protocolVersion) ? params.protocolVersion : anciennes[0],
        capabilities: { tools: {} },
        serverInfo: identite,
        instructions: consignes,
      });
    case "ping":
      if (actuelle) break;
      return resultat({});
    case "tools/list":
      if (params.cursor !== undefined) return erreur(id, -32602, "Invalid params: unknown cursor", 400);
      return resultat({ tools: outils }, { liste: true });
    case "tools/call": {
      const outil = outils.find((o) => o.name === params.name);
      if (!outil) return erreur(id, -32602, `Unknown tool: ${String(params.name).slice(0, 80)}`, actuelle ? 400 : 200);
      if (params.arguments !== undefined && !estObjet(params.arguments)) return erreur(id, -32602, "Invalid params: arguments must be an object", actuelle ? 400 : 200);
      const entree = params.arguments || {};
      const inconnus = Object.keys(entree).filter((c) => !Object.prototype.hasOwnProperty.call(outil.inputSchema.properties, c));
      const r = inconnus.length
        ? { erreur: true, texte: `Paramètre inconnu : ${inconnus[0].slice(0, 40)}. Paramètres de ${outil.name} : ${Object.keys(outil.inputSchema.properties).join(", ") || "aucun"}.` }
        : await appeler(outil.name, entree);
      return resultat({ content: [{ type: "text", text: r.texte }], isError: Boolean(r.erreur) });
    }
  }
  return erreur(id, -32601, `Method not found: ${method.slice(0, 80)}`, actuelle ? 404 : 200);
}
