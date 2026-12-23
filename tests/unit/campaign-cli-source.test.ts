// L9_META: layer=test, role=campaign_cli_source, status=active, version=1.0.0
//
// `npm run campaign -- --source=...` reads authored results. A result that says a check passed is not
// something a person can review: without measurements and screenshots the campaign is not REVIEWABLE,
// and with them it writes the same review package as a compiled campaign.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildQualityDeltaIndex } from "../../src/campaigns/quality-delta-index.js";
import {
  dimensionResultsFor,
  observeCandidate,
} from "../../src/campaigns/site-quality-dimensions.js";
import { completeReports } from "../helpers/campaignReports.js";

test("--source reaches REVIEWABLE only with a review package", () => {
  const base = mkdtempSync(join(tmpdir(), "campaign-source-"));
  try {
    const run = (...args: string[]) =>
      spawnSync(
        process.execPath,
        ["--import", "tsx", "scripts/campaign.ts", `--campaign-root=${base}`, ...args],
        { encoding: "utf8", env: { ...process.env, INFISICAL_CLIENT_ID: "" } },
      );
    const first = run("--source=https://www.example-client.test");
    const [, id] = /CAMPAIGN (\S+) -> BLOCKED/.exec(first.stdout) ?? [];
    assert.ok(id, `${first.stdout}${first.stderr}`);
    const root = join(base, "example-client", id);
    const observation = observeCandidate({
      candidate_id: "C0",
      expected: { routes: ["/"] },
      ...completeReports(["/"]),
    });
    const index = buildQualityDeltaIndex({
      campaign_id: id,
      candidate_id: "C0",
      results: dimensionResultsFor({
        campaign_id: id,
        current: observation,
        baseline: observation,
        champion: null,
      }),
    });
    const candidate = join(root, "candidates", "C0");
    mkdirSync(join(candidate, "evidence", "screenshots"), { recursive: true });
    writeFileSync(join(candidate, "quality-delta.json"), JSON.stringify(index));

    const bare = run(`--campaign=${id}`);
    assert.match(bare.stdout, /-> BLOCKED/);
    assert.match(bare.stdout, /candidate C0 has no measurements/);
    assert.ok(!existsSync(join(root, "review-package.json")));

    writeFileSync(join(candidate, "observation.json"), JSON.stringify(observation));
    assert.match(run(`--campaign=${id}`).stdout, /no screenshots for a person to judge/);

    writeFileSync(join(candidate, "evidence", "screenshots", "home-mobile.png"), "png");
    assert.match(run(`--campaign=${id}`).stdout, /no screenshot home-desktop\.png/);

    writeFileSync(join(candidate, "evidence", "screenshots", "home-desktop.png"), "png");
    const ready = run(`--campaign=${id}`);
    assert.match(ready.stdout, /-> REVIEWABLE/, `${ready.stdout}${ready.stderr}`);
    assert.match(readFileSync(join(root, "review-package.md"), "utf8"), /home-mobile\.png/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
