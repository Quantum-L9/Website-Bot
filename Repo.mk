# Website-Bot repository-owned Make implementation (Repository Execution V2).
#
# The root Makefile is the generated l9-ci-core `make-v2` facade (never edit
# it; regenerate with `python3 -m tools.l9_repo --workspace <repo> reconcile`
# from an l9-ci-core checkout). It includes this file and routes
#   setup -> repo-setup   validate  -> repo-validate
#   check -> repo-check   test-fast -> repo-test-fast   test -> repo-test
# Do not define help, setup, validate, check, test-fast or test here: the facade owns
# them. SHELL and .DEFAULT_GOAL are the facade's too. Everything else below is
# this repository's own command surface (`make commands` lists it).

# Organization CI (`Analyze (central Core)`) runs the four phases on the hosted
# runner without setting up Node, and Website-Bot requires Node >= 22.19.0
# (package.json engines). Prefer the runner's hosted-toolcache Node 22 when it
# exists; elsewhere the Node already on PATH is used and repo-setup checks it.
NODE22_BIN := $(lastword $(sort $(wildcard /opt/hostedtoolcache/node/22.*/x64/bin)))
ifneq ($(NODE22_BIN),)
export PATH := $(NODE22_BIN):$(PATH)
endif

# The repository test runner disables agent memory for the local scopes; the
# phases below use it so `make test` matches the repository's own gates.
SITE_TESTS := node scripts/run-site-factory-tests.mjs

# The suites that realize a site run the pinned semantic compiler, named by
# L9_SEMANTIC_COMPILER_ROOT (the workflows install, verify and export it). Where it is not set,
# a checkout the installer already put at its default root is used, so `make repo-c11-m2` (or
# scripts/c11/install-semantic-compiler.sh) followed by `make test-fast` needs no export. With
# neither, those suites fail typed (COMPILER_UNAVAILABLE); they are never skipped.
ifndef L9_SEMANTIC_COMPILER_ROOT
SEMANTIC_COMPILER_DEFAULT_ROOT := $(or $(RUNNER_TEMP),$(TMPDIR),/tmp)/l9-semantic-compiler-engine
ifneq ($(wildcard $(SEMANTIC_COMPILER_DEFAULT_ROOT)/.git),)
export L9_SEMANTIC_COMPILER_ROOT := $(SEMANTIC_COMPILER_DEFAULT_ROOT)
endif
endif

# ── make-v2 ABI leaves (Repository Execution V2) ────────────────────────────
# Each reuses a gate the repository's own CI already runs green
# (.github/workflows/ci.yml Gate 5 and pr-check below); none adds a second
# implementation.
.PHONY: repo-setup repo-validate repo-check repo-test-fast repo-test

# On a CI runner it also installs the pinned semantic compiler at its default root, which the
# test phases then find: a runner that only calls setup and test has no other step to do it.
repo-setup: ## Install Node dependencies, the Playwright Chromium the tests render with and, in CI, the pinned compiler
	@node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 19)) { console.error(`repo-setup: Node >= 22.19.0 required, found ${process.versions.node}`); process.exit(1); }'
	npm ci --no-audit --no-fund --ignore-scripts
	npm rebuild better-sqlite3
	npm --prefix packages/bot-interop ci --no-audit --no-fund --ignore-scripts
	@if [ -n "$${CI:-}" ]; then \
		npx --no-install playwright install --with-deps chromium && \
		bash scripts/c11/install-semantic-compiler.sh; \
	else \
		npx --no-install playwright install chromium; \
	fi

repo-validate: ## Non-mutating contract validation (spec, evidence schemas, boundaries, LLM wiring)
	npm run normalize-spec:check
	npm run evidence:schemas
	npm run evidence:contract-parity
	node scripts/validate-interop-parity.mjs
	npm run alignment:boundaries
	npm run llm:wiring

repo-check: ## Static checks: TypeScript (main and provisioning projects)
	npm run typecheck
	npm run typecheck:provisioning

# repo-test-fast is the bounded selection the required check runs on judged
# events (pull_request, merge_group, push): the unit suites that guard the
# spec-to-site build path. It is written as one literal `node --test` file list
# because the organization expense judge reads runner arguments and does not
# evaluate scripts/run-site-factory-tests.mjs. Every file is also in
# `--scope=local`, so repo-test-fast is a strict subset of repo-test.
#   pipeline runner and plan: factory-execution-plan, stage-checkpoint,
#     stage-version-manifest, wb-build-contract-resume
#   evidence and resume: evidence-chain, evidence-lifecycle, evidence-store,
#     failure-evidence, release-receipt, handoff-emitter-v3, wb-resume-budget
#   content-contract compile: page-content-contract-compiler,
#     page-content-contract-quality-rules, website-build-blueprint-compiler
#   site-quality checks: site-quality-check-stage, generated-site-validation
#   bot-interop seam: seo-build-intelligence-port, redesign-integrity-receipt
#   resume (Campaign 8 WB-1): wb-1-resume-after-build, wb-1-blueprint-reuse
#   SEO-Bot failure path (Campaign 8 WB-1): wb-1-seo-bot-typed-errors
#   mandatory-stage stop (Campaign 8 WB-1): wb-1-mandatory-stage-stop
#   memory optional (Campaign 8 WB-1): wb-1-memory-optional
#   provisioned resume (Campaign 8 WB-1): wb-1-provisioned-resume
#   evidence-index lock recovery (Campaign 8 WB-1): wb-1-evidence-lock
#   Concept D semantic closure (Campaign 11 L1, W1): c11-concept-d-closure
#   presentation spec v1 (Campaign 11 L2, W2): c11-presentation-spec
#   semantic authoring replay (Campaign 11 L8, M1): c11-authoring
#   run-context authoring (WB-CREATIVE-INTELLIGENCE-01): presentation-authoring-stage, presentation-fit
#   presentation vocabulary (WB-CREATIVE-INTELLIGENCE-01): vocabulary-realization
#   art-directed pictures (WB-CREATIVE-INTELLIGENCE-01): image-art-direction
#   blind preference and the benchmark (ADR-0028): c16-creative-campaign, pre-deploy-blind-judge, judge-views
#   line citations of the Campaign 11 inventories, so a change that moves a cited line fails here: c11-integration-inventory
#   the release package takes in no new client file: package-client-files
# L9_MEMORY_MODE and --test-timeout match what run-site-factory-tests.mjs sets
# for the local scope.
repo-test-fast: ## Bounded PR selection: spec-to-site build-path unit suites
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/factory-execution-plan.test.ts tests/unit/stage-checkpoint.test.ts tests/unit/stage-version-manifest.test.ts tests/unit/wb-build-contract-resume.test.ts tests/unit/evidence-chain.test.ts tests/unit/evidence-lifecycle.test.ts tests/unit/evidence-store.test.ts tests/unit/failure-evidence.test.ts tests/unit/release-receipt.test.ts tests/unit/handoff-emitter-v3.test.ts tests/unit/wb-resume-budget.test.ts tests/unit/page-content-contract-compiler.test.ts tests/unit/page-content-contract-quality-rules.test.ts tests/unit/website-build-blueprint-compiler.test.ts tests/unit/site-quality-check-stage.test.ts tests/unit/generated-site-validation.test.ts tests/unit/seo-build-intelligence-port.test.ts tests/unit/redesign-integrity-receipt.test.ts tests/unit/wb-1-resume-after-build.test.ts tests/unit/wb-1-blueprint-reuse.test.ts tests/unit/wb-1-seo-bot-typed-errors.test.ts tests/unit/wb-1-mandatory-stage-stop.test.ts tests/unit/wb-1-memory-optional.test.ts tests/unit/wb-1-provisioned-resume.test.ts tests/unit/wb-1-evidence-lock.test.ts tests/unit/site-quality-shared-rules.test.ts tests/unit/c11-authoring.test.ts tests/unit/c11-concept-d-closure.test.ts tests/unit/c11-presentation-spec.test.ts tests/unit/presentation-authoring-stage.test.ts tests/unit/presentation-fit.test.ts tests/unit/mark-ground.test.ts tests/unit/vocabulary-realization.test.ts tests/unit/image-art-direction.test.ts tests/unit/c16-creative-campaign.test.ts tests/unit/pre-deploy-blind-judge.test.ts tests/unit/judge-views.test.ts

	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/wb2a-template-self-check.test.ts tests/unit/wb2a-site-quality-rules.test.ts tests/unit/wb2a-slot-assignment.test.ts tests/unit/c11-realize.test.ts tests/unit/logger-test-runner-stream.test.ts

	# The nightly halves of the local suite: both guards are fast, and a broken split would otherwise show only at night.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/ci-gate5-test-fast-dedupe.test.ts tests/unit/site-test-halves.test.ts

	# M1 shell fixes (Campaign 11): binds the committed W6 evidence to the re-realized QAP-v1 tree and compile result by digest.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-m1-shell.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-m5-ret-gen.test.ts

	# Compiler-native path decisions (Campaign 11 6c, D-23 Q1-Q3): presentation order, no static hero illustration, run-built compile request.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-m2-compiler-path.test.ts

	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-m5-ret-asm.test.ts tests/unit/compile-request-selection.test.ts
	# On-accent contrast and fictional-figure disclosure (Campaign 11, L4-G6 and L4-G7 fixed at the L3 templates).
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-l4-on-accent-disclosure.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-m5-retirement-plan.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-integration-inventory.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/package-client-files.test.ts

	# Detector tightenings kept from the SonarCloud S8786 rewrites (PR 442, CTO decision on auditor finding S1).
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/sonar-detector-tightening.test.ts

	# M2 witness root (WB-1 reactivation): repo-c11-m2 runs the witness on the installer's out-of-tree root, never in the checkout (E11).
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-m2-witness-root.test.ts

	# Compiler-only realization enforcement (Campaign 11 L7, E1-E15 over I01-I10; enforcement/obligations.yaml). Literal list, also in --scope=local.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c11-enforcement-realization.test.ts tests/unit/c11-enforcement-authoring.test.ts tests/unit/c11-enforcement-lifecycle.test.ts tests/unit/c11-enforcement-coverage.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-m5-rollback-witness.test.ts tests/unit/c11-m5-parity-witness.test.ts

	# Build sandbox and trusted-shell boundary (ADR-0023): Docker and Chromium are provisioned by the Gate 5 job; the sandbox image is built on demand. The file list is literal because the CI expense guard refuses a computed test selection.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 --test-concurrency=1 tests/unit/build-sandbox-boundary.test.ts tests/unit/build-sandbox-controls.test.ts tests/unit/build-sandbox-copy-out.test.ts tests/unit/build-sandbox-render-ci.test.ts tests/integration/local/build-sandbox-csp-browser.test.ts

	# Compiler-native realization (Campaign 11 L6 6c): the stage, evidence, receipts and rollback. Its real-compiler test runs only when L9_SEMANTIC_COMPILER_ROOT names a checkout at config/semantic-compiler.json's sha.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-compiler-realization.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=900000 tests/unit/c11-f02-assertion-move.test.ts

	# Semantic variation and cross-client reuse (Campaign 11 L4, W4/W5). Its clean-root recompile runs only when L9_SEMANTIC_COMPILER_ROOT names a checkout at the D-09 pin.
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-variation.test.ts
	LOG_LEVEL=warn L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-m5-g01-rollback-refusal.test.ts
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/logger-test-runner-stderr.test.ts

	# What a release tells SEO-Bot, and what the deployment probe refuses (WB-SB-ACCELERATION-01).
	L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/c15-deployment-probe.test.ts tests/unit/handoff-improvement-loop.test.ts tests/unit/improvement-snapshot.test.ts tests/unit/route-content-digest.test.ts

# Campaign 11 milestone M2 (D-20 Q-2, D-23): install the semantic compiler from git at the pin,
# verify its sha and executable digest, then run the integrated compiler-native factory witness:
# the five-route QAP replay through every stage to a release receipt carrying the realization
# evidence. No paid call, no deploy. A missing compiler credential is a typed failure, never a skip.
# The compiled templates hold the GDR-ASTRO floor the sandbox image lacks, so the witness builds
# under host isolation (D-20 Q-1, gap G-04). The m2 job (ci.yml) runs repo-c11-m2-witness, the witness
# case alone, on every pull request, and all four cases on push to main, nightly and on demand.
repo-c11-m2: ## M2: install the pinned semantic compiler, then run the compiler-native replay witness
	bash scripts/c11/install-semantic-compiler.sh
	L9_SEMANTIC_COMPILER_ROOT="$${L9_SEMANTIC_COMPILER_ROOT:-$${RUNNER_TEMP:-$${TMPDIR:-/tmp}}/l9-semantic-compiler-engine}" C11_M2_REQUIRED=1 L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=900000 --test-name-pattern='^\(m2\)' tests/e2e-replay/qap-replay.test.ts

repo-c11-m2-witness: ## M2 on a pull request: the witness case alone (one whole site build)
	bash scripts/c11/install-semantic-compiler.sh
	L9_SEMANTIC_COMPILER_ROOT="$${L9_SEMANTIC_COMPILER_ROOT:-$${RUNNER_TEMP:-$${TMPDIR:-/tmp}}/l9-semantic-compiler-engine}" C11_M2_REQUIRED=1 L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=900000 --test-name-pattern='^\(m2\) five-route' tests/e2e-replay/qap-replay.test.ts

repo-test: ## Whole unit and local integration suite (site-factory local scope)
	$(SITE_TESTS) --scope=local

# ── Repository command surface ──────────────────────────────────────────────
.PHONY: commands install \
        pipeline-plan pipeline-local-proof pipeline-publish-proof pipeline-end-to-end \
        generate-spec normalize-spec provision-plan provision-client \
        verify verify-all verify-preflight verify-source verify-build verify-smoke \
        verify-form verify-analytics verify-crm verify-seo verify-rollback \
        verify-launch-env verify-visual-qa \
        site-test site-test-local evidence-validate evidence-show clean workspace-clean \
        website

commands:
	@printf '%s\n' 'L9 Website Factory Bot — command surface'
	@printf '%s\n' ''
	@printf '%s\n' '── Repository execution (make-v2 facade) ──'
	@printf '%-30s %s\n' 'make setup' 'Install dependencies and Playwright Chromium'
	@printf '%-30s %s\n' 'make validate' 'Non-mutating contract validation'
	@printf '%-30s %s\n' 'make check' 'TypeScript static checks'
	@printf '%-30s %s\n' 'make test-fast' 'Bounded PR selection (spec-to-site build-path unit suites)'
	@printf '%-30s %s\n' 'make test' 'Whole unit and local integration suite'
	@printf '%s\n' ''
	@printf '%s\n' '── Setup ──'
	@printf '%-30s %s\n' 'make install' 'Install dependencies (npm ci)'
	@printf '%s\n' ''
	@printf '%s\n' '── Front door (preflight, then pipeline) ──'
	@printf '%-30s %s\n' 'make website SPEC=<path>' 'Preflight every key/service/budget in seconds, then run (MODE=local-proof|publish-proof|end-to-end)'
	@printf '%-30s %s\n' '' 'PREFLIGHT_ONLY=1 checks without running; ARGS forwards to run-pipeline'
	@printf '%s\n' ''
	@printf '%s\n' '── Pipeline (DomainSpec → site) ──'
	@printf '%-30s %s\n' 'make pipeline-plan' 'Dry-run: converge all stages, no files/mutations (no keys)'
	@printf '%-30s %s\n' 'make pipeline-local-proof' 'Materialize + Astro build a site locally (needs provider keys)'
	@printf '%-30s %s\n' 'make pipeline-publish-proof' 'Local proof + publish source to the client GitHub repo'
	@printf '%-30s %s\n' 'make pipeline-end-to-end' 'Full run: build, publish, Vercel deploy, SEO handoff'
	@printf '%s\n' '  (pass a spec: make pipeline-local-proof ARGS="--spec=<path> --compile-request=<path> --build-id=<id>")'
	@printf '%s\n' ''
	@printf '%s\n' '── Spec & provisioning ──'
	@printf '%-30s %s\n' 'make generate-spec' 'Generate a flat DomainSpec from a target URL (crawl + LLM)'
	@printf '%-30s %s\n' 'make normalize-spec' 'Normalize a rich source spec into the flat DomainSpec'
	@printf '%-30s %s\n' 'make provision-plan' 'Plan client repo/Vercel provisioning (no mutation)'
	@printf '%-30s %s\n' 'make provision-client' 'Provision the client GitHub repo and Vercel project'
	@printf '%s\n' ''
	@printf '%s\n' '── Verification ──'
	@printf '%-30s %s\n' 'make verify-all' 'Full offline gate (typecheck, tests, plan, boundaries)'
	@printf '%-30s %s\n' 'make verify' 'verify-all plus every launch validation profile'
	@printf '%-30s %s\n' 'make verify-launch-env' 'Validate launch environment variables (fail-closed)'
	@printf '%-30s %s\n' 'make verify-visual-qa' 'Run visual layout QA via LLM vision (requires DEEPSEEK_API_KEY)'
	@printf '%-30s %s\n' 'make site-test' 'Run the full site-factory test suite'
	@printf '%s\n' ''
	@printf '%s\n' '── Evidence ──'
	@printf '%-30s %s\n' 'make evidence-validate' 'Validate a persisted evidence chain (ARGS=--client-id=.. --build-id=.. --mode=..)'
	@printf '%-30s %s\n' 'make evidence-show' 'Show persisted evidence for a build (ARGS as above)'
	@printf '%s\n' ''
	@printf '%s\n' '── Housekeeping ──'
	@printf '%-30s %s\n' 'make clean' 'Remove local build/generated-site/evidence artifacts'
	@printf '%-30s %s\n' 'make workspace-clean' 'Ship leftover work to scoped PRs (delegates to Cursor-Governance make clean)'

install:
	npm ci

# ── Pipeline ── ARGS forwards flags, e.g. ARGS="--spec=<path> --build-id=<id>"
pipeline-plan:
	npm run pipeline:plan -- $(ARGS)

pipeline-local-proof:
	npm run pipeline:local-proof -- $(ARGS)

pipeline-publish-proof:
	npm run pipeline:publish-proof -- $(ARGS)

pipeline-end-to-end:
	npm run pipeline:end-to-end -- $(ARGS)

# ── Front door ── fail-closed preflight before any spend, then the pipeline.
MODE ?= local-proof
website:
	@if [ -z "$(SPEC)" ]; then echo "usage: make website SPEC=<path> [MODE=local-proof|publish-proof|end-to-end] [PREFLIGHT_ONLY=1]" >&2; exit 2; fi
	npm run website -- --spec=$(SPEC) --mode=$(MODE) $(if $(PREFLIGHT_ONLY),--preflight-only) $(ARGS)

# ── Spec & provisioning ──
generate-spec:
	npm run generate-spec -- $(ARGS)

normalize-spec:
	npm run normalize-spec -- $(ARGS)

provision-plan:
	npm run provision:plan -- $(ARGS)

provision-client:
	npm run provision:client -- $(ARGS)

# ── Verification ──
verify: verify-all verify-preflight verify-source verify-build verify-smoke verify-form verify-analytics verify-crm verify-seo verify-rollback verify-launch-env

verify-all:
	npm run verify:all

verify-preflight:
	npm run verify:preflight

verify-source:
	npm run verify:source

verify-build:
	npm run verify:build

verify-smoke:
	npm run verify:smoke

verify-form:
	npm run verify:form

verify-analytics:
	npm run verify:analytics

verify-crm:
	npm run verify:crm

verify-seo:
	npm run verify:seo

verify-rollback:
	npm run verify:rollback

verify-launch-env:
	npm run verify:launch-env

verify-visual-qa:
	npm run verify:visual-qa

# ── Tests & evidence ──
site-test:
	npm run site:test

site-test-local:
	npm run site:test:local

evidence-validate:
	npm run evidence:validate -- $(ARGS)

evidence-show:
	npm run evidence:show -- $(ARGS)

clean:
	rm -rf dist .astro build/sites build/evidence

# Ship leftover work to the owning repo as a scoped PR, then prime main.
# Artifact wipe stays `make clean`. Orchestrator lives in Cursor-Governance.
workspace-clean:
	$(MAKE) -C "$(HOME)/.cursor-governance" clean WS="$(CURDIR)"

# ── Publish (L9 sanctioned surface) ──────────────────────────────────────
# make pr is the ONLY push/PR route (48-make-pr-remediation). Checkers run
# before any remote mutation; OPEN_PR=0 runs the gate only.
GOV_ROOT ?= $(HOME)/.cursor-governance
OPEN_PR ?= 1
PR_REMEDIATE ?= 1
PR_BASE ?= origin/main

.PHONY: pr pr-check

pr-check:
	@echo "--- pr-check: Website-Bot repository gates ---"
	npm run typecheck
	npm run normalize-spec:check
	npm run evidence:schemas
	npm run evidence:contract-parity
	node scripts/validate-interop-parity.mjs
	node scripts/run-site-factory-tests.mjs --scope=local
	node scripts/validate-recursive-schemas.mjs
	node scripts/run-recursive-tests.mjs
	npm run llm:wiring
	npm run alignment:boundaries
	# Lint scoped to the branch-owned surface. packages/validation-executor is
	# excluded from the local gate because its working tree carries other
	# sessions' uncommitted edits; CI lints its committed state on the branch.
	./node_modules/.bin/biome check src scripts tests astro_template config contracts schemas examples validation packages/bot-interop
	@echo "--- pr-check PASS ---"

pr: pr-check
	@if [ "$(OPEN_PR)" = "1" ]; then \
		PR_BASE="$(PR_BASE)" PR_REMEDIATE="$(PR_REMEDIATE)" \
			bash "$(GOV_ROOT)/ops/scripts/open_pr_after_gate.sh" "$(PWD)"; \
	else \
		echo "OPEN_PR=0 — skipped GitHub PR open (gate already PASS)"; \
	fi
