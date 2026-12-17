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
    }
  ]
}
```

- **ignore**: gitignore-like syntax (`*`, `**`, `?`, `!` negation, trailing `/`
  for directories, leading `/` or inner `/` anchors to the repo root).
  Combined order (last match wins): main repo `.content-reposignore` →
  this repo's root `.content-reposignore` → config `ignore` → rule `ignore`.
- **rules[].from**: a file, a directory (relative paths are preserved under
  `to`), or a glob (`posts/**/*.md` preserves paths after the non-glob prefix).
- **rules[].to**: target directory, must stay under `src/content/`.
- **rules[].mode**:
  - `copy` — add files; a path already written by another rule/repo is an error.
  - `merge` — overlay files; existing paths are overwritten (last wins).
  - `replace` — clear the target directory first, then copy.
- Dotfiles, `.git/`, symlinks, `.gitkeep`, `.content-reposignore`,
  `.rope.json` and `.rope/` are never copied as content.
- `id` (top-level or in the `CONTENT_REPOS` item) is sha256-hashed and
  truncated to 8 hex chars in checkout logs (`[repo/<8 hex>]`); without an id
  the log falls back to the sorted repo index (`[repo/1]`). The raw id is never
  printed.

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
  detailed payload: repository, url, ref, sha, pusher, compare, head commit,
  commit list and added/modified/removed files.
- **Private repo**: sends the default fixed event type `locked-posts-update`
  (override with variable `PRIVATE_EVENT_TYPE`) with a minimal payload
  `{ event, visibility, rope_id, ref, sha }`.

`rope_id` is read from `env.ROPE_ID` (repository variable `ROPE_ID`), falling
back to the config `id`, then sha256-hashed and truncated to 8 hex chars; the
raw id is never sent or logged.
