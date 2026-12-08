# C11 L6 6c compiler-realization fixture (test input only)

This fixture exercises `CompilerRealizationStage` on the inputs that L6 6a qualified at the pinned compiler. It is not a customer-site template, and no customer site is realized from it.

- **Reused pins.** It uses the SCE-GDR-01 QAP DomainSpec envelope, the SEO-Bot content package, the compilation profile, and the templates and asset from `templates/sce-gdr-01/`. Their pins are copied from `semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml`. The closed SCE-GDR-01 witness itself is not touched.
- **Shell files.** `shell/` holds minimal, static stand-ins for the nine shell files that `validateGeneratedSite` requires (seam-design gap G-03). Without them the factory's own validator refuses any compiler tree. The real shell templates are L3's (`templates/sce-gdr-02/`).
- **Page paths.** Route pages are requested at `src/pages/<slug>/index.astro`, the path the validator requires.

Regenerate the request with `node --import tsx tests/fixtures/c11-compiler-realization/build-request.ts` after any pinned input changes.
