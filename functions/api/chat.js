/*
 * Pages Function : POST /api/chat, l'assistant du site.
 * Runtime : Cloudflare Pages Functions, ou Node >= 18 pour le banc (site/assistant/banc.mjs). Dépendances : aucune.
 *
 * Ordre des gestes, du plus sûr au plus coûteux :
 *   1. accord : sans « accord: true » (donné dans la fenêtre avant d'écrire), rien n'est lu ni envoyé ;
 *   2. urgence : réponse fixe avec les numéros, sans IA, sans clé, plafond atteint ou non ;
 *   3. coordonnées et longs numéros (e-mail, téléphone, sécurité sociale, numéro unique) masqués avant l'envoi ;
 *   4. débit par adresse IP, puis une unité du plafond du jour réservée avant l'appel ;
 *   5. données de la commune ou du département calculées par le site (regles.mjs) et jointes à la question ;
 *   6. réponse du modèle : un signal d'urgence est remplacé par le texte fixe et ses numéros ; sinon chaque chiffre doit
 *      figurer dans la page citée ou dans les données de la commune, et un repli remplace la réponse qui s'en écarte.
 * Aucune conversation n'est enregistrée : les journaux ne portent que des compteurs, la page consultée (une page du
 * site, sinon rien) et les chiffres d'une réponse écartée.
 * « urgence: false » : le visiteur a vu les numéros et demande quand même une réponse à sa question.
 * Secret : ANTHROPIC_API_KEY (projet Pages, par environnement). Sans lui, la route répond 503 et ne coûte rien.
 * Facultatifs : ASSISTANT_MAX_JOUR (200 par défaut) et ASSISTANT_KV (compteur partagé ; sans lui, compteur par isolat).
 * _assistant.mjs est la copie du module du skill assistant-site-statique : corriger le skill puis recopier.
 */
import { traiterChat, estHoteTechnique } from "./_assistant.mjs";
import { accepterDebit, reserver } from "./_limites.mjs";
import { preparerCommunes, communesCitees, departementsCites, texteCommune, texteDepartement, estQuestionCommune, estQuestionPlafonds, chiffresInconnus, chiffresDeLaPersonne } from "../../site/assistant/regles.mjs";
import { urgenceDe, reponseUrgence, signalUrgence } from "../../site/assistant/urgences.mjs";

const CORPS_MAX = 65536;
const QUESTION_MAX = 500;
const json = (o, statut) => new Response(JSON.stringify(o), { status: statut || 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

// E-mail, téléphone, et toute suite de 9 chiffres ou plus (sécurité sociale, numéro unique de demande, RIB).
export function masquer(t) {
  return String(t)
    .replace(/[\p{L}\p{N}_.+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, "[e-mail retiré]")
    .replace(/(?<!\d)(?:\+\d{1,3}[\s.]*(?:\(0\))?[\s.-]*|0)[1-9](?:[\s./-]*\d{2}){4}(?!\d)/g, "[numéro retiré]")
    .replace(/(?<!\d)[12][\s.-]*\d{2}[\s.-]*\d{2}[\s.-]*(?:\d{2}|2[abAB])(?:[\s.-]*\d{3}){2}(?:[\s.-]*\d{2})?(?!\d)/g, "[numéro retiré]")
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}(?:\s?[A-Z0-9]{1,3})?\b/g, "[numéro retiré]")
    .replace(/(?<!\d)\d{2} \d{2} \d{3} \d{3} \d{3}(?!\d)/g, "[numéro retiré]")
    .replace(/\d{7,}/g, "[numéro retiré]");
}

// Question libre fermée par le build (ASSISTANT_IA dans build.js) : aucun appel au modèle, même avec une clé. Fermé aussi
// si le fichier manque ou ne se lit pas.
let ouverte = null;
async function iaOuverte(env, origine) {
  if (ouverte !== null) return ouverte;
  try {
    const r = await env.ASSETS.fetch(new Request(origine + "/data/assistant.json"));
    if (!r.ok) return false;
    ouverte = (await r.json()).ia === true;
    return ouverte;
  } catch (e) { return false; }
}

let donnees = null;
async function chargerDonnees(env, origine) {
  if (donnees) return donnees;
  const lire = async (chemin) => {
    const r = await env.ASSETS.fetch(new Request(origine + chemin));
    if (!r.ok) throw new Error("absent : " + chemin);
    return r.json();
  };
  const [D, F, A, I] = await Promise.all([lire("/data/delais-communes.json"), lire("/data/fiche-communes.json"), lire("/data/assistant.json"), lire("/_assistant/index.json")]);
  donnees = { D, F, P: preparerCommunes(D, A.communes), pages: new Set(I.pages.map((p) => p.u)), textes: textesParPage(I) };
  return donnees;
}

// Texte que le modèle a pu lire pour chaque page : sa part de la fiche (titre « ### ... (/adresse) »), son détail et ses
// passages de recherche.
export function textesParPage(I) {
  const textes = new Map(I.details.map((d) => [d.u, d.texte]));
  const blocs = I.connaissances.split(/^### /m);
  textes.set("", blocs[0]); // faits et plan du site, admis partout
  for (const b of blocs.slice(1)) { const u = (b.split("\n")[0].match(/\((\/[^)]*)\)\s*$/) || [])[1]; if (u) textes.set(u, (textes.get(u) || "") + "\n" + b); }
  for (const b of I.blocs) { const u = I.pages[b.p].u; textes.set(u, (textes.get(u) || "") + "\n" + b.x); }
  return textes;
}

const majuscule = (t) => t.replace(/(^|\. )(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());

export async function onRequest(context) {
  const { request } = context;
  const env = context.env || {};
  const url = new URL(request.url);
  if (request.method !== "POST") return json({ ok: false, erreur: "POST attendu" }, 405);
  if (request.headers.get("origin") !== url.origin) return json({ ok: false, erreur: "Origine refusée" }, 403);
  if (Number(request.headers.get("content-length") || 0) > CORPS_MAX) return json({ ok: false, erreur: "Conversation trop longue" }, 413);
  let corps;
  try {
    const brut = await request.text();
    if (brut.length > CORPS_MAX) return json({ ok: false, erreur: "Conversation trop longue" }, 413);
    corps = JSON.parse(brut);
  } catch (e) { return json({ ok: false, erreur: "Corps illisible" }, 400); }
  if (!corps || typeof corps !== "object" || !Array.isArray(corps.messages)) return json({ ok: false, erreur: "Corps illisible" }, 400);
  if (corps.accord !== true) return json({ ok: false, erreur: "Votre accord est nécessaire avant d'envoyer une question à l'assistant" }, 422);

  const messages = corps.messages.map((m) => (m && typeof m.content === "string" ? { role: m.role, content: m.role === "user" ? masquer(m.content.slice(0, QUESTION_MAX)).slice(0, QUESTION_MAX) : masquer(m.content) } : m));
  const dernier = messages[messages.length - 1];
  const question = dernier && dernier.role === "user" ? dernier.content : "";

  const urgence = corps.urgence === false ? null : urgenceDe(question);
  if (urgence) {
    console.log(JSON.stringify({ event: "assistant", statut: 200, raison: "urgence" }));
    return json(reponseUrgence(urgence, question));
  }
  if (!(await iaOuverte(env, url.origin))) return json({ ok: false, indisponible: true, erreur: "La question libre n'est pas ouverte" }, 503);
  if (!accepterDebit(request.headers.get("cf-connecting-ip") || "")) return json({ ok: false, erreur: "Beaucoup de questions d'affilée : patientez une minute" }, 429);
  // La page consultée n'est transmise que si c'est une page du site : un texte glissé à sa place ne part pas.
  let page = "";
  try { const d = await chargerDonnees(env, url.origin); const u = String(corps.page || "").split(/[?#]/)[0].replace(/(.)\/+$/, "$1"); if (d.pages.has(u)) page = u; } catch (e) { /* données absentes : le module répond 503 */ }
  const unite = await reserver(env);
  if (!unite) return json({ ok: false, indisponible: true, erreur: "L'assistant a atteint sa limite de questions pour aujourd'hui" }, 429);

  let communes = [];
  let calcule = ""; // données de la commune ou du département, calculées par le site
  const complement = async ({ question: q, precedente }) => {
    const { D, F, P } = await chargerDonnees(env, url.origin);
    communes = communesCitees(q, P);
    // Relance sans nom de lieu (« et le loyer là-bas ? ») : la commune de la question précédente reste le sujet.
    let deps = departementsCites(q);
    if (!communes.length && !deps.length) communes = communesCitees(precedente || "", P);
    if (!communes.length && !deps.length) deps = departementsCites(precedente || "");
    const textes = communes.map((c) => texteCommune(c, D, F));
    if ((communes.homonymes || []).length) textes.push("D'autres communes d'Île-de-France portent ce nom : " + communes.homonymes.slice(0, 8).map((c) => `${c.n} (${c.d})`).join(", ") + ".");
    if ((communes.omises || []).length) textes.push("La question cite aussi " + communes.omises.map((c) => c.n).join(", ") + " : dites que vous répondez sur deux communes à la fois au plus.");
    if (!communes.length) for (const d of deps) textes.push(texteDepartement(d, D, F));
    calcule = textes.join("\n\n");
    if (corps.urgence === false) textes.push("La personne a déjà reçu les numéros d'urgence et demande une information : répondez à sa question, sans signal d'urgence.");
    return textes.length ? { texte: textes.join("\n\n") } : null;
  };
  const verifier = ({ texte, donnees: duSite }) => {
    if (signalUrgence(texte)) return "";
    // Une page citée répond de ses chiffres : ceux d'un autre guide ne valent pas. Sans page citée, toute la fiche compte.
    const citees = donnees ? [...donnees.textes.keys()].filter((u) => u && new RegExp(u.replace(/[/-]/g, "\\$&") + "(?![a-z0-9/-])").test(texte)) : [];
    const jugees = citees.length ? citees.concat("").map((u) => donnees.textes.get(u)).concat(calcule).join("\n") : duSite;
    const personne = messages.filter((m) => m.role === "user").map((m) => chiffresDeLaPersonne(m.content)).join(". ");
    const inconnus = chiffresInconnus(texte, jugees + "\n" + personne, duSite + "\n" + jugees);
    return inconnus.length ? "chiffre absent des données : " + inconnus.slice(0, 3).join(", ") : "";
  };

  const interne = new Request(request.url, {
    method: "POST",
    headers: { origin: url.origin, "content-type": "application/json", "cf-connecting-ip": request.headers.get("cf-connecting-ip") || "" },
    body: JSON.stringify({ messages, page, duree: corps.duree }),
  });
  const reponse = await traiterChat(interne, env, { dev: estHoteTechnique(url.hostname), complement, verifier });
  // 502 et au-delà : le modèle a pu être appelé et facturé, l'unité reste prise.
  if (reponse.status !== 200) { if (reponse.status < 500 || reponse.status === 503) unite.rendre(); return reponse; }
  const ecriture = unite.ecrire();
  if (typeof context.waitUntil === "function") context.waitUntil(ecriture); else await ecriture;

  const j = await reponse.json();
  const signal = signalUrgence(j.reponse);
  if (signal) return json(Object.assign(reponseUrgence(signal, question), { reconnuePar: "ia" }, j.mesure ? { mesure: j.mesure } : {}));
  if (j.filtre) j.reponse = majuscule(j.reponse);
  const plafonds = estQuestionPlafonds(question);
  j.genre = j.filtre ? "repli" : communes.length ? "commune" : plafonds ? "plafonds" : "guide";
  const fils = messages.filter((m) => m.role === "user").slice(-2).map((m) => m.content).join(" ");
  if (communes.length && estQuestionCommune(fils)) j.communes = communes.map((c) => c.c);
  if (plafonds) j.outil = "plafonds";
  return json(j);
}
