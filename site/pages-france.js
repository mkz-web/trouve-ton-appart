'use strict';
/**
 * pages-france.js : pages des délais du logement social hors Île-de-France.
 * ------------------------------------------------------------------
 * Appelé par build.js, jamais lancé seul. Runtime : Node.js >= 14. Dépendances : aucune.
 *
 * Une page par département de la famille « delais » (site/data/departements.json),
 * et une page nationale. L'Île-de-France n'y est jamais : elle garde
 * l'Observatoire et les chiffres de la DRIHL. Ici, le délai est NOTRE calcul à
 * partir du portail du ministère : chaque page le dit, et les deux méthodes ne
 * se mélangent dans aucun classement.
 *
 * Données : data/open/france/{delais-communes, logement-social-communes,
 * contours-departements}.json et data/departements-fiches.json (guichets locaux,
 * lus un à un sur des pages officielles). Un département ouvert sans fiche
 * arrête le build.
 * ------------------------------------------------------------------
 */

const SEUIL = 50; // même seuil que l'Observatoire : sous 50 logements attribués, un délai médian n'est pas un signal
const LIGNES_VISIBLES = 25;
const CLASSES = [
  { max: 9, fill: '#f7e3cf', label: 'moins de 9 mois' },
  { max: 12, fill: '#eeb088', label: '9 à 11 mois' },
  { max: 17, fill: '#d97b52', label: '12 à 16 mois' },
  { max: Infinity, fill: '#a34424', label: '17 mois et plus' },
];
const CARTE = 'carte-delais-logement-social-france.svg';
const CARTE_SEULE = 'carte-delais-france-seule.svg';
const HUB = '/logement-social/delais/france/';

module.exports = function pagesFrance(x) {
  const { SITE, REF_DEPS, DEPS_IDF, DEP_NOMS, DEP_SLUGS, DEP_PREP, FICHES, delais, parc, contours, observatoire, deps, fmt, esc, compteur, dateFrOf, themeStyle, theme, icone, layout, addPage, pushIndex, datasetLd, rappelBloc, ressourcesDep, liensFiche } = x;
  const M = delais._meta, metro = M.metropole, mil = M.millesime;
  if (!metro || metro.delaiMois == null) throw new Error('délais France : repère national absent, relancer ingest-delais-france.js');
  const depDe = new Map(M.departements.map((d) => [d.code, d]));
  const horsIdf = M.departements.filter((d) => !DEPS_IDF.includes(d.code));
  const exact = (r) => (r.delaiMoisExact != null ? r.delaiMoisExact : r.delaiMois);
  const cle = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();
  const mois = (n) => `${fmt(n)}&nbsp;mois`;
  const majLe = (M.attribution.match(/(\d\d)\/(\d\d)\/(\d{4})/) || []).slice(1);
  if (majLe.length !== 3) throw new Error('délais France : date de mise à jour du portail illisible');
  if (contours.records.length !== 96 || M.departements.length !== 96 || horsIdf.length !== 88) throw new Error(`délais France : ${contours.records.length} contours et ${M.departements.length} départements au lieu de 96`);
  const majFr = dateFrOf(`${majLe[2]}-${majLe[1]}-${majLe[0]}T12:00:00Z`);
  const out = { fichiers: {}, pages: [] };

  /* ---- Recherche dans le tableau : filtre les lignes et donne un verdict quand une seule répond. ----
   * Tout est lu dans la page, rien n'est envoyé. Au-delà de LIGNES_VISIBLES, les lignes suivantes se
   * déplient au clic : elles restent dans le HTML, pour qui n'a pas JavaScript et pour les moteurs. */
  const script = (o) => `<script>
(function(){
var q=document.getElementById('dp-q'),out=document.getElementById('dp-out'),sg=document.getElementById('dp-sugg'),tb=document.getElementById('dp-table');
if(!q||!out||!sg||!tb)return;
var rs=[].slice.call(tb.tBodies[0].rows),R=${JSON.stringify(o.repere)},ABS=${JSON.stringify(o.absent)},max=${LIGNES_VISIBLES},tout=false,tm=null,bt=null;
function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/œ/g,'oe').replace(/[^a-z0-9]+/g,' ').trim()}
/* « St Priest », « Lyon 3e », « Lyon 69003 » : ramenés au nom écrit dans le tableau. */
function saisie(s){var v=norm(s).replace(/\\bst\\b/g,'saint').replace(/\\bste\\b/g,'sainte');
 return v.length>5?v.replace(/ ?\\b\\d{5}\\b/,'').replace(/^(lyon|marseille) \\d{1,2} ?(er|e|eme|ere)?( arrondissement)?$/,'$1').trim():v}
function f(n,d){return Number(n).toLocaleString('fr-FR',{minimumFractionDigits:d||0,maximumFractionDigits:d||0})}
function nom(r){return r.getAttribute('data-l')}
function montrer(l){var i=0;rs=[].slice.call(tb.tBodies[0].rows);rs.forEach(function(r){var ok=!l||l.indexOf(r)>=0;r.hidden=!ok||(!l&&!tout&&!!bt&&i>=max);if(ok)i++});if(bt)bt.parentNode.hidden=!!l||tout}
function verdict(r){
 var m=r.getAttribute('data-m'),p=r.getAttribute('data-p'),a=r.getAttribute('data-a'),h='<strong>'+nom(r)+'</strong>&nbsp;: ';
 if(!m)return '<p>'+h+(a?f(a)+' logement'+(a>1?'s':'')+' attribué'+(a>1?'s':'')+' en ${mil}, sous le seuil de ${SEUIL}. À cet effectif, un délai médian ne dit rien de fiable&nbsp;: nous ne l\\'affichons pas.':'aucune attribution publiée en ${mil}, donc pas de délai.')+'</p>';
 var d=m-R.m,c=d===0?R.eg:f(Math.abs(d))+' mois de '+(d<0?'moins':'plus')+' '+R.q+' ('+f(R.m)+' mois)';
 h='<p>'+h+'la moitié des ménages logés en ${mil} avaient déposé leur demande depuis <strong>'+f(m)+' mois ou moins</strong>, '+(d===0?'':'soit ')+c+'.</p><p><strong>'+f(p,1)+' demandes en cours pour une attribution</strong>, contre '+f(R.p,1)+' '+R.ou+'.</p>';
 if(d<0&&p>R.p)h+='<p class="dl-garde">Délai court mais forte pression&nbsp;: souvent un programme neuf livré dans l\\'année, pas un accès plus facile.</p>';
 return h}
function rendre(h){out.innerHTML=h?'<div class="dl-verdict">'+h+'</div>':''}
function maj(){
 var v=saisie(q.value);sg.innerHTML='';
 if(v.length<2){montrer(null);rendre('');return}
 var l=rs.filter(function(r){return (' '+r.getAttribute('data-n')).indexOf(' '+v)>=0}),e=l.filter(function(r){var n=r.getAttribute('data-n');return n===v||n.replace(/ (\\d\\d|2[ab])$/,'')===v});
 if(!l.length){montrer(null);rendre('<p>'+ABS+'</p>');return}
 montrer(l);
 if(l.length===1||e.length===1)rendre(verdict(e.length===1?e[0]:l[0]));else rendre('');
 if(l.length>1)l.slice(0,6).forEach(function(r){if(e[0]===r)return;var b=document.createElement('button');b.type='button';b.className='pill';b.textContent=nom(r);b.addEventListener('click',function(){q.value=nom(r);maj();q.focus()});sg.appendChild(b)})}
q.addEventListener('input',function(){clearTimeout(tm);tm=setTimeout(maj,150)});
if(rs.length>max+5){var z=document.createElement('p');z.className='dp-suite';bt=document.createElement('button');bt.type='button';bt.className='btn btn-ghost';bt.textContent='Afficher les '+rs.length+' ${o.pluriel}';bt.addEventListener('click',function(){tout=true;montrer(null);rs[max].cells[0].setAttribute('tabindex','-1');rs[max].cells[0].focus()});z.appendChild(bt);tb.parentNode.parentNode.insertBefore(z,tb.parentNode.nextSibling)}
tb.addEventListener('click',function(ev){if(ev.target.closest('.th-sort')&&!tout&&!norm(q.value)){setTimeout(function(){rs=[].slice.call(tb.tBodies[0].rows);montrer(null)},0)}});
montrer(null);
})();
</script>`;
  const champ = ({ label, exemple, aide }) => `<div class="dp-champ" data-clarity-mask="true">
    <label for="dp-q">${label}</label>
    <input id="dp-q" type="text" inputmode="search" autocomplete="off" spellcheck="false" placeholder="${esc(exemple)}" aria-describedby="dp-aide">
    <p id="dp-aide" class="dl-aide">${aide}</p>
    <div id="dp-sugg" class="pills" role="group" aria-label="Noms correspondants"></div>
    <div id="dp-out" aria-live="polite" aria-atomic="true"></div>
  </div>`;
  const cellule = (nom, v, vide) => `<td class="num" data-colonne="${nom}"${vide ? ' data-vide' : ''}>${v}</td>`;
  const attrs = (r, nom, publie) => `data-n="${esc(cle(nom))}" data-l="${esc(nom)}"${publie ? ` data-m="${r.delaiMois}" data-p="${r.pression}"` : ''}${r && r.attributions ? ` data-a="${r.attributions}"` : ''}`;
  const precautions = (ou) => `
    <li>Le <strong>délai médian</strong> partage en deux les ménages logés dans l'année&nbsp;: la moitié a attendu moins, l'autre moitié plus. Il décrit ceux qui ont obtenu un logement, pas ceux qui attendent encore.</li>
    <li><strong>Ce délai est notre calcul</strong>, pas un chiffre du ministère. La source donne le nombre de ménages logés par tranche d'ancienneté (moins d'un an, un à deux ans, etc.)&nbsp;: nous situons celui du milieu dans sa tranche. Comparé à la médiane officielle publiée en Île-de-France, l'écart est de moins d'un mois dans la moitié des communes, et d'environ 4 mois au pire. Cette comparaison ne vaut pas pour les délais de moins d'un an, presque absents en Île-de-France&nbsp;: prenez-les comme un ordre de grandeur.</li>
    <li>Les <strong>demandes pour une attribution</strong> mesurent la pression, <strong>pas une durée</strong>&nbsp;: demandes en cours au 31&nbsp;décembre ${mil}, divisées par les logements attribués dans l'année. Une demande est comptée ${ou}.</li>`;
  const sources = `Délais et demandes&nbsp;: ${esc(M.attribution)}, ${esc(M.license)} · extraction du ${esc(dateFrOf(M.collectedAt))}.`;

  /* ---- Pages par département ---- */
  const parcDe = new Map(parc.records.filter((r) => !r.arrondissement).map((r) => [r.code, r]));
  /* Lyon et Marseille : la source ne donne le loyer que par arrondissement, d'où une fourchette. */
  const loyerDe = (r) => {
    if (r.parc.loyerMedian != null) return `${fmt(r.parc.loyerMedian, 2)}&nbsp;€`;
    const arr = parc.records.filter((y) => y.arrondissement && y.dep === r.dep && y.loyerMedian != null && y.nom.startsWith(`${r.nom} `)).map((y) => y.loyerMedian);
    return arr.length > 1 ? `${fmt(Math.min(...arr), 2)} à ${fmt(Math.max(...arr), 2)}&nbsp;€` : null;
  };
  const titres = (f, d) => [
    `Logement social à ${f.ville} et ${DEP_PREP[d]} : délais par commune`,
    `Logement social à ${f.ville} et ${DEP_PREP[d]} : les délais`,
    `Logement social à ${f.ville} et alentour (${d}) : délais par commune`,
  ].find((t) => t.length <= 65);
  const fiches = deps.map((d) => {
    const f = FICHES[d], dep = depDe.get(d);
    if (!f || !f.ville || !f.villeCode || !(f.logement || []).length) throw new Error(`departements-fiches.json : ${d} ouvert aux délais sans ville ni guichets`);
    const ville = delais.records.find((r) => r.code === f.villeCode);
    if (!ville || ville.dep !== d || ville.attributions < SEUIL) throw new Error(`departements-fiches.json : ${f.ville} (${f.villeCode}) n'a pas de délai publiable`);
    const parCode = new Map(delais.records.filter((r) => r.dep === d).map((r) => [r.code, { ...r }]));
    for (const p of parcDe.values()) if (p.dep === d && p.nbLogementsSociaux != null && !parCode.has(p.code)) parCode.set(p.code, { code: p.code, nom: p.nom, dep: d, attributions: null, delaiMois: null, pression: null });
    const lignes = [...parCode.values()].map((r) => ({ ...r, parc: parcDe.get(r.code) || {}, publie: r.attributions >= SEUIL && r.delaiMois != null }))
      .filter((r) => r.attributions != null || r.parc.nbLogementsSociaux != null);
    const classees = lignes.filter((r) => r.publie).sort((a, b) => exact(a) - exact(b) || b.attributions - a.attributions);
    const autres = lignes.filter((r) => !r.publie).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    if (classees.length < 5) throw new Error(`délais ${d} : ${classees.length} communes classables, page trop mince`);
    return { d, f, dep, ville, classees, autres, url: `/logement-social/delais/${DEP_SLUGS[d]}/`, title: titres(f, d) };
  });

  const face = (n) => (n === metro.delaiMois ? 'comme en France métropolitaine' : `${mois(Math.abs(n - metro.delaiMois))} de ${n < metro.delaiMois ? 'moins' : 'plus'} qu'en France métropolitaine (${mois(metro.delaiMois)})`);
  for (const p of fiches) {
    const { d, f, dep, ville, classees, autres, url } = p;
    if (!p.title) throw new Error(`délais ${d} : aucun titre sous 65 signes`);
    const rapide = classees[0], lente = classees[classees.length - 1];
    const exAequo = (r) => { const l = classees.filter((y) => y.delaiMois === r.delaiMois).map((y) => esc(y.nom)); return l.length > 1 ? `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}` : l[0]; };
    const h1 = `Logement social à ${f.ville} et ${DEP_PREP[d]}&nbsp;: combien de temps d'attente&nbsp;?`;
    const ligne = (r) => `<tr id="c-${r.code}" ${attrs(r, r.nom, r.publie)}>
      <td>${esc(r.nom)}</td>
      ${cellule('Délai médian', r.publie ? mois(r.delaiMois) : 'n.d.', !r.publie)}
      ${cellule('Demandes / attribution', r.publie ? fmt(r.pression, 1) : 'n.d.', !r.publie)}
      ${cellule(`Attribués en ${mil}`, fmt(r.attributions), r.attributions == null)}
      ${cellule('Parc social', fmt(r.parc.nbLogementsSociaux), r.parc.nbLogementsSociaux == null)}
      ${cellule('Loyer médian au m²', loyerDe(r) || 'n.d.', !loyerDe(r))}
      ${cellule('Taux SRU', r.parc.tauxSRU == null ? 'n.d.' : `${fmt(r.parc.tauxSRU, 1)}&nbsp;%`, r.parc.tauxSRU == null)}
    </tr>`;
    const autresDeps = fiches.filter((y) => y !== p).map((y) => `<a class="pill" href="${y.url}">${esc(DEP_NOMS[y.d])} (${y.d})</a>`).join(' ');
    const content = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/logement-social/">Logement social</a> › <a href="${HUB}">Délais par département</a> › ${esc(DEP_NOMS[d])}</nav>
<header class="page-head page-head-compact" style="${themeStyle(theme)}">
  <span class="page-head-icon">${icone}</span>
  <div>
    <p class="kicker">Données publiques ${mil}</p>
    <h1${h1.replace(/&nbsp;/g, " ").length > 60 ? ' class="titre-long"' : ''}>${h1}</h1>
  </div>
</header>
<section id="votre-commune">
  <h2>Et dans votre commune&nbsp;?</h2>
  ${champ({ label: 'Tapez le nom de votre commune', exemple: `${f.ville}, ${f.exemples.join(', ')}…`, aide: "Délai médian et pression de la demande. Votre saisie n'est ni stockée ni envoyée." })}
  <p class="lead">À ${esc(f.ville)}, la moitié des ménages logés en ${mil} avaient déposé leur demande depuis <strong>${mois(ville.delaiMois)} ou moins</strong>. ${esc(f.perimetre || `Dans l'ensemble du département`)}, c'est <strong>${mois(dep.delaiMois)}</strong>, ${face(dep.delaiMois)}.</p>
</section>
<section class="stats-bloc">
  <div class="stats">
    <div class="stat"><strong class="stat-n">${fmt(dep.pression, 1)}</strong><span class="stat-u">demandes</span><span class="stat-l">en cours pour une attribution ${esc(DEP_PREP[d])}, contre ${fmt(metro.pression, 1)} en France métropolitaine</span></div>
    <div class="stat"><strong class="stat-n">${compteur(dep.attributions)}</strong><span class="stat-u">logements attribués</span><span class="stat-l">en ${mil}, pour ${fmt(dep.demandes)} demandes en cours à la fin de l'année</span></div>
    <div class="stat"><strong class="stat-n">${fmt(dep.partAnc5ans, 1)}<span class="stat-sep">%</span></strong><span class="stat-u">des demandes</span><span class="stat-l">ont été déposées il y a 5 ans ou plus</span></div>
  </div>
</section>
<section>
  <h2>Où l'attente est la plus courte, commune par commune</h2>
  <p>Le délai le plus court est de ${mois(rapide.delaiMois)} (${exAequo(rapide)}), le plus long de ${mois(lente.delaiMois)} (${exAequo(lente)}). Seules les communes qui ont attribué au moins ${SEUIL} logements en ${mil} ont un délai&nbsp;; les autres suivent, par ordre alphabétique. Un délai court ne suffit pas à choisir une commune&nbsp;: regardez aussi le nombre de demandes pour une attribution.</p>
  <div class="table-wrap"><table class="data" id="dp-table" data-delais>
    <caption class="visually-hidden">Délai d'attente et parc social par commune ${esc(DEP_PREP[d])} (${mil})</caption>
    <thead><tr><th scope="col">Commune</th><th scope="col" class="num">Délai médian</th><th scope="col" class="num">Demandes&nbsp;/ attribution</th><th scope="col" class="num">Attribués en ${mil}</th><th scope="col" class="num">Parc social</th><th scope="col" class="num">Loyer médian au m²</th><th scope="col" class="num">Taux SRU</th></tr></thead>
    <tbody>${classees.map(ligne).join('')}${autres.map(ligne).join('')}</tbody>
  </table></div>
</section>
${rappelBloc(`<p>Avant de déposer un dossier, <a href="/guides/plafond-ressources-logement-social/#simulateur">vérifiez vos plafonds de ressources</a>&nbsp;: le simulateur connaît toutes les communes ${esc(f.du)}.</p>`)}
<section>
  <h2>Faire sa demande ${esc(DEP_PREP[d])}</h2>
  ${liensFiche(f.logement)}
  <p>Hors d'Île-de-France, un dossier vaut pour un seul département&nbsp;: pour viser aussi un département voisin, il en faut un second. Le déroulé complet, pièces comprises, est dans <a href="/guides/demande-logement-social/">le guide de la demande</a>, et <a href="/guides/recours-dalo/">le guide du recours DALO</a> (droit au logement opposable) explique quoi faire si rien n'arrive. <strong>Ce recours est possible sans attendre</strong> si vous êtes sans logement, hébergé, menacé d'expulsion sans relogement, ou dans un logement dangereux.</p>
</section>
<section class="notice">
  <h2>Comment lire ces chiffres</h2>
  <ul>${precautions('dans la commune demandée en premier choix')}
    <li><strong>Parc social et loyer</strong>&nbsp;: logements des bailleurs sociaux au 1ᵉʳ&nbsp;janvier 2024 (répertoire RPLS), loyer hors charges${loyerDe({ ...ville, parc: parcDe.get(ville.code) || {} }) && (parcDe.get(ville.code) || {}).loyerMedian == null ? ` ; à ${esc(f.ville)}, de l'arrondissement le moins cher au plus cher` : ''}. <strong>Taux SRU</strong>&nbsp;: part de logements sociaux au sens de la loi, à la même date. Les deux n'ont pas le même périmètre&nbsp;: ne les additionnez pas.</li>
    <li>«&nbsp;n.d.&nbsp;»&nbsp;: effectif trop faible pour un délai fiable, ou donnée absente de la source.</li>
  </ul>
  <p class="maj">${sources}</p>
  <p class="maj">Parc, loyers et taux SRU&nbsp;: ${esc(parc._meta.attribution.replace(/^Sources? : /, ''))}.</p>
</section>
<section class="notice">
  <h2>Citer ces chiffres</h2>
  <p>«&nbsp;Selon ${esc(SITE.name)}, d'après les données ${mil} du ministère chargé du Logement, le délai médian d'attribution d'un logement social est de ${mois(dep.delaiMois)} ${esc(DEP_PREP[d])} et de ${mois(ville.delaiMois)} à ${esc(f.ville)}.&nbsp;»</p>
  <p>Réutilisation libre, avec un lien vers cette page. Journalistes&nbsp;: d'autres chiffres sur demande via <a href="/presse/">l'espace presse</a>.</p>
</section>
${ressourcesDep(d, 'logement-social/delais')}
<p class="pills"><strong>Autres départements&nbsp;:</strong> ${autresDeps} <a class="pill" href="${HUB}">Toute la métropole</a></p>
${script({ repere: { m: dep.delaiMois, p: dep.pression, eg: 'comme dans le département', q: 'que dans le département', ou: 'dans le département' }, absent: `Aucune commune à ce nom dans ce tableau. Soit elle est trop petite pour figurer dans les données, soit elle est dans un autre département&nbsp;: <a href='${HUB}'>voir la France entière</a>.`, pluriel: 'communes' })}`;
    for (const r of classees.concat(autres)) {
      pushIndex(`${r.nom} (${d})`, `${url}#c-${r.code}`, `Logement social : ${[r.publie ? `délai médian ${fmt(r.delaiMois)} mois` : null, r.publie ? `${fmt(r.pression, 1)} demandes pour une attribution` : null, r.parc.nbLogementsSociaux != null ? `${fmt(r.parc.nbLogementsSociaux)} logements` : null].filter(Boolean).join(', ')}.`, 'Commune');
    }
    pushIndex(`Délais du logement social ${DEP_PREP[d]}`, url, `Délai médian ${fmt(dep.delaiMois)} mois, commune par commune.`, 'Chiffres');
    const meta = `À ${f.ville}, ${fmt(ville.delaiMois)} mois de délai médian pour un logement social. Attente, demandes et loyers dans ${classees.length} communes ${f.du}, et où faire sa demande.`;
    if (meta.length > 160) throw new Error(`délais ${d} : description de ${meta.length} signes`);
    addPage(url, layout({
      title: p.title, metaDescription: meta, urlPath: url, content,
      breadcrumbs: [{ name: 'Logement social & situations spécifiques', url: '/logement-social/' }, { name: 'Délais par département', url: HUB }, { name: DEP_NOMS[d], url }],
      jsonLd: [datasetLd(M, { name: `Délais d'attribution du logement social ${DEP_PREP[d]}, par commune (${mil})`, description: `Délai médian d'attribution, demandes en cours pour une attribution et parc social pour ${classees.length} communes ${f.du}, calculés à partir du portail national de la demande de logement social.`, urlPath: url, zone: `${DEP_NOMS[d]}, France` })],
    }), '0.7');
    out.pages.push({ d, url, titre: `Délais du logement social ${DEP_PREP[d]}`, ville: f.ville, delaiVille: ville.delaiMois, delai: dep.delaiMois, pression: dep.pression, communes: classees.length });
  }

  /* ---- Carte : une classe de couleur par département ----
   * L'Île-de-France est coloriée d'après la DRIHL : ses huit valeurs tombent dans la même classe avec les
   * deux méthodes, donc la couleur ne dépend pas du calcul. */
  const vIdf = new Map((observatoire._meta.departements || []).map((y) => [y.code, y.delaiMois]));
  const classeDe = (v) => CLASSES.findIndex((c) => v < c.max);
  const valeur = (c) => (DEPS_IDF.includes(c) ? vIdf.get(c) : depDe.get(c).delaiMois);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of contours.records) for (const a of c.rings) for (const [lo, la] of a) { minX = Math.min(minX, lo); maxX = Math.max(maxX, lo); minY = Math.min(minY, la); maxY = Math.max(maxY, la); }
  const L = 1000, k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180), s = L / ((maxX - minX) * k), H = Math.round((maxY - minY) * s);
  const pt = ([lo, la]) => `${((lo - minX) * k * s).toFixed(0)} ${((maxY - la) * s).toFixed(0)}`;
  const chemins = contours.records.map((c) => {
    const v = valeur(c.code);
    if (v == null) throw new Error(`carte France : pas de délai pour ${c.code}`);
    return `<path data-c="${c.code}" d="${c.rings.map((a) => 'M' + a.map(pt).join('L') + 'Z').join('')}" fill="${CLASSES[classeDe(v)].fill}"/>`;
  }).join('');
  const carte = `<g stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round">${chemins}</g>`;
  const police = 'font-family="system-ui,Segoe UI,Arial,sans-serif"';
  out.fichiers[CARTE_SEULE] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 -16 ${L + 48} ${H + 32}">${carte}</svg>\n`;
  out.fichiers[CARTE] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 0 ${L + 48} ${H + 250}" ${police} role="img" aria-labelledby="cf-t">
<title id="cf-t">Délai médian d'attribution d'un logement social par département, France métropolitaine, ${mil}</title>
<rect x="-24" width="${L + 48}" height="${H + 250}" fill="#ffffff"/>
<text x="20" y="42" font-size="30" font-weight="700" fill="#1f4e79">Logement social : combien de temps d'attente ?</text>
<text x="20" y="74" font-size="19" fill="#38424b">Délai médian d'attribution par département, ${mil} · métropole : ${fmt(metro.delaiMois)} mois</text>
<g transform="translate(0,96)">${carte}</g>
${CLASSES.map((c, i) => `<g transform="translate(${20 + i * 240},${H + 128})"><rect width="30" height="22" rx="4" fill="${c.fill}"/><text x="40" y="17" font-size="19" fill="#26313b">${c.label}</text></g>`).join('')}
<text x="20" y="${H + 186}" font-size="15" fill="#5b6770">Calcul ${esc(SITE.name)} d'après le portail national de la demande (ministère chargé du Logement, ${majFr}). Île-de-France : DRIHL.</text>
<text x="20" y="${H + 210}" font-size="15" fill="#5b6770">${esc(contours._meta.attribution)}</text>
<text x="20" y="${H + 234}" font-size="15" fill="#5b6770">${esc(SITE.baseUrl.replace('https://', ''))}${HUB}</text>
</svg>
`;

  /* ---- Page nationale ---- */
  const tries = horsIdf.slice().sort((a, b) => exact(a) - exact(b));
  const depMin = tries[0], depMax = tries[tries.length - 1];
  const sousUnAn = tries.filter((y) => y.delaiMois < 12).length;
  const memeMin = tries.filter((y) => y.delaiMois === depMin.delaiMois).length;
  const reg = observatoire._meta.region;
  const lien = (y) => { const p = fiches.find((z) => z.d === y.code); return p ? `<a href="${p.url}">${esc(y.nom)}&nbsp;(${y.code})</a>` : `${esc(y.nom)}&nbsp;(${y.code})`; };
  const cartes = fiches.map((p) => `
  <a class="card card-parcours" href="${p.url}" style="${themeStyle(theme)}">
    <h3>${esc(p.f.ville)} et ${esc(p.f.avec)}</h3>
    <p>${mois(p.ville.delaiMois)} à ${esc(p.f.ville)}, ${p.ville.delaiMois === p.dep.delaiMois ? 'comme' : mois(p.dep.delaiMois)} ${esc(p.f.ensemble || 'dans le département')}. ${p.classees.length} communes classées.</p>
    <span class="card-cta"><span class="cta-label">Voir les communes</span> <span class="cta-arrow" aria-hidden="true">→</span></span>
  </a>`).join('');
  const contenu = `
<nav class="breadcrumb"><a href="/">Accueil</a> › <a href="/logement-social/">Logement social</a> › Délais par département</nav>
<header class="page-head page-head-compact" style="${themeStyle(theme)}">
  <span class="page-head-icon">${icone}</span>
  <div>
    <p class="kicker">Données publiques ${mil}</p>
    <h1>Délai d'attente pour un logement social&nbsp;: département par département</h1>
  </div>
</header>
<section id="votre-departement">
  <h2>Combien de temps dans votre département&nbsp;?</h2>
  ${champ({ label: 'Tapez le nom ou le numéro du département', exemple: 'Rhône, 31, Finistère…', aide: "Hors Île-de-France. Votre saisie n'est ni stockée ni envoyée." })}
  <p class="lead">En France métropolitaine, la moitié des ménages logés en ${mil} avaient déposé leur demande depuis <strong>${mois(metro.delaiMois)} ou moins</strong>, et l'on compte <strong>${fmt(metro.pression, 1)} demandes en cours pour une attribution</strong>. L'attente change surtout avec le lieu&nbsp;: hors Île-de-France, elle va de ${mois(depMin.delaiMois)} dans ${memeMin > 1 ? `${memeMin} départements` : `le département le plus rapide`} à ${mois(depMax.delaiMois)} ${esc(DEP_PREP[depMax.code])}.</p>
</section>
<section>
  <h2>La carte des délais</h2>
  <figure class="carte-delais carte-france" id="carte-france">
    <img src="/${CARTE_SEULE}" alt="Carte des départements de métropole selon le délai médian d'attribution d'un logement social en ${mil}. Les plus courts : ${tries.slice(0, 5).map((y) => esc(y.nom)).join(', ')}. Les plus longs : l'Île-de-France, puis ${tries.slice(-5).reverse().map((y) => esc(y.nom)).join(', ')}. Les chiffres sont dans le tableau de cette page." width="${L + 48}" height="${H + 32}">
    <ul class="carte-legende">${CLASSES.map((c) => `<li><span style="background:${c.fill}" aria-hidden="true"></span>${c.label}</li>`).join('')}</ul>
    <figcaption>Délai médian d'attribution par département, ${mil}. L'Île-de-France est coloriée d'après les chiffres de la DRIHL, le service de l'État chargé du logement dans la région, les autres départements d'après notre calcul. Carte <a href="/${CARTE}" download>téléchargeable en SVG</a> et réutilisable avec la mention «&nbsp;${esc(SITE.name)}&nbsp;». ${esc(contours._meta.attribution)}.</figcaption>
  </figure>
</section>
<section>
  <h2>Le détail par commune dans ${fiches.length} départements</h2>
  <div class="grid">${cartes}</div>
  <p>En Île-de-France, le délai médian est de <strong>${mois(reg.delaiMois)}</strong>, d'après la DRIHL&nbsp;: <a href="/logement-social/delais/">l'Observatoire des délais</a> donne le chiffre de chaque commune.</p>
</section>
<section>
  <h2>Les ${tries.length} départements hors Île-de-France, du plus court au plus long</h2>
  <p>Dans ${sousUnAn} départements sur ${tries.length}, la moitié des ménages logés ont attendu moins d'un an. L'Île-de-France n'est pas dans ce tableau, parce que son chiffre officiel est calculé autrement.</p>
  <div class="table-wrap"><table class="data" id="dp-table" data-delais>
    <caption class="visually-hidden">Délai d'attente du logement social par département hors Île-de-France (${mil})</caption>
    <thead><tr><th scope="col">Département</th><th scope="col" class="num">Délai médian</th><th scope="col" class="num">Demandes&nbsp;/ attribution</th><th scope="col" class="num">Attribués en ${mil}</th><th scope="col" class="num">Demandes en cours</th><th scope="col" class="num">Déposées il y a 5&nbsp;ans ou plus</th></tr></thead>
    <tbody>${tries.map((y) => `<tr id="d-${y.code}" ${attrs(y, y.nom, true).replace(/data-n="([^"]*)"/, (_, n) => `data-n="${n} ${y.code.toLowerCase()}"`)}>
      <td>${lien(y)}</td>
      ${cellule('Délai médian', mois(y.delaiMois))}
      ${cellule('Demandes / attribution', fmt(y.pression, 1))}
      ${cellule(`Attribués en ${mil}`, fmt(y.attributions))}
      ${cellule('Demandes en cours', fmt(y.demandes))}
      ${cellule('Demandes de 5 ans ou plus', `${fmt(y.partAnc5ans, 1)}&nbsp;%`)}
    </tr>`).join('')}</tbody>
  </table></div>
</section>
${rappelBloc(`<p>Le délai ne compte que si vous avez droit au logement social&nbsp;: <a href="/guides/plafond-ressources-logement-social/#simulateur">comparez votre revenu aux plafonds de votre commune</a>, partout en métropole.</p>`)}
<section class="notice">
  <h2>Comment lire ces chiffres</h2>
  <ul>${precautions('dans le département de la commune demandée en premier choix')}
    <li>Un département mélange des villes très demandées et des communes où des logements restent libres. Un délai court dans le tableau ne vaut pas pour chaque commune.</li>
  </ul>
  <p class="maj">${sources}</p>
</section>
<section>
  <h2>Réduire l'attente</h2>
  <p>Votre délai dépend d'abord de votre situation et des communes que vous demandez. Le premier geste utile est de déposer le dossier tôt, puis de le renouveler chaque année sans faute.</p>
  <p class="pills"><a class="pill" href="/guides/demande-logement-social/">Déposer et renouveler sa demande</a> <a class="pill" href="/guides/recours-dalo/">Le recours DALO</a> <a class="pill" href="/diagnostic/">Faire le diagnostic</a> <a class="pill" href="/foyers-jeunes-travailleurs/france/">Les foyers de jeunes travailleurs</a></p>
</section>
${script({ repere: { m: metro.delaiMois, p: metro.pression, eg: 'comme en France métropolitaine', q: "qu'en France métropolitaine", ou: 'en France métropolitaine' }, absent: "Tapez le nom ou le numéro d'un département, pas celui d'une ville. En Île-de-France, ouvrez <a href='/logement-social/delais/'>l'Observatoire des délais</a>.", pluriel: 'départements' })}`;
  const metaHub = `Délai médian, demandes et attributions de logements sociaux dans ${tries.length} départements, avec la carte : de ${fmt(depMin.delaiMois)} à ${fmt(depMax.delaiMois)} mois d'attente hors Île-de-France.`;
  if (metaHub.length > 160) throw new Error(`délais France : description de ${metaHub.length} signes`);
  pushIndex("Délai d'attente pour un logement social, département par département", HUB, `Délai médian et demandes pour une attribution dans ${tries.length} départements.`, 'Chiffres');
  addPage(HUB, layout({
    title: "Délai d'attente logement social : le tableau par département", metaDescription: metaHub, urlPath: HUB, content: contenu,
    breadcrumbs: [{ name: 'Logement social & situations spécifiques', url: '/logement-social/' }, { name: 'Délais par département', url: HUB }],
    jsonLd: [datasetLd(M, { name: `Délais d'attribution du logement social par département, France métropolitaine hors Île-de-France (${mil})`, description: `Délai médian d'attribution, demandes en cours et attributions de logements sociaux pour ${tries.length} départements, calculés à partir du portail national de la demande de logement social.`, urlPath: HUB, zone: 'France métropolitaine' })],
  }), '0.8');

  /* ---- Fichier de données : fenêtre d'aide, outils pour agents, réutilisation ---- */
  out.donnees = {
    mil, seuil: SEUIL, maj: majFr, metro: { m: metro.delaiMois, t: metro.pression },
    note: "Délai médian calculé par le site à partir du portail national de la demande (ministère chargé du Logement). L'Île-de-France a ses chiffres officiels dans delais-communes.json.",
    deps: Object.fromEntries(horsIdf.map((y) => { const p = fiches.find((z) => z.d === y.code); return [y.code, { n: y.nom, dans: DEP_PREP[y.code], m: y.delaiMois, t: y.pression, a: y.attributions, ...(p ? { u: p.url } : {}) }]; })),
    communes: Object.fromEntries(fiches.map((p) => [p.d, Object.fromEntries(p.classees.concat(p.autres).map((r) => [cle(r.nom), r.publie ? [r.delaiMois, r.pression, r.attributions] : [null, null, r.attributions || 0]]))])),
  };
  out.metro = metro; out.tries = tries; out.fiches = fiches; out.hub = HUB;
  return out;
};
