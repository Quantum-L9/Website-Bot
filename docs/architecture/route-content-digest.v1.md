# Route content digest v1

`l9.route-content-digest/v1` is what one page of a released site says, as one SHA-256 digest. The
handoff carries one per page (`release.routes[].content_digest`). SEO-Bot compares the digests of two
production releases to see whether the page a proposal names changed at all. It never interprets one.

Code: `src/validation/route-content-digest.ts`. The page is read in the browser that validates the
build (`src/validation/rendered-site.ts`), after it loaded and its images settled, at every viewport of
the run (desktop 1440 px and mobile 390 px).

## What is covered

| Part | Read from |
|---|---|
| `title` | the document title |
| `description`, `robots` | the `content` of the two `<meta>` tags; `robots` in lower case |
| `headings` | every `h1` to `h6` in order: its level and its text |
| `text` | the text nodes of the body in order, joined by spaces |
| `links` | the `href` of every link in order, as written |
| `image_alts` | the alternative text of every image in order; `null` when it has none |
| `json_ld` | every JSON-LD block, parsed and written with sorted keys |

Headings, text, links and images count when the page lays them out at that width: an element with
`display: none` is left out with all it holds. The body of a closed `<details>` counts, because a reader
can open it. Scripts, styles, `<noscript>` and `<template>` never count.

The menu and the footer are part of every page. A release that renames a menu entry, or adds a page to the
menu, therefore changes every page, and SEO-Bot cannot tell that apart from a change to the page itself.

## What is left out, so that the same site built twice agrees

- White space: runs become one space.
- The last year of a copyright line, which is the year of the build. The start of a range stays. A year is
  19xx or 20xx.
  - After `©`, with up to 60 characters of name between: `© 2026`, `© 2019-2026`, `© Acme, Inc. 2026`. No
    digit may stand between, and no sentence may end there.
  - After `Copyright` or `(c)`, which are also ordinary text, only when the year follows at once and then
    a capital letter, "all rights" or nothing: `Copyright 2026 Acme`, `(c) 2026 Acme`. So `(c) 1500` and
    `(c) 2500` differ, and so do `(c) 2000 square feet` and `(c) 2050 square feet`.
- The hash in `/_astro/<name>.<hash>.<ext>`, in links and in JSON-LD.
- `dateModified` in JSON-LD.
- Class names, attributes, nonces, file names of styles and scripts, image files, and style. A heading
  shown in capitals by CSS is the same heading.

The canonical address, response headers, redirects and page speed are not covered either. SEO-Bot does
not judge proposals about those by this digest.

## The digest

Canonical JSON is `canonicalJson` of bot-interop: keys sorted, no white space.

```text
render(viewport) = sha256(canonicalJson({schema, title, description, robots, headings, text, links, image_alts, json_ld}))
content_digest   = sha256(canonicalJson({schema, renders: {<viewport name>: render(viewport), ...}}))
```

`schema` is `l9.route-content-digest/v1`. The path is not part of the digest.

A page that could not be read at one of the viewports has no digest. The handoff then carries no
`release` at all: a missing page would look like a removed one.

## Changing it

A change to anything above, a viewport included, changes every digest, and every page would look changed
to SEO-Bot. It needs a new schema id in bot-interop, in both repositories. A test pins the digest of
known content.
