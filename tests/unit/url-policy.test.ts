// L9_META: layer=test, role=ssrf_policy_regression, status=active, version=1.0.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  assertUrlAllowed,
  isForbiddenAddress,
  isUrlAllowed,
  UrlPolicyError,
} from "../../src/ingestion/UrlPolicy.js";

void test("accepts a valid public HTTPS URL", () => {
  const url = assertUrlAllowed("https://www.example.com/services");
  assert.equal(url.hostname, "www.example.com");
});

void test("rejects loopback and localhost targets", () => {
  for (const raw of [
    "http://localhost/",
    "http://127.0.0.1/",
    "https://127.0.0.5:8080/x",
    "http://[::1]/",
  ]) {
    assert.equal(isUrlAllowed(raw), false, `${raw} must be rejected`);
  }
});

void test("rejects private RFC1918, CGNAT and link-local ranges", () => {
  for (const address of ["10.0.0.1", "172.16.5.4", "192.168.1.1", "100.64.0.1", "169.254.0.1"]) {
    assert.equal(isForbiddenAddress(address), true, `${address} must be forbidden`);
  }
  assert.equal(isForbiddenAddress("8.8.8.8"), false);
  assert.equal(isForbiddenAddress("172.32.0.1"), false); // just outside the /12
});

void test("rejects the cloud metadata endpoint", () => {
  assert.equal(isUrlAllowed("http://169.254.169.254/latest/meta-data/"), false);
  assert.equal(isUrlAllowed("http://metadata.google.internal/"), false);
});

void test("rejects non-HTTP protocols", () => {
  for (const raw of ["file:///etc/passwd", "ftp://example.com/x", "gopher://example.com/"]) {
    assert.throws(
      () => assertUrlAllowed(raw),
      (error: unknown) => error instanceof UrlPolicyError && error.reason === "forbidden-protocol",
    );
  }
});

void test("enforces same-site scope unless subdomains are allowed", () => {
  const seedHost = "example.com";
  assert.equal(isUrlAllowed("https://blog.example.com/", { seedHost }), false);
  assert.equal(
    isUrlAllowed("https://blog.example.com/", { seedHost, allowSubdomains: true }),
    true,
  );
  assert.equal(isUrlAllowed("https://example.com/a", { seedHost }), true);
  assert.equal(isUrlAllowed("https://evil.test/a", { seedHost }), false);
});

void test("rejects IPv4-mapped IPv6 loopback", () => {
  assert.equal(isForbiddenAddress("::ffff:127.0.0.1"), true);
  assert.equal(isForbiddenAddress("fd00::1"), true);
  assert.equal(isForbiddenAddress("fe80::1"), true);
});

// Campaign 10 P-5: parity with SEO-Bot's guard. These ranges are never public
// origins, in any textual form.
void test("P-5: refuses IPv4-compatible ::/96, NAT64 64:ff9b::/96 and site-local fec0::/10", () => {
  for (const address of [
    "::8.8.8.8", // IPv4-compatible, dotted
    "::808:808", // IPv4-compatible, hex
    "0:0:0:0:0:0:a9fe:a9fe", // IPv4-compatible metadata, expanded
    "64:ff9b::8.8.8.8", // NAT64, dotted
    "64:ff9b::a9fe:a9fe", // NAT64 metadata, hex
    "0064:ff9b:0000:0000:0000:0000:7f00:0001", // NAT64 loopback, expanded
    "fec0::1", // site-local
    "feff:ffff::1", // top of fec0::/10
    "[fec0::abcd]",
  ]) {
    assert.equal(isForbiddenAddress(address), true, `${address} must be forbidden`);
  }
  for (const raw of ["http://[::8.8.8.8]/", "http://[64:ff9b::808:808]/", "http://[fec0::1]/"]) {
    assert.equal(isUrlAllowed(raw), false, `${raw} must be rejected`);
  }
});

void test("P-5: the neighbours of the new ranges stay allowed", () => {
  for (const address of [
    "2001:4860:4860::8888", // public
    "64:ff9a::808:808", // next to NAT64
    "64:ff9b:1::808:808", // NAT64 local-use 64:ff9b:1::/48 is a different prefix
    "::ffff:8.8.8.8", // IPv4-mapped public
    "fe7f::1", // below fe80::/10
  ]) {
    assert.equal(isForbiddenAddress(address), false, `${address} must stay allowed`);
  }
});

void test("P-5: refuses IPv6 multicast ff00::/8, matching SEO-Bot's guard", () => {
  for (const address of [
    "ff00::1", // bottom of ff00::/8
    "ff02::1", // link-local all-nodes
    "ff05::2", // site-local all-routers
    "ff0e::101", // global scope
    "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", // top of ff00::/8
    "[ff02::fb]",
  ]) {
    assert.equal(isForbiddenAddress(address), true, `${address} must be forbidden`);
  }
  for (const raw of ["http://[ff02::1]/", "https://[ff0e::101]:8443/x"]) {
    assert.equal(isUrlAllowed(raw), false, `${raw} must be rejected`);
    assert.throws(() => assertUrlAllowed(raw), UrlPolicyError);
  }
});
