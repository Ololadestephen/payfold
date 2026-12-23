// Requires a disposable local fork, local web app and unused test payer allowance.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  createPublicClient,
  createWalletClient,
  http,
  erc20Abi,
  parseAbi,
  parseEther,
  parseEventLogs,
  toHex,
  keccak256,
} from "viem";
import { foundry } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
const base = "http://127.0.0.1:5173/";
const transport = http("http://127.0.0.1:8547", { retryCount: 0 });
const rpc = createPublicClient({ transport, cacheTime: 0 });
const { address, payer, deploymentBlock, deploymentBlockHash, codeHash } =
  await (await fetch(base + "local.json")).json();
assert.equal(await rpc.getChainId(), 31337);
assert.match(await rpc.request({ method: "web3_clientVersion" }), /^anvil\//i);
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
const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
const shares = parseEther("0.01");
const allowance = () =>
  rpc.readContract({
    address: compute,
    abi: erc20Abi,
    functionName: "allowance",
    args: [payer, address],
  });
const balance = (owner, token = compute) =>
  rpc.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
const basket = {
  address: compute,
  abi: parseAbi([
    "function assets() view returns (address[])",
    "function previewRedeem(uint256) view returns (uint256[])",
  ]),
};
const assets = await rpc.readContract({ ...basket, functionName: "assets" });
const floors = await rpc.readContract({
  ...basket,
  functionName: "previewRedeem",
  args: [shares],
});
const before = await balance(payer);
const holding = await balance(address);
assert(before >= 2n * shares);
assert.equal(await allowance(), 0n);
async function issue(mode) {
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = createWalletClient({ account, chain: foundry, transport });
  await rpc.request({
    method: "anvil_setBalance",
    params: [account.address, toHex(parseEther("1"))],
  });
  const hash = await wallet.writeContract({
    address,
    abi,
    functionName: "createInvoice",
    args: [
      {
        composite: compute,
        shares,
        mode,
        clientRef: keccak256(account.address),
        expectedPayer: payer,
        expiresAt: (await rpc.getBlock()).timestamp + 3600n,
        minimumOut: mode ? floors : [],
      },
    ],
  });
  const receipt = await rpc.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");
  const [
    {
      args: { id },
    },
  ] = parseEventLogs({ abi, logs: receipt.logs, eventName: "InvoiceCreated" });
  return {
    id,
    recipient: account.address,
    link:
      base +
      "#/invoice/31337/" +
      address +
      "/" +
      deploymentBlockHash +
      "/" +
      id,
  };
}
const first = await issue(0),
  second = await issue(1);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  page.setDefaultTimeout(24000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(base + "#/team");
  await button("Sign in").first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test payer/ })
    .click();
  for (const { link } of [second, first]) {
    await page.getByLabel("Invoice link", { exact: true }).fill(link);
    await button("Add invoice").click();
  }
  const panel = page.getByRole("region", { name: "Batch payment" });
  for (const { id } of [first, second])
    await panel
      .getByRole("checkbox", { name: new RegExp("Invoice #" + id + " ") })
      .check();
  await button("Review batch").focus();
  await page.keyboard.press("Enter");
  await button("Approve 0.02 Compute").waitFor();
  assert(
    await button("Close").evaluate(
      (el) => el === document.activeElement && el.matches(":focus-visible"),
    ),
  );
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("dialog").scrollWidth <=
          document.querySelector("dialog").clientWidth,
    ),
  );
  await page.addScriptTag({
    path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  });
  assert.deepEqual(
    await page.evaluate(async () =>
      (
        await window.axe.run(document.querySelector("dialog"), {
          runOnly: ["color-contrast", "button-name", "aria-dialog-name"],
        })
      ).violations.map((v) => v.id),
    ),
    [],
  );
  await button("Approve 0.02 Compute").click();
  await page
    .getByText("Compute approved. Review the batch to pay.", { exact: true })
    .waitFor();
  assert.equal(await allowance(), shares * 2n);
  await page.setViewportSize({ width: 1200, height: 880 });
  await button("Review batch").click();
  await button("Pay 2 invoices").click();
  await page
    .getByRole("link", { name: "View receipt for invoice " + first.id })
    .waitFor();
  await page
    .getByRole("link", { name: "View receipt for invoice " + second.id })
    .waitFor();
  assert.equal(await allowance(), 0n);
  assert.equal(before - (await balance(payer)), shares * 2n);
  assert.equal(await balance(address), holding);
  assert.equal(await balance(first.recipient), shares);
  assert.deepEqual(
    await Promise.all(assets.map((token) => balance(second.recipient, token))),
    floors,
  );
  console.log(
    "Batch verified on local Anvil, including 320px review, focus, exact approval, mixed credits, zero remaining allowance and two receipts.",
  );
} finally {
  await browser.close();
}
