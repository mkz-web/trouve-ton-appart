/*
 * Catalogue des outils que le site offre à l'agent IA du navigateur (WebMCP).
 * Runtime : navigateur, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Quatre outils, tous en lecture seule : ils calculent dans la page, n'envoient rien et ne gardent rien.
 * Budgets de Chrome : nom 30 caractères, description 500, paramètre 150, réponse 1 500 (banc.mjs les contrôle).
 */
const LECTURE = { readOnlyHint: true, untrustedContentHint: false };
const objet = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });

export const OUTILS = [
  {
    name: "delai_logement_social",
    title: "Délai d'un logement social par commune",
    description: "Donne le délai d'attente médian d'un logement social (HLM) et le nombre de demandes pour une attribution : par commune en Île-de-France et dans huit départements (Lyon, Marseille, Toulouse, Lille...), par département ailleurs en métropole. En Île-de-France, ajoute le parc social et les résidences à moins de 5 km. Données officielles datées. Social housing waiting time by town, mainland France, in French.",
    inputSchema: objet({ commune: { type: "string", description: "Commune ou arrondissement de Paris, avec le numéro du département si le nom est courant. Exemples : Meaux, Lyon, Valence (26), Paris 11e." } }, ["commune"]),
    annotations: LECTURE,
  },
  {
    name: "plafonds_logement_social",
    title: "Plafonds de ressources du logement social",
    description: "Compare le revenu fiscal de référence d'un foyer aux plafonds du logement social (PLAI, PLUS, PLS) et du logement intermédiaire dans une commune de France métropolitaine. Sans revenu, donne les plafonds du foyer. Résultat indicatif, qui ne garantit aucun logement. Ne calcule pas l'APL. Social housing income limits, mainland France, in French.",
    inputSchema: objet({
      commune: { type: "string", description: "Commune visée, avec le numéro du département si le nom est courant. Exemples : Créteil, Lyon, Saint-Denis (93), Paris 20e." },
      occupants: { type: "integer", minimum: 1, maximum: 20, description: "Nombre de personnes qui vivront dans le logement, enfants compris." },
      personnes_a_charge: { type: "integer", minimum: 0, maximum: 19, description: "Parmi elles, nombre de personnes à charge (enfants surtout). 0 s'il n'y en a pas." },
      revenu_fiscal_reference: { type: "number", minimum: 0, description: "Revenu fiscal de référence annuel du foyer en euros, lu sur l'avis d'impôt. Ce n'est pas le salaire." },
      jeune_menage: { type: "boolean", description: "Vrai pour un couple sans personne à charge dont la somme des âges ne dépasse pas 55 ans." },
      carte_invalidite: { type: "boolean", description: "Vrai si une personne du foyer a la carte mobilité inclusion « invalidité »." },
    }, ["commune", "occupants", "personnes_a_charge"]),
    annotations: LECTURE,
  },
  {
    name: "loyer_plafond_paris",
    title: "Loyer plafonné à Paris",
    description: "Donne le loyer maximal hors charges d'une location à Paris selon l'encadrement des loyers, et dit si un loyer donné le dépasse. Grille officielle de l'arrêté en vigueur, par quartier, nombre de pièces, époque de construction et meublé ou non. Paris seulement, pas la banlieue. Paris rent control check, in French.",
    inputSchema: objet({
      lieu: { type: "string", description: "Quartier administratif de Paris, ou arrondissement. Exemples : Belleville, Batignolles, Paris 11e, 75018." },
      pieces: { type: "integer", minimum: 1, maximum: 20, description: "Nombre de pièces principales (1 pour un studio). 4 vaut 4 pièces et plus." },
      meuble: { type: "boolean", description: "Vrai si le logement est loué meublé, faux s'il est loué vide." },
      annee_construction: { type: "integer", minimum: 1000, maximum: 2100, description: "Année de construction de l'immeuble. Sans elle, la réponse est une fourchette." },
      surface: { type: "number", minimum: 1, maximum: 1000, description: "Surface habitable en mètres carrés." },
      loyer: { type: "number", minimum: 1, description: "Loyer mensuel hors charges en euros, à comparer au plafond." },
    }, ["lieu", "pieces", "meuble"]),
    annotations: LECTURE,
  },
  {
    name: "chercher_guide_logement",
    title: "Chercher un guide logement",
    description: "Trouve la page du site qui répond à une question de logement en France : garant, Visale, APL, dossier, demande de HLM, recours DALO, impayés, expulsion, logement étudiant, hébergement d'urgence, bail mobilité. Rend l'essentiel du meilleur guide et jusqu'à deux autres pages, avec leurs adresses. Housing guides, France, French and some English.",
    inputSchema: objet({ question: { type: "string", description: "La question ou le sujet, avec les mots de la personne. Exemple : je n'ai pas de garant." } }, ["question"]),
    annotations: LECTURE,
  },
];
