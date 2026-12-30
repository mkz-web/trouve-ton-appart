/*
 * Ce que font les outils du catalogue. Aucune donnée n'est écrite ici : tout se lit, au moment de l'appel, dans les
 * fichiers que le site sert déjà, et les calculs sont ceux de la fenêtre d'aide (assistant/regles.mjs).
 * Runtime : navigateur, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Le navigateur n'applique pas le schéma des paramètres : chaque entrée est vérifiée ici, et un refus dit quoi donner.
 * acces.json(chemin) rend un fichier JSON du site ; acces.maintenant() la date du jour (le banc la fixe) ; acces.max la
 * longueur admise, 1 500 caractères par défaut (budget de l'agent du navigateur, le serveur MCP donne plus).
 */
import { calculerPlafonds, communesCitees, communesMetropole, communesVoisinesDeNom, delaiHorsIdf, nombre, norm, parcCommune, preparerCommunes, proposerCommunes, proposerMetropole, residencesProches, verdictCommune } from "../assistant/regles.mjs";
import { reponseUrgence, urgenceDe } from "../assistant/urgences.mjs";

export const SITE = "https://trouve-ton-appart.fr";
export const SORTIE_MAX = 1500;
const INSECABLES = new RegExp("[" + String.fromCharCode(160, 0x202f) + "]", "g");
const euros = (n, dec) => nombre(n, dec) + " €";
const refus = (texte) => ({ texte, erreur: true });

// Coupe à la dernière ligne ou phrase entière sous le budget, jamais en plein mot.
export function borner(texte, max = SORTIE_MAX) {
  if (texte.length <= max) return texte;
  const tete = texte.slice(0, max - 1);
  const fin = Math.max(tete.lastIndexOf("\n"), tete.lastIndexOf(". ") + 1);
  return (fin > max / 2 ? tete.slice(0, fin) : tete.slice(0, tete.lastIndexOf(" "))).trimEnd() + "…";
}
const lireTexte = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) : "");
// « 45 000 € », « 1200,50 » ou 45000 ; undefined si absent, null si illisible.
export function lireNombre(v) {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.replace(INSECABLES, " ").replace(/\s*(€|euros?|m²|m2)\s*$/i, "").replace(/ (?=\d{3}(?!\d))/g, "").trim().replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
export function lireBooleen(v) {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v === "boolean") return v;
  const t = norm(v);
  return ["true", "oui", "vrai", "yes", "1"].includes(t) ? true : ["false", "non", "faux", "no", "0"].includes(t) ? false : null;
}
const entier = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

// ---------- Commune : reconnue comme dans la fenêtre d'aide
function codePostal(saisie) {
  const code = saisie.match(/^\s*(\d{5})\s*$/);
  if (code && !code[1].startsWith("75")) return { refus: `Un code postal couvre souvent plusieurs communes : donnez le nom de la commune au lieu de ${code[1]}.` };
  return null;
}
// Le numéro de département écrit en fin de saisie, « Boulogne (62) » ou « Neuilly 03 ».
const departementEcrit = (saisie) => ((saisie.match(/[ (]+(\d{2,3}|2[ab])\)?\s*$/i) || [])[1] || "").toUpperCase();
// « Boulogne-sur-Mer » n'est pas Boulogne-Billancourt : une commune de métropole porte ce nom entier, et le nom francilien
// ne le prolonge pas. Un département écrit l'emporte toujours sur un nom d'usage.
const autreCommune = (saisie, c, exactes) => {
  const dep = departementEcrit(saisie);
  if (/^751/.test(c.c)) return false;
  return (dep && dep !== String(c.d)) || (exactes.length > 0 && !exactes.some((x) => x.n === c.n || c.n.startsWith(x.n)));
};
function trouverCommune(saisie, D, noms, M) {
  if (!saisie) return { refus: "Commune manquante : donnez un nom de commune ou un arrondissement de Paris, par exemple « Meaux », « Paris 11e » ou « Lyon »." };
  const postal = codePostal(saisie);
  if (postal) return postal;
  // « Montpellier 34000 » : le nom suffit, le code postal qui l'accompagne ne sert qu'à dire le département.
  const accole = saisie.match(/^(.*[^\d\s,(].*?)[\s,(]+(\d{2})(\d{3})\)?$/);
  if (accole && accole[2] !== "75") return trouverCommune(`${accole[1].trim()} (${accole[2] === "20" ? (Number(accole[3]) >= 200 && Number(accole[3]) !== 600 ? "2B" : "2A") : accole[2]})`, D, noms, M);
  const P = preparerCommunes(D, noms);
  // « attente logement social à » : la forme qui lève l'ambiguïté des communes au nom courant.
  const l = communesCitees(`attente logement social à ${saisie}`, P, 1);
  // « Valence » n'est pas Valence-en-Brie : un petit nom francilien sans délai publié ne prend pas la place d'une ville qui porte le nom entier.
  const cherche = communesMetropole(saisie, M), entieres = cherche.filter((c) => !M.idf.includes(c.d));
  const mince = l.length && norm(l[0].n) !== norm(saisie) && !/^75/.test(l[0].c) && (l[0].m == null || (l[0].a != null && l[0].a < D.seuil));
  if (mince && entieres.length && !departementEcrit(saisie)) return { refus: `Plusieurs communes répondent au nom « ${saisie} » : ${[...entieres.slice(0, 7), l[0]].map((c) => `${c.n} (${c.d})`).join(", ")}. Précisez le département, par exemple « ${entieres[0].n} (${entieres[0].d}) ».` };
  if (l.length && !autreCommune(saisie, l[0], cherche)) return { commune: l[0], autres: l.omises.concat(l.homonymes) };
  // Ailleurs en métropole : un nom porté par plusieurs communes demande le département, il ne se devine pas.
  const exactes = entieres;
  if (exactes.length === 1) return { ailleurs: exactes[0], autres: communesVoisinesDeNom(saisie, exactes[0], M) };
  const proches = (exactes.length ? exactes.slice(0, 8) : [...proposerCommunes(saisie, D, 2), ...proposerMetropole(saisie, M, 4).filter((c) => !M.idf.includes(c.d))]).map((c) => `${c.n} (${c.d})`);
  if (exactes.length) return { refus: `Plusieurs communes répondent au nom « ${saisie} » : ${proches.join(", ")}. Précisez le département, par exemple « ${proches[0]} ».` };
  return { refus: `« ${saisie} » n'est pas reconnue parmi les communes de France métropolitaine.${proches.length ? ` Noms proches : ${proches.join(", ")}.` : ""}` };
}
// Plafonds : toute la métropole. Le nom exact d'abord, puis les noms d'usage franciliens (« Évry », « Vitry »).
function trouverCommuneFrance(saisie, D, noms, M) {
  if (!saisie) return { refus: "Commune manquante : donnez un nom de commune, avec le numéro du département si le nom est courant, par exemple « Meaux » ou « Lyon (69) »." };
  const postal = codePostal(saisie);
  if (postal) return postal;
  const exactes = communesMetropole(saisie, M);
  const francilienne = exactes.find((c) => M.idf.includes(c.d));
  if (francilienne) return { commune: francilienne, autres: exactes.filter((c) => c !== francilienne) };
  if (exactes.length === 1 && /\d/.test(saisie)) return { commune: exactes[0], autres: [] }; // département donné
  // « Évry » est un village de l'Yonne et le nom courant d'Évry-Courcouronnes : deux lectures, on demande.
  const t = trouverCommune(saisie, D, noms, M);
  const usage = t.commune ? communesMetropole(/^751/.test(t.commune.c) ? "Paris (75)" : `${t.commune.n} (${t.commune.d})`, M)[0] : null;
  if (usage && !exactes.length) return { commune: usage, autres: t.autres };
  if (usage) exactes.unshift(usage);
  if (exactes.length === 1) return { commune: exactes[0], autres: communesVoisinesDeNom(saisie, exactes[0], M) };
  const liste = (exactes.length ? exactes : proposerMetropole(saisie, M, 4)).slice(0, 8).map((c) => `${c.n} (${c.d})`).join(", ");
  return { refus: exactes.length ? `Plusieurs communes répondent au nom « ${saisie} » : ${liste}. Précisez le département, par exemple « ${exactes[0].n} (${exactes[0].d}) ».`
    : `« ${saisie} » n'est pas reconnue parmi les communes de France métropolitaine.${liste ? ` Noms proches : ${liste}.` : ""}` };
}
// « Marly » vaut Marly-la-Ville et Marly-le-Roi : les autres lectures du nom sont toujours dites.
const ligneAutres = (l) => (l.length ? [`Autre${l.length > 1 ? "s" : ""} commune${l.length > 1 ? "s" : ""} possible${l.length > 1 ? "s" : ""} pour ce nom : ${l.slice(0, 3).map(nomCommune).join(", ")}.`] : []);
const nomCommune = (c) => c.n + (c.d === "75" ? "" : ` (${c.d})`);

async function delai(acces, e) {
  const [D, F, A, M] = await Promise.all([acces.json("/data/delais-communes.json"), acces.json("/data/fiche-communes.json"), acces.json("/data/assistant.json"), acces.json("/data/communes-plafonds.json")]);
  const t = trouverCommune(lireTexte(e.commune, 80), D, A.communes, M);
  if (t.refus) return refus(t.refus);
  if (t.ailleurs) {
    const r = delaiHorsIdf(t.ailleurs, await acces.json("/data/delais-departements.json"));
    if (!r) return refus(`Le site n'a pas de délai pour ${nomCommune(t.ailleurs)}.`);
    return { texte: [`Logement social, ${nomCommune(t.ailleurs)} :`, ...r.lignes.map((l) => "- " + l), ...ligneAutres(t.autres), `Source : ${r.source}. ${SITE}${r.url}`, `Déposer une demande : ${SITE}/guides/demande-logement-social/`].join("\n") };
  }
  const c = t.commune;
  const L = [`Logement social, ${nomCommune(c)} :`, ...verdictCommune(c, D).map((l) => "- " + l), ...ligneAutres(t.autres)];
  L.push(`Source : DRIHL, demandes et attributions ${D.mil}, premier choix des demandeurs. ${SITE}/logement-social/delais/`);
  const parc = parcCommune(c.c, F);
  if (parc.length) L.push(`Parc social : ${parc.join(" ; ")} (${F.mil.rpls}). ${SITE}/logement-social/chiffres/${D.deps[c.d]}/`);
  const familles = residencesProches(c.c, F).filter((f) => f.n);
  if (familles.length) L.push("À moins de 5 km du centre, à vol d'oiseau :", ...familles.map((f) => `- ${f.nom}, ${f.n} adresse${f.n > 1 ? "s" : ""}, la plus proche : ${f.proches[0].nom} (${f.proches[0].commune}) ${SITE}${f.proches[0].url}`.replace(/ +/g, " ")));
  const fin = `Déposer une demande : ${SITE}/guides/demande-logement-social/`;
  // Trop long : les adresses des résidences perdent leur lien avant qu'une ligne entière soit coupée.
  let texte = [...L, fin].join("\n");
  if (texte.length > (acces.max || SORTIE_MAX)) texte = [...L.map((x) => (x.startsWith("- ") ? x.replace(/ https:\S+$/, "") : x)), fin].join("\n");
  return { texte };
}

// ---------- Plafonds de ressources : le calcul et les mots de la fenêtre d'aide
async function plafonds(acces, e) {
  const occupants = lireNombre(e.occupants), charges = lireNombre(e.personnes_a_charge), rfr = lireNombre(e.revenu_fiscal_reference);
  const jeune = lireBooleen(e.jeune_menage), carte = lireBooleen(e.carte_invalidite);
  if (!entier(occupants, 1, 20)) return refus("Nombre d'occupants manquant ou illisible : donnez un entier de 1 à 20, enfants compris.");
  if (!entier(charges, 0, 19)) return refus("Nombre de personnes à charge manquant ou illisible : donnez un entier, 0 s'il n'y en a pas.");
  if (charges > occupants - 1) return refus(`${charges} personne(s) à charge pour ${occupants} occupant(s) : le foyer compte au moins un adulte qui n'est pas à charge.`);
  if (rfr === null || rfr < 0) return refus("Revenu fiscal de référence illisible : donnez un montant annuel en euros, lu sur l'avis d'impôt, sans calcul.");
  if (jeune === null || carte === null) return refus("jeune_menage et carte_invalidite valent vrai ou faux.");
  if (jeune && !(occupants === 2 && charges === 0)) return refus("« Jeune ménage » ne vaut que pour un couple sans personne à charge.");
  const [D, M, A] = await Promise.all([acces.json("/data/delais-communes.json"), acces.json("/data/communes-plafonds.json"), acces.json("/data/assistant.json")]);
  const t = trouverCommuneFrance(lireTexte(e.commune, 80), D, A.communes, M);
  if (t.refus) return refus(t.refus);
  const c = t.commune, B = A.baremes;
  const r = calculerPlafonds(B, { zoneHlm: c.zh, zoneLli: c.zl, occupants, charges, jeuneMenage: !!jeune, handicap: !!carte, rfr: rfr === undefined ? Infinity : rfr });
  const L = [];
  if (rfr === undefined) L.push(`Plafonds de ressources pour ce foyer, ${nomCommune(c)} (zone « ${B.zones[c.zh]} ») :`);
  else if (r.etat === "hlm") L.push(`Revenu de ${euros(rfr)} : sous les plafonds du logement social à ${nomCommune(c)}. Premier plafond respecté : ${r.atteint.label}, ${r.atteint.desc.charAt(0).toLowerCase()}${r.atteint.desc.slice(1).replace(/\.$/, "")}.`, "Une demande peut être déposée. Cela ne garantit pas l'attribution d'un logement, qui dépend du parc disponible et de la commission.");
  else if (r.etat === "lli") L.push(`Revenu de ${euros(rfr)} : au-dessus des plafonds du logement social à ${nomCommune(c)}, mais sous celui du logement intermédiaire.`);
  else if (r.etat === "au-dela") L.push(`Revenu de ${euros(rfr)} : au-dessus des plafonds du logement social et du logement intermédiaire à ${nomCommune(c)}.${B.millesimeLli === B.millesime ? "" : ` Le barème ${B.millesime} du logement intermédiaire n'est pas encore publié : si vous dépassez de peu, posez la question à l'opérateur.`} Reste le parc privé.`);
  else L.push(`Revenu de ${euros(rfr)} : au-dessus des plafonds du logement social à ${nomCommune(c)}. Pour le logement intermédiaire, le site ne publie pas de plafond dans cette commune : l'opérateur qui propose le logement peut répondre, ou l'ADIL si le département en a une (neuf n'en ont pas).`);
  L.push(...r.plafonds.map((p) => `- ${p.label} : ${euros(p.montant)}`));
  if (r.lli != null) L.push(`- Logement intermédiaire (LLI) : ${euros(r.lli)} (barème ${B.millesimeLli})`);
  L.push(...ligneAutres(t.autres));
  if (occupants === 2 && charges === 0 && jeune === undefined) L.push("Pour un couple dont la somme des âges ne dépasse pas 55 ans, les plafonds sont plus hauts : précisez jeune_menage.");
  L.push(`Montants annuels, barème ${B.millesime} du logement social, comparés au ${B.rfr}. Résultat indicatif : seul l'organisme qui instruit la demande décide.`);
  L.push(`Détail et simulateur : ${SITE}/guides/plafond-ressources-logement-social/`);
  const suite = rfr === undefined ? "" : r.etat === "hlm" ? "Déposer une demande : /guides/demande-logement-social/" : r.etat === "lli" ? "Candidater : /guides/logement-intermediaire/" : r.etat === "au-dela" ? "Louer sans garant : /guides/visale/" : "";
  if (suite) L.push(suite.replace(": /", `: ${SITE}/`));
  return { texte: L.join("\n") };
}

// ---------- Encadrement des loyers à Paris
// Même ordre que la grille servie (EPOQUES de build.js).
const EPOQUES = ["avant 1946", "de 1946 à 1970", "de 1971 à 1990", "après 1990"];
export const epoqueDe = (annee) => (annee < 1946 ? 0 : annee <= 1970 ? 1 : annee <= 1990 ? 2 : 3);
const BRUIT = new Set("quartier quartiers de du des d la le les l a au aux dans en paris arrondissement arr ardt".split(" "));
const cleQuartier = (t) => norm(t).split(" ").filter((m) => !BRUIT.has(m)).join(" ");

// Un quartier se reconnaît en entier ou pas du tout : « gare de Lyon » n'est pas le quartier de la Gare, ni
// « Saint-Denis » celui de la Porte-Saint-Denis.
export function trouverLieuParis(saisie, quartiers) {
  let reste = " " + norm(saisie) + " ";
  let arr = 0;
  reste = reste.replace(/ 75 ?1?(\d\d)(\d)? /, (m, a, b) => { const n = b === undefined ? Number(a) : Number(a + b); if (n >= 1 && n <= 20) { arr = n; return " "; } return m; });
  if (!arr) reste = reste.replace(/ (\d{1,2}) ?(?:er|e|eme|ieme|nd|nde|art)?(?: arrondissement| arr| ardt)? /, (m, n) => { if (Number(n) >= 1 && Number(n) <= 20) { arr = Number(n); return " "; } return m; });
  const cle = cleQuartier(reste);
  const tous = Object.entries(quartiers).map(([id, [nom, a]]) => ({ id, nom, arr: a, cle: cleQuartier(nom) }));
  if (!cle) return arr ? { lieux: tous.filter((q) => q.arr === arr), arr } : { lieux: [], proches: [], paris: true };
  const exact = tous.filter((q) => q.cle === cle && (!arr || q.arr === arr));
  if (exact.length) return { lieux: exact, arr: 0 };
  const mots = cle.split(" ").filter((m) => m.length > 3 && !["saint", "sainte", "porte", "notre", "faubourg"].includes(m));
  return { lieux: [], proches: tous.filter((q) => mots.some((m) => q.cle.split(" ").includes(m)) || (arr && q.arr === arr)) };
}

async function loyer(acces, e) {
  const pieces = lireNombre(e.pieces), annee = lireNombre(e.annee_construction), surface = lireNombre(e.surface), montant = lireNombre(e.loyer), meuble = lireBooleen(e.meuble);
  const lieu = lireTexte(e.lieu, 80);
  if (!lieu) return refus("Lieu manquant : donnez un quartier de Paris ou un arrondissement, par exemple « Belleville » ou « Paris 11e ».");
  if (!entier(pieces, 1, 20)) return refus("Nombre de pièces manquant ou illisible : donnez un entier, 1 pour un studio.");
  if (typeof meuble !== "boolean") return refus("Précisez meuble : vrai pour une location meublée, faux pour une location vide.");
  if (annee === null || (annee !== undefined && !entier(annee, 1000, 2100))) return refus("Année de construction illisible : donnez une année sur quatre chiffres, ou ne la donnez pas.");
  if (surface === null || surface <= 0 || surface > 1000) return refus("Surface illisible : donnez un nombre de mètres carrés.");
  if (montant === null || montant <= 0) return refus("Loyer illisible : donnez le loyer mensuel hors charges en euros.");
  const [G, A] = await Promise.all([acces.json("/data/encadrement-loyers-paris.json"), acces.json("/data/agents.json")]);
  const page = `${SITE}/guides/encadrement-des-loyers-paris/`;
  const t = trouverLieuParis(lieu, A.quartiers);
  if (t.paris) return refus(`Les plafonds changent d'un quartier à l'autre : donnez l'arrondissement ou le quartier du logement. ${page}`);
  if (!t.lieux.length) {
    const proches = (t.proches || []).slice(0, 6).map((q) => `${q.nom} (${q.arr}e)`).join(", ").replace(/\(1e\)/g, "(1er)");
    return refus(`« ${lieu} » n'est pas un quartier administratif de Paris ni un arrondissement. Cet outil ne couvre que Paris.${proches ? ` Quartiers possibles : ${proches}.` : ""} Donnez l'arrondissement si le quartier n'est pas connu. ${page}`);
  }
  const epoques = annee === undefined ? [0, 1, 2, 3] : [epoqueDe(annee)];
  const cases = [];
  for (const q of t.lieux) for (const ep of epoques) {
    const v = G.grille[`${q.id}|${Math.min(pieces, 4)}|${ep}|${meuble ? 1 : 0}`];
    if (!v) return refus(`Référence introuvable pour cette combinaison. Vérificateur : ${page}`);
    cases.push({ q, ep, ref: v[0], max: v[1] });
  }
  const bas = Math.min(...cases.map((x) => x.max)), haut = Math.max(...cases.map((x) => x.max));
  const refs = cases.map((x) => x.ref);
  const entre = (a, b, dec) => (a === b ? euros(a, dec) : `${nombre(a, dec)} à ${euros(b, dec)}`);
  const ou = t.arr ? `Paris ${t.arr}${t.arr === 1 ? "er" : "e"}, tous quartiers` : `quartier ${t.lieux[0].nom} (Paris ${t.lieux[0].arr}${t.lieux[0].arr === 1 ? "er" : "e"})`;
  const L = [`${ou}, ${pieces >= 4 ? "4 pièces et plus" : pieces + (pieces > 1 ? " pièces" : " pièce")}, location ${meuble ? "meublée" : "vide"}, construction ${annee === undefined ? "d'époque inconnue" : EPOQUES[epoques[0]]} :`];
  L.push(`- plafond (loyer de référence majoré) : ${entre(bas, haut, 2)} par m² hors charges ; loyer de référence : ${entre(Math.min(...refs), Math.max(...refs), 2)} par m²`);
  if (surface) L.push(`- pour ${nombre(surface, Number.isInteger(surface) ? 0 : 1)} m² : plafond de ${entre(bas * surface, haut * surface, 0)} par mois hors charges`);
  if (surface && montant) {
    const pm2 = montant / surface;
    if (pm2 <= bas + 1e-9) L.push(`- ${euros(montant)} par mois, soit ${euros(pm2, 2)} par m² : sous le plafond.`);
    else if (pm2 > haut) L.push(`- ${euros(montant)} par mois, soit ${euros(pm2, 2)} par m² : au-dessus du plafond, d'environ ${entre(montant - haut * surface, montant - bas * surface, 0)} par mois. Sans complément de loyer justifié au bail, ce dépassement est contestable.`);
    else L.push(`- ${euros(montant)} par mois, soit ${euros(pm2, 2)} par m² : impossible de trancher sans ${[t.arr && "le quartier", annee === undefined && "l'année de construction"].filter(Boolean).join(" ni ")}.`);
  } else if (montant) L.push("- sans la surface, le loyer ne peut pas être comparé au plafond.");
  if (bas !== haut) L.push(`Fourchette : pour un chiffre unique, donnez ${[t.arr && `le quartier (${t.lieux.map((q) => q.nom).join(", ")})`, annee === undefined && "l'année de construction"].filter(Boolean).join(" et ")}.`);
  L.push(jourParis(acces.maintenant()) > A.encadrement.finIso ? A.encadrement.apres : A.encadrement.pendant);
  L.push(`Complément de loyer, exceptions et recours : ${page}`);
  return { texte: L.join("\n") };
}
// La page ouverte peut dater d'avant l'échéance de la grille : la date se juge à Paris, au moment de l'appel.
export const jourParis = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

// ---------- Recherche d'un guide
const VIDES = new Set(("les des une pour par sur dans avec sans que qui est sont son ses mon mes ton tes nos vos notre votre leur leurs nous vous ils elle elles " +
  "cette ces aux plus moins tout tous toute quand quoi comment pourquoi combien quel quelle quels quelles etre avoir fait faire faut doit dois peut peux puis entre comme meme soi trouver trouve " +
  "chez loin tres trop ans annee annees mois jour jours semaine euros commence cherche chercher veux veut voudrais besoin suis pas ont ete tres bien aussi sais savoir the and for how what why when with your you our from that this are does not can get into its who find need have want").split(" "));
// Présents dans presque toutes les pages : ils départagent, ils ne font pas entrer une page.
const COMMUNS = new Set("logement logements appartement location louer loyer loyers locataire proprietaire bailleur landlord tenant paris ile france francilien aide aides demande demander guide housing rent renting flat apartment paying".split(" "));
const racine = (m) => (m.length > 4 ? m.replace(/[sx]$/, "") : m);
const mots = (t) => norm(t).split(" ").filter((m) => m.length > 2 && !VIDES.has(m)).map(racine);
const estCommun = (m) => COMMUNS.has(m) || COMMUNS.has(m + "s");
// « expulsé » et « expulsion » : six lettres communes au moins, sinon « compte » vaudrait « comptabilité ».
function memeFamille(a, b) {
  if (a === b) return true;
  const court = Math.min(a.length, b.length);
  let n = 0;
  while (n < court && a[n] === b[n]) n++;
  return n >= Math.max(6, court - 2);
}

// Titre et noms d'usage valent trois fois un résumé ou une question de FAQ, un mot rare pèse plus qu'un mot répandu,
// et une page loin derrière la première est écartée.
export function classerPages(pages, question, synonymes) {
  const champs = pages.map((p) => [[3, mots(p.titre + " " + (p.noms || []).join(" "))], [1, mots(p.resume + " " + (p.questions || []).join(" "))]]);
  const noter = (c, mot, proches) => c.reduce((n, [poids, liste]) => {
    if (liste.some((m) => memeFamille(m, mot))) return n + poids;
    return liste.some((m) => proches.includes(m)) ? n + poids / 2 : n;
  }, 0);
  const notes = pages.map(() => 0);
  const demandes = [...new Set(mots(question))].sort((a, b) => Number(estCommun(a)) - Number(estCommun(b)));
  const precise = demandes.some((m) => !estCommun(m));
  for (const mot of demandes) {
    const proches = Object.entries(synonymes || {}).filter(([k]) => racine(k) === mot).flatMap(([, v]) => v).map(racine);
    const points = champs.map((c) => noter(c, mot, proches));
    const vus = points.filter((p) => p > 0).length;
    const commun = estCommun(mot);
    const rarete = Math.log(1 + pages.length / (vus || 1)) / (commun ? 4 : 1);
    points.forEach((p, i) => { if (!commun || !precise || notes[i] > 0) notes[i] += p * rarete; });
  }
  const seuil = Math.max(...notes, 0) * 0.4;
  return pages.map((p, i) => ({ p, note: notes[i] })).filter((x) => x.note > 0 && x.note >= seuil).sort((a, b) => b.note - a.note).map((x) => x.p);
}

// Sert l'outil et le champ du pied de page. langue : les pages de cette langue passent devant, à pertinence suffisante.
// Une détresse reçoit d'abord les numéros, comme dans la fenêtre d'aide, et le fichier des pages n'est pas attendu.
export async function chercherPages(acces, question, langue) {
  const type = urgenceDe(question);
  if (type) return { type, urgence: reponseUrgence(type, question), pages: [] };
  const A = await acces.json("/data/agents.json");
  const l = classerPages(A.pages, question, A.synonymes);
  return { pages: (langue ? [...l.filter((p) => p.langue === langue), ...l.filter((p) => p.langue !== langue)] : l).slice(0, 3) };
}

async function guide(acces, e) {
  const question = lireTexte(e.question, 300);
  if (!question) return refus("Question manquante : donnez un sujet ou une question, par exemple « je n'ai pas de garant ».");
  const { type, urgence, pages: l } = await chercherPages(acces, question);
  if (type) return { texte: `${urgence.reponse}\n${type === "rue" ? `Le 115 et le SIAO, mode d'emploi : ${SITE}/guides/siao-115-hebergement-urgence/` : `Toutes les démarches : ${SITE}/diagnostic/`}` };
  if (!l.length) return { texte: `Aucune page ne correspond. Diagnostic en 7 questions : ${SITE}/diagnostic/ ; tous les guides : ${SITE}/guides/` };
  const [un, ...autres] = l;
  const L = [un.titre + (un.modifie ? ` (${un.langue === "en" ? "updated" : "mis à jour le"} ${un.modifie})` : ""), SITE + un.url, ...(un.essentiel.length ? un.essentiel : [un.resume]).map((x) => "- " + x)];
  if (autres.length) L.push(un.langue === "en" ? "See also:" : "Voir aussi :", ...autres.map((p) => `- ${p.titre} : ${SITE}${p.url}`));
  return { texte: L.join("\n") };
}

// ---------- Appel
const ACTIONS = {
  delai_logement_social: [delai, "/logement-social/delais/"],
  plafonds_logement_social: [plafonds, "/guides/plafond-ressources-logement-social/"],
  loyer_plafond_paris: [loyer, "/guides/encadrement-des-loyers-paris/"],
  chercher_guide_logement: [guide, "/guides/"],
};
// Rend toujours { texte, erreur } : une panne dit quelle page ouvrir, jamais une trace technique.
export async function appelerOutil(nom, entree, acces) {
  if (!Object.hasOwn(ACTIONS, nom)) return refus("Outil inconnu.");
  const [agir, page] = ACTIONS[nom];
  try {
    const r = await agir(acces, entree && typeof entree === "object" ? entree : {});
    return { texte: borner(r.texte.replace(INSECABLES, " "), acces.max), erreur: !!r.erreur };
  } catch (e) {
    if (acces.annule && acces.annule()) throw e;
    return refus(`Données illisibles pour le moment. La page répond à la même question : ${SITE}${page}`);
  }
}
