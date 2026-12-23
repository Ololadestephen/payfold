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
      for (const hash of ["", "#/send", "#/borrow", "#/earn", "#/team"]) {
        await page.goto(base + hash);
        if (hash)
          await page
            .getByText(/couldn’t verify the Elysium deployment/)
            .waitFor();
        else await page.locator("h1").first().waitFor();
        const text = await page.locator("body").innerText();
        assert.doesNotMatch(
          text,
          /Anvil|local fork|test funds|test payer|test recipient|31337/i,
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
