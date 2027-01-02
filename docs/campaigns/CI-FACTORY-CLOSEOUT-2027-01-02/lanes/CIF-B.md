# CIF-B: Website-Bot takes semantic compiler 0.27.0

Binding pull request: #592 (`config/semantic-compiler.json`, 0.26.0 to 0.27.0). The binding engine owns it.

## Cause

`5ef1bbb3` is the new pin (0.27.0). `e50edfc1` is the old one (0.26.0), and the M1 evidence was made with it. The
engine moves the pin file only, and the repository states the pinned commit in other places too:

- C11-L8-8 requires the compiler in `m1-receipt.json` to be the pin. It passes at 0.26.0 and fails at 0.27.0.
- `regen-m1-evidence.yml` repeats the pin as `SCE_SHA` and stops before it generates anything when the two differ.

The compiler is not at fault. At 0.27.0 every realized file of every committed site keeps its bytes. Only the version
and receipt lines of the compile results move. C11-L8-9 reproduces the recorded output at both pins.

## Fix

1. `SCE_SHA` names the new pin.
2. `scripts/c11/recompile.ts` and `qualify-compiler.sh` write the compile results and the qualification record again.
3. The tests that pin the compiler, `DECISIONS.yaml` and `CAMPAIGN.yaml` move with it, as decision D-25 records.
4. The M1 evidence is committed byte for byte from the `m1-evidence` artifact of `regen-m1-evidence`.
5. The QAP-v1 evidence is generated again (see below).

## Order

The pin and the evidence have to reach `main` together, because C11-L8-8 compares them.

## Proof

- [x] C11-L8-8 at 0.26.0 passes and at 0.27.0 fails, with the same evidence
- [x] `recompile.ts` at 0.27.0: six sites, no realized file changes
- [x] `qualify-compiler.sh` at 0.27.0: two clean-root runs are identical
- [x] `regen-m1-evidence` in CI: three identical runs (run 53306393450), and its artifact committed
- [ ] C11-L8-8 and the evidence job are green in CI on the fix

## QAP-v1 evidence

`c11-m1-shell` binds `evidence/sce-gdr-02-quantumaipartners_com.v1` to the digest of a compile result that moves with the
pin. No CI job writes that evidence, so the repository's generator wrote it at `03b2501b`, as it did for 0.25.0:

```bash
npm run c11:evidence -- --site sce-gdr-02-quantumaipartners_com.v1 \
  --out docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1 \
  --realized realized/sce-gdr-02/quantumaipartners_com.v1
```

- Tools: node 22.24.0, npm 10.9.9, playwright 1.66.0, chromium 159.0.8154.112, axe-core 4.14.1, astro 7.4.14,
  sharp 0.35.6. Chromium is the version of the evidence it replaces. Playwright 1.66.0 expects build 1259, so a scratch
  `PLAYWRIGHT_BROWSERS_PATH` maps 1259 to the installed build 1243.
- It ran twice from clean clones, and every gate passed in both. The two outputs differ only in `volatile.json`.
- Against the evidence it replaces, only the digest of the compile result moves, and `volatile.json`. No screenshot changes.

## What CI leaves out

A pull request into the binding branch does not start the unit tests: `Node Test Suite` is skipped and Gate 5 does not run.
The pull request states the local results.
