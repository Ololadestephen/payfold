import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";
import {
  createPublicClient,
  erc20Abi,
  http,
  isAddressEqual,
  parseEther,
} from "viem";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const base = "http://127.0.0.1:5173/";
const rpc = createPublicClient({
  transport: http("http://127.0.0.1:8547", { retryCount: 0 }),
  cacheTime: 0,
});
const config = JSON.parse(
  await readFile(new URL("../public/local.json", import.meta.url)),
);
const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
const legs = [
  "0x11265018bF2d5a99fb71EFaE73aD670203C1dF44",
  "0x529F5B123D6782f0A09f59587Bc87D86aDC65652",
  "0x8264c91CedFE6CC078116083d5a3e198c16B1898",
  "0x85854E22a602FFF395240d0739D42E51f542018a",
];
const { recipient, payer } = config;
assert.equal(await rpc.getChainId(), 31337);
assert.match(await rpc.request({ method: "web3_clientVersion" }), /^anvil\//i);
assert.equal(
  (await rpc.getBlock({ blockNumber: BigInt(config.deploymentBlock) })).hash,
  config.genesisHash,
);
assert(
  isAddressEqual(
    (await (await fetch(base + "local.json")).json()).address,
    config.address,
  ),
  "Rebuild for current fork",
);
const balance = (address, who) =>
  rpc.readContract({
    address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [who],
  });
const balances = () =>
  Promise.all([
    balance(compute, payer),
    balance(compute, recipient),
    balance(compute, config.address),
    ...legs.map((a) => balance(a, recipient)),
  ]);
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
async function page(width = 1240) {
  const p = await browser.newPage({
    viewport: { width, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  p.setDefaultTimeout(16000);
  p.on("pageerror", (e) => errors.push(e.message));
  return p;
}
const button = (p, name) => p.getByRole("button", { name, exact: true });
const text = (p, value) =>
  p.getByText(value, { exact: true }).first().waitFor();
async function audit(p) {
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "horizontal overflow",
  );
  await p.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const issues = await p.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      })
    ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  );
  if (issues.length) errors.push(JSON.stringify(issues));
}
async function wallet(p, role) {
  await p.locator("nav button").click();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp("Test " + role) })
    .click();
}
async function create(p, mode, qty) {
  await p.getByRole("link", { name: "Create invoice" }).click();
  await p.getByLabel("Share amount").fill(qty);
  if (mode === "shares") await button(p, "Keep shares").click();
  if (mode === "blocked") {
    await p.getByText(/Estimated at block/).waitFor();
    await p.getByLabel("Quantity tolerance").selectOption("manual");
    await p.getByLabel("EQMU minimum").fill("1");
  }
  await button(p, "Review invoice").click();
  await text(p, "Review terms");
  await button(p, "Create invoice").click();
  await p.waitForURL(/#\/invoice\//);
  await text(p, "Open");
  await button(p, "Copy invoice link").click();
  const link = await p.evaluate(() => navigator.clipboard.readText());
  assert.equal(link, p.url());
  return link;
}
async function pay(p, link, mode, shares) {
  await p.goto(link);
  await text(p, "Open");
  if (
    !(await p.locator("nav button").filter({ hasText: "Test payer" }).count())
  )
    await wallet(p, "payer");
  const before = await balances();
  await button(p, "Approve shares").click();
  await button(p, "Confirm approval").click();
  await text(p, "Ready to submit");
  await button(p, "Pay invoice").click();
  await button(p, "Confirm payment").click();
  await text(p, "Settlement verified");
  const after = await balances();
  assert.equal(before[0] - after[0], parseEther(shares));
  assert.equal(after[2], before[2]);
  assert.equal(
    after[1] - before[1],
    mode === "shares" ? parseEther(shares) : 0n,
  );
  for (let i = 3; i < 7; i++)
    assert(mode === "shares" ? after[i] === before[i] : after[i] > before[i]);
  const fresh = await page(360);
  await fresh.goto(link);
  await text(fresh, "Settlement verified");
  await button(fresh, "Verify settlement").click();
  await text(fresh, "Settlement verified");
  await audit(fresh);
  console.log(
    mode,
    "verified from new walletless session",
    link,
    "deltas",
    after.map((x, i) => String(x - before[i])),
  );
  await fresh.close();
}
const creator = await page(375),
  visitor = await page();
try {
  await creator.goto(base);
  await text(creator, "Open");
  await audit(creator);
  await creator.locator("nav button").focus();
  await creator.keyboard.press("Enter");
  await creator.getByRole("dialog").waitFor();
  assert(
    await creator.evaluate(
      () => document.activeElement.closest("dialog") !== null,
    ),
  );
  await creator.keyboard.press("Escape");
  await creator.getByRole("dialog").waitFor({ state: "hidden" });
  await wallet(creator, "recipient");
  const before = await balances();
  const stale = await create(creator, "blocked", "0.01");
  await visitor.goto(stale);
  await text(visitor, "Below invoice minimum");
  await wallet(visitor, "payer");
  await text(visitor, "Below invoice minimum");
  assert.equal(await button(visitor, "Approve shares").count(), 0);
  assert.deepEqual(await balances(), before);
  await creator.getByRole("link", { name: "Replace invoice" }).click();
  await button(creator, "Review invoice").click();
  await text(creator, "Review terms");
  await button(creator, "Replace invoice").click();
  await creator.waitForURL(
    (url) => url.href !== stale && !url.href.endsWith("/replace"),
  );
  const successor = creator.url();
  await visitor.reload();
  await text(visitor, "This invoice was replaced");
  assert.equal(await button(visitor, "Pay invoice").count(), 0);
  await visitor.getByRole("link", { name: "Review new invoice" }).click();
  assert.equal(visitor.url(), successor);
  console.log("blocked floor and replacement passed");
  await pay(visitor, successor, "underlying", "0.01");
  const direct = await create(creator, "shares", "0.02");
  await pay(visitor, direct, "shares", "0.02");
  await create(creator, "shares", "0.03");
  await button(creator, "Cancel invoice").click();
  await button(creator, "Confirm cancellation").click();
  await text(creator, "Canceled");
  await visitor.goto(direct.replace("/31337/", "/99901/"));
  await text(visitor, "Invoice unavailable");
  assert.deepEqual(errors, []);
  console.log(
    "Creation, recovery, cancellation, identity, focus, mobile and axe checks passed.",
  );
} catch (e) {
  console.error(errors);
  for (const p of [creator, visitor])
    console.error(
      p.url(),
      (await p.locator("body").innerText()).slice(0, 1250),
    );
  throw e;
} finally {
  await browser.close();
}
