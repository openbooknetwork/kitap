// Sözlük, the glossary. A book keeps its entries in content/shared/glossary/<id>/: entry.yaml, text/<lang>.md and
// the catalogues of its strings. A page binds a word to an entry with [word](#id), and a story's glossary is every
// entry its pages bind. The reader opens an entry beside the page, and finds them all after the story's last page.
import fs from 'fs';
import path from 'path';
import { marked } from 'marked';
import { z, Translatable, Lang, ImageNames } from './schema.mjs';
import { loadCatalogues, translator } from './i18n.mjs';
import { isEntry } from './folders.mjs';

// a word bound to an entry by its id: [filleri](#war-elephant)
export const TERM = /\[([^\]]+)\]\(#([^)\s]+)\)/g;
// one link inside the text of another, of either kind
export const NESTED = /\[[^\]\n]*\[[^\]\n]*\]\([@#][^)\s]*\)[^\[\]\n]*\]\([@#]/;
export const TERM_ID = /^[a-z0-9][a-z0-9-]*$/;
// the most words one text of a page binds
export const TERMS_PER_PAGE = 3;
// the address under the story's folder that every glossary file and link shares, and an entry's anchor in it
export const GLOSSARY_ID = 'glossary';
export const termAnchor = id => `term-${id}`;
export const termLink = (lang, id) => `${lang}/${GLOSSARY_ID}/#${termAnchor(id)}`;

export const Entry = z.object({ title: Translatable, sources: z.array(Translatable).default([]), default_language: Lang.default('en') }).strict();

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ENTRY_WAITS = '**? ENTRY PLACEHOLDER ?** The text of this glossary entry is not written yet.\n';
const textDir = l => { const loc = new Intl.Locale(l); return (loc.getTextInfo?.() ?? loc.textInfo).direction; };

// The words a text binds, as the page shows them: each link becomes an <a> to the entry in the story's glossary.
// bind(name, id) is told of every one.
export const bindTerms = (md, lang, bind) => md.replace(TERM, (_, name, id) => {
  bind(name, id);
  return `<a class="term" href="${esc(termLink(lang, id))}" data-term="${esc(id)}">${name}</a>`;
});

// The entries a story's pages bind. bound gives, per entry id, the indexes of the pages that bind it and the first
// text that does. p is the build's project and h its helpers of readContent. Returns the entries by id in the order
// of their ids, the Markdown of each for the export, the images they show, their folders for kitap i18n, and the
// ids that wait for a folder or a text.
export function readGlossary({ p, langs, bound, h }) {
  const { rel, readYaml, loadYaml } = p, { fail, attempt, library, resolveImage, hasImage, figure, commonImages, warn, ordinals, PLACE } = h;
  const dir = path.join(p.content, 'shared', GLOSSARY_ID);
  const lib = bound.size ? library(dir, isEntry, TERM_ID, 'a glossary entry folder is named by its id: lowercase letters, digits and dashes') : new Map();
  const entries = {}, markdown = {}, images = new Set(), folders = [], waiting = [];
  const scope = { imageDirs: [commonImages] };
  // The book's names of entry images: an entry's text names an image by a name of its own, and images.yaml of the
  // glossary gives the folder that shows it, or none. The entry keeps the name, so its text is not rewritten when
  // an image is found or swapped. A folder's id is never looked up.
  const namesFile = path.join(dir, 'images.yaml');
  const imageNames = bound.size && fs.existsSync(namesFile) ? readYaml(namesFile, ImageNames) : {};
  for (const id of [...bound.keys()].sort()) attempt(dir, () => {
    const { pages, at } = bound.get(id), full = lib.get(id);
    const same = text => Object.fromEntries(langs.map(l => [l, text]));
    if (!full) {
      if (p.strict) fail(at, `[…](#${id}) binds a word to "${id}", and ${rel(dir)}/ has no entry of that name`);
      waiting.push({ id, at });
      entries[id] = { title: same(id), html: same(marked.parse(ENTRY_WAITS)), sources: same([]), pages };
      markdown[id] = same(ENTRY_WAITS);
      return;
    }
    const file = path.join(full, 'entry.yaml'), m = readYaml(file, Entry), def = m.default_language;
    const t = translator({ langs, defaultLang: def, catalogues: loadCatalogues(path.join(full, 'i18n'), langs, loadYaml), where: rel(file), fail });
    const title = t.tr(m.title, 'entry.title');
    const sourceTexts = m.sources.map((x, i) => t.tr(x, `entry.sources.${i}`, { shared: true }));
    const textOf = l => { const f = path.join(full, 'text', l + '.md'); return fs.existsSync(f) ? [f, fs.readFileSync(f, 'utf8')] : null; };
    const html = {}, md = {}, texts = {}, fallbacks = [];
    for (const lang of langs) {
      let found = textOf(lang), fallback = false;
      if (!found && lang !== def) { found = textOf(def); if (found) { fallback = true; fallbacks.push(lang); } }
      if (!found) {
        if (p.strict) fail(rel(full), `text/${def}.md is missing`);
        if (!waiting.some(w => w.id === id)) waiting.push({ id, at: rel(full) });
        found = [path.join(full, 'text', `${def}.md`), ENTRY_WAITS]; fallback = true;
      } else if (fallback && p.strict) fail(rel(full), `text/${lang}.md is missing`);
      const [textFile, source] = found, where = rel(textFile);
      if (!fallback) texts[lang] = source;
      if (source.search(PLACE) >= 0) fail(where, 'an entry is on no page, so it has nothing for a [word](@id) link to point at');
      if (source.search(TERM) >= 0) fail(where, 'an entry binds no other entry: write the word without its [word](#id) link');
      md[lang] = source.replace(/^(@image\s+)(\S+)(\s*)$/gm, (_, head, ref, tail) => {
        const name = hasImage(ref) ? undefined : imageNames[ref];
        if (name === 'none') return '';
        const im = name ? resolveImage(scope, name, `${where}, named ${ref} in ${rel(namesFile)}`, { waits: false }) : resolveImage(scope, ref, where);
        if (!im) return '';
        images.add(im);
        return head + im + tail;
      });
      const out = marked.parse(ordinals(md[lang].replace(/^@image\s+(\S+)\s*$/gm, (_, im) => `\n${figure(im, lang)}\n`)));
      html[lang] = fallback ? `<div lang="${def}" dir="${textDir(def)}">${out}</div>` : out;
    }
    if (fallbacks.length) warn(`glossary entry "${id}" has no ${fallbacks.join(', ')} text, it shows the ${def} text`);
    entries[id] = { title, html, sources: Object.fromEntries(langs.map(l => [l, sourceTexts.map(x => x[l])])), pages };
    markdown[id] = md;
    folders.push({ kind: 'entry', id, dir: rel(full), defaultLang: def, translator: t, texts });
  });
  return { entries, markdown, images: [...images], folders, waiting };
}
