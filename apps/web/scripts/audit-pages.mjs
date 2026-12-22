// Read-only route checks for a running local lending fork. No wallet or snapshots.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import endpoints from "../src/contributor/local-endpoints.json" with { type: "json" };

const origin = endpoints.appOrigin;
const config = await (
  await fetch(origin + "/local.json", { redirect: "error" })
).json();
assert(
  config.lendingOracle && config.recipient,
  "Start the local lending fork first.",
);
const invoice = [
  "invoice",
  31337,
  config.address,
  config.deploymentBlockHash,
  config.invoiceId,
].join("/");
const routes = [
  "",
  "guide",
  "for-teams",
  "open",
  "faq",
  "network",
  "missing",
  "invite/" + "0".repeat(64),
  "dashboard",
  "invoices",
  "team",
  "portfolio",
  "portfolio/" + config.recipient,
  "borrow",
  "earn",
  "settings",
  "settings/network",
  "create",
  "app",
  invoice + "/replace",
  "invoice/invalid",
  "transaction/invalid",
  "activity",
];
const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
async function check(page, route) {
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const result = await page.evaluate(async () => {
    const { violations } = await window.axe.run({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      },
    });
    return {
      width: document.documentElement.scrollWidth,
      title: document.title,
      headings: document.querySelectorAll("h1").length,
      issues: violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    };
  });
  const label = page.viewportSize().width + "px /" + route;
  assert(result.width <= page.viewportSize().width, label + " overflow");
  assert.match(result.title, /Payfold/, label);
  assert.equal(result.headings, 1, label);
  assert.deepEqual(result.issues, [], label);
}
try {
  for (const width of [320, 360, 1366]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript({ path: axe });
    for (const route of routes) {
      // Start from a fresh document so the previous heading cannot satisfy the check.
      await page.goto("about:blank");
      await page.goto(origin + "/#/" + route);
      await page.waitForFunction(
        (hash) => location.hash === hash && document.querySelector("main h1"),
        "#/" + route,
      );
      if (route === "borrow" || route === "earn")
        await page.getByText("Variable market rate").waitFor();
      if (route === "activity")
        await page.locator(".marketEvent a").first().waitFor();
      if (route.startsWith("portfolio/"))
        await page
          .getByText("Underlying assets", { exact: true })
          .first()
          .waitFor();
      if (route === "") await page.locator(".lendingIntro").waitFor();
      await check(page, route);
    }
    const first = page.locator(".marketEvent a").first();
    await page.getByRole("button", { name: "Invoices", exact: true }).focus();
    await page.keyboard.press("Tab");
    assert(
      await first.evaluate(
        (a) =>
          a === document.activeElement &&
          getComputedStyle(a).outlineStyle !== "none",
      ),
    );
    const [receipt] = await Promise.all([
      page.waitForEvent("popup"),
      page.keyboard.press("Enter"),
    ]);
    await receipt.getByText(/(Confirmed|Reverted) · Block/).waitFor();
    await receipt.addScriptTag({ path: axe });
    await check(receipt, "transaction");
    await receipt.close();
    await page.close();
    console.log(width + "px passed " + (routes.length + 1) + " route checks");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
