<!-- L9_META: layer=documentation, role=changelog, status=active, version=1.0.0 -->
# Changelog

Every release has a section headed with its version and date. The release runner reads it.

## 3.2.0 - 2027-01-01

Sites gain two-sided lead forms, more ways to present a page and smaller photo copies, and a published site now states what it was checked against. The bot-interop contract stays at 1.12.0. Website-Bot is a build job in GitHub Actions, so this release is deployed to no server.

### Before you upgrade

- Reinstall the semantic compiler: the pin moves from 0.23.0 to 0.26.0. Run `scripts/c11/install-semantic-compiler.sh`.
- Existing DomainSpecs and presentation specs stay valid. Every new setting is optional.
- SEO-Bot and other users of the contracts need no change.

### Added

- Lead forms with several paths, such as one for each side of a market. A client names one lead form file in its inputs, and the contact page takes its paths, labels and texts from it. `scripts/lead-form.ts` also writes the setup sheet, the generator requests and a review page from the same file. Start from `examples/lead-form`.
- Contact pages can carry several inquiry forms, say plainly when none is connected yet, and draw the forms in the site's own style.
- Optional presentation settings: a floating bar, graded corners, a journey of scenes, a section's own action as the primary one, and pictures that load before the typefaces.
- Optional site content: footer groups, downloads, and a service area that is kept unpublished.
- Smaller copies of client photos for smaller screens. The client's own file is still published unchanged, as the largest size.
- A published site carries `.l9/site-qualification.json` when its run also built the canonical product: the source and build digests that passed the release checks, the compiler version, the authority revision and the Node version.
- `npm run site:product` states a client's site as canonical compiler sources, and `npm run quality:qualify` binds the check results to one exact built site. The client build, deploy and provision workflows now build each site both ways and stop unless the files are identical. For a run of your own, set `L9_SEMANTIC_AUTHORITY_ROOT` to do the same.
- An old `/sitemap.xml` address can be redirected to the sitemap index.
- The analytics check warns when a production build has a PostHog key but no project number, because SEO-Bot may then read no visits. Set `PUBLIC_POSTHOG_PROJECT_ID`.

### Changed

- Structured data describes the business and its offices only as the client declares them and the pages show them. Earlier sites could name an office in the wrong region. Each indexable page also carries its own breadcrumb trail. Sites built before this release keep the old data until they are built again.
- The release package leaves out the client example files that are new since 3.1.0: the photo copies, the chosen design and the site statements of two client sites. They stay in the repository, and no command in the package needs them. A check on every pull request keeps further client files out.

### Fixed

- Phones no longer receive the client's full-size photo for a backdrop.
- A site that does not use the matching form style no longer declares an address it does not serve.
- Crawled pages are read correctly when they contain escaped markup, unusual link schemes or loosely written script tags. Links to `data:` and `vbscript:` addresses no longer count as leading somewhere.
- Files with improvement data, provisioning backups and the campaign store are opened and written more safely, and the campaign store is readable by its owner only.
- The motion check draws a page again before it reports two renders as different.
- The line references in the integration inventories are correct again, and every pull request now checks them.
- The validation executor no longer calls a failed check a timeout because its output contains that word, and its report names the failing tests.
- Dependency updates for `minimatch`.

## 3.1.0 - 2026-12-25

The first tagged release. It ships on the same bot-interop contract, 1.12.0, as SEO-Bot 2.1.0. Website-Bot is a build job in GitHub Actions, so this release is deployed to no server.

### Added

- `.l9/release.json`: the organization's release runner can release this repository.
- `package.json` lists what the release package carries: the factory, its templates and its contracts. Without the list it carried 134 MB of evidence and reports from `docs/`.
