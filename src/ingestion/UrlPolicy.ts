// L9_META: layer=ingestion, role=ssrf_url_policy, status=active, version=1.1.0
//
// Source-site ingestion accepts a URL from spec input, so every fetch target
// must be validated before a request is made and re-validated after any
// redirect. These are pure predicates over URL strings and resolved IP
// literals; the crawler layers network resolution on top and calls back here.

export interface UrlPolicyOptions {
  /** Allow requests to hostnames outside the seed's registrable domain. */
  allowSubdomains?: boolean;
  /** The seed host, used to scope the crawl when allowSubdomains is false. */
  seedHost?: string;
}

export class UrlPolicyError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = "UrlPolicyError";
  }
}

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

/** Cloud metadata + obviously-internal hostnames that must never be fetched. */
const FORBIDDEN_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

function ipv4Octets(hostname: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return null;
  const octets = match.slice(1, 5).map(Number);
  if (octets.some((octet) => octet > 255)) return null;
  return octets;
}

/** True for loopback, private (RFC1918), link-local, CGNAT, and metadata ranges. */
export function isForbiddenIpv4(hostname: string): boolean {
  const octets = ipv4Octets(hostname);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0) return true; // "this" network
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast + reserved
  return false;
}

/** The eight 16-bit groups of an IPv6 literal, or null when it is not one. */
function ipv6Groups(literal: string): number[] | null {
  let text = literal;
  let tail: number[] = [];
  const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(text);
  if (dotted) {
    const octets = ipv4Octets(dotted[1]);
    if (!octets) return null;
    tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    text = text.slice(0, -dotted[1].length);
    if (text.endsWith(":") && !text.endsWith("::")) text = text.slice(0, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === "") return [];
    const groups = part
      .split(":")
      .map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : Number.NaN));
    return groups.some(Number.isNaN) ? null : groups;
  };
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !rest) return null;
  const known = head.length + rest.length + tail.length;
  if (halves.length === 1) return known === 8 ? [...head, ...tail] : null;
  if (known > 7) return null;
  return [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail];
}

/** The embedded IPv4 literal of an IPv4-mapped (::ffff:a.b.c.d) address. */
function mappedIpv4(groups: number[]): string | null {
  if (groups.slice(0, 5).some((group) => group !== 0) || groups[5] !== 0xffff) return null;
  const [high, low] = [groups[6], groups[7]];
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}

/**
 * True for IPv6 loopback, unspecified, IPv4-compatible (::/96), NAT64
 * (64:ff9b::/96), unique-local (fc00::/7), site-local (fec0::/10), link-local
 * (fe80::/10), multicast (ff00::/8) and IPv4-mapped forbidden addresses, in any textual form
 * (compressed, expanded, dotted or hex mapped). Parity with SEO-Bot's guard.
 */
export function isForbiddenIpv6(hostname: string): boolean {
  const raw = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  if (!raw.includes(":")) return false;
  const groups = ipv6Groups(raw.toLowerCase().split("%")[0]);
  if (!groups) return true; // an unparseable IPv6 literal is never fetched
  const first = groups[0];
  if (groups.slice(0, 6).every((group) => group === 0)) return true; // ::/96 incl. :: and ::1
  if (first === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0))
    return true; // NAT64 64:ff9b::/96
  if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((first & 0xffc0) === 0xfec0) return true; // site-local fec0::/10
  if ((first & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  if ((first & 0xff00) === 0xff00) return true; // multicast ff00::/8 (SEO-Bot parity)
  const mapped = mappedIpv4(groups);
  return mapped !== null && isForbiddenIpv4(mapped);
}

export function isForbiddenHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (FORBIDDEN_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    return true;
  return false;
}

/** True when a literal (already-resolved) IP address must not be fetched. */
export function isForbiddenAddress(address: string): boolean {
  return isForbiddenIpv4(address) || isForbiddenIpv6(address);
}

/** Reduce a hostname to its registrable-ish suffix for same-site scoping. */
function registrableHost(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.$/, "").split(".");
  return parts.length <= 2 ? parts.join(".") : parts.slice(-2).join(".");
}

/**
 * Validate a URL string against the ingestion policy. Throws UrlPolicyError with
 * a stable `reason` code on rejection; returns the parsed URL on success.
 */
export function assertUrlAllowed(rawUrl: string, options: UrlPolicyOptions = {}): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UrlPolicyError(`Not a valid absolute URL: ${rawUrl}`, "invalid-url");
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new UrlPolicyError(`Protocol not allowed: ${parsed.protocol}`, "forbidden-protocol");
  }
  const hostname = parsed.hostname;
  if (!hostname) throw new UrlPolicyError("URL has no hostname", "no-hostname");
  if (isForbiddenHostname(hostname)) {
    throw new UrlPolicyError(`Forbidden hostname: ${hostname}`, "forbidden-hostname");
  }
  if (isForbiddenAddress(hostname)) {
    throw new UrlPolicyError(`Forbidden address: ${hostname}`, "forbidden-address");
  }
  if (options.seedHost) {
    const host = hostname.toLowerCase().replace(/\.$/, "");
    const seed = options.seedHost.toLowerCase().replace(/\.$/, "");
    // Without allowSubdomains the fetch host must be the seed host exactly; with
    // it, any host under the same registrable domain is in scope (but a sibling
    // registrable domain never is).
    const allowed = options.allowSubdomains
      ? registrableHost(host) === registrableHost(seed)
      : host === seed;
    if (!allowed) throw new UrlPolicyError(`Off-site host not allowed: ${hostname}`, "off-site");
  }
  return parsed;
}

export function isUrlAllowed(rawUrl: string, options: UrlPolicyOptions = {}): boolean {
  try {
    assertUrlAllowed(rawUrl, options);
    return true;
  } catch {
    return false;
  }
}
