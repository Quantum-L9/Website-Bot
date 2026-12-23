// L9_META: layer=validation, role=route_file_name, status=active, version=1.0.0
import { createHash } from "node:crypto";

/**
 * The name a route's files are kept under, a different one for every route. A route of one plain word
 * keeps it ("/how-it-works" is how-it-works, "/" is home). Any other could be written like one of those
 * ("/services/roofing" and "/services-roofing", "/home" and "/"), so its name ends in a short hash of
 * the route; a plain route that already looks like that gets one too.
 */
export function routeFileName(route: string): string {
  const path = `/${route.replace(/^\/+|\/+$/g, "")}`;
  if (path === "/") return "home";
  const plain = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path)?.[1];
  if (plain && plain !== "home" && !/-[0-9a-f]{8}$/.test(plain)) return plain;
  const words = path
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${words}-${createHash("sha256").update(path).digest("hex").slice(0, 8)}`;
}
