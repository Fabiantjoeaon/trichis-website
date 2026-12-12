// Writes dist/sitemap.xml from the built pages (runs after `astro build`).
// No dependency on @astrojs/sitemap: every dist/**/index.html is a page.
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = (process.env.SITE_URL || "https://www.trichis.nl").replace(/\/$/, "");
const EXCLUDE = [/^\/project\/test-project\//, /^\/404\//];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name === "index.html") out.push(full);
  }
  return out;
}

const today = new Date().toISOString().slice(0, 10);
const paths = walk(dist)
  .map((f) => "/" + relative(dist, dirname(f)).split("\\").join("/"))
  .map((p) => (p === "/" ? "/" : p + "/"))
  .filter((p) => !EXCLUDE.some((re) => re.test(p)))
  .sort();

const xml =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  paths.map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${today}</lastmod></url>`).join("\n") +
  "\n</urlset>\n";

writeFileSync(join(dist, "sitemap.xml"), xml);
console.log(`[sitemap] ${paths.length} URLs → dist/sitemap.xml`);
