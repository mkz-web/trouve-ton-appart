/*
 * Règles de calcul de l'assistant, partagées par la fenêtre (navigateur) et la route (/api/chat).
 * Runtime : navigateur et Cloudflare Pages Functions, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Une seule copie pour les deux côtés : la commune tapée dans la fenêtre et la commune citée dans une question
 * reçoivent le même verdict, calculé ici et jamais par l'IA. Les données sont celles que le site sert déjà
 * (/data/delais-communes.json, /data/fiche-communes.json) et les barèmes de site/data/plafonds.json.
 * Les règles d'affichage (secret statistique, seuil de 50 attributions, délai court sous forte pression) sont celles
 * de l'Observatoire. Le calcul des plafonds est celui du simulateur du guide : banc.mjs compare les deux, cas par cas.
 */

const DIACRITIQUES = /\p{M}+/gu;

export function norm(t) {
  return String(t == null ? "" : t).toLowerCase().replace(/œ/g, "oe").normalize("NFD").replace(DIACRITIQUES, "")
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").map((m) => (m === "st" ? "saint" : m === "ste" ? "sainte" : m)).join(" ");
}

export function nombre(n, dec) {
  return Number(n).toLocaleString("fr-FR", { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 });
}
const euros = (n) => nombre(n) + " €";
const pluriel = (n, mot) => `${nombre(n)} ${mot}${n > 1 ? "s" : ""}`;

// ---------- Reconnaître une commune ou un département dans une phrase
const LIAISONS = / (sur|sous|en|les|lez|le|la|aux|au|du|de) /;

// D : contenu de delais-communes.json. noms : { ambigus, sansDiminutif, alias } de /data/assistant.json.
//   ambigus : communes qui sont aussi des mots courants, reconnues seulement derrière « à », « commune de »... ;
//   sansDiminutif : débuts de nom trop courants pour désigner une commune (« bois », « la ville ») ;
//   alias : noms d'usage (« Évry » pour Évry-Courcouronnes).
export function preparerCommunes(D, n) {
  const o = n || {};
  const noms = new Map();
  const ajouter = (k, c) => { if (!noms.has(k)) noms.set(k, []); if (!noms.get(k).includes(c)) noms.get(k).push(c); };
  const reelles = D.communes.filter((c) => !/arrondissement/i.test(c.n));
  for (const c of reelles) {
    const k = norm(c.n);
    ajouter(k, c);
    // « au Blanc-Mesnil », « aux Lilas » : la seule forme correcte derrière une préposition.
    if (/^le[s]? /.test(k)) ajouter(k.replace(/^le /, "au ").replace(/^les /, "aux "), c);
  }
  const entiers = new Set(noms.keys());
  const interdits = new Set((o.sansDiminutif || []).map(norm));
  // « Vitry » pour Vitry-sur-Seine : diminutif gardé s'il n'est pas déjà le nom d'une commune.
  for (const c of reelles) {
    const k = norm(c.n);
    const m = k.match(LIAISONS);
    if (!m || m.index < 4) continue;
    const court = k.slice(0, m.index);
    if (entiers.has(court) || interdits.has(court)) continue;
    ajouter(court, c);
    if (/^les? /.test(court)) ajouter(court.replace(/^le /, "au ").replace(/^les /, "aux "), c);
  }
  for (const [usage, officiel] of Object.entries(o.alias || {})) {
    const c = reelles.find((x) => x.n === officiel);
    if (c) { const k = norm(usage); noms.set(k, [c]); if (/^les? /.test(k)) noms.set(k.replace(/^le /, "au ").replace(/^les /, "aux "), [c]); }
  }
  // Homonymes : la commune qui loge le plus de ménages d'abord.
  for (const l of noms.values()) l.sort((a, b) => (b.a || 0) - (a.a || 0));
  return { noms, ambigus: new Set((o.ambigus || []).map(norm)), parCode: new Map(D.communes.map((c) => [c.c, c])) };
}

const ROMAINS = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };
const RANGS = { premier: 1, deuxieme: 2, troisieme: 3, quatrieme: 4, cinquieme: 5, sixieme: 6, septieme: 7, huitieme: 8, neuvieme: 9, dixieme: 10, onzieme: 11, douzieme: 12, treizieme: 13, quatorzieme: 14, quinzieme: 15, seizieme: 16, vingtieme: 20 };
// Mot qui, après un nombre, dit que ce nombre compte autre chose qu'un arrondissement ou un département.
const COMPTE = "(?:enfants?|personnes?|adultes?|pieces?|chambres?|m2|m|metres?|mois|ans?|annees?|jours?|semaines?|heures?|euros?|eur|e|pour|pourcent|demandes?|fois|km|kg|etages?|rue|avenue|bd|boulevard|allee|place|de|du|des|par|a|sur|voeux|saclay|habitat|logement)";
const LIEU_DIT = /(?:^| )(?:rue|avenue|av|boulevard|bd|place|porte|gare|hopital|clinique|quai|pont|chemin|allee|impasse|bois|stade|hotel|universite|fac|lycee|college|ecole)(?: (?:de|du|des|d|de la|de l|la|le|les|l))?$/;
// Les données d'une commune parlent de logement social, de résidences et de leur attente : hors de ces sujets, inutile
// d'afficher sa fiche, et « Paris » seul est trop courant pour la désigner.
export function estQuestionCommune(texte) {
  return / (delais?|attente|attendre|attend|combien de temps|hlm|logements? soci\w+|residences?|foyers?|crous|fjt|fsl|attributions?|pression|tension|parc social|demandes?) /.test(" " + norm(texte) + " ");
}

// Communes citées, deux au plus, la plus longue d'abord (« Nanteuil-lès-Meaux » n'est pas Meaux). Le tableau rendu
// porte « homonymes » : les autres communes du même nom, à faire préciser.
export function communesCitees(texte, P, max) {
  const limite = max || 2;
  const t0 = " " + norm(texte) + " ";
  let reste = t0;
  const trouvees = [];
  const homonymes = [];
  const garder = (c) => { if (c && !trouvees.some((x) => x.c === c.c)) trouvees.push(c); };
  const arrondissement = (tout, n) => {
    const a = Number(n);
    if (!(a >= 1 && a <= 20)) return tout;
    garder(P.parCode.get("751" + String(a).padStart(2, "0")));
    return " _ ";
  };
  // Les départements d'abord : « Seine-Saint-Denis » n'est pas Saint-Denis.
  // Sauf dans un nom de commune qui le contient (« Boutigny-sur-Essonne »).
  for (const [d, n] of Object.entries(DEPARTEMENTS)) {
    const nom = norm(n);
    if (d !== "75" && reste.includes(" " + nom + " ") && ![...P.noms.keys()].some((k) => k.includes(" " + nom) && reste.includes(" " + k + " "))) reste = reste.split(" " + nom + " ").join(" _ ");
  }
  reste = reste.replace(/ (?:universite|fac) (?:de )?paris \d{1,2} /g, " _ ")
    .replace(/ 75 ?1?([012]\d\d) /g, (m, n) => arrondissement(m, n))
    .replace(/ paris ([ivx]+) (?!deme)/g, (m, r) => (ROMAINS[r] ? arrondissement(m, ROMAINS[r]) : m))
    .replace(/ paris (\d{1,2}) ?(?:er|e|eme|ieme)(?: arrondissement)?(?= )/g, (m, n) => arrondissement(m, n))
    .replace(new RegExp(` paris (\\d{1,2})(?= (?!${COMPTE} )|\\s*$)`, "g"), (m, n) => arrondissement(m, n))
    .replace(/ (\d{1,2}) ?(?:er|e|eme|ieme) arrondissement(?: de paris)?(?= )/g, (m, n) => arrondissement(m, n))
    .replace(/ (\w+) arrondissement(?: de paris)?(?= )/g, (m, r) => (RANGS[r] ? arrondissement(m, RANGS[r]) : m))
    .replace(/ dans le (\d{1,2}) ?(?:er|e|eme|ieme)(?= (?!(?:mois|etage|jour|trimestre|rang|avis|guide|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) ))/g, (m, n) => arrondissement(m, n));
  const cles = [...P.noms.keys()].filter((k) => reste.includes(" " + k + " ")).sort((a, b) => b.length - a.length);
  for (const k of cles) {
    for (let i = reste.indexOf(" " + k + " "); i >= 0; i = reste.indexOf(" " + k + " ", i + 1)) {
      const avant = reste.slice(0, i);
      if (LIEU_DIT.test(avant)) continue;
      // Nom qui est aussi un mot courant : seulement derrière « à », « au », « commune de », « mairie de ».
      if (k !== "paris" && (k.length < 4 || P.ambigus.has(k)) && !/ (?:a|au|commune de|mairie de|habite|vis a)$/.test(avant)) continue;
      if (k === "paris" && (!estQuestionCommune(texte) || / ville de$/.test(avant))) continue;
      const dep = (t0.match(/ (75|77|78|91|92|93|94|95) /) || [])[1];
      const toutes = P.noms.get(k);
      const choisies = toutes.length > 1 && dep && toutes.some((c) => c.d === dep) ? toutes.filter((c) => c.d === dep) : toutes;
      // Une commune dix fois plus grande que ses homonymes est celle dont on parle.
      const nettes = choisies.length > 1 && (choisies[0].a || 0) >= 10 * Math.max(1, choisies[1].a || 0) ? choisies.slice(0, 1) : choisies;
      nettes.slice(0, 2).forEach(garder);
      homonymes.push(...choisies.filter((c) => !nettes.slice(0, 2).includes(c)));
      reste = avant + " _ " + reste.slice(i + k.length + 2);
      break;
    }
  }
  // Paris cité avec un de ses arrondissements : l'arrondissement suffit.
  const arr = trouvees.some((c) => /^751/.test(c.c));
  const sortie = trouvees.filter((c) => !(arr && c.c === "75056")).slice(0, limite);
  sortie.homonymes = homonymes;
  sortie.omises = trouvees.filter((c) => !sortie.includes(c) && !(arr && c.c === "75056"));
  return sortie;
}

// Propositions pendant la frappe : débuts de nom d'abord, puis nom contenu.
export function proposerCommunes(saisie, D, max) {
  const q = norm(saisie);
  if (q.length < 2) return [];
  const arr = q.match(/^paris (\d{1,2})/);
  const score = (c) => {
    const k = norm(c.n);
    if (arr) return k.startsWith("paris " + Number(arr[1]) + "e") || k.startsWith("paris " + arr[1] + "er") ? 0 : 9;
    return k === q ? 0 : k.startsWith(q) ? 1 : (" " + k).includes(" " + q) ? 2 : 9;
  };
  return D.communes.map((c) => ({ c, s: score(c) })).filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s || a.c.n.length - b.c.n.length || a.c.n.localeCompare(b.c.n, "fr")).slice(0, max || 6).map((x) => x.c);
}

export const DEPARTEMENTS = { 75: "Paris", 77: "Seine-et-Marne", 78: "Yvelines", 91: "Essonne", 92: "Hauts-de-Seine", 93: "Seine-Saint-Denis", 94: "Val-de-Marne", 95: "Val-d'Oise" };

// Départements cités, deux au plus : par leur nom, par un code postal, ou par leur numéro introduit (« le 93 », « FSL 77 »).
export function departementsCites(texte) {
  const t = " " + norm(texte) + " ";
  const vus = [];
  const garder = (d) => { if (!vus.includes(d)) vus.push(d); };
  for (const [d, n] of Object.entries(DEPARTEMENTS)) if (d !== "75" && t.includes(" " + norm(n) + " ")) garder(d);
  for (const m of t.matchAll(/ (77|78|91|92|93|94|95)\d{3}(?= )/g)) garder(m[1]);
  for (const m of t.matchAll(new RegExp(` (?:le|la|du|en|dans|au|et|ou|fsl|fsh|dep|departement|crous|fjt|adil|siao|caf) (77|78|91|92|93|94|95)(?= (?!${COMPTE} )|\\s*$)`, "g"))) garder(m[1]);
  return vus.slice(0, 2);
}

// ---------- Ce que le site publie sur une commune
// Lignes du verdict : mêmes règles et mêmes mots que la page /logement-social/delais/.
export function verdictCommune(c, D) {
  const L = [];
  if (c.m == null) {
    L.push("Valeurs masquées par la source (secret statistique : moins de 10 demandes ou attributions dans l'année). Le délai n'est pas publiable pour cette commune.");
    return L;
  }
  if (c.a != null && c.a < D.seuil) {
    L.push(`${pluriel(c.a, "attribution")} en ${D.mil}, sous le seuil de ${D.seuil} du classement : à cet effectif, un délai médian n'est pas un signal fiable, le site ne l'affiche pas.`);
    return L;
  }
  const diff = c.m - D.reg.m;
  const comp = Math.abs(diff) <= 1 ? `dans la médiane régionale (${nombre(D.reg.m)} mois)`
    : `${nombre(Math.abs(diff))} mois de ${diff < 0 ? "moins" : "plus"} que la médiane régionale (${nombre(D.reg.m)} mois)`;
  L.push(`La moitié des ménages logés en ${D.mil} avaient déposé leur demande depuis ${nombre(c.m)} mois ou moins, soit ${comp}.`);
  L.push(`${nombre(c.t, 1)} demandes en cours pour une attribution (${pluriel(c.a, "attribution")} dans l'année ; Île-de-France : ${nombre(D.reg.t, 1)}).`);
  if (c.m < D.reg.m && c.t > D.reg.t) L.push("Attention à la lecture : un délai court associé à une pression élevée signale un afflux ponctuel d'offre, pas une commune ouverte.");
  if (c.c === "75056") L.push("Valeur de l'ensemble de Paris, arrondissements agrégés.");
  return L;
}

// Hors Île-de-France : X vient de /data/delais-departements.json, c d'une recherche dans les communes de métropole.
// Le délai y est un calcul du site ; dans les départements sans détail, seul le chiffre du département existe.
export function delaiHorsIdf(c, X) {
  const d = X.deps[c.d];
  if (!d) return null;
  const v = (X.communes[c.d] || {})[norm(c.n)], L = [];
  const compare = (m, ref, quoi) => (m === ref ? `comme ${quoi} (${nombre(ref)} mois)` : `${nombre(Math.abs(m - ref))} mois de ${m < ref ? "moins" : "plus"} ${quoi.replace(/^dans/, "que dans").replace(/^en /, "qu'en ")} (${nombre(ref)} mois)`);
  if (v && v[0] != null) {
    L.push(`La moitié des ménages logés en ${X.mil} avaient déposé leur demande depuis ${nombre(v[0])} mois ou moins : ${compare(v[0], d.m, "dans le département")}.`);
    L.push(`${nombre(v[1], 1)} demandes en cours pour une attribution (${pluriel(v[2], "attribution")} dans l'année ; département : ${nombre(d.t, 1)}).`);
    if (v[0] < d.m && v[1] > d.t) L.push("Attention à la lecture : un délai court avec beaucoup de demandes vient souvent d'un programme neuf livré dans l'année, pas d'un accès plus facile.");
  } else {
    if (v && v[2]) L.push(`À ${c.n} : ${pluriel(v[2], "attribution")} en ${X.mil}, trop peu (moins de ${X.seuil}) pour afficher un délai fiable.`);
    else if (d.u) L.push(`Pas de chiffre publié pour ${c.n} : la commune est trop petite dans la source.`);
    else L.push(`Le site ne détaille pas encore ce département commune par commune.`);
    L.push(`${d.dans.charAt(0).toUpperCase() + d.dans.slice(1)}, la moitié des ménages logés en ${X.mil} avaient déposé leur demande depuis ${nombre(d.m)} mois ou moins : ${compare(d.m, X.metro.m, "en France métropolitaine")}.`);
    L.push(`${nombre(d.t, 1)} demandes en cours pour une attribution dans le département (France métropolitaine : ${nombre(X.metro.t, 1)}).`);
  }
  return { nom: c.n, dep: d, mois: v && v[0] != null ? v[0] : null, pression: v && v[0] != null ? v[1] : null, lignes: L, url: d.u || "/logement-social/delais/france/",
    source: `calcul du site d'après le portail national de la demande (ministère chargé du Logement, ${X.maj}), année ${X.mil}` };
}

function km(a, b) {
  const p = Math.PI / 180;
  const h = Math.sin((b.la - a.la) * p / 2) ** 2 + Math.cos(a.la * p) * Math.cos(b.la * p) * Math.sin((b.lo - a.lo) * p / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const TYPES_RESIDENCE = { crous: "résidence CROUS", fjt: "foyer de jeunes travailleurs", aut: "résidence autonomie (seniors)" };
const RAYON_KM = 5;

// Résidences à moins de 5 km du centre de la commune, par famille : nombre et trois plus proches.
export function residencesProches(code, F) {
  const o = F.communes[code];
  if (!o || o.la == null) return [];
  const familles = [];
  for (const t of [...new Set(F.res.map((r) => r.t))]) {
    const proches = F.res.filter((r) => r.t === t).map((r) => ({ r, d: km(o, r) })).filter((x) => x.d <= RAYON_KM).sort((a, b) => a.d - b.d);
    familles.push({ type: t, nom: TYPES_RESIDENCE[t] || t, n: proches.length, proches: proches.slice(0, 3).map((x) => ({ nom: x.r.n, commune: x.r.c, url: x.r.u, km: Math.round(x.d * 10) / 10 })) });
  }
  return familles;
}

export function parcCommune(code, F) {
  const o = F.communes[code];
  if (!o || o.p == null) return [];
  const L = [`${pluriel(o.p, "logement")} ${o.p > 1 ? "sociaux" : "social"}`];
  if (o.lm != null) L.push(`loyer médian du parc social ${nombre(o.lm, 2)} € par m² hors charges`);
  if (o.v != null) L.push(`vacance ${nombre(o.v, 1)} %`);
  if (o.s != null) L.push(`taux de logements sociaux SRU ${nombre(o.s, 1)} %${o.ca ? " (commune carencée)" : o.df ? " (commune déficitaire)" : ""}`);
  return L;
}

// partage:debut (repris tel quel dans le simulateur du guide par build.js)
// M : /data/communes-plafonds.json, { zones, idf, lim, deps: { "69": [noms de la zone A bis, A, B1, B2, C] } }, noms séparés
// par « | ». On cherche dans ces chaînes sans les découper : 34 746 communes, et le connecteur a peu de temps de calcul.
const VARIANTES = { a: "aàâä", c: "cç", e: "eéèêë", i: "iîï", n: "nñ", o: "oôö", u: "uùûü", y: "yÿ" };
function lireSaisieCommune(saisie) {
  const t = String(saisie || "").trim();
  const ville = t.match(/^(paris|lyon|marseille)[ -]+\d{1,2}(?:er|e|ème|eme)?(?: +arrondissement)?$/i);
  if (ville) return { q: norm(ville[1]), dep: "" };
  const m = t.match(/^(.*?\D)[ (]+(\d{2}|2[ab])\)?$/i);
  return m ? { q: norm(m[1]), dep: m[2].toUpperCase() } : { q: norm(t), dep: "" };
}
function chercherMetropole(q, dep, M, entier) {
  if (q.length < (entier ? 1 : 2)) return [];
  const corps = q.replace(/oe|[a-z]| /g, (x) => (x === "oe" ? "(?:œ|[oôö][eéèêë])" : x === " " ? "[ '’().-]+" : VARIANTES[x] ? "[" + VARIANTES[x] + "]" : x));
  const motif = new RegExp(entier ? "(?:^|\\|)" + corps + "[ )]*(?=\\||$)" : corps, "gi");
  const vus = [];
  for (const d of dep ? (M.deps[dep] ? [dep] : []) : Object.keys(M.deps)) {
    M.deps[d].forEach((noms, z) => {
      let dernier = -1;
      for (const m of noms.matchAll(motif)) {
        const debut = noms.lastIndexOf("|", m.index) + 1;
        if (debut === dernier) continue;
        dernier = debut;
        const fin = noms.indexOf("|", debut);
        const nom = noms.slice(debut, fin < 0 ? undefined : fin), k = norm(nom);
        const s = k === q ? 0 : k.startsWith(q) ? 1 : (" " + k).includes(" " + q) ? 2 : 9;
        if (entier ? s === 0 : s < 9) vus.push({ n: nom, d, s, z, zl: M.zones[z], zh: d === "75" || M.lim.includes(nom + " (" + d + ")") ? "paris" : M.idf.includes(d) ? "idf" : "autres" });
      }
    });
  }
  return vus.sort((a, b) => a.s - b.s || a.z - b.z || a.n.length - b.n.length || a.n.localeCompare(b.n, "fr") || a.d.localeCompare(b.d));
}
// Propositions pendant la frappe, puis communes qui portent exactement ce nom (plusieurs : le département tranche).
function proposerMetropole(saisie, M, max) { const s = lireSaisieCommune(saisie); return chercherMetropole(s.q, s.dep, M, false).slice(0, max || 6); }
function communesMetropole(saisie, M) { const s = lireSaisieCommune(saisie); return chercherMetropole(s.q, s.dep, M, true); }
// « Aix » est un village de Corrèze : les communes plus tendues dont le nom commence pareil sont signalées.
function communesVoisinesDeNom(saisie, c, M) {
  const s = lireSaisieCommune(saisie);
  return s.dep ? [] : chercherMetropole(s.q, "", M, false).filter((x) => x.s === 1 && x.z < c.z && norm(x.n).startsWith(s.q + " ")).slice(0, 3);
}
// partage:fin
export { proposerMetropole, communesMetropole, communesVoisinesDeNom };

export const zoneHlm = (code, F) => (/^75/.test(code) || F.lim.includes(code) ? "paris" : "idf");

// Texte joint à la question envoyée au modèle : tout ce que le site publie sur la commune, déjà calculé.
export function texteCommune(c, D, F) {
  const nom = c.n + (c.d && c.d !== "75" ? ` (${c.d})` : "");
  const dep = D.deps[c.d];
  const L = [`Données du site pour ${nom}, déjà calculées, à reprendre telles quelles`, "Délai et pression du logement social (/logement-social/delais), source DRIHL, choix 1 des demandeurs :"];
  for (const l of verdictCommune(c, D)) L.push("- " + l);
  const parc = parcCommune(c.c, F);
  if (parc.length) L.push(`Parc social (/logement-social/chiffres/${dep}), ${F.mil.rpls} : ${parc.join(" ; ")}.`);
  for (const f of residencesProches(c.c, F)) {
    L.push(`${f.nom} à moins de ${RAYON_KM} km : ${f.n}${f.proches.length ? " ; les plus proches : " + f.proches.map((p) => `${p.nom} (${p.commune}, ${nombre(p.km, 1)} km)`).join(" ; ") : ""}.`);
  }
  if (dep) L.push(`Annuaires du département : /residences-crous/${dep}, /foyers-jeunes-travailleurs/${dep}, /residences-autonomie/${dep}.`);
  L.push(`Zone des plafonds de ressources HLM : ${F.plaf.zones[zoneHlm(c.c, F)]}.`);
  const fsl = F.fsl[c.d];
  if (fsl) L.push(`Fonds de solidarité logement du département : ${fsl.nom} (guide /guides/fonds-solidarite-logement).`);
  return L.join("\n");
}

export function texteDepartement(d, D, F) {
  const dep = D.deps[d];
  const L = [`Données du site pour le département ${DEPARTEMENTS[d]} (${d}), déjà calculées, à reprendre telles quelles`];
  const annuaire = { crous: "residences-crous", fjt: "foyers-jeunes-travailleurs", aut: "residences-autonomie" };
  for (const t of [...new Set(F.res.map((r) => r.t))]) {
    const liste = F.res.filter((r) => r.d === d && r.t === t);
    const communes = [...new Set(liste.map((r) => r.c))];
    L.push(`${TYPES_RESIDENCE[t] || t} : ${liste.length} adresse${liste.length > 1 ? "s" : ""}${liste.length ? `, dans ${communes.length} commune${communes.length > 1 ? "s" : ""} (${communes.slice(0, 25).join(", ")}${communes.length > 25 ? ", et d'autres" : ""}), liste complète sur /${annuaire[t] || ""}/${dep}` : ""}.`);
  }
  const fsl = F.fsl[d];
  if (fsl) L.push(`Fonds de solidarité logement : ${fsl.nom} (guide /guides/fonds-solidarite-logement).`);
  L.push(`Chiffres commune par commune : /logement-social/chiffres/${dep}. Délais : /logement-social/delais.`);
  return L.join("\n");
}

// ---------- Plafonds de ressources (mêmes règles que le simulateur du guide)
// Catégorie officielle : une personne seule avec k personnes à charge relève de la catégorie k + 2, un jeune ménage
// sans personne à charge de la 3. Si une personne du foyer a la carte mobilité inclusion « invalidité », le foyer passe
// à la catégorie au-dessus, jusqu'à cinq personnes (Service-public F869, relue le 13/12/2026).
export function categorieHlm(occ, charges, jeuneMenage, handicap) {
  const base = occ - charges === 1 && charges >= 1 ? charges + 2 : occ === 2 && charges === 0 && jeuneMenage ? 3 : occ;
  return handicap && occ <= 5 ? Math.max(base, occ + 1) : base;
}
export const categorieLli = (occ, charges) => (charges > 0 ? charges + 2 : occ <= 1 ? 1 : 2);
export function plafondHlm(B, type, zone, cat) {
  const g = B.hlm.plafonds[type][zone];
  return cat <= 6 ? g[String(cat)] : g["6"] + (cat - 6) * B.hlm.maj[type][zone];
}
const CLES_LLI = ["", "personne-seule", "couple", "1-personne-a-charge", "2-personnes-a-charge", "3-personnes-a-charge", "4-personnes-a-charge"];
export function plafondLli(B, zone, cat) {
  const g = B.lli.plafonds[zone];
  if (!g) return null;
  return cat <= 6 ? g[CLES_LLI[cat]] : g[CLES_LLI[6]] + (cat - 6) * B.lli.maj[zone];
}

// saisie : { zoneHlm, zoneLli, occupants, charges, jeuneMenage, handicap, rfr }. B : barèmes de /data/assistant.json.
export function calculerPlafonds(B, s) {
  if (!(s.occupants >= 1) || !(s.charges >= 0) || !(s.rfr >= 0)) return { etat: "incomplet" };
  if (s.charges > s.occupants - 1) return { etat: "incoherent" };
  const cat = categorieHlm(s.occupants, s.charges, !!s.jeuneMenage, !!s.handicap);
  const plafonds = B.hlm.types.map((t) => ({ type: t.id, label: t.label, desc: t.desc, montant: plafondHlm(B, t.id, s.zoneHlm, cat) }));
  const atteint = plafonds.find((p) => s.rfr <= p.montant);
  if (atteint) return { etat: "hlm", atteint, plafonds };
  const lli = plafondLli(B, s.zoneLli, categorieLli(s.occupants, s.charges));
  if (lli == null) return { etat: "sans-lli", plafonds };
  return { etat: s.rfr <= lli ? "lli" : "au-dela", lli, plafonds };
}

// La question porte-t-elle sur un droit qui dépend des revenus ? La fenêtre affiche alors le calculateur sous la réponse.
export function estQuestionPlafonds(texte) {
  const t = " " + norm(texte) + " ";
  const social = /(logement social|logements sociaux| hlm | plai | pls | lli |logement intermediaire)/.test(t);
  const revenu = /(plafond|revenu|salaire| gagn|rfr|euros| riche|eligible|droit a|droit au|conditions?|puis je avoir|peux avoir|puis je demander|peux demander|trop pour)/.test(t);
  return / plafonds? (de )?(ressources?|revenus?) /.test(t) || (social && revenu);
}

// ---------- Contrôle des chiffres d'une réponse
// Tout nombre de la réponse doit figurer dans les données reçues, avec la même unité (€, %, durée) : 31 mois n'autorise
// ni 31 ans ni 31 €. Un petit nombre sans unité (« deux pièces », « 3 étapes ») passe, sinon rien ne s'écrirait.
const MOTS_NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100 };
const DIZAINES = { quinz: 15, diz: 10, douz: 12, vingt: 20, trent: 30, quarant: 40, cinquant: 50, soixant: 60, cent: 100 };
const UNITES = [["mois", /^mois(?!\p{L})/u], ["an", /^(?:ans?|années?|annees?)(?!\p{L})/u], ["jour", /^jours?(?!\p{L})/u], ["semaine", /^semaines?(?!\p{L})/u], ["heure", /^(?:h|heures?)(?!\p{L})/u], ["%", /^(?:%|pour cent)/], ["€", /^(?:€|euros?(?!\p{L}))/u], ["km", /^(?:km|kilom[eè]tres?)(?!\p{L})/u]];
// Insécables (U+00A0 et U+202F) construites par code : en clair, elles sont invisibles dans le fichier.
const INSECABLES = new RegExp("[" + String.fromCharCode(160, 0x202f) + "]", "g");
export function nombresDe(texte) {
  const t = String(texte).toLowerCase().replace(INSECABLES, " ").replace(/(\p{L}+)aine(s)? de (?=mois|jours?|semaines?|ann|euros?)/gu, (m, r) => (DIZAINES[r] ? DIZAINES[r] + " " : m))
    .replace(/(?<![\p{L}\d-])(\p{L}+)(?= (?:mois|ans?|années?|jours?|semaines?|euros?)(?!\p{L}))/gu, (m) => (Object.hasOwn(MOTS_NOMBRES, m) ? String(MOTS_NOMBRES[m]) : m))
    .replace(/(?<![\p{L}\d-])(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze)(?= heures?(?!\p{L}))/gu, (m) => String(MOTS_NOMBRES[m]));
  const out = [];
  for (const m of t.matchAll(/(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+(?!\d)|\d+)(?:,(\d+))?/g)) {
    const entier = m[1].replace(/[ .]/g, "");
    const dec = (m[2] || "").replace(/0+$/, "");
    const fin = m.index + m[0].length;
    const suite = t.slice(fin).replace(/^ /, "");
    const u = UNITES.find(([, re]) => re.test(suite));
    out.push({ valeur: String(Number(entier)) + (dec ? "," + dec : ""), unite: u ? u[0] : "", brut: m[0], debut: m.index, fin });
  }
  // « 84, 95 ou 116 € », « 10 à 15 % » : l'unité du dernier vaut pour toute la série.
  for (let i = out.length - 2; i >= 0; i--) if (!out[i].unite && /^ ?(?:,|-|\/|à|a|ou|et|et de|à un|et à)? ?$/.test(t.slice(out[i].fin, out[i + 1].debut)) && t.slice(out[i].fin, out[i + 1].debut).trim()) out[i].serie = out[i + 1].unite || out[i + 1].serie || "";
  return out;
}
// Les numéros d'urgence sont toujours admis, sans unité.
const NUMEROS = ["15", "17", "18", "112", "114", "115", "119", "3114", "3919"];
// donnees : ce que le site a fourni au modèle, jamais la question ni le fil (un chiffre soufflé n'est pas une donnée).
// Durées et âges que la personne dit d'elle-même (« à 28 ans », « depuis six ans ») : la réponse peut les reprendre. Une
// phrase qui avance une règle (« le délai est de 15 ans, non ? ») n'ouvre rien, et un montant ou un taux jamais.
export function chiffresDeLaPersonne(question) {
  return String(question || "").split(/(?<=[.?!\n])\s+/)
    .filter((p) => /(?<!\p{L})(?:je|j['’]|moi|mon|ma|mes|nous|notre|nos|on)(?!\p{L})/iu.test(p + " ") || /(?<!\p{L})j['’]/iu.test(p))
    .filter((p) => !/délai|plafond|dur[ée]e|maximum|minimum|entendu|paraît|règle|loi(?!\p{L})|obligatoire|garantie/iu.test(p))
    .flatMap((p) => nombresDe(p.replace(INSECABLES, " "))).filter((n) => ["an", "mois", "semaine", "jour"].includes(n.unite))
    .map((n) => n.valeur + " " + ({ an: "ans", semaine: "semaines", jour: "jours" }[n.unite] || n.unite)).join(". ");
}
// toutLeSite (facultatif) : un nombre sans unité (« 141 foyers ») se cherche dans toutes les données, pas dans la seule
// page citée ; un montant, un taux ou une durée, jamais.
export function chiffresInconnus(reponse, donnees, toutLeSite) {
  const sansUnite = new Set(Object.keys(DEPARTEMENTS).concat(NUMEROS));
  const couples = new Set();
  const valeurs = new Set();
  for (const n of nombresDe(donnees)) {
    valeurs.add(n.valeur);
    if (n.unite) couples.add(n.valeur + "|" + n.unite); else sansUnite.add(n.valeur);
    if (n.serie) couples.add(n.valeur + "|" + n.serie);
  }
  if (toutLeSite) for (const n of nombresDe(toutLeSite)) valeurs.add(n.valeur);
  const propre = String(reponse).replace(INSECABLES, " ").replace(/24 ?h(?:eures)? ?(?:\/|sur) ?24/gi, "").replace(/7 ?j(?:ours)? ?(?:\/|sur) ?7/gi, "");
  const inconnus = [];
  for (const n of nombresDe(propre)) {
    const petit = /^\d$|^10$/.test(n.valeur);
    const ok = n.unite ? couples.has(n.valeur + "|" + n.unite) : petit || valeurs.has(n.valeur) || sansUnite.has(n.valeur);
    if (!ok) inconnus.push(n.brut + (n.unite ? " " + n.unite : ""));
  }
  return inconnus;
}
export { euros };
