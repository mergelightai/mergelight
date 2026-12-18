# Site content: blog posts and comparisons

Each Markdown file in `blog/` becomes a page at `/blog/<file name>/`, and each file in `vs/` a page at `/vs/<file name>/`.
`docgen/content.ts` builds them on each `npm run build`. A folder with no pages makes no index page and no links, so
the site only shows Blog or Comparisons once it has one. Files starting with `_` and README files are skipped.

The file name is the address: lower case words joined by dashes, like `ai-code-review-on-your-plan.md`.

## Frontmatter

Every file starts with a YAML block. The build stops with a list of problems if a field is missing or wrong.

```yaml
---
title: At most 60 characters
description: "140 to 160 characters. Quote it if it has a colon followed by a space."
date: 2026-12-18      # first published, YYYY-MM-DD
updated: 2026-12-20   # optional, defaults to date; the sitemap's lastmod
---
```

A comparison in `vs/` also needs:

```yaml
competitor: Name of the other tool
competitorUrl: https://example.com/
checkedAt: 2026-12-18   # the day the facts were checked against the sources
sources:
  - https://example.com/pricing
  - label: Their docs
    url: https://example.com/docs
```

## House rules the build checks

- No long dashes (— or –) in the title, description or text. Use a comma, a colon or a full stop.
- No `#` heading in the body: the title comes from the frontmatter, so sections start at `##`.
- No raw HTML: it shows as text. Tables are plain Markdown tables.

## What each page gets

- A plain Markdown copy at `/<folder>/<file name>.md`, linked from the page, and listed in `/llms.txt`.
- A social card at `/og/<folder>/<file name>.png`, drawn from the title.
- `BlogPosting` (blog) or `Article` (vs) structured data with breadcrumbs, author Mergelight.
- An entry in `/sitemap.xml` with the `updated` date.

The pages stay out of the docs search.
