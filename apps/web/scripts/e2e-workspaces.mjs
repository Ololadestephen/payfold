// Disposable browser fixture with simulated Privy identities and the local SQLite service.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { build } from "vite";
import { teamStore } from "./teams/store.mjs";
import { teamService } from "./teams/service.mjs";
import endpoints from "../src/contributor/local-endpoints.json" with { type: "json" };

const origin = endpoints.appOrigin;
const bundle = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    rollupOptions: { input: "test/payroll/workspace-browser.tsx" },
  },
});
const entry = bundle.output.find((f) => f.isEntry);
const style = bundle.output.find((f) => f.fileName.endsWith(".css"));
const store = teamStore(":memory:", randomBytes(32));
const service = teamService({
  store,
  origin,
  mailer: { live: false },
  localTeams: "links",
});
const browser = await chromium.launch({ channel: "chrome" });
const pageErrors = [];
async function pageFor(member) {
  const page = await browser.newPage({
    viewport: { width: member ? 360 : 1024, height: 800 },
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/team") {
      const body = req.postDataJSON();
      const wallet = req.headers().authorization.slice(7);
      assert.equal(wallet, body.wallet);
      try {
        const json = await service(
          {
            wallet,
            id: wallet,
            emails: [member ? "member@example.test" : "owner@example.test"],
          },
          body.scope,
          body,
        );
        return route.fulfill({ json });
      } catch (e) {
        return route.fulfill({ status: 400, json: { error: e.message } });
      }
    }
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><link rel="stylesheet" href="/' +
          style.fileName +
          '"><div id="root"></div><script type="module" src="/' +
          entry.fileName +
          '"></script>',
      });
    const file = bundle.output.find((f) => "/" + f.fileName === url.pathname);
    if (!file) return route.abort();
    return route.fulfill({
      contentType: file.type === "chunk" ? "text/javascript" : "text/css",
      body: file.code ?? file.source,
    });
  });
  return page;
}
const click = (p, text) => p.getByText(text, { exact: true }).click();
async function width(p) {
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "Page overflows viewport",
  );
}
try {
  const owner = await pageFor(false),
    member = await pageFor(true);
  await owner.goto(origin);
  await click(owner, "My teams");
  await owner.getByLabel("Team name", { exact: true }).fill("Acme");
  await click(owner, "Create team");
  await owner.getByLabel("Member email").fill("member@example.test");
  await click(owner, "Create private link");
  const link = await owner.getByLabel(/Private team link/).inputValue();
  await width(owner);
  await member.goto(link.replace("/#/", "/?member#/"));
  await member.getByText("Join team", { exact: true }).waitFor();
  assert.equal(new URL(member.url()).hash, "#/team");
  await width(member);
  await click(member, "Join team");
  await click(member, "Go to Team");
  await click(member, "My teams");
  await member.getByText("Leave team", { exact: true }).waitFor();
  await width(member);
  assert.equal(await member.getByText("Member email").count(), 0);
  await click(owner, "Refresh teams");
  await click(owner, "Make admin");
  await owner.getByText("Make member").waitFor();
  await click(member, "Refresh teams");
  await member.getByLabel("Member email").waitFor();
  await width(member);
  await click(owner, "Remove member");
  await click(owner, "Confirm removal");
  await owner
    .getByText("Remove member", { exact: true })
    .waitFor({ state: "hidden" });
  await click(member, "Refresh teams");
  await member.getByText("Create your first team").waitFor();
  assert.deepEqual(pageErrors, []);
  console.log(
    "Team creation, joining, promotion, removal and mobile widths passed with simulated identities.",
  );
} finally {
  await browser.close();
  store.close();
}
