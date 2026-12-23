// Check the actual production bundle with network access blocked and no deployed contract.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build, preview } from "vite";
const mode = "mainnet";
for (const key of Object.keys(process.env))
  if (key.startsWith("VITE_")) delete process.env[key];
await build({ mode });
const server = await preview({
  mode,
  preview: { port: 0, host: "127.0.0.1", strictPort: true },
});
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const base = server.resolvedUrls.local[0];
    for (const width of [360, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 840 } });
      page.setDefaultTimeout(7000);
      await page.route("**/*", (route) =>
        route.request().url().startsWith(base)
          ? route.continue()
          : route.abort(),
      );
      const publicPages = [
        "",
        "#/faq",
        "#/guide",
        "#/open",
        "#/network",
        "#/for-teams",
      ];
      for (const hash of [
        ...publicPages,
        "#/send",
        "#/borrow",
        "#/earn",
        "#/team",
        "#/dashboard",
        "#/invoices",
        "#/activity",
        "#/portfolio",
        "#/settings",
        "#/create",
      ]) {
        await page.goto(base + hash);
        if (!publicPages.includes(hash))
          await page
            .getByText(/couldn’t verify the Elysium deployment/)
            .waitFor();
        else await page.locator("h1").first().waitFor();
        if (hash === "#/faq") {
          await page.locator("details").evaluateAll((items) =>
            items.forEach((item) => {
              item.open = true;
            }),
          );
        }
        const text = await page.locator("body").innerText();
        assert.doesNotMatch(
          text,
          /Anvil|local (?:\w+ )*fork|test (?:funds|payer|recipient|HYPE|network)|31337|Morpho simulation|sandbox session/i,
        );
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          hash + " overflow",
        );
        console.log("Checked", width, hash || "home");
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
