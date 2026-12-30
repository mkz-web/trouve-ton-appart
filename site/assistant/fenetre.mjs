/*
 * Fenêtre de l'assistant, servie en /assistant/fenetre.js et chargée au premier clic sur « Besoin d'aide ? ».
 * Runtime : navigateur, jamais Node (fetch natif ; cible de contrôle déclarée Node 18 pour fetch). Dépendances : aucune.
 *
 * Deux étages. Sans IA, tout se calcule dans le navigateur : situations guidées (textes des guides), délai par commune,
 * plafonds de ressources. Avec IA, la question part à /api/chat, seulement après un accord explicite donné ici.
 * Un message de détresse est reconnu AVANT l'envoi et reçoit des numéros fixes : il ne quitte pas le navigateur.
 * Rien n'est écrit sur l'appareil (ni cookie ni stockage) : la conversation et l'accord s'oublient avec la page. Les
 * liens s'ouvrent donc dans un nouvel onglet, pour ne pas la perdre. data-clarity-mask : Clarity ne voit pas le contenu.
 */
import { calculerPlafonds, delaiHorsIdf, norm, parcCommune, proposerCommunes, proposerMetropole, residencesProches, verdictCommune } from "./regles.mjs";
import { LIGNE_URGENCE, reponseUrgence, urgenceDe } from "./urgences.mjs";

const NB = String.fromCharCode(160);
const API = "/api/chat";
const QUESTION_MAX = 500;
const DELAI_MIN_MS = 3200;
const t0 = Date.now();

// ---------- Outils de rendu : texte seulement, jamais de HTML venu d'une réponse
// Typographie française à l'affichage : insécable devant la ponctuation haute, dans les milliers, entre nombre et unité.
const APOSTROPHE = String.fromCharCode(0x2019);
const typo = (t) => String(t).replace(/'/g, APOSTROPHE)
  .replace(/ ([:;?!»])/g, NB + "$1").replace(/« /g, "«" + NB)
  .replace(/(\d) (?=\d{3}(?!\d))/g, "$1" + NB)
  .replace(/(\d) (?=(?:€|%|mois|ans?|km|m²|h)(?![\p{L}]))/gu, "$1" + NB);

function el(balise, attributs, ...enfants) {
  const n = document.createElement(balise);
  for (const [k, v] of Object.entries(attributs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const e of enfants.flat(Infinity)) if (e != null && e !== false) n.append(typeof e === "string" ? typo(e) : e);
  return n;
}
const SVG = "http://www.w3.org/2000/svg";
const TRACES = {
  fermer: "M6 6l12 12M18 6L6 18", envoyer: "M5 12h13M12 5l7 7-7 7", accueil: "M4 11l8-7 8 7M6.5 9.5V20h11V9.5",
  delai: "M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17", calcul: "M6 3.5h12v17H6zM9 7.5h6M9 12h1M14 12h1M9 16h1M14 16h1",
  suite: "M9 6l6 6-6 6", dehors: "M12 3.5L2.8 19.5h18.4zM12 9.5v4.5M12 16.8v.2",
};
function icone(nom) {
  const s = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" })) s.setAttribute(k, v);
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", TRACES[nom]);
  s.append(p);
  return s;
}
const lien = (url, texte, classe) => el("a", { href: url, target: "_blank", rel: "noopener", class: classe || null }, texte, el("span", { class: "aide-sr" }, " (nouvel onglet)"));
const barre = (u) => (u.endsWith("/") || u.includes("#") ? u : u + "/");
const titreCourt = (t) => t.replace(/\s*:\s.*$/, "");
// Le 114 s'écrit (urgences pour qui ne peut pas parler) : le lien ouvre un SMS, pas un appel.
const appel = (n) => el("a", { href: (n === "114" ? "sms:" : "tel:") + n.replace(/\s/g, ""), class: "aide-appel" }, n);
// Numéros désignés par la réponse d'urgence rendus en liens d'appel ; aucun autre nombre n'est touché.
function avecAppels(texte, numeros) {
  if (!numeros || !numeros.length) return [texte];
  return texte.split(new RegExp(`(?<![\\d/])(${numeros.map((n) => n.replace(/ /g, "\\s")).join("|")})(?![\\d/h])`)).map((m, i) => (i % 2 ? appel(m) : m));
}

// ---------- État
let A = null; // /data/assistant.json
let donneesCommunes = null; // { D, F }
let accord = false;
let enCours = false;
let generation = 0; // change au retrait de l'accord : une réponse encore en route est alors jetée
let coupure = null;
let urgenceRecente = null; // type de la dernière réponse d'urgence, pour un « ça ne répond pas » juste après
const historique = [];
let panneau, fil, pied, champ, boutonEnvoi, boutonAccueil, lanceur;

async function lireJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("absent : " + url);
  return r.json();
}
let metropole = null; // /data/communes-plafonds.json, chargé à la première frappe dans l'outil des plafonds
const chargerMetropole = async () => metropole || (metropole = await lireJson("/data/communes-plafonds.json"));
async function chargerCommunes() {
  if (!donneesCommunes) {
    const [D, F, X, M] = await Promise.all([lireJson("/data/delais-communes.json"), lireJson("/data/fiche-communes.json"), lireJson("/data/delais-departements.json"), chargerMetropole()]);
    donneesCommunes = { D, F, X, M };
  }
  return donneesCommunes;
}

// ---------- Messages
function montrer(noeud) {
  // Toujours par le début de la réponse, avec la demande du visiteur juste au-dessus quand les deux tiennent.
  const avant = noeud.previousElementSibling;
  const avecDemande = avant && avant.classList.contains("aide-visiteur") && avant.offsetHeight < 90;
  fil.scrollTop = (avecDemande ? avant : noeud).offsetTop - 12;
}
function bulle(role, enfants, classe) {
  const m = el("div", { class: `aide-msg aide-${role}${classe ? " " + classe : ""}` }, enfants);
  fil.append(m);
  boutonAccueil.hidden = false;
  montrer(m);
  return m;
}
const visiteur = (t) => bulle("visiteur", [el("p", null, t)]);
function avis(genre) {
  const z = el("div", { class: "aide-avis", role: "group", "aria-label": "Votre avis sur cette réponse" }, el("span", null, "Cette réponse vous aide ?"));
  const voter = (v) => () => {
    fetch(`/api/avis/${genre}/${v}`, { method: "POST", keepalive: true }).catch(() => {});
    z.replaceChildren(el("span", { role: "status" }, "Merci, c'est noté."));
  };
  z.append(el("button", { type: "button", onclick: voter("utile") }, "Oui"), el("button", { type: "button", onclick: voter("inutile") }, "Non"));
  return z;
}
function pastilles(liste) {
  return el("div", { class: "aide-pastilles" }, liste.map(([texte, action]) => el("button", { type: "button", onclick: action }, texte)));
}

// ---------- Accueil : situations et outils, sans IA
function accueil() {
  fil.replaceChildren();
  boutonAccueil.hidden = true;
  const carte = (nom, titre, action) => el("button", { type: "button", class: "aide-outil", onclick: action }, icone(nom), el("span", null, titre));
  fil.append(
    el("button", { type: "button", class: "aide-sans-abri", onclick: () => { visiteur("Je n'ai nulle part où dormir"); urgence("rue"); } }, icone("dehors"), el("span", null, "Je n'ai nulle part où dormir"), icone("suite")),
    el("p", { class: "aide-bienvenue" }, "Quelle est votre situation ?"),
    el("div", { class: "aide-outils" },
      carte("delai", "L'attente dans ma commune", outilCommune),
      carte("calcul", "Mes plafonds de ressources", () => outilPlafonds())),
    el("div", { class: "aide-situations" }, A.situations.map((s) => el("button", { type: "button", onclick: () => ouvrirSituation(s) }, el("span", null, s.libelle), icone("suite")))));
  fil.scrollTop = 0;
}

function ouvrirSituation(s) {
  visiteur(s.libelle);
  repondreGuide(s.guide, s.aussi);
}
function repondreGuide(slug, aussi) {
  const g = A.guides[slug];
  const liste = [];
  const suite = el("div", { class: "aide-suite" });
  const questions = g.faq.slice(0, 3).map(([q, r]) => [q, () => { visiteur(q); bulle("site", [r.split("\n").map((p) => el("p", null, p)), source(g)]); }]);
  if (slug === "plafond-ressources-logement-social" || slug === "demande-logement-social") liste.push(["Vérifier mes plafonds", () => outilPlafonds()]);
  if (slug === "demande-logement-social" || slug === "recours-dalo") liste.push(["L'attente dans ma commune", outilCommune]);
  suite.append(el("p", { class: "aide-intertitre" }, "Pour aller plus loin"), pastilles(liste.concat(questions)));
  const autres = (aussi || []).map((x) => A.guides[x]).filter(Boolean);
  bulle("site", [
    g.essentiel.map((p) => el("p", null, p)),
    source(g, "Lire le guide complet"),
    autres.length ? el("p", { class: "aide-aussi" }, "À voir aussi : ", autres.flatMap((x, i) => [i ? ", " : null, lien(x.url, titreCourt(x.titre))]), ".") : null,
    avis("parcours"),
  ]);
  const dernier = fil.lastElementChild;
  fil.append(suite);
  montrer(dernier);
}
const source = (g, texte) => el("p", { class: "aide-source" }, lien(g.url, texte || "Lire le guide : " + titreCourt(g.titre)));

// question : message tapé, que la personne peut faire partir quand même si la reconnaissance s'est trompée.
// duServeur : réponse d'urgence rendue par la route (page restée ouverte avec une ancienne liste de motifs).
function urgence(type, question, duServeur) {
  const r = duServeur || reponseUrgence(type, question);
  urgenceRecente = r.type || type;
  bulle("site", [
    r.reponse.split("\n").map((p) => el("p", null, avecAppels(typo(p), r.appels))),
    r.sources.length ? el("p", { class: "aide-source" }, lien(barre(r.sources[0].url), "Comprendre le 115 et le SIAO")) : null,
    question ? el("button", { type: "button", class: "aide-lien", onclick: (e) => { if (enCours) return; if (accord) e.currentTarget.remove(); envoyer(question, true); } }, "Ma question portait sur autre chose : l'envoyer à l'IA") : null,
  ], "aide-alerte");
}

// ---------- Champ de commune avec propositions (clavier : flèches, Entrée, Échap)
// garderNom : outil des plafonds. Sinon les délais : communes d'Île-de-France d'abord, puis le reste de la métropole.
let serie = 0;
function champCommune(libelle, choisir, garderNom) {
  const id = "aide-commune-" + (++serie);
  const liste = el("ul", { id: id + "-liste", role: "listbox", class: "aide-liste", hidden: true, "aria-label": "Communes proposées" });
  const etat = el("p", { class: "aide-note", role: "status" });
  let propositions = [];
  let actif = -1;
  const fermer = () => { liste.hidden = true; actif = -1; saisie.setAttribute("aria-expanded", "false"); saisie.removeAttribute("aria-activedescendant"); };
  const prendre = (c) => { saisie.value = garderNom ? c.n + " (" + c.d + ")" : ""; etat.textContent = ""; fermer(); choisir(c); };
  const marquer = () => {
    [...liste.children].forEach((o, i) => o.setAttribute("aria-selected", i === actif ? "true" : "false"));
    if (actif >= 0) { saisie.setAttribute("aria-activedescendant", liste.children[actif].id); liste.children[actif].scrollIntoView({ block: "nearest" }); }
  };
  const saisie = el("input", {
    id, type: "text", role: "combobox", "aria-expanded": "false", "aria-controls": id + "-liste", "aria-autocomplete": "list", autocomplete: "off", placeholder: garderNom ? "Ex. Créteil, Lyon, Rennes" : "Ex. Créteil, Paris 11e, Lyon",
    oninput: async () => {
      const tape = saisie.value;
      if (garderNom) choisir(null);
      let d;
      try { d = garderNom ? await chargerMetropole() : await chargerCommunes(); } catch (e) { etat.textContent = "Les données n'ont pas pu se charger. Vérifiez votre connexion, puis réessayez."; return; }
      if (tape !== saisie.value) return;
      propositions = garderNom ? proposerMetropole(tape, d, 6) : proposerPartout(tape, d);
      actif = -1;
      liste.replaceChildren(...propositions.map((c, i) => el("li", { id: `${id}-o${i}`, role: "option", "aria-selected": "false", onmousedown: (e) => { e.preventDefault(); prendre(c); } }, `${c.n} (${c.d})`)));
      liste.hidden = !propositions.length;
      saisie.setAttribute("aria-expanded", String(!liste.hidden));
      etat.textContent = norm(tape).length >= 2 && !propositions.length ? typo("Aucune commune de France métropolitaine à ce nom. Vérifiez l'orthographe.") : "";
      if (!liste.hidden) montrerBas(liste);
    },
    onkeydown: (e) => {
      if (e.key === "ArrowDown" && propositions.length) { e.preventDefault(); actif = (actif + 1) % propositions.length; marquer(); }
      else if (e.key === "ArrowUp" && propositions.length) { e.preventDefault(); actif = (actif - 1 + propositions.length) % propositions.length; marquer(); }
      else if (e.key === "Enter") { e.preventDefault(); if (!liste.hidden && propositions.length) prendre(propositions[Math.max(0, actif)]); }
      else if (e.key === "Escape" && !liste.hidden) { e.stopPropagation(); fermer(); }
    },
    onblur: () => setTimeout(fermer, 150),
  });
  return { noeud: el("div", { class: "aide-champ" }, el("label", { for: id }, libelle), saisie, liste, etat), saisie };
}
// Le nom exact d'abord, puis l'ordre de chaque liste : une homonyme d'ailleurs ne chasse pas la commune francilienne.
function proposerPartout(tape, { D, M }) {
  const ailleurs = proposerMetropole(tape, M, 8).filter((c) => !M.idf.includes(c.d));
  const ici = proposerCommunes(tape, D, ailleurs.length ? 4 : 6);
  const q = norm(tape), exact = (c) => (norm(c.n) === q ? 0 : 1);
  return [...ici, ...ailleurs].map((c, i) => [exact(c), i, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 6).map((x) => x[2]);
}
function montrerBas(n) {
  const bas = n.getBoundingClientRect().bottom - fil.getBoundingClientRect().bottom;
  if (bas > 0) fil.scrollTop += bas + 12;
}

// ---------- Outil : délai dans une commune
function outilCommune() {
  visiteur("L'attente dans ma commune");
  const c = champCommune("Quelle commune vous intéresse ?", (x) => { visiteur(x.n); if (x.c) carteCommune(x); else carteAilleurs(x); });
  bulle("site", [c.noeud, el("p", { class: "aide-note" }, "La recherche se fait dans votre navigateur.")], "aide-large");
  c.saisie.focus({ preventScroll: true });
}
function carteAilleurs(c) {
  const { X } = donneesCommunes, r = delaiHorsIdf(c, X);
  if (!r) return;
  const pour = r.mois != null ? "" : " (département)";
  bulle("site", [
    el("p", { class: "aide-carte-titre" }, `${c.n} (${c.d})`),
    el("div", { class: "aide-chiffres" },
      el("p", null, el("strong", null, `${r.mois != null ? r.mois : r.dep.m} mois`), `délai médian en ${X.mil}${pour}`),
      el("p", null, el("strong", null, (r.mois != null ? r.pression : r.dep.t).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })), `demandes pour une attribution${pour}`)),
    r.lignes.filter((l) => !/demandes en cours pour une attribution/.test(l)).map((l) => el("p", { class: /^Attention/.test(l) ? "aide-garde" : null }, l)),
    el("p", { class: "aide-source" }, lien(r.url, r.dep.u ? "Voir les communes du département" : "Voir tous les départements")),
    el("p", { class: "aide-note" }, `Source : ${r.source}. Un délai observé n'est pas une promesse.`),
    avis("commune"),
  ], "aide-large");
}
function carteCommune(c, sousReponse) {
  const { D, F } = donneesCommunes;
  const publie = c.m != null && !(c.a != null && c.a < D.seuil);
  const lignes = verdictCommune(c, D);
  const dep = D.deps[c.d];
  const annuaires = { crous: "residences-crous", fjt: "foyers-jeunes-travailleurs", aut: "residences-autonomie" };
  const noms = { crous: ["résidence CROUS", "résidences CROUS"], fjt: ["foyer de jeunes travailleurs", "foyers de jeunes travailleurs"], aut: ["résidence seniors", "résidences seniors"] };
  const proches = residencesProches(c.c, F).filter((f) => f.n && annuaires[f.type]);
  const parc = parcCommune(c.c, F);
  bulle("site", [
    el("p", { class: "aide-carte-titre" }, `${c.n}${c.d !== "75" ? ` (${c.d})` : ""}`),
    publie ? el("div", { class: "aide-chiffres" },
      el("p", null, el("strong", null, `${c.m} mois`), "délai médian en " + D.mil),
      el("p", null, el("strong", null, c.t.toLocaleString("fr-FR")), "demandes pour une attribution")) : null,
    lignes.map((l, i) => (publie && (i === 1 || (i === 0 && sousReponse)) ? null : el("p", { class: /^Attention/.test(l) ? "aide-garde" : null }, l))),
    parc.length ? el("p", null, "Parc social : " + parc.join(", ") + ".") : null,
    proches.length ? el("div", null, el("p", { class: "aide-intertitre" }, "À moins de 5 km"), el("ul", { class: "aide-puces" }, proches.map((f) => el("li", null, lien(`/${annuaires[f.type]}/${dep}/`, `${f.n} ${noms[f.type][f.n > 1 ? 1 : 0]}`), f.n > 1 ? ", dont " : " : ", lien(f.proches[0].url, f.proches[0].nom))))) : null,
    el("p", { class: "aide-source" }, lien("/logement-social/delais/", "Comment lire ces chiffres")),
    el("p", { class: "aide-note" }, `Source : DRIHL, millésime ${D.mil}. Un délai observé n'est pas une promesse.`),
    sousReponse ? null : avis("commune"),
  ], "aide-large");
}

// ---------- Outil : plafonds de ressources (le calcul du simulateur du guide)
function outilPlafonds(sousReponse) {
  if (!sousReponse) visiteur("Mes plafonds de ressources");
  let commune = null;
  const id = "aide-pl-" + (++serie);
  const choix = (n, texte, options) => el("div", { class: "aide-champ" }, el("label", { for: `${id}-${n}` }, texte), el("select", { id: `${id}-${n}`, name: n, onchange: adapter }, options.map(([v, l]) => el("option", { value: String(v) }, l))));
  const nombres = (de, a, zero) => Array.from({ length: a - de + 1 }, (_, i) => i + de).map((n) => [n, n === 0 ? zero : String(n)]);
  const c = champCommune("Commune où vous cherchez", (x) => { commune = x; }, true);
  const occ = choix("occupants", "Personnes dans le logement", nombres(1, 12));
  const cha = choix("charges", "Dont enfants ou parents à charge", nombres(0, 11, "Aucun"));
  const cas = (n, texte) => el("label", { class: "aide-case", hidden: true }, el("input", { type: "checkbox", name: n }), el("span", null, texte));
  const jeune = cas("jeune", "Couple dont la somme des âges ne dépasse pas 55 ans");
  const handicap = cas("handicap", "Une personne du foyer a la carte mobilité inclusion « invalidité »");
  const rfr = el("div", { class: "aide-champ" }, el("label", { for: id + "-rfr" }, "Revenu fiscal de référence du foyer, en euros"), el("input", { id: id + "-rfr", name: "rfr", type: "text", inputmode: "numeric", autocomplete: "off", "aria-describedby": id + "-aide" }), el("p", { class: "aide-note", id: id + "-aide" }, `Sur votre avis d'impôt reçu en ${A.baremes.anneeAvis} : ni le salaire net, ni le revenu imposable.`));
  const sortie = el("div", { class: "aide-resultat", role: "status" });
  const form = el("form", { class: "aide-form", novalidate: true, onsubmit: calculer }, c.noeud, occ, cha, jeune, handicap, rfr, el("button", { type: "submit", class: "aide-bouton" }, "Comparer aux plafonds"), el("p", { class: "aide-note" }, "Le calcul se fait dans votre navigateur : rien n'est envoyé."), sortie);
  const val = (n) => form.elements[n].value;
  function adapter() {
    jeune.hidden = !(val("occupants") === "2" && val("charges") === "0");
    handicap.hidden = Number(val("occupants")) > 5; // au-delà, la fiche officielle ne relève plus le plafond
  }
  const euro = (n) => n.toLocaleString("fr-FR") + " €";
  function calculer(e) {
    e.preventDefault();
    const dire = (t) => { sortie.replaceChildren(el("p", { class: "aide-garde" }, t)); montrerBas(sortie); };
    if (!commune) return dire("Choisissez votre commune dans la liste proposée.");
    const brut = val("rfr").replace(/[\s€]/g, "").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(brut)) return dire("Écrivez votre revenu fiscal de référence en chiffres, par exemple 28000.");
    const r = calculerPlafonds(A.baremes, { zoneHlm: commune.zh, zoneLli: commune.zl, occupants: Number(val("occupants")), charges: Number(val("charges")), jeuneMenage: !jeune.hidden && form.elements.jeune.checked, handicap: !handicap.hidden && form.elements.handicap.checked, rfr: Number(brut) });
    if (r.etat === "incoherent") return dire("Le foyer doit compter au moins une personne qui n'est pas à charge. Vérifiez les deux nombres.");
    const barres = el("ul", { class: "aide-plafonds" }, r.plafonds.map((p) => el("li", { class: Number(brut) <= p.montant ? "est-sous" : "est-sur" }, el("span", null, p.label), el("strong", null, euro(p.montant)), el("span", null, Number(brut) <= p.montant ? "sous le plafond" : "au-dessus"))));
    let titre, suite;
    if (r.etat === "hlm") { titre = "Vous êtes sous les plafonds du logement social."; suite = [el("p", null, `${r.atteint.label} : ${r.atteint.desc.charAt(0).toLowerCase()}${r.atteint.desc.slice(1).replace(/\.$/, "")}.`), el("p", null, "Vous pouvez déposer une demande. Cela ne garantit pas l'attribution d'un logement, qui dépend du parc disponible et de la commission."), el("p", { class: "aide-source" }, lien("/guides/demande-logement-social/", "Déposer ma demande, étape par étape"))]; }
    else if (r.etat === "lli") { titre = "Vous dépassez les plafonds du logement social, mais pas celui du logement intermédiaire."; suite = [el("p", null, `Plafond du logement intermédiaire dans cette commune : ${euro(r.lli)}.`), el("p", { class: "aide-source" }, lien("/guides/logement-intermediaire/", "Candidater au logement intermédiaire"))]; }
    else if (r.etat === "au-dela") { titre = "Vous dépassez les plafonds du logement social et du logement intermédiaire."; suite = [el("p", null, `Plafond du logement intermédiaire dans cette commune : ${euro(r.lli)}.${A.baremes.millesimeLli === A.baremes.millesime ? "" : ` Le barème ${A.baremes.millesime} du logement intermédiaire n'est pas encore publié : si vous dépassez de peu, posez la question à l'opérateur.`} Reste le parc privé.`), el("p", { class: "aide-source" }, lien("/guides/visale/", "Trouver un garant gratuit avec Visale"))]; }
    else { titre = "Vous dépassez les plafonds du logement social."; suite = [el("p", null, "Pour le logement intermédiaire, le site ne publie pas de plafond dans cette commune : demandez-le à l'opérateur qui propose le logement, ou à l'ADIL si votre département en a une, avant d'écarter cette piste."), el("p", { class: "aide-source" }, lien("https://www.anil.org/qui-sommes-nous/reseau-des-adil/", "Trouver mon ADIL sur anil.org"))]; }
    sortie.replaceChildren(el("p", { class: "aide-verdict" }, titre), barres, ...suite, el("p", { class: "aide-note" }, `${A.baremes.millesimeLli === A.baremes.millesime ? `Barèmes ${A.baremes.millesime}` : `Barèmes ${A.baremes.millesime} du logement social et ${A.baremes.millesimeLli} du logement intermédiaire`}. Résultat indicatif : seul l'organisme qui instruit la demande décide.`), ...(sousReponse ? [] : [avis("plafonds")]));
    montrerBas(sortie);
  }
  bulle("site", [form], "aide-large");
  adapter();
  if (!sousReponse) c.saisie.focus({ preventScroll: true });
}

// ---------- Question libre : accord d'abord
function demanderAccord() {
  if (!A.ia) return;
  if (accord) { champ.focus(); return; }
  const deja = fil.querySelector(".aide-accord");
  if (deja) { montrer(deja); deja.querySelector("button").focus(); return; }
  const carte = bulle("site", [
    el("p", { class: "aide-carte-titre" }, "Avant d'écrire à l'IA"),
    el("ul", { class: "aide-puces" },
      el("li", null, "Claude, une intelligence artificielle, rédige la réponse à partir des pages de ce site. Elle peut se tromper : vérifiez sur la page citée."),
      el("li", null, "N'écrivez ni nom, ni adresse, ni numéro de dossier, et évitez les détails sur votre santé."),
      el("li", null, "Vous avez moins de 18 ans ? Restez sans IA : les situations et les numéros d'aide marchent sans elle.")),
    el("p", null, "Si vous acceptez, votre question part chez Anthropic, l'éditeur de Claude, avec ce que vous y dites de vous, santé comprise. Ce site ne garde pas la conversation. ", lien("/mentions-legales/#assistant", "Ce que deviennent vos données")),
    el("div", { class: "aide-choix" },
      el("button", { type: "button", class: "aide-bouton", onclick: () => { accord = true; carte.remove(); poserPied(); if (!fil.querySelector(".aide-msg")) accueil(); champ.focus(); } }, "J'accepte et j'écris ma question"),
      el("button", { type: "button", class: "aide-bouton-2", onclick: () => { carte.remove(); poserPied(); accueil(); pied.querySelector("button").focus({ preventScroll: true }); } }, "Rester sans IA")),
  ], "aide-large aide-accord");
  pied.querySelector(".aide-poser").hidden = true; // une seule action principale à l'écran
  carte.querySelector("button").focus({ preventScroll: true });
}

// Retirer son accord doit être aussi simple que le donner : plus rien ne part, et le fil envoyé jusqu'ici est oublié.
function retirerAccord() {
  accord = false;
  generation++;
  if (coupure) coupure.abort();
  historique.length = 0;
  poserPied();
  bulle("site", [el("p", { role: "status" }, "L'IA est arrêtée : vos questions ne partent plus. Les situations et les deux outils chiffrés restent là."), pastilles([["Voir les situations", accueil]])]);
  pied.querySelector("button").focus({ preventScroll: true });
}

// Réponse rédigée par l'IA : paragraphes et puces ; l'adresse entre parenthèses sort du texte, la page passe en source.
function rendreReponse(j) {
  const parUrl = new Map((j.sources || []).map((s) => [s.url, s]));
  const enLigne = (t) => {
    const propre = t.replace(/\s?\((?:voir\s+)?\/[a-z0-9\-/]*(?:(?:,| et| ou)\s+\/[a-z0-9\-/]*)*\)/gi, "");
    return avecAppels(propre, j.appels).flatMap((m) => {
      if (typeof m !== "string") return [m];
      return m.split(/(?<=^|[\s«"'])(\/[a-z][a-z0-9-]*(?:\/[a-z0-9-]+)*)/g).map((x, i) => (i % 2 && parUrl.has(x) ? lien(barre(x), titreCourt(parUrl.get(x).titre)) : x));
    });
  };
  const blocs = [];
  let liste = null;
  for (const brute of j.reponse.split("\n")) {
    const l = brute.trim();
    const puce = l.match(/^(?:[-*]|\d\.)\s+(.*)$/);
    if (!l) liste = null;
    else if (puce) { if (!liste) { liste = el("ul", { class: "aide-puces" }); blocs.push(liste); } liste.append(el("li", null, enLigne(puce[1]))); }
    else { liste = null; blocs.push(el("p", null, enLigne(l))); }
  }
  return blocs;
}

// horsUrgence : la personne a vu les numéros et confirme que sa question portait sur autre chose.
async function envoyer(brute, horsUrgence) {
  const question = String(brute || "").trim().slice(0, QUESTION_MAX);
  if (!question || enCours) return;
  if (!accord) { demanderAccord(); return; }
  const partie = generation;
  champ.value = "";
  ajuster();
  if (!horsUrgence) visiteur(question);
  const sansReponse = urgenceRecente && question.length < 80 && / (repond|decroche|occupe|sature|raccroche|personne|complet)/.test(" " + norm(question));
  const type = horsUrgence ? null : urgenceDe(question) || (sansReponse ? urgenceRecente : null);
  if (type) { urgence(type, question); return; }
  urgenceRecente = null;
  historique.push({ role: "user", content: question });
  enCours = true;
  boutonEnvoi.disabled = true;
  const attente = bulle("site", [el("p", { class: "aide-attente", role: "status" }, "Je cherche dans les pages du site")]);
  let statut = 0;
  let j = {};
  try {
    const reste = DELAI_MIN_MS - (Date.now() - t0);
    if (reste > 0) await new Promise((ok) => setTimeout(ok, reste));
    coupure = new AbortController();
    const r = await fetch(API, { method: "POST", signal: coupure.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ accord: true, urgence: !horsUrgence, messages: historique.slice(-9), page: location.pathname, duree: String(Date.now() - t0) }) });
    statut = r.status;
    j = await r.json().catch(() => ({}));
  } catch (e) { statut = 0; }
  attente.remove();
  enCours = false;
  if (partie !== generation) return; // accord retiré pendant l'attente
  boutonEnvoi.disabled = false;
  if (statut === 200 && j.ok && j.reponse) {
    if (j.filtre === "urgence") { historique.pop(); urgence(j.type, question, j); return; }
    historique.push({ role: "assistant", content: j.reponse });
    const m = bulle("site", [
      rendreReponse(j),
      (j.sources || []).length ? el("div", { class: "aide-sources" }, el("p", { class: "aide-intertitre" }, "À vérifier sur le site"), j.sources.slice(0, 3).map((s) => el("p", { class: "aide-source" }, lien(barre(s.url), titreCourt(s.titre))))) : null,
      el("p", { class: "aide-note" }, j.marquage ? "Réponse rédigée par une IA à partir du site. " : null, el("button", { type: "button", class: "aide-lien", onclick: retirerAccord }, "Arrêter l'IA")),
      avis(j.genre || "guide"),
    ]);
    if (j.marquage && j.marquage.genereParIa) { m.setAttribute("data-ai-generated", "true"); m.setAttribute("data-digital-source-type", j.marquage.typeSource || ""); }
    if (j.outil === "plafonds") outilPlafonds(true);
    if ((j.communes || []).length === 1) {
      try { const d = await chargerCommunes(); const c = d.D.communes.find((x) => x.c === j.communes[0]); if (c) carteCommune(c, true); } catch (e) { /* la réponse reste lisible sans la carte */ }
    }
    montrer(m);
  } else {
    historique.pop();
    const raison = j.indisponible ? (statut === 429 ? "L'IA a répondu à toutes les questions prévues pour aujourd'hui." : "L'IA n'est pas disponible pour le moment.")
      : statut === 429 ? "Vous avez posé beaucoup de questions d'affilée. Patientez une minute, puis réessayez."
        : statut === 0 ? "La question n'est pas partie. Vérifiez votre connexion, puis réessayez." : "La réponse n'a pas pu arriver. Réessayez dans un instant.";
    if (!j.indisponible) { champ.value = question; ajuster(); }
    bulle("site", [el("p", null, raison), el("p", null, "Les situations et les deux outils chiffrés marchent sans elle. En cas d'urgence, les numéros sont juste en dessous."), pastilles([["Voir les situations", accueil]])], "aide-erreur");
  }
  if (!panneau.hidden) champ.focus({ preventScroll: true });
}

// ---------- Pied : un seul bouton avant l'accord, la saisie ensuite
function ajuster() {
  champ.style.height = "auto";
  champ.style.height = Math.min(champ.scrollHeight + champ.offsetHeight - champ.clientHeight, 120) + "px";
}
const ligneUrgence = () => el("p", { class: "aide-urgences" }, LIGNE_URGENCE.map(([t, n]) => el("span", null, t + " ", appel(n))));
function poserPied() {
  if (!A.ia) { pied.replaceChildren(ligneUrgence()); return; } // fenêtre guidée seule : rien à envoyer
  if (!accord) {
    pied.replaceChildren(el("button", { type: "button", class: "aide-bouton aide-poser", onclick: demanderAccord }, "Poser ma question à l'IA"), ligneUrgence());
    return;
  }
  champ = el("textarea", { id: "aide-question", rows: "1", maxlength: String(QUESTION_MAX), placeholder: "Écrivez votre question", autocomplete: "off", oninput: ajuster, onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); envoyer(champ.value); } } });
  boutonEnvoi = el("button", { type: "submit", class: "aide-envoyer", "aria-label": "Envoyer la question" }, icone("envoyer"));
  pied.replaceChildren(el("form", { class: "aide-saisie", onsubmit: (e) => { e.preventDefault(); envoyer(champ.value); } }, el("label", { for: "aide-question", class: "aide-sr" }, "Votre question"), champ, boutonEnvoi), ligneUrgence());
}

// ---------- Ouverture et fermeture
const telephone = () => !matchMedia("(min-width:768px)").matches;
function isoler(oui) {
  for (const n of document.body.children) if (n !== panneau && n.tagName !== "SCRIPT") n.inert = oui && telephone();
  document.documentElement.classList.toggle("aide-ouverte", oui);
}
function fermerPanneau() {
  panneau.hidden = true;
  isoler(false);
  lanceur.hidden = false;
  lanceur.setAttribute("aria-expanded", "false");
  lanceur.focus({ preventScroll: true });
}
function construire() {
  boutonAccueil = el("button", { type: "button", class: "aide-rond", "aria-label": "Revenir aux situations", hidden: true, onclick: () => { accueil(); fil.querySelector("button").focus({ preventScroll: true }); } }, icone("accueil"));
  fil = el("div", { class: "aide-fil", role: "log", "aria-label": "Réponses", tabindex: "0" });
  pied = el("div", { class: "aide-pied" });
  panneau = el("section", { id: "aide-panneau", class: "aide-panneau", role: "dialog", "aria-labelledby": "aide-titre", "data-clarity-mask": "true", hidden: true },
    el("header", { class: "aide-entete" },
      el("div", null, el("h2", { id: "aide-titre" }, "Se loger, par où commencer ?"), el("p", null, "Réponses tirées des guides du site")),
      boutonAccueil,
      el("button", { type: "button", class: "aide-rond", "aria-label": "Fermer l'aide", onclick: fermerPanneau }, icone("fermer"))),
    fil, pied);
  panneau.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); fermerPanneau(); } });
  document.body.append(panneau);
  poserPied();
}
const feuille = () => new Promise((ok, non) => {
  const l = el("link", { rel: "stylesheet", href: "/assistant/fenetre.css" });
  l.addEventListener("load", ok);
  l.addEventListener("error", () => non(new Error("feuille absente")));
  document.head.append(l);
});

export async function ouvrir(bouton) {
  lanceur = bouton;
  if (!panneau) {
    const [a] = await Promise.all([lireJson("/data/assistant.json"), feuille()]);
    A = a;
    construire();
    accueil();
  }
  panneau.hidden = false;
  lanceur.setAttribute("aria-expanded", "true");
  lanceur.hidden = true;
  isoler(true);
  fil.focus({ preventScroll: true });
}
