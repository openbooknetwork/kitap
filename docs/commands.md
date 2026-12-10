# Commands

```
kitap build [--strict [--no-store]] [--local-assets] [--changed] [--only <story>] [--story <id>] [--out <dir>]
kitap check <story> [page id ...] [--places]
kitap check collections
kitap dev [--story <id>] [--out <dir>] [--port <n>]
kitap i18n [<lang>] [--story <id>] [--stale | --stamp | --check]
kitap image <file or url> <name> --caption <text> [--credit <text>] [--source <url>] [--story <id>]
kitap image-candidates <story> --queries <file> [--limit <n>] [--pages <id,id>] [--out <name>]
kitap sources <story>
kitap worktree <story>
kitap rehash | kitap upload [--story <id>] [--dry-run] | kitap deploy [--dry-run]
```

An engine's own binary runs the same commands with its engine, `harita build` for instance, and adds its own. A page
without a text in a language shows the default language's text. `--strict` fails on a missing translation, a page text
included, or an object the store lacks; `--local-assets` shows the files on this machine before they are uploaded.
`--strict --no-store` runs every strict check and leaves the store unasked, for a story whose images are not uploaded
yet. `dev --story <id>` watches that story's folder and `content/shared/` alone, so several servers on one machine
stay inside its limit of file watchers.

`i18n` writes a language's catalogues with the source text above each key. `--stale` then writes
`.cache/kitap/stale/<story>/<lang>.yaml` per story: the paragraphs and strings whose source changed since the last
stamp, each with the new source and the current translation, and what has no translation yet. A translator sent to
update a story reads that list in place of the story. `--stamp` records the hash of the source behind every translated
paragraph and string in `i18n/stamps/<lang>.yaml` of the story, of each folder it uses and of the site. Run it after a
review. Without a language, either flag covers every language from one build.

`kitap i18n <lang> --story <id> --check` compares the story's translation with its source and prints each problem, or
`ok`. A page's text has the source's `@image` lines, link ids, count of paragraphs and headings, and every four digit
number of the source in any script's digits. Every key of the story's catalogue and of the catalogues of the folders
it uses has a value.

`kitap check collections` prints every problem in the files of `collections/`, or `ok`: a file whose fields do not
read, a story no folder holds, a story listed twice, two files of one id, a file that is no `<id>.yaml`, a cover that
names a story outside the collection or one without a cover, and a title
or summary without the site's default language. A draft in a collection is said and is no problem.

`check` then runs the book's own checks. Each `plugins/checks/<name>.mjs` of the book exports a function as its
default, and `check` calls them in the order of their names and prints each line a function returns as a problem,
under the check's name:

```js
// plugins/checks/words.mjs
export default ({ root, story, dir, pages, rel, loadYaml, note }) => []; // the problems, one line each
```

`dir` is the story's folder and `pages` lists its pages as `{ id, dir, checked }`. `checked` is true for the pages the
command names, and for every page when it names none. `rel(file)` gives a path from the book's root, and
`loadYaml(file)` reads a yaml file. `note(line)` prints a line for a person to weigh: it is printed under the check's
name as a note, and the check still ends `ok`.

`image-candidates` searches Wikimedia Commons for each page of a story and downloads what it finds to
`<story>/.candidates/<page>/`, listed with author, license and source in `.candidates/index.yaml`. The queries file is
keyed by story, then page: `{ queries: [search terms], articles: [Wikipedia titles or URLs], files: [Commons files]
}`. A file the book holds already is listed with `held: <id>`. `kitap image <url>` adds a chosen one.

`sources` downloads the reading a story is written from. Each `<name>.urls` file of the story folder lists URLs, one
per line with `#` for comments, and its files go to `.<name>/` beside it: `references.urls` fills `.references/`. A
Wikipedia article is saved as `<Title>.wiki`, its wikitext, and `<Title>.infobox.txt`. A PDF is saved as it is, with a
`.txt` beside it where `pdftotext` is installed (`brew install poppler`). Any other page is saved as its text. A file
that is there is kept, so a page saved from a browser under the name the command prints counts as fetched. A site
that takes the command for a bot answers with a check in place of the page. The command reports such a page as
failed, moves one an earlier run kept aside as `<file>.bot-check`, and refuses one saved by hand.

`worktree` makes a git worktree for a story and sets it up. A story is made on the branch named by its id, and the
worktree is the folder `<book>-<story>` beside the main checkout, which stays on `main`. A branch that is there is
used, one on `origin` alone is tracked, and a new one starts from `main`. The files of the story's folder and of
`content/shared/` that git ignores in the main checkout, such as `.references/` and the images, are cloned into the
worktree where it has none. The main checkout keeps its own: `git worktree remove` deletes a worktree's ignored
files, so save them before you remove one. Then `npm ci` runs there, and the book's own setup where its
`package.json` has a script `worktree`: it runs as `npm run worktree -- <story>`, with `KITAP_MAIN`, the main
checkout's folder, and `KITAP_STORY`. A second run goes on where the first stopped.
