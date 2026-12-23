// L9_META: layer=test, role=route_file_name, status=active, version=1.0.0
import assert from "node:assert/strict";
import test from "node:test";
import { screenshotName as renderedName } from "../../src/validation/rendered-site.js";
import { routeFileName } from "../../src/validation/route-file-name.js";
import { screenshotName as visualName } from "../../src/validation/visual-regression.js";

test("no two routes share a file, whichever tool takes the picture", () => {
  const routes = [
    "/",
    "/home",
    "/services-roofing",
    "/services/roofing",
    "/services.roofing",
    "/services_roofing",
    "/Services-roofing",
    "/services--roofing",
    // A plain route spelled like the hashed name of another.
    `/${routeFileName("/services/roofing")}`,
  ];
  for (const name of [routeFileName, renderedName, visualName])
    assert.equal(new Set(routes.map((route) => name(route, "desktop"))).size, routes.length);
  for (const route of routes) assert.match(routeFileName(route), /^[a-z0-9-]+$/);
});

test("a plain route keeps its own name, and a trailing slash is no other route", () => {
  assert.equal(renderedName("/", "mobile"), "home-mobile.png");
  assert.equal(renderedName("/how-it-works", "desktop"), "how-it-works-desktop.png");
  assert.equal(visualName("/contact", "desktop"), "desktop-contact.png");
  assert.equal(routeFileName("/a/b/"), routeFileName("/a/b"));
});
