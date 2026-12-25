<!-- L9_META: layer=documentation, role=changelog, status=active, version=1.0.0 -->
# Changelog

Every release has a section headed with its version and date. The release runner reads it.

## 3.1.0 - 2026-12-25

The first tagged release. It ships on the same bot-interop contract, 1.12.0, as SEO-Bot 2.1.0. Website-Bot is a build job in GitHub Actions, so this release is deployed to no server.

### Added

- `.l9/release.json`: the organization's release runner can release this repository.
- `package.json` lists what the release package carries: the factory, its templates and its contracts. Without the list it carried 134 MB of evidence and reports from `docs/`.
