// UI smoke test: no browser needed. Checks the page's static markup matches what app.js expects.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const publicDir = path.join(__dirname, "..", "..", "public");
const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
const js = fs.readFileSync(path.join(publicDir, "app.js"), "utf8");

// Elements app.js creates at runtime (inside rendered templates), so they're not in index.html.
const RENDERED = new Set(["assignSel", "statusSel", "simIn", "send", "reply", "sendError", "upgradeBtn", "upgradeError"]);

test("every static element app.js looks up exists in index.html", () => {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...js.matchAll(/\$\("#([A-Za-z0-9_-]+)"\)/g)].map((m) => m[1]));
  const missing = [...used].filter((id) => !ids.has(id) && !RENDERED.has(id));
  assert.deepEqual(missing, []);
});

test("every page the nav opens has a matching section", () => {
  const navPages = [...html.matchAll(/data-page="([a-z]+)"/g)].map((m) => m[1]);
  for (const page of new Set(navPages)) {
    assert.ok(html.includes(`id="page-${page}"`), `missing section page-${page}`);
  }
});

test("app.js compiles and the landing page has no broken local links", () => {
  new vm.Script(js, { filename: "app.js" });
  const welcome = fs.readFileSync(path.join(publicDir, "welcome.html"), "utf8");
  const local = [...welcome.matchAll(/href="([^"#][^"]*)"/g)].map((m) => m[1]).filter((h) => !h.startsWith("http"));
  for (const href of local) {
    const target = href.split("?")[0];
    if (target === "/" ) continue;
    assert.ok(fs.existsSync(path.join(publicDir, target)), `broken link ${href}`);
  }
});
