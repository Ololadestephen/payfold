import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createTestClient, publicActions, http, erc20Abi } from "viem";
import { foundry } from "viem/chains";
import {
  blue,
  core,
  marketFor,
  pinHash,
  usdc,
  compute,
} from "../src/lending/market.ts";
const require = createRequire(import.meta.url);
const config = JSON.parse(
  await readFile(new URL("../public/local.json", import.meta.url)),
);
assert.equal(config.address, config.lendingOracle);
const rpc = createTestClient({
  mode: "anvil",
  chain: foundry,
  cacheTime: 0,
  transport: http("http://127.0.0.1:8547", {
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
}).extend(publicActions);
assert.equal(await rpc.getChainId(), 31337);
assert.equal(
  (await rpc.request({ method: "anvil_metadata" })).forkedNetwork.forkBlockHash,
  pinHash,
);
assert.equal(
  (await rpc.getBlock({ blockNumber: BigInt(config.deploymentBlock) })).hash,
  config.deploymentBlockHash,
);
const { id } = marketFor(config.lendingOracle);
const position = (owner) =>
  rpc.readContract({
    address: core,
    abi: blue,
    functionName: "position",
    args: [id, owner],
  });
const balance = (owner) =>
  rpc.readContract({
    address: usdc,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
const allowance = (address, owner) =>
  rpc.readContract({
    address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, core],
  });
const { payer, recipient } = config;
assert.equal(await balance(payer), 100000000n);
assert.equal(await balance(recipient), 25000000n);
const browser = await chromium.launch({ channel: "chrome" });
const snap = await rpc.snapshot();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
page.setDefaultTimeout(20000);
const button = (name) => page.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
async function dismissPrevious() {
  const dismiss = button("Dismiss notification");
  if (await dismiss.isVisible()) await dismiss.click();
}
const enter = (value) => page.getByRole("textbox").fill(value);
async function switchTo(role) {
  await click("Sign in");
  await page.getByRole("button", { name: new RegExp("Test " + role) }).click();
  await page.getByRole("textbox").waitFor();
}
async function action(label) {
  await dismissPrevious();
  await click(label);
  await page.locator(".txNotice a").waitFor();
  assert.equal(await page.locator(".loanReceipt").count(), 0);
  console.log(label, "confirmed");
}
async function audit() {
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () =>
      (
        await window.axe.run({
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ),
    [],
  );
}
try {
  await page.goto("http://127.0.0.1:5173/#/borrow");
  await page.getByText("Inside 1 Compute").waitFor();
  await page.getByText("Variable market rate").waitFor();
  assert.equal(await page.getByText("Outstanding debt").count(), 0);
  await switchTo("recipient");
  await enter("1");
  await page.keyboard.press("Tab");
  assert(
    await button("Max").evaluate(
      (el) =>
        el === document.activeElement &&
        getComputedStyle(el).outlineStyle !== "none" &&
        el.scrollWidth <= el.clientWidth,
    ),
  );
  await audit();
  await action("Approve Compute");
  await action("Revoke");
  assert.equal(await allowance(compute, recipient), 0n);
  await action("Approve Compute");
  await action("Deposit Compute");
  assert.equal((await position(recipient))[2], 10n ** 18n);
  assert.equal(await allowance(compute, recipient), 0n);
  await click("Borrow");
  await enter("20");
  assert(await button("Borrow USDC").isDisabled());
  await enter("15");
  await action("Borrow USDC");
  assert.equal(await balance(recipient), 40000000n);
  await click("Release");
  await enter("1");
  assert(await button("Release Compute").isDisabled());
  const beforeTime = (await rpc.getBlock()).timestamp;
  await click("Advance one day");
  await page.getByText("One day elapsed. Balances updated.").waitFor();
  assert.equal((await rpc.getBlock()).timestamp, beforeTime + 86400n);
  await page
    .getByText(/Prices expired/)
    .first()
    .waitFor();
  await page.setViewportSize({ width: 360, height: 820 });
  await page.goto("http://127.0.0.1:5173/#/earn");
  await page.reload();
  await page.getByText("Inside 1 Compute").waitFor();
  await page.getByText("Variable market rate").waitFor();
  assert.equal(await page.getByText("Your supply").count(), 0);
  await switchTo("payer");
  await enter("10");
  await page.keyboard.press("Tab");
  assert(
    await button("Max").evaluate(
      (el) =>
        el === document.activeElement &&
        getComputedStyle(el).outlineStyle !== "none" &&
        el.scrollWidth <= el.clientWidth,
    ),
  );
  await audit();
  await action("Approve USDC");
  await action("Supply USDC");
  assert.equal(await balance(payer), 90000000n);
  await click("Withdraw");
  await enter("110");
  assert(await button("Withdraw USDC").isDisabled());
  await enter("10");
  await action("Withdraw USDC");
  await page.goto("http://127.0.0.1:5173/#/borrow");
  await page.reload();
  await page.getByText("Inside 1 Compute").waitFor();
  await switchTo("recipient");
  await click("Repay");
  await click("Max");
  assert(Number(await page.getByRole("textbox").inputValue()) > 15);
  await action("Approve USDC");
  await action("Repay USDC");
  await click("Release");
  await click("Max");
  await action("Release Compute");
  assert.deepEqual(await position(recipient), [0n, 0n, 0n]);
  assert.equal(await allowance(usdc, recipient), 0n);
  await page.goto("http://127.0.0.1:5173/#/earn");
  await page.reload();
  await page.getByText("Inside 1 Compute").waitFor();
  await switchTo("payer");
  await click("Withdraw");
  await click("Max");
  await action("Withdraw USDC");
  assert.equal((await position(payer))[0], 0n);
  assert.equal(await allowance(usdc, payer), 0n);
  assert((await balance(payer)) > 200000000n);
  console.log(
    "USDC after interest (micro units)",
    await balance(payer),
    await balance(recipient),
  );
} catch (error) {
  console.log(await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
  await rpc.revert({ id: snap });
  assert.equal(await balance(payer), 100000000n);
  assert.equal(await balance(recipient), 25000000n);
  assert.deepEqual(await position(recipient), [0n, 0n, 0n]);
}
