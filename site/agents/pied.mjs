/*
 * Champ « Trouver un guide » du pied de page : même recherche et mêmes numéros d'urgence que l'outil des agents IA.
 * Runtime : navigateur, jamais Node (cible de contrôle déclarée Node 18 pour fetch). Dépendances : aucune.
 * Chargé à la première recherche. Tout se calcule dans la page : la question n'est ni envoyée ni gardée.
 */
import { chercherPages } from "./outils.mjs";

const MOTS = {
  fr: { rien: "Aucun guide ne correspond à ces mots.", suite: "Chercher dans tout le site", vide: "Écrivez votre question, par exemple : je n'ai pas de garant." },
  en: { rien: "No guide matches these words.", suite: "Search the whole site (in French)", vide: "Type your question, for example: I have no guarantor." },
};
// Les titres et les numéros arrivent en texte brut : apostrophe courbe, et jamais de ponctuation haute en début de ligne.
const typo = (t) => t.replace(/'/g, String.fromCharCode(0x2019)).replace(/ (?=[:;!?])/g, String.fromCharCode(160));
const el = (nom, attributs, ...enfants) => { const e = document.createElement(nom); for (const [k, v] of Object.entries(attributs || {})) e.setAttribute(k, v); e.append(...enfants.map((x) => (typeof x === "string" ? typo(x) : x))); return e; };

// Chaque numéro d'urgence s'appelle d'un toucher ; le 114 s'utilise par SMS.
function ligneUrgence(texte, appels) {
  const p = el("p", {});
  for (const bout of texte.split(/(?<!\d)(\d{2,4})(?!\d|h)/)) p.append(appels.includes(bout) ? el("a", { href: (bout === "114" ? "sms:" : "tel:") + bout }, bout) : typo(bout));
  return p;
}

export async function repondre(formulaire) {
  const zone = formulaire.querySelector(".foot-reponse"), en = document.documentElement.lang === "en", mots = MOTS[en ? "en" : "fr"];
  const question = formulaire.elements.q.value.trim();
  const json = async (c) => { const r = await fetch(c); if (!r.ok) throw new Error("lecture " + r.status); return r.json(); };
  if (!question) { zone.replaceChildren(el("p", {}, mots.vide)); return zone.innerText; }
  const r = await chercherPages({ json }, question, en ? "en" : "fr");
  if (r.urgence) zone.replaceChildren(...r.urgence.reponse.split("\n").map((l) => ligneUrgence(l, r.urgence.appels)));
  else zone.replaceChildren(
    r.pages.length ? el("ul", {}, ...r.pages.map((p) => el("li", {}, el("a", p.langue === (en ? "en" : "fr") ? { href: p.url } : { href: p.url, lang: p.langue, hreflang: p.langue }, p.titre)))) : el("p", {}, mots.rien),
    el("p", {}, el("a", { href: "/recherche/?q=" + encodeURIComponent(question) }, mots.suite)),
  );
  return zone.innerText;
}
