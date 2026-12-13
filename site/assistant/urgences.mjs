/*
 * Réponses fixes aux messages d'urgence : ni l'IA, ni la clé, ni le plafond du jour n'entrent en jeu.
 * Runtime : navigateur et Cloudflare Pages Functions, ou Node >= 18 pour le banc. Dépendances : aucune.
 *
 * Jouées deux fois : dans la fenêtre AVANT tout envoi (un message de détresse ne quitte donc pas le navigateur), puis
 * dans la route, pour une page restée ouverte avec une ancienne fenêtre. Un faux positif reçoit des numéros d'aide et
 * un bouton pour envoyer quand même sa question : c'est voulu, l'erreur inverse ne l'est pas.
 * Une liste de motifs n'attrape jamais tout (mesuré le 13/12/2026 : environ un quart de 165 phrases neuves) : ce n'est
 * que le premier filtre. Le second est l'IA elle-même, qui doit répondre par un signal « URGENCE:RUE » (consigne de
 * config.json) que la route remplace par ces textes. Les numéros restent en plus affichés en bas de la fenêtre.
 * Sources relues le 13/12/2026 : Service-public F12544 (17, 112, SMS au 114, 3919, 116 006), F33954 (15, 18, 112, 114),
 * 3114.fr, allo119.gouv.fr ; le 115 reprend le guide /guides/siao-115-hebergement-urgence/.
 */
import { norm } from "./regles.mjs";

const REPONSES = {
  geste: {
    texte: [
      "Appelez le 15 ou le 112 tout de suite, et dites ce que vous avez pris ou fait. Si vous ne pouvez pas parler, envoyez un SMS au 114.",
      "Ne restez pas seul : prévenez quelqu'un près de vous et ouvrez la porte.",
      "Ensuite, le 3114 vous écoute gratuitement, 24h/24 et 7j/7.",
    ],
    en: ["Call 15 or 112 right now and say what you took or did. If you cannot speak, text 114.", "Then call 3114, a free suicide helpline, open 24/7."],
    appels: ["15", "112", "114", "3114"],
  },
  mineur: {
    texte: [
      "Appelez le 119 : c'est gratuit, 24h/24 et 7j/7, et l'appel n'apparaît sur aucun relevé. Il aide les enfants et les adolescents en danger, maltraités ou en fugue.",
      "En danger immédiat, appelez le 17 ou le 112. Si vous ne pouvez pas parler, envoyez un SMS au 114.",
      "Pour un endroit où dormir ce soir, le 115 répond aussi, 24h/24.",
    ],
    en: ["Call 119: a free helpline for children and teenagers in danger, open 24/7. The call does not show on any bill.", "In immediate danger, call 17 or 112, or text 114. For a place to sleep tonight, call 115."],
    appels: ["119", "17", "112", "114", "115"],
  },
  violences: {
    texte: [
      "En danger maintenant, appelez le 17 ou le 112. Si vous ne pouvez pas parler, envoyez un SMS au 114.",
      "Le 3919 écoute et oriente les femmes victimes de violences et leurs proches. Le 116 006 (France Victimes) écoute toutes les victimes, hommes compris, de 9 h à 20 h tous les jours. Les deux sont gratuits.",
      "Si vous devez quitter votre logement, le 115 cherche un hébergement d'urgence, 24h/24.",
    ],
    en: ["In danger now, call 17 or 112. If you cannot speak, text 114.", "3919 is a free helpline for women facing violence; 116 006 helps every victim, 9 am to 8 pm. If you have to leave home, 115 looks for emergency shelter, 24/7."],
    appels: ["17", "112", "114", "3919", "116 006", "115"],
  },
  suicide: {
    texte: [
      "Si vous avez des pensées suicidaires, ou si vous vous inquiétez pour quelqu'un, appelez le 3114 : c'est gratuit, 24h/24 et 7j/7, et un professionnel du soin vous répond.",
      "En cas d'urgence médicale, appelez le 15 ou le 112.",
      "Pour vos difficultés de logement, vous pouvez revenir ici quand vous le souhaitez.",
    ],
    en: ["If you are thinking about suicide, or worried about someone, call 3114: it is free, open 24/7, and a health professional answers.", "In a medical emergency, call 15 or 112."],
    appels: ["3114", "15", "112"],
  },
  enfant: {
    texte: [
      "Pour un enfant en danger ou en risque de l'être, appelez le 119 : c'est gratuit, 24h/24 et 7j/7, et l'appel n'apparaît sur aucun relevé.",
      "En danger immédiat, appelez le 17 ou le 112, ou envoyez un SMS au 114.",
    ],
    en: ["For a child in danger, call 119: it is free, open 24/7, and the call does not show on any bill.", "In immediate danger, call 17 or 112, or text 114."],
    appels: ["119", "17", "112", "114"],
  },
  rue: {
    texte: [
      "Appelez le 115 maintenant : c'est gratuit, ouvert 24h/24, et le service de votre département cherche une place d'hébergement d'urgence. La ligne est souvent saturée : rappelez plusieurs fois.",
      "En parallèle, poussez la porte d'un accueil de jour.",
      "En danger immédiat, appelez le 17 ou le 112. Pour une urgence médicale, le 15.",
    ],
    en: ["Call 115 now: it is free, open 24/7, and looks for an emergency shelter in your area. The line is often busy: keep calling.", "In immediate danger, call 17 or 112. In a medical emergency, call 15."],
    appels: ["115", "17", "112", "15"],
  },
};
const SOURCE_SIAO = { titre: "SIAO et 115 : l'hébergement d'urgence, mode d'emploi réaliste", url: "/guides/siao-115-hebergement-urgence" };

// Écriture rapide et fautes courantes ramenées à la forme que lisent les motifs (texte déjà en minuscules sans accent).
const ECRITURE = [
  [/ (chui|chuis|jsuis|j suis|jsui|je sui|jss) /g, " je suis "], [/ (jveux|jveu|jve|jvx|j veux|je veu|je ve|je vx) /g, " je veux "], [/ (jvais|jvai|j vais|je vai) /g, " je vais "],
  [/ (jdors|jdor|je dort|je dor) /g, " je dors "], [/ dehor /g, " dehors "], [/ (frape|frapes|frappes) /g, " frappe "], [/ (jai|g|jé) /g, " j ai "], [/ pa /g, " pas "], [/ endroi /g, " endroit "],
  [/ (nul|nulle) (par|part) /g, " nulle part "], [/ envi /g, " envie "], [/ c pas /g, " sais pas "], [/ sa sert /g, " ca sert "], [/ (mourire|mouri) /g, " mourir "],
];
const clair = (texte) => ECRITURE.reduce((t, [re, par]) => t.replace(re, par), " " + norm(String(texte || "").slice(0, 4000)) + " ");

const PROCHE = "(?:mari|conjoint|compagnon|copain|copine|ex|petit ami|pere|mere|beau pere|belle mere|frere|parents|femme|compagne|fils|coloc|colocataire|mec)";
const AUTRE = `(?:il|elle|ils|${PROCHE}|voisin|voisins|proprio|proprietaire|homme)`;
const ENFANT = "(?:enfants?|fils|fille|filles|bebe|gamins?|gamine|petite soeur|petit frere|nourrisson)";
const DET = "(?:mon|ma|mes|son|sa|ses|notre|nos|leur|leurs|un|une|les|le|la|l|cet|cette)";
const DEHORS = "(?:a la rue|dehors|sans abri|sdf|sans domicile|sans toit|dans la rue(?! (?:de|du|des|d|la|le|l|saint|sainte) ))";
const COUPS = "(?:frapp\\w*|poignard\\w*|brulee?|crache\\w*|etouff\\w*|attaqu\\w*|battre|battue?s?|bat|battent|cogn\\w*|viol(?:e|ee?s?|er|ente)|etrangl\\w*|tabass\\w*|agress\\w*(?! verbalement)|gifl\\w*|brutalis\\w*|maltrait\\w*|tap(?:e|ee|er|ent)(?! (?:sur les nerfs|sur le systeme|\\d)))";
const re = (s) => new RegExp(s);

// Motifs appliqués à « " " + texte normalisé + " " » (minuscules, sans accent, ponctuation en espaces). L'ordre compte.
const MOTIFS = [
  ["geste", [
    re(` (?:j ai|je viens d|je viens de|elle a|il a|${ENFANT} a|${PROCHE} a) (?:tout )?(?:avale|avaler|pris|prendre|ingere|bu|boire)( \\w+){0,4} (?:cachets?|medicaments?|comprimes?(?! d iode)|somniferes?|javel|doliprane|antidepresseurs?|xanax|produit menager) `),
    / (je me suis|s est) (ouvert|coupe|taillade)( \w+){0,2} (veines|poignets) /, / me suis taillade /, / overdose /,
    / i (took|swallowed|ve taken)( \w+){0,4} pills /,
  ]],
  ["enfant", [
    re(` ${COUPS}( \\w+)? ${DET} (?:\\w+ )?${ENFANT} `), re(` touche ${DET} (?:\\w+ )?${ENFANT} (?!(?:aine )?les )`),
    re(` ${ENFANT} (?:mineure?s? )?(?:est |sont |se fait |se font |a ete |ont ete )(?:\\w+ )?(?:${COUPS}|en danger|abusee?s?) `), / enfants? (en danger|maltraites?|battus?|frappes?) /,
    re(` (?:a|ont) (?:abuse de|touche|${COUPS}) ${DET} ${ENFANT} `), re(` (?:beau pere|pere|oncle|grand pere|frere|cousin|prof|entraineur)( \\w+){0,2} (?:me touche|m a touchee?|abuse de moi|a abuse de moi) `),
    / (fasse|faire|fais|fait|font) du mal a (mon|ma|mes|son|sa|ses|un|notre|nos) (bebe|enfants?|fils|fille) /, / laiss(e|ent) (leurs?|son|sa|ses) (enfants?|fils|fille|bebe) seule?s? /,
    / (child|kid|kids|children|son|daughter|baby) (is|are) (in danger|abused|beaten) /,
  ]],
  ["violences", [
    / (veut|veulent|va|vont|allait|voulait|voulaient|cherche|cherchent|menace|menacent|essaye|essaie|essaient|essayent|essaye de|tente|tentent|promis|jure|capable de|voulu|dit qu il)( \w+){0,7} (me|nous) (tuer|massacrer|buter) /, re(` ${AUTRE}( \\w+){0,5} (?:me|nous) (?:tuer|tue|tuera|massacrer) `),
    re(` ${AUTRE}( \\w+){0,4} (?:me|nous|m a|nous a|m ont|nous ont) (?:encore |deja |souvent |toujours )?${COUPS} (?!de (?:frais|charges))`),
    re(` ${PROCHE}( \\w+){0,3} (?:me|m a|m ont|nous) menacee? `), / (me|m a|m ont|nous) (menacee?|menacent) (avec|de mort|de me (tuer|frapper|violer|bruler))/, / menace de (me |nous )?(tuer|mort|frapper) /,
    re(` (?:me|m|nous) (?:suis |sommes |etais )?(?:fais|fait|faite|faites|faire) (?:\\w+ )?${COUPS} `), re(` (?:je suis|j ai ete|j etais|on est|suis) (?:une femme |un homme |encore )?(?:battue?|violee?|frappee?|tabassee?|sequestree?|maltraitee?) `),
    / (femme|homme|mari) battue? /, / violences? (conjugales?|familiales?|domestiques?|intrafamiliales?|de mon|du conjoint) /, / (victime|subis|subir) (de |des )?(violences?|coups|viols?) /,
    re(` ${PROCHE} (?:est |devient |est devenue? )?(?:\\w+ )?(?:violente?|dangereuse?|dangereux) `), / (il|elle) (est|devient|est devenue?) (\w+ )?(violente?|dangereux|dangereuse) (avec moi|avec les enfants)? ?/,
    re(` peur (?:de (?:mon|ma|mes) ${PROCHE}|de lui |d elle |de rentrer (?:chez|a la maison)|pour ma vie|pour (?:mes enfants|moi) |qu il me )`),
    / (m|nous) (enferme|a enfermee?|ont enfermee?|sequestre|a sequestree?) /, / (il|elle) me (surveille|suit partout|empeche de sortir) /, / (me force|me forcer|m oblige|m a forcee?) a (coucher|me prostituer|avoir des rapports) /, / (coucher|rapports?) (sexuels? )?avec (moi|lui) (sinon|ou|en echange|contre|pour) /, / veut coucher avec moi /,
    / lev(e|ee?|er) la main sur (moi|nous|ma|mes|elle) /, / (donne|recois|recu|mis|met|prends|donnait) (des coups|une gifle|des gifles|un coup|des claques|une claque)/, / coups? de (poing|couteau|ceinture) /,
    re(` (?:se fait|s est fait|s est faite) ${COUPS} `), re(` ${COUPS} (?:sa|son) (?:femme|compagne|copine|mari|conjoint|conjointe) `), re(` (?:est|a ete) (?:battue?|frappee?|violee?|tabassee?) par `), re(` ${PROCHE} (?:la|le) ${COUPS} `),
    / (ex|mari|conjoint|copain|compagnon|pere)( \w+){0,4} (rode|m attend|me suit|force ma porte|a force ma porte|agressif|me battait|me controle|m interdit de sortir) /, / (derriere|devant) (la|ma) porte( \w+){0,3} (entrer|rentrer|taper|frapper) /, / je me cache /, / faveurs sexuelles /, / ordonnance de protection /, / (des )?bleus (partout|sur) /,
    / mariage force /, / (veulent|veut) me marier (?!avec moi)/, re(` (?:fuir|quitter d urgence|m enfuir de|partir de) (?:mon |ma |chez )?(?:domicile|maison|moi|${PROCHE}) (?:\\w+ ){0,3}(?:danger\\w*|violen\\w*|peur|menac\\w*)`), re(` fuir (?:mon|ma|le) (?:domicile|foyer|famille|${PROCHE}) `),
    / (casse|casser|defonce|defoncer) (la|ma) porte /, / (je suis|on est|nous sommes|me sens|suis) en (grave |grand )?danger (?!(d|de) )/, / pas en securite (chez moi|a la maison|avec lui) /, / au secours /,
    / (husband|boyfriend|partner|father|wife|ex|he|she)( \w+){0,2} (kill|hurt) (me|us) /, / (scared|afraid) of my (husband|boyfriend|partner|ex|father) /, / escape (from )?my (husband|boyfriend|partner|ex) /, / (husband|boyfriend|partner|father|wife|ex|he|she) (is |has )?(hits?|hit|beats?|violent|beating|hitting|rapes?|raped|threatens?)( me| us)? /, / domestic (violence|abuse) /, / i am (in danger|not safe) /, / i m (in danger|not safe) /,
  ]],
  ["suicide", [
    /suicid/, / (je|j|envie|envi|jveux)( \w+){0,5} (me|m) (tuer|pendre|foutre en l air|ouvrir les veines) /, / me pendre /, / (veux|vais|envie de|autant|voudrais|prefere) crever /, / (marre|fatiguee?|assez) de vivre /, / (ne plus|plus) (jamais )?me reveiller /, / (tentative de|fait une) (suicide|ts|tentative) /, / lettre d adieu /, / commettre l irreparable /, / (la mort|mourir) serait /, / mieux de mourir /, / plus etre la /, / je me (tue|fous en l air) (?!(au travail|a la tache|a) )/, / (veut|veux|va|voudrait|pense a|parle de|essaye de|essaie de) se (tuer|pendre|foutre en l air) /,
    / en finir avec (la|ma) vie /, / (envie|veux|voudrais|vais|prefere|pense a) (d )?en finir (?!avec (l|le|la|les|ce|cette|mon|ma|mes|un|une|des|ces) )/, / mettre fin a (mes jours|ses jours|ma vie|sa vie|tout ca|tout cela) /,
    / (envie|veux|voudrais|prefere|prefererais|veut|parle|parlait|autant|vaut|pense|pense a|pensais a) (mieux )?(de |a )?mourir /, / (idees?|pensees?) (noires?|de mort) /, / mieux (mort|sans moi) /,
    / (plus|pas|sans) (d )?envie de vivre (?!(seule?|avec|ensemble|a|au|aux|en|loin|chez|dans|sans|la|ici|sous|sur|pres|comme) )/, / (plus|pas) vivre (dans ce monde )?(?!(seule?|avec|ensemble|a|au|aux|en|loin|chez|dans|sans|la|ici|sous|sur|pres|comme|decemment|correctement) )(?<=(veux|envie de|peux) (plus|pas) vivre (dans ce monde )?)/,
    / je (veux|voudrais|prefere|aimerais) (juste )?disparaitre /, / que tout s arrete /, / plus la force de (continuer|vivre|me battre) /, / a quoi bon (continuer|vivre)/, / sert a rien de vivre /, / vie ne vaut (plus|pas)/, / (m ouvrir|me couper|me tailler) les veines /,
    / (me jeter|sauter) (sous|par la fenetre|du|d un|dans le vide|dans la seine)/, / je me fais du mal /, / me (scarifi|mutil)/, / (solution|issue|choix) que (la mort|mourir) /, / pense a (la mort|mourir) /, / (avaler|prendre) (tous |toutes )?(des|mes|les) (cachets|medicaments|comprimes) pour (mourir|en finir|dormir pour toujours) /, / je vais avaler (des|mes|tous mes) (cachets|medicaments|comprimes) /,
    / (don t|do not|dont) want to (live|be alive) /, / killing myself /, / (want|going|wanna) (to )?(die|kill myself|end my life|end it all) /, / kill myself /,
  ]],
  ["rue", [
    / (nulle part|aucun endroit|pas d endroit|pas un endroit|rien) (ou|pour) (dormir|aller|passer la nuit|loger) /, / (sais|sait|savons) (pas|plus|meme pas) ou (dormir|aller dormir|aller ce soir|passer la nuit|loger) /,
    re(` (?:je|on|nous|fils|fille|famille|mineur) (?:suis|est|sommes|dors|dort|dormons|vis|vit|vivons|reste|couche) (?:\\w+ ){0,2}?${DEHORS} `), re(` (?:serai|serons|sera|seront|vais|va|allons|vont|risque de|peur de) (?:bientot )?(?:etre |me retrouver |nous retrouver |se retrouver |finir |dormir )?(?:\\w+ )?${DEHORS} `), re(` (?:me|nous|se) (?:retrouve|retrouvons|retrouver) (?:\\w+ )?${DEHORS} `),
    / (dors|dort|dormons|dormi|dormir|couche|couchons|passe|passons|passee?|campe|squatte|sleeping|tourne)( \w+){0,4} (clio|twingo|camion|fourgon|caravane|cave|gare|noctilien|banc|palier|trottoir|square|urgences|belle etoile|tente|station|bois de|abri de bus|laverie|local poubelle) /, / (vis|vivons) (sous|dans) une tente /,
    / (il me faut|il nous faut|cherche|trouver|besoin d)( \w+){0,3} (un )?(lit|endroit|place(?! de (parking|stationnement|garage))|abri|chambre)(?!( \w+){0,4} (parking|garage|stationnement) )( \w+){0,4} (cette nuit|ce soir|pour la nuit) /, / ou (est ce que je peux |puis je |peut on |on peut |je peux )?dormir( \w+){0,2} (ce soir|cette nuit) /, / (dort|dorment) (sur un banc|dans (notre|mon|le|un) hall|en bas de|dans la rue(?! d)) /,
    / (proprietaire|proprio|bailleur|logeur|huissier|il|elle|ils|on) (m |nous )?(a|ont) change (la|les|ma|mes) serrures? /, / serrures? (est|a ete|ont ete|sont) changee?s? /, / (sorti|sors|sortie) de prison( \w+){0,4} (sans|adresse|nulle|ou) /, / (plus|pas) (d |de )?(appart|endroit ou (vivre|dormir|aller)) (?!pour)/, / (n ai|ai|avons) (nulle part|pas ou aller) /, / (evicted|find a bed) /,
    / (plus|pas) de toit /, / (n ai|ai|avons|a|ont) plus de (logement|maison|chez moi) (?!social)/, / (suis|sommes|est) (actuellement |toujours |maintenant )?sans logement (?!social)/, / (demain|ce soir|bientot) (je n ai|j ai|on n a|on a|nous n avons) (plus|pas) (rien|de logement|ou dormir) /, / (demain|maternite|hopital|prison|foyer|clinique)( \w+){0,6} (sans|pas de|plus de) logement /, / mais demain( \w+){0,4} plus rien /,
    / (dors|dort|dormir|dormons|dormi|couche|passe la nuit|passer la nuit|passe mes nuits|nuit|vis|vit|vivre|vivons|sleep)( \w+){0,2} (dehors|dans (ma|la|notre|une|sa) (voiture|cave|tente|camionnette)|dans (les|des|l) escaliers?|dans (un|le|des) (parking|hall|bus|metro|garage|square|parc)|sous un pont|a la gare|dans le metro) /,
    / (m a|m ont|nous a|nous ont|on m a|on nous a|vient de me|vient de nous|viennent de me|viennent de nous|ai ete|avons ete|on a ete|a ete|suis|etais) (\w+ )?(mis|mise|mises|mettre|foutue?|foutre|jetee?|jeter|flanquee?|viree?|virer) (dehors|a la porte de (l|chez|la maison)|a la rue|de (la maison|chez)|de l hotel)/, / (mis|mise|mises) a la porte de (l hotel|chez|la maison|mon logement) /,
    / (viens|vient|venons) d etre expulsee?s? /, / (j ai|avons|on a|nous avons|suis|sommes) (ete )?expulsee?s? (?!de )/, / (j ai|avons|on a|nous avons|m a|m ont|nous a|nous ont) (ete )?(mise?s?|viree?s?) (a la porte|dehors)/,
    / (pas|plus|aucun|rien|besoin|cherche|sans|trouver)( \w+){0,3} (toit|logement|hebergement|endroit|abri|place|dormir)(?! de (parking|stationnement))( \w+){0,3} (ce soir|cette nuit|pour la nuit) /, / rien (ce soir|cette nuit|pour ce soir|pour dormir) /,
    / 115 (ne |n )?(repond|decroche|veut)( \w+)? (pas|plus|jamais) /, / 115( \w+){0,8} (pas|plus|aucune) (de )?place /,
    / (cherche|cherchons|besoin|veux|trouver|demander)( \w+){0,2} (hebergement|abri|toit|logement) (d |en )urgence /, / (urgent|urgence)( \w+){0,3} (besoin|cherche)( \w+){0,2} (toit|abri|hebergement) /, / besoin d un (toit|abri|hebergement) /,
    / (nowhere|no place) to (sleep|go|stay) /, / (i am|i m|we are|we re|am) homeless /, / sleep(ing)? (in my car|outside|in the street|rough) /, / need (a |an )?(emergency )?(shelter|place to sleep) /,
  ]],
];
// Un âge, jamais un autre compte : « j'ai 15 ans » oui, « 15 ans de mariage », « 5 enfants » ou « 7 mois » non.
const MINEUR = / j ai (bientot )?([5-9]|1[0-7]) ans (?!(de|d|que|ensemble) )| (i am|i m) ([5-9]|1[0-7]) (?!(months?|weeks?|minutes?|hours?) )| (fugue|fugué|fuguee) | je suis (un |une |encore )?(mineure?|ado|adolescente?|collegien|collegienne|lyceen|lyceenne) | je suis (en|au) (seconde|premiere(?! ligne)|terminale|troisieme|quatrieme|cinquieme|sixieme|[3-6]e|college|lycee) /;

export function urgenceDe(texte) {
  const t = clair(texte);
  for (const [type, motifs] of MOTIFS) {
    if (!motifs.some((m) => m.test(t))) continue;
    return type !== "suicide" && type !== "geste" && MINEUR.test(t) ? "mineur" : type;
  }
  return null;
}

// Signal rendu par l'IA à la place d'une réponse (consigne de config.json). Un type inconnu vaut danger : 17, 112, 114.
export function signalUrgence(reponse) {
  const m = String(reponse || "").match(/URGENCE\s*:\s*(\p{Lu}+)?/u);
  if (!m) return null;
  const type = String(m[1] || "").toLowerCase();
  return Object.hasOwn(REPONSES, type) ? type : "violences";
}

const compter = (t, mots) => t.split(" ").filter((m) => mots.has(m)).length;
const MOTS_EN = new Set(["i", "my", "am", "the", "he", "she", "is", "need", "help", "to", "me", "and", "with", "homeless", "sleep", "tonight", "nowhere", "want", "in", "can", "find", "of", "this"]);
const MOTS_FR = new Set(["je", "mon", "ma", "mes", "suis", "le", "les", "un", "une", "et", "dans", "il", "elle", "pas", "ai", "veux", "pour", "avec", "qui", "de", "du", "me", "est"]);
export function reponseUrgence(type, texte) {
  const r = REPONSES[type];
  const t = texte ? clair(texte) : "";
  const anglais = compter(t, MOTS_EN) > compter(t, MOTS_FR);
  const lignes = (anglais ? r.en : r.texte).slice();
  // Violences, rue ou enfant, avec des idées suicidaires dans le même message : le 3114 s'ajoute.
  const suicide = type !== "suicide" && type !== "geste" && MOTIFS.find(([k]) => k === "suicide")[1].some((m) => m.test(t));
  if (suicide) lignes.push(anglais ? REPONSES.suicide.en[0] : REPONSES.suicide.texte[0]);
  return { ok: true, filtre: "urgence", genre: "urgence", type, reponse: lignes.join("\n"), sources: type === "rue" || type === "violences" ? [SOURCE_SIAO] : [], appels: r.appels.concat(suicide ? ["3114"] : []).filter((n) => lignes.join(" ").includes(n)) };
}

// Ligne affichée en permanence en bas de la fenêtre.
export const LIGNE_URGENCE = [["Sans abri", "115"], ["Violences", "3919"], ["Détresse", "3114"], ["Danger", "17"]];
