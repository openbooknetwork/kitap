// The story page. The build writes this file after common.js and parts.mjs into dist/kitap.js. The page defines
// ROUTE, the language and page its URL names, and KITAP_BUILD, the folder of the story's bundle files. That folder's
// core.js defines BUNDLE, the story with no page's text, and this script loads the rest in parts: the language's
// file, and the pages in chunks. The engine's script sets window.KITAP_ENGINE, which the shell mounts into the
// viewport with a host object once the page is drawn.

// ---------- state ----------
const B = BUNDLE;
const ICONS = B.icons;
const PAGES = B.pages;
const ENGINE = B.engine;
// A story opens on its first page: no page stands before it, so no reader has a Start to press. cur -1, the
// overview, is a state no address leads to; the engine's side of it stays, for an engine that asks.
let cur = 0;
// its title and span are texts, which come with the language's file, so they are read when asked for
const OVERVIEW = { id: null, overview: true, get date() { return B.span; }, get title() { return B.title; }, html: {}, sources: {}, credits: {}, card: null, [ENGINE]: B[ENGINE]?.overview ?? null };
// The glossary stands after the last page, at the index GLOSSARY, for a story whose pages bind a word. It is no
// page: on it, here() is the page the reader came from, which the engine shows still and whose fields have merged.
const G = GLOSSARY, HAS_G = !!B.glossary;
const isG = () => cur === G;
let lastPage = 0;
// the language the engine last drew in
let engineLang = null;
const here = () => cur < 0 ? OVERVIEW : PAGES[isG() ? lastPage : cur];
// the entry the glossary shows, named after the # of its address, and the entry open beside a page
const termFromHash = () => { try { const m = /^#term-(.+)$/.exec(decodeURIComponent(location.hash)); return m ? m[1] : null; } catch { return null; } };
let term = termFromHash(), openTerm = null;
let lang = preferredLang(B.languages, B.defaultLanguage);
let palette = pref('palette', B.themes.map(t => t.id), B.defaultTheme);
document.documentElement.dataset.palette = palette;
let mode = pref('mode', MODES, 'auto');
setModeAttr(mode);
let layout = pref('layout', LAYOUTS, 'center');
document.documentElement.dataset.layout = layout;
const T = () => B.ui[lang];
const L = field => pick(field, lang, B.defaultLanguage);

// ---------- routing: <lang>/<page>/ and the overview <lang>/ under the story folder ----------
const pageIndex = id => PAGES.findIndex(p => p.id === id);
const pageLink = i => i < 0 ? folder(lang) : i === G ? folder(lang, 'glossary') : folder(lang, PAGES[i].id);
// the route names the language and page asked for last, which are on the screen once their parts have merged
const writeRoute = push => setRoute(S.want.cur < 0 ? [S.want.lang] : S.want.cur === G ? [S.want.lang, 'glossary'] : [S.want.lang, PAGES[S.want.cur].id], push, S.want.cur === G && term ? `#term-${term}` : '');
// the page the URL names, else the first: the bare story folder has no ROUTE and opens it in the reader's language
if (ROUTE) { lang = ROUTE.lang; if (ROUTE.glossary && HAS_G) cur = G; else if (ROUTE.page) cur = Math.max(0, pageIndex(ROUTE.page)); }
if (!isG()) lastPage = cur;

// ---------- the bundle's parts ----------
// The core is BUNDLE. Every other part is a script in the build's folder that hands its data to KITAP_PART, which
// merges it into the bundle. S holds what is shown, what the reader asked for last, and which parts have merged:
// lang and cur are the shown state, and they change when a page is drawn.
const S = partState({ lang, cur, size: KITAP_BUILD.chunk, count: PAGES.length });
// what does not belong before the load event: the files fetched ahead, the engine's late scripts, the next story
const afterLoad = f => document.readyState === 'complete' ? setTimeout(f) : addEventListener('load', () => setTimeout(f), { once: true });
const partWaits = [];
function loadPart(name){
  const s = document.createElement('script'); s.src = `${KITAP_BUILD.id}/${name}.js`;
  s.onerror = () => { s.remove(); partLost(name); };
  document.head.appendChild(s);
}
// does what a step of the state asks for
function act(r){
  for (const n of r.load) loadPart(n);
  // a file fetched ahead is asked for once the page has loaded, unless a page needed it sooner
  if (r.ahead.length) afterLoad(() => act(partStep(S, { type: 'load', names: r.ahead })));
  if (r.draw) draw(r.draw);
  document.body.classList.toggle('waiting', booted && r.waiting);
}
window.KITAP_PART = (name, data) => {
  mergePart(B, data);
  const r = partStep(S, { type: 'part', name });
  if (!booted && S.have.has(langPart(lang))) boot();
  act(r);
  for (let i = partWaits.length - 1; i >= 0; i--) if (partWaits[i][0] === name) partWaits.splice(i, 1)[0][1]();
};
// A part that did not load. A release takes the last one's files away, so a page opened before it may ask for a file
// that is gone: the page reloads once at the address asked for, and a flag keeps it from reloading again. A file
// fetched ahead is let go, and asked for again when a page needs it.
function partLost(name){
  const awaited = partWaits.some(w => w[0] === name), r = partStep(S, { type: 'fail', name });
  if (!r.lost && !awaited) return;
  const key = `kitap-reload:${B.id}:${KITAP_BUILD.id}`;
  let again = false;
  try { again = navigator.onLine !== false && !sessionStorage.getItem(key); if (again) sessionStorage.setItem(key, '1'); } catch {}
  if (again) { location.reload(); return; }
  // the page on the screen stays, with its own address
  if (r.lost && booted) { writeRoute(false); markCurrent(); $('lang').value = lang; }
  act(r);
}
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
// a family's colour token, as the build wrote it for every family the engine's bundle names
const colorVar = family => family ? `--z-${family}` : '--accent';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const canHover = matchMedia('(hover: hover)');
const phone = matchMedia('(max-width:900px)');

// ---------- images ----------
function openImage(id){
  const im = B.images[id];
  $('lb-img').src = im.src; $('lb-img').alt = L(im.caption);
  // an image of a page whose texts have not merged yet takes the caption the page's own HTML shows under it
  const shown = [...story.querySelectorAll('[data-img]')].find(e => e.dataset.img === id)?.closest('figure')?.querySelector('figcaption');
  $('lb-cap').innerHTML = im.caption || !shown ? `${esc(L(im.caption))}<small dir="auto">${esc(L(im.credit))}</small>` : shown.innerHTML;
  if (!im.caption && shown) $('lb-img').alt = shown.firstChild?.textContent ?? '';
  $('lightbox').hidden = false; $('lb-close').focus();
}
function closeImage(){ $('lightbox').hidden = true; }

// ---------- panes ----------
const navEl = $('nav'), story = $('story'), legend = $('legend');
// phones show either the viewport or the text; every step lands on the viewport, with a dot on Text until it is read
// the text opens at the top the first time it is shown for a page; going back and forth on the same page keeps the place
let textPage = -1;
// the peek card shows until the reader opens the text or closes the card, and again on the next page
let peekOn = true;
function hidePeek(){ peekOn = false; $('peek').hidden = true; }
// the engine's box at the top of the text, under the page's title, for its content that belongs with the text, such
// as a battle's card; phones show it
const extra = document.createElement('div'); extra.className = 'extra';
// the engine's call to show something in the text: the text tab, scrolled to it after setTab's own scroll to the top
function showText(target){
  setTab('text');
  requestAnimationFrame(() => story.scrollTo({ top: story.scrollTop + target.getBoundingClientRect().top - story.getBoundingClientRect().top, behavior: reduced ? 'auto' : 'smooth' }));
}
function setTab(tab){
  document.body.dataset.tab = tab;
  $('tab-map').setAttribute('aria-selected', tab === 'map'); $('tab-text').setAttribute('aria-selected', tab === 'text');
  if (tab === 'text') hidePeek();
  if (tab === 'text' && textPage !== cur) { textPage = cur; story.scrollTop = 0; requestAnimationFrame(() => { story.scrollTop = 0; }); }
}
function renderChrome(){
  renderTabs();
  document.documentElement.lang = lang; document.documentElement.dir = T().dir === 'rtl' ? 'rtl' : 'ltr';
  $('title').textContent = L(B.title);
  $('back-label').textContent = L(B.site.title);
  $('back').href = siteLink(lang);
  $('hint').textContent = T().hint;
  // phones keep the source link in the settings panel instead of the header
  if (B.site.source) for (const a of [$('src'), $('src-menu')]) { a.href = B.site.source; a.innerHTML = `${ICONS['external-link']} ${esc(T().story_source)}`; a.hidden = false; }
  // the network line names the network as a link on wide screens, and is a line of the settings menu on phones
  const [before, after] = T().network.split('{network}');
  $('network').innerHTML = `${esc(before)}<a href="https://openbooknetwork.org/" target="_blank" rel="noopener">Open Book Network</a>${esc(after ?? '')}`;
  $('network-menu').textContent = T().network.replace('{network}', 'Open Book Network');
  $('made').innerHTML = credit(T()); $('made').hidden = !B.site.credit;
  $('mapdata').innerHTML = `${ICONS.info}<span>${esc(T().map_data)}</span>`; $('mapdata').setAttribute('aria-label', T().map_data);
  $('mapdata').hidden = !B.credits.length;
  $('othersrc').innerHTML = `${ICONS['external-link']}<span>${esc(T().other_sources)}</span>`; $('othersrc').setAttribute('aria-label', T().other_sources);
  $('ask').innerHTML = `${ICONS['message-circle']}<span>${esc(T().ask)}</span>`; $('ask').setAttribute('aria-label', T().ask); $('ask').hidden = !B.site.ask.length;
  $('credits').innerHTML = `${B.site.credit ? `<p class="made">${credit(T())}</p>` : ''}<h4>${esc(T().map_data)}</h4><ul>${B.credits.map(c => `<li dir="auto">${esc(L(c))}</li>`).join('')}</ul>`;
  $('prev').innerHTML = `${ICONS['chevron-left']} ${esc(T().prev)}`;
  $('next').innerHTML = `${esc(T().next)} ${ICONS['chevron-right']}`;
  $('lb-close').textContent = T().close;
  navEl.setAttribute('aria-label', T().chronology);
  fillSelect($('lang'), B.languages.map(l => ({ value: l, text: B.ui[l].name ?? l })), lang, T().language);
  $('lang-icon').innerHTML = ICONS.languages; $('lang-code').textContent = lang.toUpperCase(); $('langpick').title = T().language; $('langpick').hidden = B.languages.length < 2;
  fillSelect($('theme'), B.themes.map(t => ({ value: t.id, text: L(t.name) })), palette, T().theme);
  fillSelect($('mode'), modeItems(T()), mode, T().mode);
  $('settings-btn').innerHTML = `${ICONS.settings}<span>${esc(T().settings)}</span>`; $('settings-btn').setAttribute('aria-label', T().settings);
  $('settings').setAttribute('aria-label', T().settings);
  $('layout-label').textContent = T().layout; $('theme-label').textContent = T().theme; $('mode-label').textContent = T().mode;
  $('layouts').setAttribute('aria-label', T().layout);
  $('layouts').innerHTML = layoutButtons(T(), layout);
  $('legend-btn').textContent = T().legend;
}
function setLayout(l){
  closeEntry(false);
  layout = l; saveLayout(l);
  // the viewport has changed size, so the engine frames the page again
  V.resize?.();
}
const closedGroups = new Set(); // groups the reader folded; navigating to a page opens the groups above it
const holds = (node, index) => node.type === 'page' ? node.index === index : node.children.some(c => holds(c, index));
const groupKeys = (nodes, key = '') => nodes.flatMap(n => n.type === 'group' ? [key + '/' + n.id, ...groupKeys(n.children, key + '/' + n.id)] : []);
const ALL_GROUPS = groupKeys(B.tree);
const allGroupsOpen = () => ALL_GROUPS.every(k => !closedGroups.has(k));
function renderNav(reveal = true){
  navEl.innerHTML = '';
  const head = document.createElement('div'); head.className = 'sheet-head';
  head.innerHTML = `<h2>${esc(T().contents)}</h2><button type="button" class="sheet-close">${esc(T().close)}</button>`;
  head.querySelector('button').onclick = closeSheet;
  navEl.appendChild(head);
  if (ALL_GROUPS.length) {
    const t = document.createElement('button'); t.type = 'button'; t.className = 'toggle-all';
    t.textContent = toggleLabel(T(), allGroupsOpen());
    t.onclick = () => { allGroupsOpen() ? ALL_GROUPS.forEach(k => closedGroups.add(k)) : closedGroups.clear(); renderNav(false); };
    navEl.appendChild(t);
  }
  const build = (nodes, depth, key) => {
    const frag = document.createDocumentFragment();
    for (const n of nodes) {
      if (n.type === 'page') {
        const p = PAGES[n.index]; const a = document.createElement('a');
        a.className = 'pg'; a.href = pageLink(n.index); a.dataset.page = n.index;
        a.style.setProperty('--depth', depth); if (n.index === cur) a.setAttribute('aria-current', 'page');
        a.innerHTML = `${L(p.date) ? `<span class="d">${esc(L(p.date))}</span>` : ''}${esc(L(p.title))}`; frag.appendChild(a);
      } else {
        const k = key + '/' + n.id; const d = document.createElement('details');
        if (reveal && holds(n, cur)) closedGroups.delete(k);
        d.open = !closedGroups.has(k);
        d.addEventListener('toggle', () => { if (d.open) closedGroups.delete(k); else closedGroups.add(k); const btn = navEl.querySelector('.toggle-all'); if (btn) btn.textContent = toggleLabel(T(), allGroupsOpen()); });
        const s = document.createElement('summary'); s.style.setProperty('--depth', depth); s.textContent = L(n.title);
        d.appendChild(s); d.appendChild(build(n.children, depth + 1, k)); frag.appendChild(d);
      }
    }
    return frag;
  };
  navEl.appendChild(build(B.tree, 0, ''));
  if (HAS_G) {
    const a = document.createElement('a'); a.className = 'pg gl'; a.href = pageLink(G); a.dataset.page = 'glossary';
    if (isG()) a.setAttribute('aria-current', 'page');
    a.textContent = T().glossary; navEl.appendChild(a);
  }
}
// a contents link's page: its index, or the glossary
const pageOf = a => a.dataset.page === 'glossary' ? G : Number(a.dataset.page);
// the page a step leads to from page i, null at either end: the glossary is one step after the last page
const stepFrom = (i, d) => i === G ? (d < 0 ? PAGES.length - 1 : null) : i + d < 0 ? null : i + d < PAGES.length ? i + d : HAS_G && d > 0 ? G : null;
// phones: the bar's two tabs name the picture and the text, and on the glossary the list of terms and the entry
function renderTabs(){
  $('tab-map').textContent = isG() ? T().glossary_terms : T().tab_map; $('tab-text').textContent = isG() ? T().glossary_entry : T().tab_text;
}
// phones: the group path to the current page, the page itself, and the page count on the Contents button
const pathTo = (nodes, index) => { for (const n of nodes) { if (n.type === 'page' && n.index === index) return []; if (n.type === 'group') { const r = pathTo(n.children, index); if (r) return [n, ...r]; } } return null; };
function renderWhere(p){
  $('crumbs').textContent = (pathTo(B.tree, cur) ?? []).map(g => L(g.title)).join(' › ');
  // the header holds the story's title, so the overview's line names its span alone
  $('here').innerHTML = p === OVERVIEW ? `<small>${esc(L(B.span))}</small>` : `<small>${esc(L(p.date))}</small>${esc(L(p.title))}`;
  const count = cur < 0 ? '' : `${num(cur + 1, T(), lang)} / ${num(PAGES.length, T(), lang)}`;
  $('contents').innerHTML = `${ICONS.list} ${esc(count || T().contents)}`;
  $('contents').setAttribute('aria-label', count ? `${T().contents}, ${count}` : T().contents);
}
function openSheet(){ document.body.classList.add('sheet'); requestAnimationFrame(() => { const b = navEl.querySelector('.pg[aria-current="page"]'); if (b) b.scrollIntoView({ block: 'center' }); }); }
function closeSheet(){ document.body.classList.remove('sheet'); }
// the padding an engine keeps clear round the page's frame: on a phone the peek card covers the bottom of the viewport
function fitPadding(){
  const peek = $('peek'), pad = 40;
  return phone.matches && !peek.hidden ? { top: pad, left: pad, right: pad, bottom: peek.offsetHeight + 24 } : pad;
}
function renderPeek(){
  const first = story.querySelector('p');
  $('peek-text').textContent = first ? first.textContent : '';
  $('peek-more').textContent = T().read_more;
  $('peek-close').setAttribute('aria-label', T().hide);
  $('peek').hidden = !first || !peekOn;
}
// credits this page's picture carries beyond the story's, behind an "Other sources" button beside the data credit
function renderCredits(p){
  const list = p.credits?.[lang] ?? [];
  $('othersrc').hidden = !list.length; $('othercredits').hidden = true; $('othersrc').setAttribute('aria-expanded', false);
  // the credit bar shows while it holds the note, the data credit or this page's other sources
  $('credit').hidden = !B.site.credit && $('mapdata').hidden && !list.length;
  $('othercredits').innerHTML = list.length ? `<h4>${esc(T().other_sources)}</h4><ul>${list.map(s => `<li dir="auto">${s.url
    ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.text)}</a>` : esc(s.text)}</li>`).join('')}</ul>` : '';
}
// The stories before and after this one, from the site's follows.js. The first page names the story this one follows,
// and the last page links the story that follows this one. The line is added to the text as it stands, because an
// engine may have written into the text already.
let CHAIN = null;
const chain = document.createElement('p'); chain.className = 'chain';
function placeChain(){
  chain.remove();
  // a story of one page links the story after it
  const back = cur === 0 && !!CHAIN?.previous && !(PAGES.length === 1 && CHAIN?.next);
  const to = back ? CHAIN.previous : cur === PAGES.length - 1 ? CHAIN?.next : null;
  if (!to) return;
  const l = to.languages.includes(lang) ? lang : to.defaultLanguage, title = esc(pick(to.title, l, to.defaultLanguage));
  const [before, after] = (back ? T().follows : T().next_story).split('{story}'), href = esc('../' + storyLink(to.id, l));
  chain.innerHTML = back ? `${esc(before)}<a href="${href}">${title}</a>${esc(after ?? '')}`
    : `<a class="start" href="${href}">${esc(before)}${title}${esc(after ?? '')} ${ICONS['chevron-right']}</a>`;
  story.appendChild(chain);
}
// keep leaves in place the text the page's own HTML came with, and does not scroll it
function renderStory(p, keep = false){
  renderWhere(p);
  if (keep) {
    // the links to the pages beside this one are for a reader without the script, as is a date with nothing in it
    story.querySelector('.steps')?.remove();
    const d = story.querySelector('.date'); if (d && !d.textContent) d.remove();
  } else if (p === OVERVIEW) {
    story.innerHTML = `<div class="date">${esc(L(B.span))}</div><h2>${esc(L(B.title))}</h2>${B.summary ? `<p>${esc(L(B.summary))}</p>` : ''}`
      + `<p><a class="start" href="${esc(pageLink(0))}" data-page="0">${esc(T().start)} ${ICONS['chevron-right']}</a></p>`;
    document.title = L(B.title);
  } else {
    const sources = p.sources[lang].length ? `<h3>${esc(T().sources)}</h3><ol>${p.sources[lang].map(x => `<li dir="auto">${esc(x)}</li>`).join('')}</ol>` : '';
    story.innerHTML = `${L(p.date) ? `<div class="date">${esc(L(p.date))}</div>` : ''}<h2>${esc(L(p.title))}</h2>${p.html[lang]}${sources}`;
    document.title = `${L(p.title)} - ${L(B.title)}`;
  }
  story.querySelector('h2').after(extra);
  placeChain();
  renderCredits(p);
  if (!keep) story.scrollTop = 0;
  legend.hidden = true; $('legend-btn').hidden = true; // the engine fills the legend and shows the button for a page that has one
  renderPeek();
  $('stepno').textContent = cur < 0 ? '' : `${num(cur + 1, T(), lang)} / ${num(PAGES.length, T(), lang)}`;
  $('prev').disabled = cur <= 0; $('next').disabled = stepFrom(cur, 1) == null;
}

// ---------- the glossary ----------
const entryEl = $('entry'), entryText = $('entry-text'), termsEl = $('terms');
const glossaryReady = () => Promise.all(glossaryParts(lang).map(n => host.part(n)));
const termList = () => Object.entries(B.glossary.entries).map(([id, e]) => ({ id, ...e }))
  .sort((a, b) => L(a.title).localeCompare(L(b.title), lang) || (a.id < b.id ? -1 : 1));
// an entry as it reads: its title, text and sources, and on the glossary the pages that bind it
function entryHtml(id, appears){
  const e = B.glossary.entries[id];
  const sources = e.sources[lang].length ? `<h3>${esc(T().sources)}</h3><ol>${e.sources[lang].map(x => `<li dir="auto">${esc(x)}</li>`).join('')}</ol>` : '';
  const on = appears && e.pages.length ? `<h3>${esc(T().glossary_appears)}</h3><ul class="appears">${e.pages.map(i => `<li><a href="${esc(pageLink(i))}" data-page="${i}">${esc(L(PAGES[i].title))}</a></li>`).join('')}</ul>` : '';
  return `<h2 tabindex="-1">${esc(L(e.title))}</h2>${e.html[lang]}${sources}${on}`;
}
// The glossary: the list of terms where a page has its picture, and one entry where it has its text.
function renderGlossary(){
  const list = termList();
  if (!list.some(e => e.id === term)) term = list[0].id;
  document.body.dataset.view = 'glossary';
  termsEl.hidden = false; termsEl.setAttribute('aria-label', T().glossary_terms);
  termsEl.innerHTML = list.map(e => `<a class="pg" href="${esc(pageLink(G))}#term-${esc(e.id)}" data-gterm="${esc(e.id)}"${e.id === term ? ' aria-current="true"' : ''}>${esc(L(e.title))}</a>`).join('');
  story.innerHTML = `<div class="date">${esc(T().glossary)}</div>${entryHtml(term, true)}`;
  story.scrollTop = 0; chain.remove();
  const title = L(B.glossary.entries[term].title);
  document.title = `${title} - ${T().glossary} - ${L(B.title)}`;
  $('crumbs').textContent = T().glossary; $('here').textContent = title;
  $('contents').innerHTML = `${ICONS.list} ${esc(T().contents)}`; $('contents').setAttribute('aria-label', T().contents);
  $('peek').hidden = true; $('stepno').textContent = '';
  $('prev').disabled = false; $('next').disabled = true;
  renderTabs();
}
function leaveGlossary(){ delete document.body.dataset.view; termsEl.hidden = true; renderTabs(); }
function setTerm(id){ term = id; renderGlossary(); writeRoute(true); setTab('text'); }
// the bound words of the open entry are marked in the text
const markTerms = () => { for (const a of story.querySelectorAll('a.term')) a.setAttribute('aria-expanded', a.dataset.term === openTerm); };
// The entry beside the page: a click on a bound word opens it, and it stays until the reader closes it.
let entryFrom = null;
function showEntry(id, from){
  // the entry is for the page and the language it was asked on: a turn or a new language since drops it
  const page = cur, spoken = lang;
  glossaryReady().then(() => {
    if (isG() || cur !== page || lang !== spoken || !B.glossary.entries?.[id]) return;
    openTerm = id; if (from) entryFrom = from;
    entryText.innerHTML = `<div class="entry-head"><span class="date">${esc(T().glossary)}</span><button type="button" id="entry-close">${ICONS.x} ${esc(T().close)}</button></div>${entryHtml(id, false)}`;
    entryEl.hidden = false; entryEl.setAttribute('aria-label', T().glossary_entry);
    document.body.classList.add('entry-open');
    markTerms(); entryText.scrollTop = 0;
    entryText.querySelector('h2').focus({ preventScroll: true });
  });
}
function closeEntry(refocus = true){
  if (!openTerm) return;
  openTerm = null; entryEl.hidden = true; document.body.classList.remove('entry-open'); markTerms();
  if (refocus && entryFrom?.isConnected) entryFrom.focus({ preventScroll: true });
  entryFrom = null;
}
// A request for a page, a language or both. The route and the contents list follow at once. The page is drawn when
// its parts have merged, which inside a loaded chunk is now.
// reveal centres the current page in the contents; a click in the contents itself leaves the scroll alone
let revealNext = true;
function ask(change, { fromRoute = false, reveal = true, push = true } = {}){
  if (!booted) return;
  revealNext = reveal;
  const r = partStep(S, { type: 'ask', ...change });
  if (!fromRoute) writeRoute(push);
  if (!r.draw) markCurrent();
  act(r);
  // the page on the screen, asked for again, is drawn again from its top
  if (!r.draw && !r.waiting && S.whole && change.cur != null) draw({ lang, cur, first: false, again: true });
}
const go = (i, fromRoute, reveal = true) => ask({ cur: i }, { fromRoute, reveal });
// the contents list marks the page asked for before it is drawn
function markCurrent(){
  for (const a of navEl.querySelectorAll('.pg')) { if (pageOf(a) === S.want.cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
}
// Draws the state the parts have merged for. first is the page the reader opened becoming whole: its text is on the
// screen already, so only what the parts bring is added.
function draw(d){
  if (d.first && isG()) { renderGlossary(); return; }
  if (d.first) { if (foreign) { foreign = false; renderStory(here()); } else renderCredits(here()); if (engineHere && !mounted) mountNow(); return; }
  const turned = d.again || d.cur !== cur, spoke = d.lang !== lang, wasG = isG();
  lang = d.lang; cur = d.cur;
  if (!isG()) lastPage = cur;
  if (spoke) renderChrome();
  if (turned) { closeEntry(false); peekOn = true; closeImage(); setTab('map'); document.body.classList.remove('legend-open'); }
  renderNav(); if (turned && revealNext) revealCurrent();
  // the glossary hides the picture and the engine hears nothing of it. A language chosen there reaches the engine
  // when the reader is back on a page, since an engine may write into the text on a new language.
  if (isG()) { renderGlossary(); return; }
  if (wasG) leaveGlossary();
  renderStory(here());
  // a new language draws the open entry again in it
  if (openTerm) showEntry(openTerm);
  if (engineHere && !mounted) mountNow();
  else { if (wasG) V.resize?.(); if (lang !== engineLang) V.lang?.(lang); if (turned) V.show?.(here(), false); }
  engineLang = lang;
}
function revealCurrent(){
  const b = navEl.querySelector('.pg[aria-current="page"]'); if (!b) return;
  const n = navEl.getBoundingClientRect(), r = b.getBoundingClientRect();
  navEl.scrollTo({ top: navEl.scrollTop + r.top - n.top - (n.height - r.height) / 2, left: navEl.scrollLeft + r.left - n.left - (n.width - r.width) / 2, behavior: reduced ? 'auto' : 'smooth' });
}
function setLang(l, fromRoute){ savePref('lang', l); ask({ lang: l }, { fromRoute, push: false }); }
function setPalette(id){ palette = id; applyPalette(id); $('theme').value = id; V.theme?.(); }
// the back and forward buttons: the path names a language and a page, or a language alone for the first page
addEventListener('popstate', () => {
  const [l, page] = pathParts(), i = page === 'glossary' && HAS_G ? G : page ? pageIndex(page) : 0, change = {};
  if (B.languages.includes(l) && l !== S.want.lang) { change.lang = l; savePref('lang', l); }
  if (i !== S.want.cur && (i >= 0 || !page)) change.cur = i;
  // the # names the glossary's entry, and the glossary's bare address its first one
  const moved = Object.keys(change).length > 0;
  if (i === G && termFromHash() !== term) { term = termFromHash(); if (!moved && isG() && S.whole) renderGlossary(); }
  if (moved) ask(change, { fromRoute: true });
});
// links to a page step to it in place; a modified click opens the link as the browser does
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-page]');
  // before the language's file has merged, a link is a plain link to its page
  if (!booted || !a || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault(); const inNav = !!a.closest('#nav'); if (inNav) closeSheet(); go(pageOf(a), false, !inNav);
});
// a bound word opens its entry beside the page, a term of the glossary's list shows its entry
document.addEventListener('click', e => {
  if (!booted || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (e.target.closest('#entry-close')) { closeEntry(); return; }
  const g = e.target.closest('a[data-gterm]');
  if (g && isG() && S.whole) { e.preventDefault(); setTerm(g.dataset.gterm); return; }
  const a = e.target.closest('a.term[data-term]');
  if (!a || isG()) return;
  e.preventDefault();
  // a word of the entry that is open already leaves it open
  if (a.dataset.term !== openTerm) showEntry(a.dataset.term, a);
});
$('contents').onclick = openSheet;
$('tab-map').onclick = () => setTab('map');
$('tab-text').onclick = () => setTab('text');
setTab('map');
// the peek card: tap anywhere on it for the text; × hides it until the next page
$('peek').onclick = () => setTab('text');
$('peek').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTab('text'); } };
$('peek-close').onclick = e => { e.stopPropagation(); hidePeek(); };
$('legend-btn').onclick = () => document.body.classList.toggle('legend-open');
// the data credit popup and the page's other sources popup share the credit bar, one open at a time
const CREDIT_POPUPS = { mapdata: 'credits', othersrc: 'othercredits', ask: 'askmenu' };
const showCredits = (open, btn = 'mapdata') => { for (const [b, p] of Object.entries(CREDIT_POPUPS)) { const on = open && b === btn; $(p).hidden = !on; $(b).setAttribute('aria-expanded', on); } };
$('mapdata').onclick = () => showCredits($('credits').hidden, 'mapdata');
$('othersrc').onclick = () => showCredits($('othercredits').hidden, 'othersrc');
// the assistants of site.yaml, each opened in a new tab with the page's text as the prompt; the reader's own account answers
const ASSISTANTS = { chatgpt: { name: 'ChatGPT', url: q => `https://chatgpt.com/?q=${q}` }, claude: { name: 'Claude', url: q => `https://claude.ai/new?q=${q}` } };
function askPrompt(p){
  const d = document.createElement('div'); d.innerHTML = p === OVERVIEW ? `<p>${esc(L(B.summary))}</p>` : p.html?.[lang] ?? '';
  d.querySelectorAll('figure').forEach(f => f.remove()); // the prose only, without the image captions and credits
  const text = d.textContent.replace(/\s+/g, ' ').trim().slice(0, 2500);
  return `${T().ask_prompt.replace('{title}', L(p.title)).replace('{url}', location.href)}\n\n${text}`;
}
$('ask').onclick = () => {
  const q = encodeURIComponent(askPrompt(here()));
  $('askmenu').innerHTML = `<h4>${esc(T().ask_title)}</h4><div class="ask-list">${B.site.ask.map(id => `<a href="${esc(ASSISTANTS[id].url(q))}" target="_blank" rel="noopener">${esc(ASSISTANTS[id].name)} ${ICONS['external-link']}</a>`).join('')}</div><p class="note">${esc(T().ask_note)}</p>`;
  showCredits($('askmenu').hidden, 'ask');
};
document.addEventListener('click', e => { if (!e.target.closest('.corner')) showCredits(false); });
const showSettings = open => { $('settings').hidden = !open; $('settings-btn').setAttribute('aria-expanded', open); };
$('settings-btn').onclick = () => showSettings($('settings').hidden);
document.addEventListener('click', e => { if (!$('settings').hidden && !e.target.closest('.prefs')) showSettings(false); });
$('layouts').onclick = e => { const b = e.target.closest('button[data-layout]'); if (b) setLayout(b.dataset.layout); };
document.addEventListener('click', e => { const t = e.target.closest('[data-img]'); if (t) { e.stopPropagation(); openImage(t.dataset.img); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('[data-img]')) openImage(e.target.dataset.img);
  // Escape closes the open entry and nothing else, so what the engine has open stays
  if (e.key === 'Escape' && openTerm && $('lightbox').hidden && $('settings').hidden) { closeEntry(); return; }
  if (e.key === 'Escape') { closeImage(); V.escape?.(); closeSheet(); showCredits(false); showSettings(false); }
  if (!booted || e.target.closest?.('input,textarea,select')) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault(); // at either end the key does nothing, rather than scrolling the page or the viewport
    const step = (e.key === 'ArrowRight') === (T().dir !== 'rtl') ? 1 : -1; // right to left text reads forward to the left
    // a step counts from the page asked for last, so two quick steps go two pages
    const to = stepFrom(S.want.cur, step); if (to != null) go(to);
  }
});
// pointing at a place the text links, or tabbing to it, shows it in the viewport. A phone shows the text or the
// viewport, so there the places are plain text.
const placeId = el => el.dataset.marker ?? el.dataset.ref;
const placeOf = e => phone.matches ? null : e.target.closest?.('.place');
story.addEventListener('mouseover', e => { const p = placeOf(e); if (p && canHover.matches) V.point?.(placeId(p), true); });
story.addEventListener('mouseout', e => { const p = placeOf(e); if (p && canHover.matches && !p.contains(e.relatedTarget)) V.point?.(placeId(p), false); });
story.addEventListener('focusin', e => { const p = placeOf(e); if (p?.matches(':focus-visible')) V.point?.(placeId(p), true); });
story.addEventListener('focusout', e => { const p = placeOf(e); if (p) V.point?.(placeId(p), false); });
$('lb-close').onclick = closeImage;
$('lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox') closeImage(); });
$('lang').onchange = e => setLang(e.target.value);
$('theme').onchange = e => setPalette(e.target.value);
$('mode').onchange = e => { mode = e.target.value; applyMode(mode); };
$('prev').onclick = () => { const to = stepFrom(S.want.cur, -1); if (to != null) go(to); };
$('next').onclick = () => { const to = stepFrom(S.want.cur, 1); if (to != null) go(to); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => V.theme?.());
new MutationObserver(() => V.theme?.()).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });

// ---------- the engine ----------
// What the engine's client gets: the bundle, the elements it owns inside the stage, the current page and language,
// and the shell's helpers, showText(el) among them. It returns the calls the shell makes as the reader moves:
// show(page, first), lang(l), theme(), resize(), escape(), point(id, on) and highlight(kind, id). here() is the page
// on the screen with all of its fields, in the language on the screen, also while another page is on its way.
const host = {
  B, engine: ENGINE, el: { map: $('map'), legend, story, label: $('hl-label'), view: $('view'), tools: document.querySelector('.maptools'), legendButton: $('legend-btn'), extra },
  here, isOverview: () => cur < 0, lang: () => lang, L, T, css, colorVar, esc, $, pref, savePref, reduced, canHover, phone, padding: fitPadding, openImage, closeImage, placeId, showText,
  // the line beside the story's title that says how the picture is used: an engine's own words, or the hint string
  lead: text => { $('hint').textContent = text ?? T().hint; },
  // a promise for a part of the bundle by its name, such as the engine's own "base", kept once it has merged
  part: name => new Promise(done => { if (S.have.has(name)) return done(); partWaits.push([name, done]); act(partStep(S, { type: 'load', names: [name] })); }),
};
let V = {}, booted = false, foreign = false, engineHere = false, mounted = false;
// The page starts once its language's file has merged: from here the page buttons, the keys and the contents work.
// The text of a page's own HTML is in the language of its address, and it stays as it came.
function boot(){
  booted = true;
  // The story's own address names no language, and its HTML holds the first page in the story's default one. For a
  // reader of another language that text stays until the page's chunk has merged, and is then drawn in theirs.
  foreign = !ROUTE && lang !== document.documentElement.lang;
  renderChrome(); renderNav();
  // the glossary's own HTML holds every entry, and stays until its parts have merged
  if (isG()) { $('prev').disabled = false; $('next').disabled = true; } else renderStory(here(), true);
  performance.mark?.('ready');
  writeRoute(false);
}
// The engine mounts when it is here and the page on the screen has all its fields, whichever comes last. A classic
// engine script in the page has set KITAP_ENGINE already; a module one sets it after this script and says so.
const mountNow = () => { mounted = true; engineLang = lang; V = window.KITAP_ENGINE(host); V.show?.(here(), true); };
// the glossary shows no picture, so there the engine waits for the first page
const mount = () => { if (engineHere) return; engineHere = true; if (S.whole && !isG()) mountNow(); };
if (window.KITAP_ENGINE) mount(); else addEventListener('kitap-engine', mount, { once: true });
afterLoad(() => {
  const follows = document.createElement('script'); follows.src = '../follows.js'; follows.onload = () => { CHAIN = window.KITAP_FOLLOWS?.[B.id] ?? null; if (booted) placeChain(); }; document.head.appendChild(follows);
  // an engine that starts late: its part of the bundle, its libraries and its own script, which run in their order
  if (KITAP_BUILD.base) host.part('base');
  // the glossary's files, so a bound word opens its entry at once
  if (HAS_G && !isG()) act(partStep(S, { type: 'load', names: glossaryParts(lang) }));
  let last = null;
  for (const x of KITAP_LATE) { last = document.createElement('script'); if (x.module) last.type = 'module'; last.async = false; last.src = x.src; document.head.appendChild(last); }
  last?.addEventListener('load', () => { if (window.KITAP_ENGINE) mount(); });
});
act(partStep(S, { type: 'start' }));
