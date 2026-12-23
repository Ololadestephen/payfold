// Local-only. Uses disposable signers and preserves all existing session history.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";
import { walletActions, isAddressEqual, formatUnits, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  node,
  lendingSession,
  balances,
  fundWallet,
} from "./lending-wallet.mjs";
import {
  conversionCompute,
  conversionUsdc,
  conversionPermit2,
  conversionRouter,
} from "../src/network/conversionRoute.ts";

const { instance } = await lendingSession();
const local = node.extend(walletActions);
const [payer, worker, external] = Array.from({ length: 3 }, () =>
  privateKeyToAccount(generatePrivateKey()),
);
await fundWallet(payer.address);
await local.setBalance({ address: worker.address, value: parseEther("1") });
const browser = await chromium.launch({ channel: "chrome" });
const base = "http://127.0.0.1:5173/";
const sent = [];
async function connect(account, route, width) {
  const p = await browser.newPage({ viewport: { width, height: 820 } });
  p.setDefaultTimeout(25000);
  await p.addInitScript({
    path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  });
  await p.exposeFunction("localRequest", async ({ method, params }) => {
    if (["eth_accounts", "eth_requestAccounts"].includes(method))
      return [account.address];
    if (["eth_chainId", "eth_getBlockByNumber"].includes(method))
      return local.request({ method, params });
    assert.equal(method, "eth_sendTransaction");
    const [tx] = params;
    assert(isAddressEqual(tx.from, account.address));
    assert(
      [
        conversionCompute,
        conversionUsdc,
        conversionPermit2,
        conversionRouter,
      ].some((token) => isAddressEqual(tx.to, token)),
    );
    assert.equal((await local.getMetadata()).instanceId, instance);
    const hash = await local.sendTransaction({
      account,
      to: tx.to,
      data: tx.data,
      gas: BigInt(tx.gas),
      nonce: Number(tx.nonce),
    });
    sent.push(hash);
    return hash;
  });
  await p.addInitScript(() => {
    window.ethereum = {
      request: (args) => window.localRequest(args),
      on() {},
      removeListener() {},
    };
  });
  await p.goto(base + route);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.getByRole("button", { name: "Continue with wallet" }).click();
  await p.getByRole("button", { name: "Browser wallet", exact: true }).click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  return p;
}
async function transfer(p, currency, to, amount) {
  const form = p.locator(".payrollForm").first();
  await form.getByLabel("Receiving wallet").fill(to);
  const input = form.getByLabel(currency + " amount");
  if (currency === "Compute") await input.fill(amount);
  assert.equal(await input.inputValue(), amount);
  const review = form.getByText("Review " + currency + " transfer");
  await review.focus();
  await review.press("Enter");
  const dialog = p.getByRole("dialog", { name: "Send " + currency });
  await dialog.getByText("To " + to).waitFor();
  assert.equal(
    await p.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  );
  assert.deepEqual(
    await p.evaluate(async () =>
      (await axe.run("dialog", { runOnly: ["color-contrast"] })).violations.map(
        (v) => v.id,
      ),
    ),
    [],
  );
  await dialog.getByText("Confirm transfer").click();
  await p
    .getByText(amount + " " + currency + " sent.", { exact: true })
    .waitFor();
}
try {
  const team = await connect(payer, "#/team", 1366);
  await team.getByText("Pay a wallet", { exact: true }).click();
  await transfer(team, "Compute", worker.address, "0.01");
  assert.equal((await balances(worker.address)).shares, parseEther("0.01"));
  console.log("Verified direct credit");
  const p = await connect(worker, "#/portfolio/" + worker.address, 320);
  await p.locator("#local-conversion-heading").click();
  await p.getByText("Use all Compute", { exact: true }).click();
  for (const label of [
    "Approve Compute for Permit2",
    "Approve router allowance",
    "Sign USDC conversion",
  ]) {
    const before = sent.length;
    await p.getByText("Review next conversion step").click();
    await p
      .getByRole("dialog")
      .getByRole("button", { name: label, exact: true })
      .click();
    await p
      .getByText(/Allowance transaction verified|Conversion verified for/)
      .first()
      .waitFor();
    assert.equal(sent.length, before + 1);
    console.log(label, "verified");
  }
  const { shares, cash } = await balances(worker.address);
  assert.equal(shares, 0n);
  assert(cash > 0n);
  await p.locator("summary").filter({ hasText: "Send USDC" }).click();
  await transfer(p, "USDC", external.address, formatUnits(cash, 6));
  assert.equal((await balances(worker.address)).cash, 0n);
  assert.equal((await balances(external.address)).cash, cash);
  assert.equal(sent.length, 5);
  console.log("Verified USDC out", formatUnits(cash, 6), sent);
  await p.getByRole("link", { name: "Activity", exact: true }).click();
  await p.getByRole("button", { name: "Transfers", exact: true }).click();
  await p.getByText("Receive Compute", { exact: true }).waitFor();
  await p.getByText("Send USDC", { exact: true }).waitFor();
  console.log("Employee activity passed");
} catch (error) {
  for (const context of browser.contexts())
    for (const page of context.pages())
      console.log((await page.locator("body").innerText()).slice(0, 1250));
  throw error;
} finally {
  await browser.close();
}
