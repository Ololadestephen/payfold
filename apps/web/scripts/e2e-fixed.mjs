// Exercise only impersonated test roles on a disposable --fixed session.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  createPublicClient,
  erc20Abi,
  http,
  keccak256,
  parseEther,
} from "viem";
import { compute, usdc, pinHash } from "../src/lending/market.ts";

const base = "http://127.0.0.1:5173/";
const {
  address,
  payer,
  recipient,
  deploymentBlock,
  deploymentBlockHash,
  codeHash,
} = await (await fetch(base + "local.json", { redirect: "error" })).json();
const rpc = createPublicClient({
  cacheTime: 0,
  transport: http("http://127.0.0.1:8547", {
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
});
assert.equal(await rpc.getChainId(), 31337);
assert.match(await rpc.request({ method: "web3_clientVersion" }), /^anvil\//i);
assert.equal(
  (await rpc.request({ method: "anvil_metadata" })).forkedNetwork.forkBlockHash,
  pinHash,
);
assert.equal(
  (await rpc.getBlock({ blockNumber: BigInt(deploymentBlock) })).hash,
  deploymentBlockHash,
);
assert.equal(keccak256(await rpc.getCode({ address })), codeHash);
const { abi } = JSON.parse(
  await readFile(
    new URL("../../../contracts/out/Payfold.sol/Payfold.json", import.meta.url),
  ),
);
const read = (functionName, ...args) =>
  rpc.readContract({ address, abi, functionName, args });
const balance = (token, owner) =>
  rpc.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
const allowance = (token, owner) =>
  rpc.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, address],
  });
const balances = () =>
  Promise.all([
    balance(usdc, payer),
    balance(usdc, recipient),
    balance(compute, recipient),
    balance(compute, address),
    read("lockedCompute"),
  ]);
assert.equal(await read("USDC"), usdc);
assert.equal(await allowance(usdc, payer), 0n);
assert.equal(await allowance(usdc, recipient), 0n);
assert.equal(await allowance(compute, recipient), 0n);
const [lenderCash, borrowerCash, shares, held, locked] = await balances();
const stake = parseEther("0.05");
const id = (await read("loanCount")) + 1n;
const browser = await chromium.launch({ channel: "chrome" });
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function signIn(route, role, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  page.setDefaultTimeout(18000);
  await page.goto(base + "#/" + route);
  await button(page, "Sign in").first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp("Test " + role, "i") })
    .click();
  return page;
}
async function checkPage(page) {
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "Horizontal overflow",
  );
  await page.addScriptTag({
    path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  });
  assert.deepEqual(
    await page.evaluate(async () =>
      (
        await window.axe.run(document.querySelector(".fixedLoans"), {
          runOnly: ["color-contrast", "button-name", "label"],
        })
      ).violations.map((v) => v.id),
    ),
    [],
  );
}
try {
  const earn = await signIn("earn", "payer", 1200);
  for (const [label, value] of [
    ["Lend (USDC)", "1"],
    ["Collateral (Compute)", "0.05"],
    ["Total repayment (USDC)", "1.01"],
    ["Term (days)", "1"],
    ["Borrower wallet (optional)", recipient],
  ]) {
    await earn.getByLabel(label, { exact: true }).fill(value);
  }
  await checkPage(earn);
  const approval = button(earn, "Approve USDC");
  await approval.focus();
  await earn.keyboard.press("Enter");
  await button(earn, "Publish offer").waitFor();
  assert.equal(await allowance(usdc, payer), 1000000n);
  await button(earn, "Publish offer").click();
  await button(earn, "Cancel offer").waitFor();
  assert.equal(await read("openOffer", payer), id);
  assert.deepEqual(await balances(), [
    lenderCash,
    borrowerCash,
    shares,
    held,
    locked,
  ]);
  const borrow = await signIn("borrow", "recipient", 320);
  await button(borrow, "Approve Compute").waitFor();
  await checkPage(borrow);
  await button(borrow, "Approve Compute").click();
  await button(borrow, "Accept loan").waitFor();
  assert.equal(await allowance(compute, recipient), stake);
  await button(borrow, "Accept loan").click();
  await button(borrow, "Approve USDC").waitFor();
  assert.equal((await read("getLoan", id)).status, 1);
  assert.deepEqual(await balances(), [
    lenderCash - 1000000n,
    borrowerCash + 1000000n,
    shares - stake,
    held + stake,
    locked + stake,
  ]);
  assert.equal(await allowance(usdc, payer), 0n);
  assert.equal(await allowance(compute, recipient), 0n);
  await button(borrow, "Approve USDC").click();
  await button(borrow, "Repay loan").waitFor();
  assert.equal(await allowance(usdc, recipient), 1010000n);
  await button(borrow, "Repay loan").click();
  await borrow
    .getByText("Loan repaid. Your Compute has been returned.", { exact: true })
    .waitFor();
  assert.equal((await read("getLoan", id)).status, 2);
  assert.equal(await allowance(usdc, recipient), 0n);
  assert.deepEqual(await balances(), [
    lenderCash + 10000n,
    borrowerCash - 10000n,
    shares,
    held,
    locked,
  ]);
  console.log(
    "Fixed loan",
    id,
    "repaid with all credits, allowances and collateral verified.",
  );
} catch (error) {
  for (const ctx of browser.contexts())
    for (const page of ctx.pages())
      console.error((await page.locator("body").innerText()).slice(-720));
  throw error;
} finally {
  await browser.close();
}
