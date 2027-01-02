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

## Order

The pin and the evidence have to reach `main` together, because C11-L8-8 compares them.

## Proof

- [x] C11-L8-8 at 0.26.0 passes and at 0.27.0 fails, with the same evidence
- [x] `recompile.ts` at 0.27.0: six sites, no realized file changes
- [x] `qualify-compiler.sh` at 0.27.0: two clean-root runs are identical
- [x] `regen-m1-evidence` in CI: three identical runs (run 53306393450), and its artifact committed
- [ ] C11-L8-8 and the evidence job are green in CI on the fix
