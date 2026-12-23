// Chrome provider adapter with an ephemeral signer. No extension or user key.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { walletActions, erc20Abi, isAddressEqual, parseEther } from "viem";
import {
  balances,
  node,
  lendingSession,
  fundWallet,
} from "./lending-wallet.mjs";
import { usdc, compute, blue, core } from "../src/lending/market.ts";

const { id } = await lendingSession();
const market = () =>
  node.readContract({
    address: core,
    abi: blue,
    functionName: "market",
    args: [id],
  });
assert.deepEqual(
  (await market()).slice(0, 3),
  [100000000n, 100000000000000n, 0n],
  "Use a fresh disposable lending fork with no active users",
);
const signer = privateKeyToAccount(generatePrivateKey());
const owner = signer.address;
const signed = node.extend(walletActions);
const snapshot = await node.snapshot();
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 360, height: 820 } });
page.setDefaultTimeout(15000);
const button = (name) => page.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
async function dismissPrevious() {
  const dismiss = button("Dismiss notification");
  if (await dismiss.isVisible()) await dismiss.click();
}
const enter = (action, value) =>
  page.getByRole("textbox", { name: action + " amount" }).fill(value);
const confirmed = async (name) => {
  await dismissPrevious();
  await click(name);
  await page.locator(".txNotice a").waitFor();
  assert.equal(await page.locator(".loanReceipt").count(), 0);
  console.log(name, "confirmed");
};
const loan = () =>
  node.readContract({
    address: core,
    abi: blue,
    functionName: "position",
    args: [id, owner],
  });
let decline = true;
try {
  await fundWallet(owner);
  const initial = await balances(owner);
  await fundWallet(owner);
  assert.deepEqual(await balances(owner), initial);
  await page.exposeFunction("testProvider", async ({ method, params }) => {
    if (method === "eth_accounts" || method === "eth_requestAccounts")
      return [owner];
    if (method === "eth_chainId" || method === "eth_getBlockByNumber")
      return node.request({ method, params });
    assert.equal(method, "eth_sendTransaction");
    const [tx] = params;
    assert(isAddressEqual(owner, tx.from) && !tx.value);
    assert([core, compute, usdc].some((a) => isAddressEqual(a, tx.to)));
    if (decline) {
      decline = false;
      return null;
    }
    return signed.sendTransaction({
      account: signer,
      to: tx.to,
      data: tx.data,
      nonce: Number(tx.nonce),
      gas: BigInt(tx.gas),
    });
  });
  await page.addInitScript(() => {
    window.okxwallet = {
      on() {},
      removeListener() {},
      async request(input) {
        const response = await window.testProvider(input);
        if (response === null)
          throw Object.assign(Error("Declined"), { code: 4001 });
        return response;
      },
    };
  });
  await page.goto("http://127.0.0.1:5173/#/borrow");
  await click("Sign in");
  await click("Continue with wallet");
  await click("OKX Wallet");
  await page.getByText("Inside 1 Compute").waitFor();
  await enter("Deposit", "1");
  await click("Approve Compute");
  await page
    .getByText("You cancelled the request. Nothing was sent.")
    .waitFor();
  await click("Dismiss notification");
  assert.equal(await node.getTransactionCount({ address: owner }), 0);
  await click("Refresh");
  await enter("Deposit", "1");
  await confirmed("Approve Compute");
  await confirmed("Deposit Compute");
  assert.equal((await loan())[2], parseEther("1"));
  await click("Borrow");
  await enter("Borrow", "10");
  await confirmed("Borrow USDC");
  const notice = page.getByText("You borrowed 10 USDC.", { exact: true });
  await notice.waitFor();
  const started = Date.now();
  const box = await page.locator(".txNotice").boundingBox();
  assert(
    box &&
      box.y >= 0 &&
      box.y < 32 &&
      box.x >= 0 &&
      Math.abs(box.x + box.width - page.viewportSize().width + 16) < 2,
  );
  await notice.waitFor({ state: "detached", timeout: 6000 });
  assert(Date.now() - started >= 4000);
  assert.equal(
    await page.getByText("Borrow confirmed", { exact: true }).count(),
    0,
  );
  assert.equal((await balances(owner)).cash, 35000000n);
  await page.getByRole("link", { name: "Earn", exact: true }).click();
  await enter("Supply", "5");
  await confirmed("Approve USDC");
  await confirmed("Supply USDC");
  assert.equal((await balances(owner)).cash, 30000000n);
  await click("Advance one day");
  await page.getByText("One day elapsed. Balances updated.").waitFor();
  await click("Withdraw");
  await click("Max");
  await confirmed("Withdraw USDC");
  assert((await balances(owner)).cash > 35000000n);
  await page.getByRole("link", { name: "Borrow", exact: true }).click();
  await click("Repay");
  await click("Max");
  await confirmed("Approve USDC");
  await confirmed("Repay USDC");
  await page.getByText(/Select Release to return your Compute/).waitFor();
  const link = page.getByRole("link", { name: "View transaction" });
  const href = await link.getAttribute("href");
  assert.match(href, /^#\/transaction\/0x[0-9a-f]{64}$/);
  const [details] = await Promise.all([
    page.waitForEvent("popup"),
    link.click(),
  ]);
  await details.getByText(/Confirmed · Block/).waitFor();
  await details.getByText(/Transfer · .* USDC/).waitFor();
  assert.equal(
    await details
      .getByRole("button", { name: "Copy transaction hash" })
      .getAttribute("title"),
    href.split("/").at(-1),
  );
  await details.close();
  await click("Release");
  await click("Max");
  await confirmed("Release Compute");
  await dismissPrevious();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByText("11 transactions · Newest first").waitFor();
  const rows = page.locator(".marketEvent a");
  assert.equal(await rows.nth(1).getAttribute("href"), href);
  for (const [filter, total] of Object.entries({
    Borrow: 4,
    Earn: 2,
    Approvals: 3,
    Transfers: 2, // Initial Compute and USDC funding
    All: 11,
  })) {
    await click(filter);
    assert.equal(await rows.count(), total);
  }
  const [release] = await Promise.all([
    page.waitForEvent("popup"),
    rows.first().click(),
  ]);
  await release.getByText(/Release collateral/).waitFor();
  await release.getByText("Transfer · 1 Compute").waitFor();
  await release.close();
  assert.deepEqual(await loan(), [0n, 0n, 0n]);
  assert.equal((await balances(owner)).shares, initial.shares);
  for (const address of [compute, usdc])
    assert.equal(
      await node.readContract({
        address,
        abi: erc20Abi,
        functionName: "allowance",
        args: [owner, core],
      }),
      0n,
    );
  console.log(
    "Disposable browser signer finished with zero debt and allowances.",
  );
} catch (error) {
  console.log(await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
  await node.revert({ id: snapshot });
}
