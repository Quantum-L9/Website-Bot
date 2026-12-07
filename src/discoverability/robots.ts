// L9_META: layer=discoverability, role=robots_parser, status=active, version=1.0.0
//
// robots.txt parsing and matching under RFC 9309: product tokens match
// case-insensitively, groups naming the same token combine, the `*` group
// applies only when no group names the crawler, the longest matching rule wins
// and Allow wins a tie. `*` and `$` are the only special characters.

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

function splitLine(line: string): [string, string] | undefined {
  const hash = line.indexOf("#");
  const withoutComment = (hash < 0 ? line : line.slice(0, hash)).trim();
  const colon = withoutComment.indexOf(":");
  if (colon < 0) return undefined;
  return [
    withoutComment.slice(0, colon).trim().toLowerCase(),
    withoutComment.slice(colon + 1).trim(),
  ];
}

interface ParseState extends ParsedRobots {
  current?: RobotsGroup;
  lastWasAgent: boolean;
}

function startOrExtendGroup(state: ParseState, agent: string): void {
  if (!state.current || !state.lastWasAgent) {
    state.current = { agents: [], rules: [] };
    state.groups.push(state.current);
  }
  state.current.agents.push(agent.toLowerCase());
}

function applyLine(state: ParseState, field: string, value: string): void {
  if (field === "user-agent") {
    startOrExtendGroup(state, value);
    state.lastWasAgent = true;
    return;
  }
  if (field === "sitemap") {
    if (value) state.sitemaps.push(value);
    return;
  }
  state.lastWasAgent = false;
  const isRule = field === "allow" || field === "disallow";
  if (isRule && state.current && value)
    state.current.rules.push({ allow: field === "allow", pattern: value });
}

export function parseRobots(text: string): ParsedRobots {
  const state: ParseState = { groups: [], sitemaps: [], lastWasAgent: false };
  for (const line of text.split(/\r\n|\r|\n/)) {
    const entry = splitLine(line);
    if (entry) applyLine(state, entry[0], entry[1]);
  }
  return { groups: state.groups, sitemaps: state.sitemaps };
}

function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, String.raw`\$&`))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path);
}

function rulesFor(robots: ParsedRobots, token: string): RobotsRule[] {
  const wanted = token.toLowerCase();
  const named = robots.groups.filter((group) => group.agents.includes(wanted));
  const applicable =
    named.length > 0 ? named : robots.groups.filter((group) => group.agents.includes("*"));
  return applicable.flatMap((group) => group.rules);
}

/** Whether `token` may fetch `path` (a path with optional query). */
export function isAllowed(robots: ParsedRobots, token: string, path: string): boolean {
  let best: RobotsRule | undefined;
  for (const rule of rulesFor(robots, token)) {
    if (!patternMatches(rule.pattern, path)) continue;
    const longer = !best || rule.pattern.length > best.pattern.length;
    const tieAllow = best?.pattern.length === rule.pattern.length && rule.allow;
    if (longer || tieAllow) best = rule;
  }
  return best ? best.allow : true;
}
