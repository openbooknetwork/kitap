# Writing an engine

An engine is a package whose default export is a module with an id and hooks. Kitap resolves `engine: <id>` of
site.yaml to `@openbooknetwork/<id>` in the project's packages, else to `plugins/engines/<id>.mjs`.

```js
export default {
  id: 'beden',
  dir: PKG,                                        // the package folder, where its libraries resolve from
  schemas: { story: StoryBody, page: PageBody },   // zod objects for the fields under the engine's key
  ui: new URL('./i18n/', import.meta.url),         // strings laid over kitap's: hint, tab_map, map_data, ...
  client: { script: URL, styles: URL, module: true, libraries: [[pkg, file]], imports: { three: [pkg, folder, file] } },
  read: {
    story(story, ctx) {},              // the story's own files; returns the state the other hooks read as ctx.state
    folder(dir, scope, ctx) {},        // files in shared/ and in a page's folder
    include(dir, scope, ctx) {},       // an include.yaml in the page tree: returns a page or group node, or null
    prepare(ctx) {},                   // after every folder is read, before the pages
    page(fields, { dir, at, own, pid, scope, core }, ctx) {}, // returns { data, links, credits }
    finish({ story, pages, texts, images, coverImage }, ctx) {}, // returns { images, warnings, folders }
  },
  bundle(content, ctx) {},             // returns { data, families, credits }: data goes to the viewport under the id
  objects(content, ctx) {},            // returns { groups: { dir: [keys] }, ... }: what the store must hold
  make({ stories, cache, out, log }) {}, // writes each object to out/<key>, for --local-assets and upload
  site({ root, cache, strict, log, stories, fail }) {}, // checks across the stories before the build
  describeObjects(keys) {},            // the objects in words, for messages
  home: { script: URL, libraries: [pkg], place(story) {}, config() {} }, // the engine's view on the main page
};
```

`ctx` carries the project's readers (`readYaml`, `readJson`, `library`, `resolveImage`, `translatorFor`), the story's
translator `T`, `fail`, `attempt`, `warn`, the `scope` factory and the `storyScope`, and for an engine that includes
pages, `walk`, `pagesIn` and `readPage`. A `links` object answers the text's `[word](@id)` links: `has(id)`,
`attr(id)`, `missing(name, id)` and `names(lang)`.

The client script sets `window.KITAP_ENGINE = host => ({ show, lang, theme, resize, escape, point, highlight })` and,
as a module, dispatches `kitap-engine` once set. `host` carries the bundle `B`, the stage's elements under `el`,
`here()`, `lang()`, `L`, `T`, `css`, `pref` and the shell's other helpers. The engine owns everything inside `el.map`,
the legend and the view group; the shell owns the contents, the text, the tabs and the lightbox. `el.extra` is a box
at the top of the text, under the page's title, that phones show: an engine puts there what belongs with the text,
such as a battle's card. `showText(el)` switches a phone to the text and scrolls to `el`. `lead(text)` writes the line
beside the story's title that says how the picture is used, and `lead()` puts the `hint` string back. The shell styles
callouts an engine draws in `el.map`: a `.callouts` layer of `.co` name boxes over an SVG of lines, with
`.callouts-on` on `el.map` hiding the markers' own names.

The main page lists the stories, each row a link to its story, and beside the list shows the story in hand: the one
under the pointer or the keyboard, with its cover and summary. A wide screen holds the whole page and the list alone
scrolls; a narrow one shows each summary under its title. An engine with `home` has a box above the cover for a view
of its own, such as a globe. `place(story)` gives what the view shows for one story from its story.yaml, read at every
build, and `config()` what the script needs once. The main page adds the libraries `home.libraries` names among
`client.libraries`, then `script`, once it has loaded and only on a wide screen. The script takes `window.KITAP_HOME`:
`mount` is the box, `config` the engine's own, and `view({ show(place, story) })` hands back the view, which the page
calls for the story in hand, a moment after the pointer settles on it.

The test engine in `test/engines/plain.mjs` shows the least an engine needs.
