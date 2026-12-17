import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { JSDOM } from "jsdom";

const sitemap = readFileSync("dist/sitemap.xml", "utf8");
const titles = new Set();
let jobs = 0;
for (const [, url] of sitemap.matchAll(/<loc>(.*?)<\/loc>/g)) {
  const path = new URL(url).pathname;
  if (path.startsWith("/careers/openings/")) {
    jobs++;
    continue;
  }
  const base = "dist" + path;
  const file = existsSync(base + ".html") ? base + ".html" : base + "/index.html";
  const { window } = new JSDOM(readFileSync(file, "utf8"));
  const { document } = window;
  assert.ok(document.title && !titles.has(document.title), url + " " + document.title);
  titles.add(document.title);
  assert.equal(document.querySelector('link[rel="canonical"]')?.href, url);
  assert.equal(document.querySelector('meta[property="og:url"]')?.content, url);
  assert.equal(document.querySelector('meta[property="og:title"]')?.content, document.title);
  assert.ok(document.querySelector('meta[name="description"]')?.content, url);
  const schemas = document.querySelectorAll("script[data-seo-jsonld]");
  assert.ok(schemas.length, url);
  for (const schema of schemas) JSON.parse(schema.textContent);
  window.close();
}
console.log("Verified", titles.size, "static pages. API job URLs skipped", jobs);
