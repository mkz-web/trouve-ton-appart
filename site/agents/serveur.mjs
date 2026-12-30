/*
 * Identité du connecteur MCP du site. Source unique du serveur (functions/mcp/index.js), de sa carte
 * (functions/mcp/server-card.js) et de l'annonce /.well-known/ard.json (construire.js).
 * Runtime : Cloudflare Pages Functions, ou Node >= 18. Dépendances : aucune. Jamais servi au navigateur.
 */
export const SITE = "https://trouve-ton-appart.fr";
export const VERSIONS_ACTUELLES = ["2026-07-28"];
export const VERSIONS_ANCIENNES = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const ADRESSE_MCP = `${SITE}/mcp`;
export const ADRESSE_CARTE = `${ADRESSE_MCP}/server-card`;

export const SERVEUR = {
  name: "fr.trouve-ton-appart/logement",
  title: "TrouveTonAppart, se loger en France",
  version: "1.2.0",
  description: "Guides logement, plafonds et délais HLM pour la France métropolitaine, loyers plafonnés à Paris.",
  websiteUrl: `${SITE}/`,
};

/** Lu par le modèle AVANT qu'il choisisse un outil. */
export const CONSIGNES = [
  "TrouveTonAppart est un service d'orientation gratuit et indépendant sur le logement en France métropolitaine : pas d'annonces, pas d'inscription.",
  "Utilisez ces outils pour les plafonds de ressources d'un foyer dans toute commune de métropole, le délai d'un logement social dans une commune ou un département de métropole, le loyer maximal à Paris, ou pour trouver le guide qui répond à une question.",
  "Les chiffres viennent de données officielles datées : citez la page et la date rendues. Les résultats sont indicatifs, seul l'organisme qui instruit une demande décide.",
  "N'envoyez ni nom, ni adresse, ni numéro de dossier : aucun outil n'en a besoin. Une personne sans abri ou en danger doit d'abord recevoir les numéros d'urgence : 115, 17 ou 112, 3919, 3114.",
].join(" ");

/** Questions telles qu'un visiteur les pose : les annuaires ARD bâtissent leur index dessus. */
export const QUESTIONS_TYPES = [
  "combien de temps pour un logement social à Saint-Denis",
  "ai-je droit à un HLM avec mon revenu fiscal à Lyon",
  "mon loyer à Paris dépasse-t-il le plafond",
  "louer un appartement à Paris sans garant",
];

export const ANNONCE = {
  nom: "TrouveTonAppart",
  cle: "logement",
  tags: ["housing", "social-housing", "rent-control", "france"],
  metadata: { schemaOrgType: "WebSite", areaServed: "France", languages: "fr" },
};

/** Carte de serveur MCP. Elle ne liste pas les outils : le format l'exclut. */
export const CARTE = {
  $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
  ...SERVEUR,
  remotes: [{ type: "streamable-http", url: ADRESSE_MCP, supportedProtocolVersions: [...VERSIONS_ACTUELLES, ...VERSIONS_ANCIENNES] }],
};

export const annonceArd = (outils) => ({
  specVersion: "1.0",
  host: { displayName: ANNONCE.nom, documentationUrl: SITE },
  entries: [{
    identifier: `urn:air:${new URL(SITE).hostname}:mcp:${ANNONCE.cle}`, displayName: SERVEUR.title, type: "application/mcp-server-card+json",
    url: ADRESSE_CARTE, description: SERVEUR.description, version: SERVEUR.version, tags: ANNONCE.tags,
    capabilities: outils.map((o) => o.name), representativeQueries: QUESTIONS_TYPES, metadata: ANNONCE.metadata,
  }],
});
