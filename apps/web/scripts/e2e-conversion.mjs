import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  createTestClient,
  erc20Abi,
  formatUnits,
  http,
  isAddressEqual,
  parseEther,
  parseUnits,
  publicActions,
  walletActions,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  conversionCompute,
  conversionPermit2,
  conversionPermitAbi,
  conversionPin,
  conversionPinHash,
  conversionRouter,
  conversionUsdc,
} from "../src/network/conversionRoute.ts";

const config = JSON.parse(
  await readFile(new URL("../public/local.json", import.meta.url)),
);
const base = "http://127.0.0.1:5173/";
const local = createTestClient({
  chain: foundry,
  mode: "anvil",
  cacheTime: 0,
  transport: http("http://127.0.0.1:8547", {
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
})
  .extend(publicActions)
  .extend(walletActions);
assert.equal(await local.getChainId(), foundry.id);
assert.equal(
  (await local.getBlock({ blockNumber: conversionPin })).hash,
  conversionPinHash,
);
assert.equal(
  (await local.getBlock({ blockNumber: BigInt(config.deploymentBlock) })).hash,
  config.deploymentBlockHash,
);
assert.equal(
  (await (await fetch(base + "local.json")).json()).deploymentBlockHash,
  config.deploymentBlockHash,
);
const signer = privateKeyToAccount(generatePrivateKey());
const { address } = signer;
const shares = parseEther("0.04");
await local.setBalance({ address, value: parseEther("1") });
const funded = await local.writeContract({
  account: config.payer,
  address: conversionCompute,
  abi: erc20Abi,
  functionName: "transfer",
  args: [address, shares],
});
assert.equal(
  (await local.waitForTransactionReceipt({ hash: funded })).status,
  "success",
);

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
  page.setDefaultTimeout(25_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let mode = "approve";
  const sent = [];
  await page.exposeFunction("conversionWallet", async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts")
      return { value: [address] };
    if (method === "eth_chainId" || method === "eth_getBlockByNumber")
      return { value: await local.request({ method, params }) };
    assert.equal(method, "eth_sendTransaction");
    const [tx] = params;
    assert(isAddressEqual(tx.from, address));
    assert(
      [conversionCompute, conversionPermit2, conversionRouter].some((target) =>
        isAddressEqual(tx.to, target),
      ),
    );
    if (mode === "decline") return { declined: true };
    const hash = await local.sendTransaction({
      account: signer,
      to: tx.to,
      data: tx.data,
      gas: BigInt(tx.gas),
      nonce: Number(tx.nonce) + (mode === "future nonce" ? 2 : 0),
      value: 0n,
    });
    sent.push(hash);
    return { value: mode === "lose hash" ? undefined : hash };
  });
  await page.addInitScript(() => {
    window.ethereum = {
      on() {},
      removeListener() {},
      request: async (request) => {
        const result = await window.conversionWallet(request);
        if (result.declined)
          throw Object.assign(Error("Test wallet declined"), { code: 4001 });
        return result.value;
      },
    };
  });
  await page.goto(base + "#/portfolio/" + address);
  const panel = page.getByRole("region", {
    name: "Convert to USDC on the local fork",
  });
  await panel.locator("#local-conversion-heading").click();
  await panel
    .getByRole("button", { name: "Sign in with a wallet", exact: true })
    .click();
  await page.getByRole("button", { name: "Browser wallet" }).click();
  await panel.getByLabel("Compute to convert").fill("0.04");
  const review = panel.getByRole("button", {
    name: "Review next conversion step",
  });
  async function openStep(name, trigger = review) {
    await trigger.click();
    const dialog = page.getByRole("dialog", { name });
    await dialog.waitFor();
    return dialog;
  }
  const approvals = ["Approve Compute for Permit2", "Approve router allowance"];
  mode = "future nonce";
  const queuedApproval = await openStep(approvals[0]);
  await queuedApproval.getByRole("button", { name: approvals[0] }).click();
  await panel
    .getByText(/wallet signed nonce 2, but Anvil expects nonce 0/)
    .waitFor();
  const [queuedHash] = sent;
  assert.equal(
    (await local.getTransaction({ hash: queuedHash })).blockNumber,
    null,
  );
  assert.equal(await local.getTransactionCount({ address }), 0);
  await panel
    .getByRole("button", { name: "Discard queued local request" })
    .click();
  const removed = panel.getByText(/Queued request removed from Anvil/);
  const discardError = panel.getByRole("alert");
  await removed.or(discardError).first().waitFor();
  assert.equal(
    await discardError.count(),
    0,
    await discardError.allTextContents(),
  );
  await assert.rejects(
    local.getTransaction({ hash: queuedHash }),
    /could not be found/,
  );
  assert.equal(await local.getTransactionCount({ address }), 0);
  sent.pop();
  mode = "approve";
  async function submitAllowance(step, trigger) {
    const dialog = await openStep(step, trigger);
    await dialog.getByRole("button", { name: step }).click();
    await panel.getByText("Allowance transaction verified").waitFor();
    await review.waitFor();
  }
  for (const step of approvals) await submitAllowance(step);
  assert.equal(sent.length, 2);
  const swap = "Sign USDC conversion";
  mode = "decline";
  let dialog = await openStep(swap);
  const estimate = parseUnits(
    await dialog
      .getByText("Estimated USDC", { exact: true })
      .locator("xpath=following-sibling::dd[1]")
      .innerText(),
    6,
  );
  assert(estimate > 0n);
  await dialog
    .getByText(formatUnits(estimate - estimate / 100n, 6), { exact: true })
    .waitFor();
  await dialog.getByRole("button", { name: swap }).click();
  await panel
    .getByText("Wallet request declined. Check remaining allowances.")
    .waitFor();
  assert.equal(sent.length, 2);
  mode = "approve";
  for (const revoke of ["Revoke router allowance", "Revoke Compute approval"]) {
    const trigger = panel.getByRole("button", { name: revoke });
    await submitAllowance(revoke, trigger);
    await trigger.waitFor({ state: "hidden" });
  }
  for (const step of approvals) await submitAllowance(step);
  assert.equal(sent.length, 6);

  mode = "lose hash";
  dialog = await openStep(swap);
  await dialog.getByRole("button", { name: swap }).click();
  await panel.getByText(/Wallet response unknown/).waitFor();
  assert.equal(sent.length, 7);
  await page.reload();
  const recover = panel.getByLabel("Conversion hash from wallet activity");
  const verify = panel.getByRole("button", {
    name: "Verify conversion request",
  });
  await recover.fill(sent[5]);
  await verify.click();
  await panel
    .getByText("Transaction does not match the saved conversion request.")
    .waitFor();
  await recover.fill(sent[6]);
  await verify.click();
  await panel
    .getByText("Conversion verified for " + formatUnits(estimate, 6) + " USDC")
    .waitFor();
  assert.equal(sent.length, 7);
  assert.equal(
    await local.readContract({
      address: conversionUsdc,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [address],
    }),
    estimate,
  );
  assert.equal(
    await local.readContract({
      address: conversionCompute,
      abi: erc20Abi,
      functionName: "allowance",
      args: [address, conversionPermit2],
    }),
    0n,
  );
  const [permit] = await local.readContract({
    address: conversionPermit2,
    abi: conversionPermitAbi,
    functionName: "allowance",
    args: [address, conversionCompute, conversionRouter],
  });
  assert.equal(permit, 0n);
  const require = createRequire(import.meta.url);
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await panel.evaluate(async (element) => {
      const { violations } = await window.axe.run(element, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      });
      return violations.map(({ id }) => id);
    }),
    [],
  );
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser conversion passed: queued nonce recovery, exact approvals, declined swap, revocation, reload, wrong hash rejection, recovered USDC credit and 320 px accessibility.",
  );
} finally {
  await browser.close();
}
