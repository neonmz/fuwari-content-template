# Fuwari Content Template

A template content repository that describes itself to the Fuwari blog build
through a **Content Rope** self-description config. The main site repo clones
this repo during CI and applies the rules below.

## Files

```text
.rope.json                      # base config (version / id)
.rope/10-ignore.json            # config fragment: ignore patterns
.rope/20-rules.json             # config fragment: copy rules
.github/workflows/notify-content-consumers.yml
posts/                          # your posts
changelog/                      # your changelog entries
taxonomy/                       # per-language tag/category translations
templates/changelog/            # per-language changelog body templates
scripts/new-post.js             # create a new post under posts/
scripts/new-changelog.js        # create a new changelog entry under changelog/
scripts/generate-taxonomy.js    # collect tags/categories from posts into taxonomy/
package.json                    # pnpm script shortcuts
.gitignore
```

Config can be split across `.rope.json` and any `*.json` files under `.rope/`.
Fragments are sorted by filename and deep-merged in order: objects merge,
arrays concatenate (so multiple fragments can each add `ignore` / `rules`),
later scalars win. Config files themselves are never copied into the site.

## Config reference

```jsonc
{
  "version": 1,
  "id": "my-content-rope",
  "ignore": ["README.md", "drafts/", "*.draft.md", "!drafts/keep.md"],
  "rules": [
    {
      "from": "posts",                  // file / directory / glob (*, **, ?)
      "to": "src/content/posts",        // destination directory under src/content
      "mode": "copy",                   // copy | merge | replace (default copy)
      "as": "renamed.md",               // optional rename, single-file rules only
      "ignore": ["**/*.tmp"]            // optional rule-local ignore
    },
    {
      "from": "taxonomy",               // optional: content-repo taxonomy overrides
      "to": ".build-cache/taxonomy",    // collected into {rope}/<lang>.json
      "mode": "merge",
      "isolate": true                   // optional: write to <to>/<rope>/
    }
  ]
}
```

- **ignore**: gitignore-like syntax (`*`, `**`, `?`, `!` negation, trailing `/`
  for directories, leading `/` or inner `/` anchors to the repo root).
  Rule-level `ignore` is appended after config `ignore` (last match wins).
- **rules[].from**: a file, a directory (relative paths are preserved under
  `to`), or a glob (`posts/**/*.md` preserves paths after the non-glob prefix).
- **rules[].to**: target directory, must stay under `src/content/` or
  `.build-cache/`.
- **rules[].isolate**: when `true`, files are written into `<to>/<rope>/`
  (hashed repo id, or `repo-<n>` without an id) so each repo keeps a separate
  subtree; the target base directory is cleared once per checkout before
  writing. Default is `false`.
- **rules[].mode**:
  - `copy` — add files; a path already written by another rule/repo is an error.
  - `merge` — overlay files; existing paths are overwritten (last wins).
  - `replace` — clear the target directory first, then copy.
- Dotfiles, `.git/`, symlinks, `.gitkeep`, `.rope.json` and `.rope/` are never
  copied as content.
- `id` (top-level or in the `CONTENT_REPOS` item) is sha256-hashed and
  truncated to 8 hex chars in checkout logs (`[repo/<8 hex>]`); without an id
  the log falls back to the sorted repo index (`[repo/1]`). The raw id is never
  printed.

## Taxonomy translations

A content repo can ship its own tag / category translations. Files under
`taxonomy/` are copied by the `.build-cache/taxonomy` rule (with
`"isolate": true`) into `.build-cache/taxonomy/{rope}/` and merged with the
site's built-in tables at build time.

One JSON file per language, named after the language code:

```json
{
  "tag": {
    "demo": "演示",
    "service worker": "Service Worker"
  },
  "category": {
    "demo": "演示"
  }
}
```

- Keys are the original tag/category text in **lowercase** (matching the site's
  lookup: `name.trim().toLowerCase()`).
- An empty string `""` means "untranslated"; the site ignores it and falls back
  to the built-in table or the original text.
- Multiple repos / files merge in sorted order; later non-empty values win.
  Content-repo values override the site's built-in defaults.

### Scripts

```bash
pnpm new-post -- <name>           # create posts/<name>.md
pnpm new-changelog -- [name]      # create changelog/<name>.md
pnpm generate-taxonomy            # generate / update taxonomy/<lang>.json
```

`new-post` and `new-changelog` follow the same layout rules so the site can
group language versions:

```text
no --lang, no --bundle  ->  <dir>/<name>.md            (lang: en)
--bundle, no --lang     ->  <dir>/<name>/index.md      (lang: en)
--lang zh_CN,en         ->  <dir>/<name>/zh_CN.md, <dir>/<name>/en.md
```

```bash
pnpm new-post -- my-post                                  # posts/my-post.md (en)
pnpm new-post -- my-post --bundle                         # posts/my-post/index.md
pnpm new-post -- my-post --lang zh_CN,en --tags site,demo
pnpm new-changelog                                        # changelog/<today>.md (en)
pnpm new-changelog -- 2026-12-18 --type feature           # date-like name → no title
pnpm new-changelog -- 2026-12-18 --bundle                 # bundle entry, index.md
pnpm new-changelog -- v1.4.0 --title "Release 1.4.0" --lang zh_CN,en
```

- `--lang` accepts comma-separated codes (repeatable). When omitted, a single
  `en` version is generated as a flat file (`<name>.md`); `--bundle` switches
  that single-language layout to `<name>/index.md`. When `--lang` is given,
  one `<name>/<lang>.md` file is created per language. Existing files are
  never overwritten.
- Date-like changelog names (`YYYY-MM-DD` or `YYYY/MM/DD`) omit `title`, so the
  site falls back to displaying the date; other names use the name as the
  default title.
- `new-changelog` `--time` accepts `HH:mm` / `HH:mm:ss` with optional `Z` /
  `+08:00` / `+0800` timezone (default: local time with seconds and the
  device's timezone offset, e.g. `17:15:09+08:00`).
- Encryption options (both scripts): `--encrypt` adds `algorithm` +
  `password` frontmatter; `--algorithm <name>` (default `aes-256-gcm`) and
  `--password <value>` imply `--encrypt`. When no password is given, a random
  UUID placeholder is generated — replace it before publishing and only keep
  passwords in a private content repo.
- Other options: `new-changelog` has `--date`, `--version`, `--description`,
  `--image`, `--tags`, `--category`, `--type` (`feature` / `fix` /
  `improvement` / `breaking` / `maintenance`), `--pinned`, `--draft`,
  `--translation-key`; `new-post` has `--date`, `--updated`, `--title`,
  `--description`, `--image`, `--tags`, `--category`, `--draft`,
  `--translation-key`; both support `--help`.
- `new-changelog` body templates live in `templates/changelog/<lang>.md`
  (`zh_CN.md`, `en.md`, … for all supported languages), falling back to
  `templates/changelog/default.md` when a language has no template file.
  `--template <file>` overrides the template for all generated files; the
  template only provides the Markdown body, frontmatter stays generated by the
  script. `templates/` is ignored by `.rope/10-ignore.json` and never copied
  to the site.
- Generated changelog files live under `changelog/`, which
  `.rope/20-rules.json` copies to `src/content/changelog`.

`generate-taxonomy` scans `posts/` and `changelog/` for `tags` and `category`
frontmatter and writes taxonomy template files:

- Existing non-empty translations are **never overwritten**.
- Existing keys that no longer appear in posts / changelog are kept.
- New keys are added with `""`.
- By default it generates / updates templates for all supported site
  languages. Pass `--lang zh_CN,en` to target specific languages explicitly,
  or `--posts <dir>` / `--changelog <dir>` / `--out <dir>` to override the
  directories.

## Rebuild notification

`.github/workflows/notify-content-consumers.yml` dispatches a
`repository_dispatch` to the site repo on push to `main`.

Set these in this content repo (Settings → Secrets and variables → Actions):

| Name | Type | Meaning |
| --- | --- | --- |
| `PUBLIC_REPOS` | secret | JSON array of target site repos, e.g. `["owner/site"]` |
| `PUBLIC_REPO` | secret | single target site repo (used when `PUBLIC_REPOS` is empty) |
| `PUBLIC_REPO_TOKEN` | secret | token with `repository_dispatch` permission on the site repo |
| `ROPE_ID` | variable | your repo's own id (fallback: `id` in `.rope.json` / `.rope/*.json`) |

Behavior on push:

- **Public repo** (`github.event.repository.private == false`): sends event
  type `content-update` (override with variable `PUBLIC_EVENT_TYPE`) with a
  detailed payload: `event`, `visibility`, `rope_id`, `repository`, `url`,
  `ref`, `sha`, `pusher`, `compare`, and `changes` (`head_commit`, `commits`,
  `changed`). GitHub allows at most 10 top-level `client_payload` properties,
  so the change details are grouped under `changes`.
- **Private repo**: sends the default fixed event type `locked-posts-update`
  (override with variable `PRIVATE_EVENT_TYPE`) with a minimal payload
  `{ event, visibility, rope_id, ref, sha }`.

`rope_id` is read from `env.ROPE_ID` (repository variable `ROPE_ID`), falling
back to the config `id`, then sha256-hashed and truncated to 8 hex chars; the
raw id is never sent or logged.
