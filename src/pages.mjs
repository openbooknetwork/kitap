// The static HTML of every page in every language, with the head tags search engines and link previews read, and
// the files crawlers ask for: sitemaps, robots.txt, llms.txt and each story as Markdown.
// Paths are relative to the folder a page's <base> names. URLs are absolute and come from site.yaml's url.
import { partsFor, GLOSSARY } from './parts.mjs';
import { TERM, GLOSSARY_ID, termAnchor, termLink } from './sozluk.mjs';

// a count in the language's digits, and an interface word in the plural form the count takes
const num = (n, ui, l) => new Intl.NumberFormat(l, { numberingSystem: ui.digits ?? 'latn', useGrouping: false }).format(n);
const plural = (v, n, l) => typeof v === 'string' ? v : v[new Intl.PluralRules(l).select(n)] ?? v.other;
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON inside a <script> element, with < escaped so a "</script>" in the content stays text
const scriptJson = v => JSON.stringify(v).replace(/</g, '\\u003c');
const pick = (field, lang, fallback) => field?.[lang] ?? field?.[fallback] ?? '';
// A line that opens with a number and a full stop is text, as Turkish ordinals are ("21. yüzyılda"), not a list item.
export const ordinals = md => md.replace(/^(\d+)\. /gm, '$1\\. ');
// a place the text names, linked to the page's marker by its id: [Gelibolu’ya](@gallipoli)
export const PLACE = /\[([^\]]+)\]\(@([^)\s]+)\)/g;

// a marker the template must hold. The function form keeps a "$&" in the value literal.
function fill(html, marker, value) {
  if (!html.includes(marker)) throw new Error(`template has no ${marker}`);
  return html.replace(marker, () => value);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = html => html.replace(/<[^>]+>/g, '')
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] !== '#' ? ENTITIES[e] ?? m : String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))))
  .replace(/\s+/g, ' ').trim();
const firstParagraph = html => plain(html.match(/<p>([\s\S]*?)<\/p>/)?.[1] ?? '');

// A search snippet: the text up to its last sentence end before max characters, else cut at a space with an
// ellipsis. A sentence end in the first 60 characters is passed over, since it is often an abbreviation such as "c.".
export function describe(text, max = 160) {
  if (text.length <= max) return text;
  const ends = [...text.slice(0, max).matchAll(/[.!?…](?=\s)/g)].map(m => m.index + 1).filter(i => i >= 60);
  if (ends.length) return text.slice(0, ends.at(-1));
  const cut = text.lastIndexOf(' ', max - 2);
  return text.slice(0, cut > 0 ? cut : max - 2).replace(/[\s,;:]+$/, '') + '…';
}

// og:locale wants language_TERRITORY, and ICU supplies the likely territory: tr gives tr_TR
const ogLocale = l => { const m = new Intl.Locale(l).maximize(); return m.region ? `${m.language}_${m.region}` : m.language; };

// the <head> tags after the viewport: <base>, title and description always, the rest when the site has a URL
function head({ base, title, description, lang, site, canonical, alternates = [], type = 'website', image = null, jsonld = null }) {
  const tags = [`<base href="${base}">`, `<title>${esc(title)}</title>`];
  if (description) tags.push(`<meta name="description" content="${esc(description)}">`);
  if (!site.url) return tags.join('\n');
  tags.push(`<link rel="canonical" href="${esc(canonical)}">`);
  for (const a of alternates) tags.push(`<link rel="alternate" hreflang="${a.hreflang}" href="${esc(a.href)}">`);
  const og = { 'og:type': type, 'og:title': title, 'og:description': description, 'og:url': canonical, 'og:site_name': pick(site.title, lang, site.defaultLang), 'og:locale': ogLocale(lang) };
  for (const [k, v] of Object.entries(og)) if (v) tags.push(`<meta property="${k}" content="${esc(v)}">`);
  for (const a of alternates) if (a.hreflang !== lang && a.hreflang !== 'x-default') tags.push(`<meta property="og:locale:alternate" content="${ogLocale(a.hreflang)}">`);
  if (image) tags.push(`<meta property="og:image" content="${esc(image)}">`);
  tags.push(`<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`);
  if (jsonld) tags.push(`<script type="application/ld+json">${scriptJson(jsonld)}</script>`);
  return tags.join('\n');
}

// one link per language version, plus x-default for readers whose language the page lacks
const alternatesFor = (site, langs, defaultLang, at) => site.url ? [...langs.map(l => ({ hreflang: l, href: site.abs(at(l)) })), { hreflang: 'x-default', href: site.abs(at(defaultLang)) }] : [];
const urlset = entries => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.map(e => `<url><loc>${esc(e.loc)}</loc>${e.alternates.map(a => `<xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${esc(a.href)}"/>`).join('')}</url>`).join('\n')}
</urlset>
`;

// The site as the page builders use it: url ends in a slash, abs() turns a path from the site root into a URL.
export function siteContext({ url, title, languages, defaultLanguage }) {
  const base = url ? url.replace(/\/?$/, '/') : null;
  // abs keeps an absolute URL, such as an image's in the asset store, as it is
  return { url: base, title, langs: languages, defaultLang: defaultLanguage, abs: p => new URL(p, base).href, root: base ? new URL(base).pathname : '/' };
}

// Every file of one story folder: a page per step and language, the first page again at the story's own address and at each language's, the story as
// Markdown per language, and with a site URL its sitemap. bundle is what the story's files carry together, and build
// names their folder, the pages of a chunk and whether the engine has a base part. texts and images are
// per page id and language: the Markdown source, and the first image the text shows. links holds each image's
// original and og:image links, absolute or from the site root, and coverImage is the id of the story's cover.
export function storyFiles({ shell, bundle: B, texts, firstImages, links, coverImage = null, glossary = {}, site: siteIn, engine = null, versions, build }) {
  const site = { ...siteIn, title: B.site.title }, files = {}, id = B.id, langs = B.languages, def = B.defaultLanguage, pages = B.pages;
  const homeLang = l => site.langs.includes(l) ? l : site.defaultLang;
  // the Markdown file sits in the story folder, so a link from the site root goes one folder up
  const imageUrl = imgId => site.url ? site.abs(links[imgId].original) : /^(https?|data):/.test(links[imgId].original) ? links[imgId].original : `../${links[imgId].original}`;
  const ogImage = imgId => site.url && links[imgId].og ? site.abs(links[imgId].og) : null;
  const cover = coverImage ? ogImage(coverImage) : null;
  const overviewAt = l => `${id}/${l}/`, stepAt = (l, pid) => `${id}/${l}/${pid}/`, glossaryAt = l => `${id}/${l}/${GLOSSARY_ID}/`;
  // the story's glossary entries by title in a language's order, [] for a story that binds no word
  const terms = lang => Object.entries(B.glossary?.entries ?? {}).map(([tid, e]) => ({ id: tid, ...e }))
    .sort((a, b) => pick(a.title, lang, def).localeCompare(pick(b.title, lang, def), lang) || (a.id < b.id ? -1 : 1));

  const nav = (lang, cur) => {
    const L = f => pick(f, lang, def);
    const walk = (nodes, depth) => nodes.map(n => n.type === 'page'
      ? `<a class="pg" href="${lang}/${pages[n.index].id}/" style="--depth:${depth}"${n.index === cur ? ' aria-current="page"' : ''}><span class="d">${esc(L(pages[n.index].date))}</span>${esc(L(pages[n.index].title))}</a>`
      : `<details open><summary style="--depth:${depth}">${esc(L(n.title))}</summary>${walk(n.children, depth + 1)}</details>`).join('');
    // the glossary stands under the pages, for a story whose pages bind a word
    const last = B.glossary ? `<a class="pg gl" href="${lang}/${GLOSSARY_ID}/" data-page="${GLOSSARY_ID}"${cur === GLOSSARY ? ' aria-current="page"' : ''}>${esc(B.ui[lang].glossary)}</a>` : '';
    return walk(B.tree, 0) + last;
  };
  const page = ({ lang, base, route, headHtml, text, cur, termList = null }) => {
    const L = f => pick(f, lang, def);
    let html = fill(shell, '<html lang="en">', `<html lang="${lang}" dir="${B.ui[lang].dir}">`);
    // the glossary shows its list of terms where a page shows its picture
    if (termList != null) {
      html = fill(html, '<body>', '<body data-view="glossary">');
      html = fill(html, '<nav class="terms" id="terms" hidden></nav>', `<nav class="terms" id="terms" aria-label="${esc(B.ui[lang].glossary_terms)}">${termList}</nav>`);
    }
    // the page's own parts download beside the core and kitap.js, and the app runs them from the browser's copies
    const needs = route ? partsFor(route.lang, cur, build.chunk) : [];
    html = fill(html, '<!--__HEAD__-->', [headHtml, ...needs.map(n => `<link rel="preload" as="script" href="${build.id}/${n}.js">`)].join('\n'));
    html = fill(html, '<a class="back" id="back" href="../"><span id="back-label"></span></a>', `<a class="back" id="back" href="../${homeLang(lang)}/"><span id="back-label">${esc(L(B.site.title))}</span></a>`);
    html = fill(html, '<h1 id="title"></h1>', `<h1 id="title">${esc(L(B.title))}</h1>`);
    html = fill(html, '<nav class="pages" id="nav"></nav>', `<nav class="pages" id="nav">${nav(lang, cur)}</nav>`);
    html = fill(html, '<div class="text" id="story"></div>', `<div class="text" id="story">${text}</div>`);
    html = fill(html, 'const ROUTE = null; const KITAP_BUILD = null;', `const ROUTE = ${scriptJson(route)}; const KITAP_BUILD = ${scriptJson(build)};`);
    html = fill(html, 'src="core.js"', `src="${build.id}/core.js"`);
    if (engine && html.includes(`src="../${engine}.js"`)) html = fill(html, `src="../${engine}.js"`, `src="../${engine}.js?v=${versions.engine}"`);
    return fill(html, 'src="../kitap.js"', `src="../kitap.js?v=${versions.app}"`);
  };

  // One page in one language. at is where the file sits: the page's own folder, or for the first page the story's
  // folder and each language's too, so a story opens on its first page with no page before it to start from. The
  // page's own address is the canonical one of all three.
  const step = (i, lang, at) => {
    const p = pages[i], L = f => pick(f, lang, def), T = B.ui[lang];
    const description = describe(firstParagraph(p.html[lang]));
    const canonical = site.url ? site.abs(stepAt(lang, p.id)) : null;
    const image = firstImages[p.id]?.[lang] ? ogImage(firstImages[p.id][lang]) : cover;
    const sources = p.sources[lang].length ? `<h3>${esc(T.sources)}</h3><ol>${p.sources[lang].map(x => `<li dir="auto">${esc(x)}</li>`).join('')}</ol>` : '';
    const beside = (j, label) => pages[j] ? `<a href="${lang}/${pages[j].id}/" data-page="${j}">${esc(label)}: ${esc(L(pages[j].title))}</a>`
      : j === pages.length && B.glossary ? `<a href="${lang}/${GLOSSARY_ID}/" data-page="${GLOSSARY_ID}">${esc(label)}: ${esc(T.glossary)}</a>` : '<span></span>';
    const text = `<div class="date">${esc(L(p.date))}</div><h2>${esc(L(p.title))}</h2>${p.html[lang]}${sources}<p class="steps">${beside(i - 1, T.prev)}${beside(i + 1, T.next)}</p>`;
    const title = `${L(p.title)} - ${L(B.title)}`;
    const jsonld = site.url && [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        [L(B.site.title), site.abs(`${homeLang(lang)}/`)], [L(B.title), site.abs(overviewAt(lang))], [L(p.title), canonical],
      ].map(([name, item], k) => ({ '@type': 'ListItem', position: k + 1, name, item })) },
      { '@context': 'https://schema.org', '@type': 'Article', headline: L(p.title), description, inLanguage: lang, url: canonical, mainEntityOfPage: canonical,
        ...(image ? { image } : {}), isPartOf: { '@type': 'CreativeWork', name: L(B.title), url: site.abs(overviewAt(lang)) },
        ...(p.sources[lang].length ? { citation: p.sources[lang] } : {}), publisher: { '@type': 'Organization', name: L(B.site.title), url: site.url } },
    ];
    const base = { page: '../../', lang: '../', story: './' }[at];
    // the story's own folder names no language: the script opens the first page in the reader's
    const headHtml = head({ base, title, description, lang, site, canonical, alternates: at === 'story' ? [] : alternatesFor(site, langs, def, l => stepAt(l, p.id)), type: 'article', image, jsonld });
    return page({ lang, base, route: at === 'story' ? null : { lang, page: p.id }, headHtml, text, cur: i });
  };
  // The glossary in one language: every entry under its anchor, so a bound word's link lands on its entry and the
  // file reads without the script, which shows one entry at a time.
  const glossaryPage = lang => {
    const L = f => pick(f, lang, def), T = B.ui[lang], list = terms(lang);
    const entry = e => {
      const sources = e.sources[lang].length ? `<h3>${esc(T.sources)}</h3><ol>${e.sources[lang].map(x => `<li dir="auto">${esc(x)}</li>`).join('')}</ol>` : '';
      const appears = e.pages.length ? `<h3>${esc(T.glossary_appears)}</h3><ul class="appears">${e.pages.map(i => `<li><a href="${lang}/${pages[i].id}/" data-page="${i}">${esc(L(pages[i].title))}</a></li>`).join('')}</ul>` : '';
      return `<section class="entry" id="${esc(termAnchor(e.id))}"><h2>${esc(L(e.title))}</h2>${e.html[lang]}${sources}${appears}</section>`;
    };
    const text = `<div class="date">${esc(T.glossary)}</div>${list.map(entry).join('')}`;
    const termList = list.map(e => `<a class="pg" href="${esc(termLink(lang, e.id))}" data-gterm="${esc(e.id)}">${esc(L(e.title))}</a>`).join('');
    const title = `${T.glossary} - ${L(B.title)}`, canonical = site.url ? site.abs(glossaryAt(lang)) : null;
    const headHtml = head({ base: '../../', title, description: describe(list.map(e => L(e.title)).join(', ')), lang, site, canonical, alternates: alternatesFor(site, langs, def, glossaryAt), type: 'article', image: cover });
    return page({ lang, base: '../../', route: { lang, glossary: true }, headHtml, text, cur: GLOSSARY, termList });
  };
  if (B.glossary) for (const lang of langs) files[`${lang}/${GLOSSARY_ID}/index.html`] = glossaryPage(lang);
  files['index.html'] = step(0, def, 'story');
  for (const lang of langs) files[`${lang}/index.html`] = step(0, lang, 'lang');
  pages.forEach((p, i) => { for (const lang of langs) files[`${lang}/${p.id}/index.html`] = step(i, lang, 'page'); });

  for (const lang of langs) files[`${lang}.md`] = markdown(B, lang, texts, imageUrl, terms(lang), glossary);
  if (site.url) files['sitemap.xml'] = urlset([
    ...pages.flatMap(p => langs.map(l => ({ loc: site.abs(stepAt(l, p.id)), alternates: alternatesFor(site, langs, def, k => stepAt(k, p.id)) }))),
    ...(B.glossary ? langs.map(l => ({ loc: site.abs(glossaryAt(l)), alternates: alternatesFor(site, langs, def, glossaryAt) })) : []),
  ]);
  return files;
}

// The story as one Markdown file: title and summary, then the groups as headings and each step with its date,
// text and sources. An @image line becomes a Markdown image.
function markdown(B, lang, texts, imageUrl, terms = [], glossary = {}) {
  const L = f => pick(f, lang, B.defaultLanguage), T = B.ui[lang], out = [`# ${L(B.title)}`, ''];
  if (B.summary) out.push(L(B.summary), '');
  const heading = depth => '#'.repeat(Math.min(depth + 2, 6));
  const image = md => md.replace(/^@image\s+(\S+)\s*$/gm, (_, imgId) => `![${L(B.images[imgId].caption).replace(/[[\]]/g, '\\$&')}](${imageUrl(imgId)})`);
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      if (n.type === 'group') { out.push(`${heading(depth)} ${L(n.title)}`, ''); walk(n.children, depth + 1); continue; }
      const p = B.pages[n.index];
      const text = image(ordinals(texts[p.id][lang])).replace(PLACE, '$1').replace(TERM, '$1');
      out.push(`${heading(depth)} ${L(p.title)}`, '', `*${L(p.date)}*`, '', text.trim(), '');
      if (p.sources[lang].length) out.push(`${T.sources}:`, '', ...p.sources[lang].map(s => `- ${s}`), '');
    }
  };
  walk(B.tree, 0);
  // the glossary closes the file: each entry the story's pages bind, by title
  if (terms.length) {
    out.push(`## ${T.glossary}`, '');
    for (const e of terms) {
      out.push(`### ${L(e.title)}`, '', image(ordinals(glossary[e.id][lang])).trim(), '');
      if (e.sources[lang].length) out.push(`${T.sources}:`, '', ...e.sources[lang].map(s => `- ${s}`), '');
    }
  }
  return out.join('\n');
}

// The main page per language and bare at the root, the 404 page, and with a site URL the crawl files. data is
// what the main page script reads as SITE, cards the stories it lists. image is the og:image link of the first cover,
// absolute or from the site root.
export function siteFiles({ shell, data: S, image: imageIn = null, site: siteIn, common, themeCss, ui }) {
  const site = { ...siteIn, title: S.title }, files = {}, langs = S.languages, def = S.defaultLanguage;
  const storyLang = (s, l) => s.languages.includes(l) ? l : s.defaultLanguage;
  const homeAt = l => `${l}/`, listAt = l => `${l}/collections/`, collectionAt = id => l => `${l}/collections/${id}/`;
  const image = imageIn && site.url ? site.abs(imageIn) : null;

  // view is the main page, the list of the collections, or one collection with its stories in its own order
  const main = (lang, base, bare, view = 'home', collection = null) => {
    const L = f => pick(f, lang, def), T = S.ui[lang];
    const at = view === 'home' ? homeAt : view === 'collections' ? listAt : collectionAt(collection.id);
    const title = view === 'home' ? L(S.title) : `${view === 'collections' ? T.collections : L(collection.title)} · ${L(S.title)}`;
    const intro = view === 'home' ? L(S.intro) : view === 'collection' ? L(collection.summary) : '';
    const stories = collection ? collection.stories.map(id => S.stories.find(s => s.id === id)) : S.stories, levels = collection ? null : S.levels;
    // a book with collections has two lists, its stories and its collections, and every page links both
    const tab = (href, name, on) => `<a href="${href}"${on ? ` aria-current="${on}"` : ''}>${esc(name)}</a>`;
    const tabs = !S.collections ? '' : tab(homeAt(lang), T.stories, view === 'home' ? 'page' : '') + tab(listAt(lang), T.collections, view === 'collections' ? 'page' : view === 'collection' ? 'true' : '');
    // the same order as the main page's script gives: by level where the site has levels, then by title
    const groups = !levels ? [{ level: null, stories }]
      : levels.map(level => ({ level, stories: stories.filter(s => s.level === level.id).sort((a, b) => L(a.title).localeCompare(L(b.title), lang)) })).filter(g => g.stories.length);
    const rows = view === 'collections' ? S.collections.map(c => `
    <li class="row">
      <a href="${collectionAt(c.id)(lang)}" data-collection="${esc(c.id)}">
        <span class="span">${num(c.stories.length, T, lang)}</span><h2>${esc(L(c.title))}</h2>
        <span class="brief">${esc(L(c.summary))}</span>
      </a>
    </li>`).join('') : groups.map(g => (g.level ? `
    <li class="level">${esc(L(g.level.name))} <small>${num(g.stories.length, T, lang)}</small></li>` : '') + g.stories.map(s => (`
    <li class="row">
      <a href="${esc(s.id)}/${storyLang(s, lang)}/" data-id="${esc(s.id)}">
        <span class="span">${esc(L(s.span))}</span><h2>${esc(L(s.title))}</h2>
        <span class="brief">${esc(L(s.summary))}</span>
      </a>
    </li>`)).join('')).join('');
    let html = fill(shell, '<html lang="en">', `<html lang="${lang}" dir="${T.dir}">`);
    html = fill(html, '<!--__HEAD__-->', head({ base, title, description: describe(intro || L(S.intro)), lang, site,
      canonical: site.url ? site.abs(at(lang)) : null, alternates: bare ? [] : alternatesFor(site, langs, def, at),
      image: collection?.coverOg && site.url ? site.abs(collection.coverOg) : image }));
    html = fill(html, '<div class="wrap" id="wrap" data-view="home">', `<div class="wrap" id="wrap" data-view="${view}">`);
    html = fill(html, '<h1 id="title"></h1>', `<h1 id="title">${esc(L(S.title))}</h1>`);
    html = fill(html, '<nav class="tabs" id="tabs"></nav>', `<nav class="tabs" id="tabs">${tabs}</nav>`);
    html = fill(html, '<h2 class="heading" id="heading"></h2>', `<h2 class="heading" id="heading">${collection ? esc(L(collection.title)) : ''}</h2>`);
    html = fill(html, '<p class="intro" id="intro"></p>', `<p class="intro" id="intro">${esc(intro)}</p>`);
    html = fill(html, '<ul class="rows" id="rows"></ul>', `<ul class="rows" id="rows">${rows}</ul>`);
    // a site whose engine has no view on the main page shows the story in hand alone, with no empty box above it
    if (!S.home) html = fill(html, '<div class="place" id="place"></div>', '<div class="place" id="place" hidden></div>');
    const route = { ...(bare ? {} : { lang }), ...(view === 'home' ? {} : { view }), ...(collection ? { id: collection.id } : {}) };
    return fill(html, 'const SITE = null;', `const ROUTE = ${scriptJson(Object.keys(route).length ? route : null)};\nconst SITE = ${scriptJson(S)};`);
  };
  files['index.html'] = main(def, './', true);
  for (const lang of langs) files[`${lang}/index.html`] = main(lang, '../', false);
  // /collections/ lists the collections and /collections/<id>/ one collection's stories: bare in the default language,
  // and below each language's folder as the main page is
  if (S.collections) {
    files['collections/index.html'] = main(def, '../', true, 'collections');
    for (const lang of langs) files[`${lang}/collections/index.html`] = main(lang, '../../', false, 'collections');
    for (const c of S.collections) {
      files[`collections/${c.id}/index.html`] = main(def, '../../', true, 'collection', c);
      for (const lang of langs) files[`${lang}/collections/${c.id}/index.html`] = main(lang, '../../../', false, 'collection', c);
    }
  }
  files['404.html'] = notFound({ S, site, common, themeCss, ui });

  if (site.url) {
    const ats = [homeAt, ...(S.collections ? [listAt, ...S.collections.map(c => collectionAt(c.id))] : [])];
    files['sitemap-main.xml'] = urlset(ats.flatMap(at => langs.map(l => ({ loc: site.abs(at(l)), alternates: alternatesFor(site, langs, def, at) }))));
    files['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['sitemap-main.xml', ...S.stories.map(s => `${s.id}/sitemap.xml`)].map(f => `<sitemap><loc>${esc(site.abs(f))}</loc></sitemap>`).join('\n')}
</sitemapindex>
`;
    files['robots.txt'] = `User-agent: *\nAllow: /\n\nSitemap: ${site.abs('sitemap.xml')}\n`;
    const L = f => pick(f, def, def);
    files['llms.txt'] = [`# ${L(S.title)}`, '', ...(S.intro?.[def] ? [`> ${L(S.intro)}`, ''] : []),
      'Each story is one Markdown file per language: the title and summary, then every step with its date, text and sources, and last its glossary where it has one.', '',
      // a site with levels lists the stories under each level's name
      ...(S.levels ? S.levels.map(v => ({ title: L(v.name), stories: S.stories.filter(s => s.level === v.id).sort((a, b) => L(a.title).localeCompare(L(b.title), def)) })).filter(g => g.stories.length)
        : [{ title: 'Stories', stories: S.stories }]).flatMap(g => [`## ${g.title}`, '', ...g.stories.map(s => {
        const sl = storyLang(s, def), others = s.languages.filter(l => l !== sl);
        const also = others.length ? ` Also in ${others.map(l => `[${S.ui[l]?.name ?? l}](${site.abs(`${s.id}/${l}.md`)})`).join(', ')}.` : '';
        return `- [${pick(s.title, sl, s.defaultLanguage)}](${site.abs(`${s.id}/${sl}.md`)}): ${pick(s.summary, sl, s.defaultLanguage)}${also}`;
      }), '']),
      // each collection with the stories it holds, in its order
      ...(S.collections ? [`## ${S.ui[def].collections}`, '', ...S.collections.map(c => `- [${L(c.title)}](${site.abs(collectionAt(c.id)(def))}): ${[L(c.summary), `${c.stories.map(id => { const s = S.stories.find(x => x.id === id); return pick(s.title, storyLang(s, def), s.defaultLanguage); }).join('; ')}.`].filter(Boolean).join(' ')}`), ''] : [])].join('\n');
  }
  return files;
}

// GitHub Pages serves 404.html for any unknown path, at any depth, so its links start at the site root. The script
// reads the story and language from the path and shows the message in that language.
function notFound({ S, site, common, themeCss, ui }) {
  const def = S.defaultLanguage;
  const data = { root: site.root, languages: S.languages, defaultLanguage: def, title: S.title,
    ui: Object.fromEntries(Object.entries(ui).map(([l, u]) => [l, { not_found: u.not_found, dir: u.dir }])),
    stories: Object.fromEntries(S.stories.map(s => [s.id, { title: s.title, languages: s.languages, defaultLanguage: s.defaultLanguage }])) };
  return `<!doctype html>
<html lang="${def}" dir="${ui[def].dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(ui[def].not_found)}</title>
<link rel="stylesheet" href="${site.root}vendor/fonts.css">
<style>
${themeCss}
body{margin:0;background:var(--paper);color:var(--ink);font-family:"Public Sans","Helvetica Neue",Arial,sans-serif;line-height:1.5}
main{max-width:40rem;margin:0 auto;padding:4rem 1rem}
h1{font-family:"Fraunces",Georgia,serif;font-size:2rem;margin:0 0 1rem}
a{color:var(--accent)}
li{margin-bottom:.5rem}
</style>
</head>
<body>
<main>
<h1 id="msg">${esc(ui[def].not_found)}</h1>
<ul id="links"><li><a href="${esc(site.root)}${def}/">${esc(pick(S.title, def, def))}</a></li></ul>
</main>
<script>
${common}
const D = ${scriptJson(data)};
const path = decodeURIComponent(location.pathname), parts = path.slice(path.startsWith(D.root) ? D.root.length : 1).split('/').filter(Boolean);
const story = D.stories[parts[0]], asked = story ? parts[1] : parts[0];
const lang = (story ? story.languages : D.languages).includes(asked) ? asked : preferredLang(D.languages, D.defaultLanguage);
const home = D.languages.includes(lang) ? lang : D.defaultLanguage;
const L = field => pick(field, lang, D.defaultLanguage);
document.documentElement.lang = lang; document.documentElement.dir = D.ui[lang].dir;
document.title = $('msg').textContent = D.ui[lang].not_found;
$('links').innerHTML = (story ? \`<li><a href="\${esc(D.root + parts[0])}/\${story.languages.includes(lang) ? lang : story.defaultLanguage}/">\${esc(L(story.title))}</a></li>\` : '')
  + \`<li><a href="\${esc(D.root + home)}/">\${esc(L(D.title))}</a></li>\`;
</script>
</body>
</html>
`;
}
