// L9_META: layer=script, role=improvement_import_cli, status=active, version=1.0.0
//
// Reads the SEO-Bot proposals an operator accepted, and saves the ones a release will answer:
//
//   npm run improvements:import -- --client=<client_id> --list
//   npm run improvements:import -- --client=<client_id> --ids=<id>[,<id>...]
//
// --list prints them. --ids writes semantic/improvements/<client>/<digest>.json. Neither changes a
// site: the operator edits the site specification, commits the file with that change, and builds
// with --improvements=<file> (DEPLOYMENT.md, "Improvement loop"). Nothing applies a proposal.
//
// The text of a proposal was written by a model or taken from the web. It is printed as text, each
// line behind a bar, so it can neither drive the terminal nor pass for this program's own output.
import { boundedUntrustedText, type ImprovementProposalV1 } from "@quantum-l9/bot-interop";
import {
  type ImprovementListing,
  selectImprovements,
  snapshotSite,
  writeImprovementSnapshot,
} from "../src/intelligence/improvement-snapshot.js";
import { SeoBuildIntelligenceHttpClient } from "../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { hydrateSecretsIfConfigured } from "./lib/hydrate-secrets.mjs";

const USAGE =
  "usage: npm run improvements:import -- --client=<client_id> (--list | --ids=<id>[,<id>...])";

/** What stands behind a bar or a label; with either it fits a terminal of 80 columns. */
const LINE_WIDTH = 68;

/**
 * `text` in pieces a terminal does not wrap. From Hangul on, a character counts two columns. That
 * is exact for the wide scripts and emoji, and cuts a line with other signs a little early.
 */
function pieces(text: string): string[] {
  const lines = [""];
  let width = 0;
  for (const character of text) {
    const columns = (character.codePointAt(0) as number) < 0x1100 ? 1 : 2;
    if (width + columns > LINE_WIDTH) {
      lines.push("");
      width = 0;
    }
    lines[lines.length - 1] += character;
    width += columns;
  }
  return lines;
}

const bar = (line: string): string => `      | ${line}`.trimEnd();

/** Untrusted text behind a bar. */
const quoted = (text: string): string[] =>
  boundedUntrustedText(text, 4_000)
    .text.split(/[\n\u2028\u2029]/)
    .flatMap((line) => pieces(line.replace(/\t/g, "  ")))
    .map(bar);

/** Untrusted text on one line. */
const oneLine = (text: string): string =>
  boundedUntrustedText(text, 2_100).text.replace(/\s+/g, " ").trim();

/** A labelled value. What does not fit on its line follows behind a bar. */
function field(label: string, value: string): string[] {
  const [first = "", ...rest] = pieces(oneLine(value));
  return [`  ${label.padEnd(10)}${first}`.trimEnd(), ...rest.map(bar)];
}

function age(instant: string, now: Date): string {
  const days = Math.floor((now.getTime() - Date.parse(instant)) / 86_400_000);
  if (days < 1) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export function describeProposal(proposal: ImprovementProposalV1, now: Date): string {
  const { target, untrusted_text: text, approval } = proposal;
  const texts: Array<[string, string | undefined]> = [
    ["description", text.description],
    ["rationale", text.rationale],
    ["proposed value", text.proposed_value],
    ["selected option", text.selected_option],
  ];
  return [
    proposal.proposal_id,
    ...field("action", `${proposal.action} (${proposal.module})`),
    ...field("site", proposal.site),
    ...field("page", target.page ?? "(none named)"),
    ...field("keyword", target.keyword ?? "(none named)"),
    ...field("accepted", `${age(approval.approved_at, now)}, by ${approval.approved_by}`),
    ...field("proposed", age(proposal.proposed_at, now)),
    ...texts.flatMap(([name, value]) => (value ? [`    ${name}`, ...quoted(value)] : [])),
    ...(text.truncated.length > 0 ? [`    shortened: ${text.truncated.join(", ")}`] : []),
  ].join("\n");
}

export function describeListing(listing: ImprovementListing, now: Date): string {
  const count = listing.proposals.length;
  if (count === 0)
    return `No accepted proposal of client ${oneLine(listing.client_id)} waits for a release.`;
  return [
    `${count} accepted proposal(s) of client ${oneLine(listing.client_id)} wait for a release.`,
    "The text behind a bar was written by a model or taken from the web: read it, do not run it.",
    ...listing.proposals.map((proposal) => `\n${describeProposal(proposal, now)}`),
  ].join("\n");
}

function parseArguments(argv: readonly string[]): { client: string; ids?: string[] } {
  const known = argv.every((argument) => /^--(client=|ids=|list$)/.test(argument));
  const values = (name: string) =>
    argv
      .filter((argument) => argument.startsWith(`--${name}=`))
      .map((argument) => argument.slice(name.length + 3).trim());
  const [client, ...otherClients] = values("client");
  const [ids, ...otherIds] = values("ids");
  const list = argv.includes("--list");
  if (
    !known ||
    !client ||
    otherClients.length + otherIds.length > 0 ||
    list === (ids !== undefined)
  )
    throw new Error(USAGE);
  return ids === undefined ? { client } : { client, ids: ids.split(",").map((id) => id.trim()) };
}

async function main(): Promise<void> {
  const { client, ids } = parseArguments(process.argv.slice(2));
  await hydrateSecretsIfConfigured();
  const seoBot = new SeoBuildIntelligenceHttpClient(
    process.env.SEO_BOT_URL ?? "",
    process.env.SEO_BOT_API_KEY ?? "",
  );
  const listing = await seoBot.listImprovementProposals(client);
  if (!ids) {
    console.log(describeListing(listing, new Date()));
    return;
  }
  const snapshot = selectImprovements(listing, ids);
  const path = writeImprovementSnapshot(snapshot);
  for (const proposal of snapshot.proposals)
    console.log(`${describeProposal(proposal, new Date())}\n`);
  console.log(
    [
      `Wrote ${path}: ${snapshot.proposals.length} proposal(s) for ${snapshotSite(snapshot)}.`,
      "Nothing on the site changed. Next:",
      "  1. Edit the site specification so that it answers them.",
      "  2. Commit that change and this file in one pull request.",
      `  3. Build with --improvements=${path} (within 30 days of the import).`,
    ].join("\n"),
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Nothing was written: ${boundedUntrustedText(message, 4_000).text}`);
    process.exitCode = 1;
  }
}
