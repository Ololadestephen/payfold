import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  parseEventLogs,
  keccak256,
  toHex,
  erc20Abi,
  formatUnits,
  parseAbi,
  http,
  isAddressEqual,
  parseEther,
  stringToHex,
} from "viem";
import endpoints from "../src/network/montra-endpoints.json" with { type: "json" };
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import {
  createInvitation,
  invitationPort,
  invitationServer,
  proposalFor,
} from "./invitation-server.mjs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
const require = createRequire(import.meta.url);
const base = "http://127.0.0.1:5173/";
const rpc = createPublicClient({
  transport: http("http://127.0.0.1:8547", { retryCount: 0 }),
  cacheTime: 0,
});
const forkConfig = JSON.parse(
  await readFile(new URL("../public/local.json", import.meta.url)),
);
const config = {
  ...forkConfig,
  deploymentBlockHash: forkConfig.deploymentBlockHash ?? forkConfig.genesisHash,
};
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
  config.deploymentBlockHash,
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
    `horizontal overflow at ${p.viewportSize().width}px on ${p.url()}`,
  );
  if (!(await p.evaluate(() => !!window.axe)))
    await p.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const issues = await p.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      })
    ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  );
  if (issues.length)
    errors.push(
      `${p.viewportSize().width}px ${p.url()} ${JSON.stringify(issues)}`,
    );
}
async function auditWidths(p) {
  const original = p.viewportSize();
  for (const width of [320, 375, 390, 430, 768, 1280, 1440]) {
    await p.setViewportSize({ width, height: original.height });
    await audit(p);
  }
  await p.setViewportSize(original);
}
async function keyboardDialog(p, trigger, title) {
  await trigger.focus();
  await p.keyboard.press("Enter");
  const dialog = p.getByRole("dialog", { name: title });
  await dialog.waitFor();
  const close = button(dialog, "Close");
  assert.equal(
    await close.evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal(
    await close.evaluate((el) => el.matches(":focus-visible")),
    true,
  );
  await p.keyboard.press("Tab");
  assert.equal(
    await dialog.evaluate((el) => el.contains(document.activeElement)),
    true,
  );
  await p.keyboard.press("Shift+Tab");
  assert.equal(
    await close.evaluate((el) => el === document.activeElement),
    true,
  );
  await auditWidths(p);
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    await trigger.evaluate((el) => el === document.activeElement),
    true,
    `Focus must return to the ${title} trigger when the dialog closes`,
  );
}
async function checkDeliveryTable(p, finalColumn) {
  const table = p.getByRole("table");
  await table.getByRole("columnheader", { name: "Minimum agreed" }).waitFor();
  await table.getByRole("columnheader", { name: finalColumn }).waitFor();
  for (const name of ["wNVDAx", "EQANT", "EQSPCX", "EQMU"]) {
    const row = table.getByRole("row").filter({
      has: p.getByRole("rowheader", { name, exact: true }),
    });
    assert.equal(await row.getByRole("cell").count(), 2);
  }
}
async function checkQuantityDisplay(creator, visitor) {
  const narrow = { width: 320, height: 900 };
  await creator.setViewportSize(narrow);
  await visitor.setViewportSize(narrow);
  for (const quantity of [
    "0.000000000000000001",
    "1000000000000000000000000000.000000000000000001",
  ]) {
    const link = await create(creator, "shares", quantity);
    await visitor.goto(link);
    await text(visitor, "Open");
    assert.equal(
      await visitor.locator(".exactShares").innerText(),
      quantity + " Compute",
    );
    await visitor.locator("summary").click();
    await text(visitor, recipient);
    await audit(visitor);
  }
  await wallet(visitor, "payer");
  await visitor
    .getByRole("alert")
    .filter({ hasText: "Insufficient shares." })
    .waitFor();
  assert.equal(await button(visitor, "Approve shares").count(), 0);
  assert.equal(await button(visitor, "Pay invoice").count(), 0);
  await audit(visitor);
}
async function wallet(p, role) {
  const toggle = p.locator("nav button");
  await toggle.click();
  const disconnect = p.getByRole("dialog").getByRole("button", {
    name: "Disconnect",
    exact: true,
  });
  if (await disconnect.count()) {
    await disconnect.click();
    await toggle.click();
  }
  await p
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp("Test " + role) })
    .click();
}
async function create(p, mode, qty) {
  await p.evaluate(() => (location.hash = "#/invoices"));
  await p.getByRole("link", { name: "Create invoice" }).click();
  await p.getByLabel("Share amount").fill(qty);
  if (mode === "shares") await button(p, "Keep shares").click();
  if (mode === "blocked") {
    await p.getByText(/Estimated at block/).waitFor();
    await p.getByLabel("Quantity tolerance").selectOption("manual");
    await p.getByLabel("EQMU minimum").fill("1");
  }
  if (mode === "blocked") await auditWidths(p);
  await button(p, "Review invoice").click();
  await text(p, "Review terms");
  if (mode === "blocked") await auditWidths(p);
  await button(p, "Create invoice").click();
  await p.waitForURL(/#\/invoice\//);
  await text(p, "Open");
  await button(p, "Copy invoice link").click();
  const link = await p.evaluate(() => navigator.clipboard.readText());
  assert.equal(link, p.url());
  return link;
}
async function rejectedApproval(link) {
  const p = await page();
  const before = await balances();
  // Mock only the extension boundary. Invoice state and simulation use Anvil.
  await p.addInitScript(({ payer, deploymentBlockHash }) => {
    window.prompts = 0;
    window.network = "0x1";
    window.ethereum = {
      on() {},
      removeListener() {},
      async request({ method }) {
        switch (method) {
          case "eth_accounts":
          case "eth_requestAccounts":
            return [payer];
          case "eth_chainId":
            return window.network;
          case "eth_getBlockByNumber":
            return { hash: deploymentBlockHash };
          case "eth_sendTransaction":
            window.prompts++;
            throw Object.assign(Error("Rejected"), { code: 4001 });
          default:
            throw Error(method);
        }
      },
    };
  }, config);
  await p.goto(link);
  await text(p, "Open");
  await audit(p);
  await p.locator("nav button").click();
  await button(p, "Continue with wallet").click();
  const connect = button(p, "Browser wallet");
  await connect.click();
  await text(
    p,
    "Wrong network. Browser wallet reported chain ID 1. Select local Anvil (31337).",
  );
  await p.evaluate(() => {
    window.network = "0x7a69";
  });
  await connect.click();
  await p.locator("nav button").click();
  const connected = p.getByRole("dialog", { name: "Connected wallet" });
  await connected.getByText(payer, { exact: true }).waitFor();
  assert.equal(
    await connected
      .getByRole("button", { name: /Test payer|Test recipient|Browser wallet/ })
      .count(),
    0,
  );
  await connected.getByRole("button", { name: "Close" }).click();
  await approve(p);
  await text(p, "Wallet request rejected.");
  assert.equal(await p.evaluate(() => window.prompts), 1);
  assert.equal(
    await p.evaluate(() =>
      Object.keys(localStorage).some((k) => k.startsWith("payfold:")),
    ),
    false,
  );
  assert.deepEqual(await balances(), before);
  await p.close();
  console.log("Mock wallet wrong chain and rejected approval passed");
}
async function approve(p) {
  await button(p, "Approve shares").click();
  await button(p, "Confirm approval").click();
}
async function checkConversionPreview(page) {
  const marketBlock = "0x1b7a762";
  const block = {
    number: marketBlock,
    hash: toHex(123, { size: 32 }),
    timestamp: toHex(1797840000),
  };
  const quoter = "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5";
  const manager = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";
  const encoded = (type, value) => encodeAbiParameters([{ type }], [value]);
  const quote = (out) =>
    encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [out, 1n]);
  const quotes = [quote(parseEther("0.01")), quote(500001n), quote(500001n)];
  const calls = [
    encoded("address", manager),
    encoded("uint8", 6),
    ...quotes,
    encoded("address", manager),
    quotes[0],
  ];
  await page.route(endpoints.marketRpc, async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    let result;
    if (method === "eth_chainId") result = toHex(99901);
    if (method === "eth_getBlockByNumber") result = block;
    if (method === "eth_call") {
      const [call, at] = params;
      assert.equal(at, marketBlock);
      assert.equal(call.from, undefined);
      assert(
        !call.data.toLowerCase().includes(recipient.slice(2).toLowerCase()),
      );
      if (call.data.endsWith(stringToHex("quoter", { size: 32 }).slice(2)))
        result = encoded("address", quoter);
      else if (
        call.data.endsWith(stringToHex("poolManager", { size: 32 }).slice(2))
      )
        result = encoded("address", manager);
      else result = calls.shift();
    }
    assert(result, `Unexpected market RPC call ${method}`);
    await route.fulfill({ json: { jsonrpc: "2.0", id, result } });
  });
  try {
    await page
      .locator("summary")
      .filter({ hasText: "Check swap rates" })
      .click();
    const preview = page.getByRole("region", { name: "Preview a conversion" });
    const check = button(preview, "Check conversion quote");
    await preview.getByLabel("Shares to convert").fill("0.01");
    await check.click();
    await text(preview, "0.500001 USDC");
    await text(preview, "0.495001 USDC");
    await text(preview, "Compute to USDC via HYPE");
    await auditWidths(page);
    await preview.getByLabel("Receive").selectOption("HYPE");
    await preview.getByText("0.500001 USDC", { exact: true }).waitFor({
      state: "hidden",
    });
    await check.click();
    await text(preview, "0.01 HYPE");
    await text(preview, "0.0099 HYPE");
    await text(preview, "Compute to HYPE");
    assert.equal(calls.length, 0);
    console.log(
      "Portfolio conversion preview and same-block quote requests passed",
    );
  } finally {
    await page.unroute(endpoints.marketRpc);
  }
}
async function checkRecipientPortfolio(page, after) {
  await page.getByRole("link", { name: "View recipient portfolio" }).click();
  await page.waitForURL("**/#/portfolio/" + recipient);
  const holdings = page.getByRole("region", { name: "Wallet holdings" });
  await text(holdings, formatUnits(after[1], 18) + " Compute");
  assert.equal(await page.getByLabel("Wallet address").inputValue(), recipient);
  await checkConversionPreview(page);
  const amounts = await rpc.readContract({
    address: compute,
    abi: parseAbi(["function previewRedeem(uint256) view returns (uint256[])"]),
    functionName: "previewRedeem",
    args: [after[1]],
  });
  await holdings.getByText("Underlying assets").click();
  const assets = holdings.locator(".portfolioAssets").getByRole("listitem");
  for (const [index, decimals] of [18, 8, 8, 8].entries()) {
    const values = assets.nth(index).getByRole("definition");
    assert.equal(
      await values.nth(0).innerText(),
      formatUnits(after[index + 3], decimals),
    );
    assert.equal(
      await values.nth(1).innerText(),
      formatUnits(amounts[index], decimals),
    );
  }
  await page.locator("summary").filter({ hasText: "Redeem Compute" }).click();
  const sharesToRedeem = page.getByLabel("Shares to redeem");
  await sharesToRedeem.fill(formatUnits(after[1] + 1n, 18));
  await button(page, "Check redemption estimate").click();
  await text(page, "Amount exceeds the checked Compute balance.");
  await sharesToRedeem.fill("0.01");
  await button(page, "Check redemption estimate").click();
  const table = page.getByRole("table");
  await table
    .getByRole("columnheader", { name: "Suggested minimum" })
    .waitFor();
  const part = await rpc.readContract({
    address: compute,
    abi: parseAbi(["function previewRedeem(uint256) view returns (uint256[])"]),
    functionName: "previewRedeem",
    args: [parseEther("0.01")],
  });
  for (const [index, decimals] of [18, 8, 8, 8].entries()) {
    const cells = table
      .getByRole("row")
      .nth(index + 1)
      .getByRole("cell");
    assert.ok(
      (await cells.nth(1).innerText()).endsWith(
        formatUnits(part[index], decimals),
      ),
    );
    assert.ok(
      (await cells.nth(0).innerText()).endsWith(
        formatUnits(part[index] - part[index] / 100n, decimals),
      ),
    );
  }
  await button(page, "Review redemption").click();
  const picker = page.getByRole("dialog", { name: "Sign in" });
  await picker.getByRole("button", { name: /Test recipient/ }).click();
  const review = page.getByRole("dialog", { name: "Confirm redemption" });
  await review.getByText("Minimum EQMU").waitFor();
  await auditWidths(page);
  await button(review, "Sign redemption").click();
  await text(page, "Redemption verified");
  const earlierHash = await page
    .getByRole("button", { name: "Copy redemption transaction hash" })
    .innerText();
  const redeemed = await balances();
  assert.equal(after[1] - redeemed[1], parseEther("0.01"));
  for (let index = 0; index < part.length; index++)
    assert.equal(redeemed[3 + index] - after[3 + index], part[index]);
  await button(page, "Check portfolio").click();
  await text(
    page.getByRole("region", { name: "Wallet holdings" }),
    formatUnits(redeemed[1], 18) + " Compute",
  );
  console.log(
    "Direct redemption burned the reviewed Compute and credited all four assets",
  );
  await recoverRedemptionWithMissingHash(page, earlierHash);
  await auditWidths(page);
}
async function recoverRedemptionWithMissingHash(page, earlierHash) {
  const endpoint = "http://127.0.0.1:8547/**";
  let actualHash;
  let submissions = 0;
  await page.route(endpoint, async (route) => {
    const request = route.request();
    if (
      request.method() !== "POST" ||
      request.postDataJSON()?.method !== "eth_sendTransaction"
    )
      return route.continue();
    submissions++;
    const response = await route.fetch();
    const packet = await response.json();
    actualHash = packet.result;
    await route.fulfill({ response, json: { ...packet, result: null } });
  });
  try {
    await page.getByLabel("Shares to redeem").fill("0.01");
    await button(page, "Check redemption estimate").click();
    await button(page, "Review redemption").click();
    await page
      .locator("header")
      .getByRole("button", { name: "Test recipient" })
      .waitFor();
    await button(page, "Sign redemption").click();
    await text(
      page,
      "Wallet response unknown. Check the wallet activity before taking further action.",
    );
    assert.match(actualHash, /^0x[0-9a-f]{64}$/);
    await page.reload();
    await page.locator("summary").filter({ hasText: "Redeem Compute" }).click();
    await button(page, "Check previous redemption").click();
    const hash = page.getByLabel("Transaction hash from wallet activity");
    await hash.fill(earlierHash);
    await button(page, "Verify transaction hash").click();
    await text(
      page,
      "The transaction does not match the saved redemption request.",
    );
    await hash.fill(actualHash);
    await button(page, "Verify transaction hash").click();
    await text(page, "Redemption verified");
    assert.equal(submissions, 1);
    console.log(
      "A lost wallet hash recovered after reload without resubmission",
    );
  } finally {
    await page.unroute(endpoint);
  }
}
async function pay(p, link, mode, shares) {
  await p.goto(link);
  await text(p, "Open");
  if (
    !(await p.locator("nav button").filter({ hasText: "Test payer" }).count())
  )
    await wallet(p, "payer");
  const before = await balances();
  if (mode === "underlying") {
    await keyboardDialog(p, button(p, "Approve shares"), "Approve shares");
    await approve(p);
  }
  await text(p, "Ready to submit");
  assert.equal(await button(p, "Approve shares").count(), 0);
  if (mode === "underlying")
    await keyboardDialog(p, button(p, "Pay invoice"), "Pay invoice");
  const endpoint = "http://127.0.0.1:8547/**";
  if (mode === "shares") {
    await p.route(endpoint, (route) => {
      const req = route.request();
      if (
        req.method() === "POST" &&
        [req.postDataJSON()]
          .flat()
          .some((x) => x.method === "eth_getTransactionReceipt")
      )
        return;
      return route.continue();
    });
  }
  await button(p, "Pay invoice").click();
  await button(p, "Confirm payment").click();
  if (mode === "shares") {
    await p.getByText("Transaction pending").first().waitFor();
    await p.unroute(endpoint);
    await p.reload();
    await p.waitForFunction(
      () => !Object.keys(localStorage).some((k) => k.startsWith("payfold:")),
    );
    console.log("Reload after broadcast with existing allowance passed");
  }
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
  await fresh.goto(base);
  await fresh.getByLabel("Invoice link or number").fill(link);
  await button(fresh, "Open invoice").click();
  await text(fresh, "Settlement verified");
  assert.equal(await button(fresh, "Verify settlement").count(), 0);
  await fresh.locator("summary").click();
  await auditWidths(fresh);
  if (mode === "underlying")
    await checkDeliveryTable(fresh, "Actually received");
  else await checkRecipientPortfolio(fresh, after);
  console.log(
    mode,
    "verified from new walletless session",
    link,
    "deltas",
    after.map((x, i) => String(x - before[i])),
  );
  await fresh.close();
}
async function verifyReceiptOutage(link) {
  const visitor = await page(360);
  const endpoint = "http://127.0.0.1:8547/**";
  try {
    await visitor.route(endpoint, (route) => {
      const request = route.request();
      if (
        request.method() === "POST" &&
        [request.postDataJSON()]
          .flat()
          .some(({ method }) => method === "eth_getTransactionReceipt")
      )
        return route.abort("failed");
      return route.continue();
    });
    await visitor.goto(link);
    await text(visitor, "Unverified");
    await visitor
      .getByRole("alert")
      .filter({ hasText: "Verification failed." })
      .waitFor();
    assert.equal(await visitor.getByText("Paid", { exact: true }).count(), 0);
    assert.equal(
      await visitor.getByText("Settlement verified", { exact: true }).count(),
      0,
    );
    assert.equal(
      await visitor
        .getByRole("columnheader", { name: "Actually received" })
        .count(),
      0,
    );
    await audit(visitor);

    await visitor.unroute(endpoint);
    await button(visitor, "Verify settlement").click();
    await text(visitor, "Settlement verified");
    assert.equal(await button(visitor, "Verify settlement").count(), 0);
    await checkDeliveryTable(visitor, "Actually received");
    console.log(
      "Walletless receipt withholds paid and delivered values until RPC evidence recovers",
    );
  } finally {
    await visitor.close();
  }
}

async function raceCancellation(creator, visitor) {
  // Hold the simulated payment at the network boundary while cancellation mines.
  const endpoint = "http://127.0.0.1:8547/**";
  const before = await balances();
  const isSend = (req) =>
    req.method() === "POST" &&
    req.postDataJSON().method === "eth_sendTransaction";
  let held;
  await visitor.route(endpoint, (route) => {
    if (isSend(route.request())) held = route;
    else return route.continue();
  });
  await button(visitor, "Pay invoice").click();
  const waiting = visitor.waitForRequest(isSend);
  await button(visitor, "Confirm payment").click();
  await waiting;
  await button(creator, "Cancel invoice").click();
  await button(creator, "Confirm cancellation").click();
  await text(creator, "Canceled");
  const response = visitor.waitForResponse((res) => isSend(res.request()));
  await held.continue();
  const { result: hash } = await (await response).json();
  await visitor.unroute(endpoint);
  const receipt = await rpc.getTransactionReceipt({ hash });
  assert.equal(receipt.status, "reverted");
  assert.equal(receipt.logs.length, 0);
  assert.deepEqual(await balances(), before);
  assert.equal(
    await rpc.readContract({
      address: compute,
      abi: erc20Abi,
      functionName: "allowance",
      args: [payer, config.address],
    }),
    parseEther("0.02"),
  );
  await text(visitor, "Transaction reverted. Check your remaining allowance.");
  await text(visitor, "Canceled");
  await visitor.getByText(/Current allowance of 0.02 Compute/).waitFor();
  console.log(
    "Cancellation mined before payment",
    hash,
    "reverted with no logs or balance changes; allowance remained",
  );
}
async function verifySharedRecovery() {
  const context = await browser.newContext();
  const origin = await context.newPage();
  const peer = await context.newPage();
  for (const tab of [origin, peer]) {
    tab.setDefaultTimeout(16000);
    tab.on("pageerror", (error) => errors.push(error.message));
  }
  const endpoint = "http://127.0.0.1:8547/**";
  const broadcast = Promise.withResolvers();
  const permitBroadcast = Promise.withResolvers();
  const permitReceipt = Promise.withResolvers();
  try {
    await origin.goto(base + "#/app");
    await peer.goto(base + "#/app");
    const first = peer.url();
    await wallet(origin, "recipient");
    await wallet(peer, "recipient");
    await origin.route(endpoint, async (route) => {
      const req = route.request();
      const methods =
        req.method() === "POST"
          ? [req.postDataJSON()].flat().map((item) => item.method)
          : [];
      if (methods.includes("eth_sendTransaction")) {
        broadcast.resolve();
        await permitBroadcast.promise;
      }
      if (methods.includes("eth_getTransactionReceipt"))
        await permitReceipt.promise;
      await route.continue();
    });

    await origin.evaluate(() => (location.hash = "#/invoices"));
    await origin.getByRole("link", { name: "Create invoice" }).click();
    await origin.getByLabel("Share amount").fill("0.04");
    await button(origin, "Keep shares").click();
    await button(origin, "Review invoice").click();
    const request = origin.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        req.url().startsWith("http://127.0.0.1:8547") &&
        req.postDataJSON()?.method === "eth_sendTransaction",
    );
    await button(origin, "Create invoice").click();
    await request;
    await broadcast.promise;

    await text(peer, "Checking broadcast. Do not retry.");
    await wallet(peer, "payer");
    await button(peer, "Approve shares").waitFor();
    assert.equal(await button(peer, "Approve shares").isEnabled(), true);
    await wallet(peer, "recipient");
    await text(peer, "Checking broadcast. Do not retry.");
    permitBroadcast.resolve();

    const recovered = peer.getByRole("link", {
      name: "Open recovered invoice",
    });
    await recovered.waitFor();
    assert.equal(peer.url(), first);
    const href = await recovered.getAttribute("href");
    assert(href);
    permitReceipt.resolve();
    await origin.waitForURL(new URL(href, base).href);
    await text(origin, "Open");
    assert.equal(peer.url(), first);
    console.log(
      "Shared browser tabs recovered the same invoice with account-scoped blocking",
    );
  } finally {
    permitBroadcast.resolve();
    permitReceipt.resolve();
    await context.close();
  }
}
async function checkBasketMinimums(visitor) {
  const [block] = (
    await visitor.getByText(/^Local block [0-9,]+$/).innerText()
  ).match(/[0-9,]+/);
  const amounts = await rpc.readContract({
    address: compute,
    abi: parseAbi(["function previewRedeem(uint256) view returns (uint256[])"]),
    functionName: "previewRedeem",
    args: [parseEther("1")],
    blockNumber: BigInt(block.replaceAll(",", "")),
  });
  assert.equal(amounts.length, 4);
  const minimums = amounts.map((quantity, index) =>
    formatUnits((quantity * 99n + 99n) / 100n, index === 0 ? 18 : 8),
  );
  if (config.deploymentBlock === "28273274")
    assert.equal(minimums[0], "0.115024068731566962");
  assert.deepEqual(
    await visitor.locator(".payout .quantity").allTextContents(),
    minimums,
  );
}

async function checkSite() {
  const visitor = await page(390);
  try {
    await visitor.goto(base);
    await visitor
      .getByRole("heading", { name: "Inside a Compute share" })
      .scrollIntoViewIfNeeded();
    await visitor.getByText(/^Local block [0-9,]+$/).waitFor();
    await auditWidths(visitor);
    await button(visitor, "1%").click();
    await text(visitor, "Minimum for 1 Compute");
    await checkBasketMinimums(visitor);
    await button(visitor, "Refresh estimate").click();
    await text(visitor, "Minimum for 1 Compute");
    await checkBasketMinimums(visitor);
    const folder = button(visitor, "View assets in the example invoice");
    await folder.focus();
    await visitor.keyboard.press("Enter");
    await button(visitor, "View example invoice").waitFor();
    await visitor.keyboard.press("Space");
    await folder.waitFor();
    const menu = button(visitor, "Open menu");
    await menu.focus();
    await visitor.keyboard.press("Enter");
    await visitor.keyboard.press("Tab");
    assert.equal(
      await visitor.evaluate(() => document.activeElement.textContent),
      "How it works",
    );
    await visitor.keyboard.press("Escape");
    assert(await menu.evaluate((el) => el === document.activeElement));
    for (const name of ["How it works", "FAQ"]) {
      await menu.click();
      await visitor
        .locator("nav")
        .getByRole("link", { name, exact: true })
        .click();
      await visitor
        .locator("nav a[aria-current=page]")
        .waitFor({ state: "attached" });

      if (name === "FAQ") await visitor.locator("summary").first().click();
      await auditWidths(visitor);
    }
    await visitor
      .locator("footer")
      .getByRole("link", { name: "Network" })
      .click();
    await text(visitor, config.address);
    await visitor
      .locator("footer")
      .getByRole("link", { name: "Open invoice" })
      .click();
    const input = visitor.getByLabel("Invoice link or number");
    await input.fill("https://example.org/#/invoice/1");
    await button(visitor, "Open invoice").click();
    await text(
      visitor,
      "Paste a Payfold invoice link from this site or enter its number.",
    );
    await auditWidths(visitor);
    await input.fill(config.invoiceId);
    await button(visitor, "Open invoice").click();
    await text(visitor, "Open");
    await visitor.locator("nav .brand").click();
    await visitor
      .locator("footer")
      .getByRole("link", { name: "Invoices", exact: true })
      .click();
    await visitor.getByRole("link", { name: "Create invoice" }).click();
    await visitor.getByLabel("Share amount").waitFor();
    await audit(visitor);
    console.log(
      "Homepage, live minimums, navigation, invoice lookup and creation entry passed",
    );
  } finally {
    await visitor.close();
  }
}

async function checkUsdDisplay() {
  const viewer = await page(320);
  const feed =
    "https://api.montramarkets.xyz/api/composites/" + compute.toLowerCase();
  let trusted = true;
  try {
    await viewer.route(feed, (route) => {
      const at = Date.now();
      return route.fulfill({
        json: {
          address: compute,
          recipe: [
            {
              address: legs[0],
              symbol: "wNVDAx",
              decimals: 18,
              usd: 25,
              usdAt: at,
              trusted: true,
              usdBasis: "elysium",
              blocked: null,
            },
          ],
          value: {
            usd: 50,
            at,
            inputsAt: at,
            trusted,
            stale: [],
            unpriced: [],
          },
        },
      });
    });
    await viewer.goto(base);
    const calc = viewer.getByRole("region", {
      name: "See what your payment is worth",
    });
    await text(calc, "2 Compute");
    await button(viewer, "View assets in the example invoice").click();
    await viewer
      .locator(".folderDetails")
      .getByText(/Estimated at local block/)
      .waitFor();
    const legValue = viewer.locator(".folderDetails .assetUsd");
    await legValue.waitFor();
    assert.equal(
      await legValue.evaluate((el) => getComputedStyle(el).display),
      "block",
    );
    await auditWidths(viewer);
    await button(viewer.locator(".folderDetails"), "Receive assets").click();
    const assetsChoice = button(calc, "Receive assets");
    assert(await assetsChoice.evaluate((el) => el === document.activeElement));
    await calc.getByLabel("Payment amount").fill("2.50");
    await text(calc, "0.05 Compute");
    await calc
      .getByText(/^Minimum /)
      .first()
      .waitFor();
    assert.equal(await calc.getByText(/^Minimum /).count(), 4);
    await button(calc, "Use in Invoices").click();
    await button(viewer, "Create invoice").click();
    assert.equal(await viewer.getByLabel("Share amount").inputValue(), "0.05");
    assert.equal(
      await button(viewer, "Underlying assets").getAttribute("aria-pressed"),
      "true",
    );
    await viewer.getByText("Calculate shares from USD").click();
    await viewer.getByLabel("Target value in USD").fill("2.50");
    await button(viewer, "Use share amount").click();
    assert.equal(await viewer.getByLabel("Share amount").inputValue(), "0.05");
    await text(viewer, "≈ $2.50");
    await auditWidths(viewer);
    await viewer.goto(base + "#/app");
    await text(viewer, "Estimated value now");
    const original = await viewer.locator(".exactShares").innerText();
    trusted = false;
    await viewer.reload();
    await text(viewer, "USD estimate unavailable");
    assert.equal(await viewer.locator(".exactShares").innerText(), original);
    assert.equal(await viewer.getByText("Estimated value now").count(), 0);
    console.log(
      "Fixed price fixture checked USD entry, exact shares and untrusted feed fallback",
    );
  } finally {
    await viewer.close();
  }
}

async function checkDashboard(paidLink) {
  const user = await page(390);
  try {
    await user.goto(base);
    await user.getByRole("link", { name: "Launch app" }).click();
    const nav = user.getByRole("navigation", { name: "Workspace" });
    const tab = async (name) => {
      const link = nav.getByRole("link", { name, exact: true });
      if (await link.isVisible()) return link.click();
      await button(user, "More").click();
      await user
        .getByRole("dialog")
        .getByRole("link", { name, exact: true })
        .click();
    };
    await user.getByLabel("Wallet address").waitFor();
    await auditWidths(user);
    await tab("Invoices");
    const filter = user.getByLabel("Filter this page");
    await filter.selectOption("Verified payment");
    const paidHash = new URL(paidLink).hash;
    await user.locator('.records a[href="' + paidHash + '"]').waitFor();
    await auditWidths(user);
    await tab("Activity");
    await user
      .locator('.eventRow a[href="' + paidHash + '"]')
      .filter({ hasText: "Verified payment" })
      .waitFor();
    await auditWidths(user);
    await wallet(user, "payer");
    await tab("Overview");
    await text(
      user.locator(".portfolioHoldings"),
      formatUnits(await balance(compute, payer), 18) + " Compute",
    );

    assert.equal(await user.getByLabel("Wallet address").inputValue(), payer);
    await user.getByRole("link", { name: "Settings" }).click();
    await text(user, payer);
    await user.getByLabel("Use compact rows").check();
    await auditWidths(user);
    await user.getByRole("link", { name: "Network details" }).click();
    await text(user, config.address);
    await tab("Invoices");
    await filter.waitFor();
    assert.equal(
      await user.locator(".desk").getAttribute("data-compact"),
      "true",
    );
    await button(user, "Test payer").click();
    await button(user, "Disconnect").click();
    await user.getByText(/All wallets on this local fork at block/).waitFor();
    await user.locator('.records a[href="' + paidHash + '"]').click();
    await text(user, "Settlement verified");
    console.log(
      "Dashboard, scoped balance, activity, preferences, disconnect and walletless receipt passed",
    );
  } finally {
    await user.close();
  }
}

async function checkInvitation() {
  const proposal = proposalFor(config, "contributor@team.test", "0.005");
  const { mail, review } = createInvitation(proposal);
  const server = invitationServer(review).listen(invitationPort, "127.0.0.1");
  await once(server, "listening");
  const contributor = await page(320);
  const operator = await page();
  async function enterCode(value) {
    await contributor.getByLabel("Mailbox verification code").fill(value);
    await button(contributor, "Review invitation").click();
  }
  try {
    const crossOrigin = await fetch(
      `http://127.0.0.1:${invitationPort}/invitation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://foreign.invalid",
        },
        body: JSON.stringify({
          token: mail.link.split("/").at(-1),
          otp: mail.code,
          action: "accept",
        }),
      },
    );
    assert.equal(crossOrigin.status, 403);
    await contributor.goto(mail.link);
    assert.equal(await contributor.getByText(proposal.email).count(), 0);
    await enterCode(mail.code === "00000000" ? "00000001" : "00000000");
    await text(
      contributor,
      "The code or invitation is invalid, expired, or already used.",
    );
    await enterCode(mail.code);
    await text(contributor, "Review proposed payment");
    await text(contributor, proposal.email);
    await audit(contributor);
    await button(contributor, "Accept and open editor").click();
    await contributor.waitForURL("**/#/create");
    assert.equal(
      await contributor.getByLabel("Share amount").inputValue(),
      "0.005",
    );
    assert.equal(
      await contributor.getByLabel("Assigned payer (optional)").inputValue(),
      payer,
    );
    assert.equal(await contributor.getByText(proposal.email).count(), 0);
    await wallet(contributor, "recipient");
    await button(contributor, "Keep shares").click();
    await button(contributor, "Review invoice").click();
    await text(contributor, "Review terms");
    await button(contributor, "Create invoice").click();
    await contributor.waitForURL("**/#/invoice/**");
    const link = contributor.url();
    await operator.goto(link);
    await wallet(operator, "payer");
    const before = await balances();
    await approve(operator);
    await button(operator, "Pay invoice").click();
    await button(operator, "Confirm payment").click();
    await text(operator, "Settlement verified");
    const after = await balances();
    assert.equal(before[0] - after[0], parseEther("0.005"));
    assert.equal(after[1] - before[1], parseEther("0.005"));
    await contributor.goto(mail.link);
    await enterCode(mail.code);
    await text(
      contributor,
      "The code or invitation is invalid, expired, or already used.",
    );
    await contributor.goto(link);
    await text(contributor, "Settlement verified");
    console.log(
      "Local mailbox invitation, editor prefill, replay rejection and signed-out settlement passed",
    );
  } finally {
    await contributor.close();
    await operator.close();
    server.close();
  }
}

async function checkTeamReview(blockedLink) {
  const contributor = privateKeyToAccount(generatePrivateKey());
  // Fund a disposable signer only on the checked local Anvil chain.
  await rpc.request({
    method: "anvil_setBalance",
    params: [contributor.address, toHex(parseEther("1"))],
  });
  const signer = createWalletClient({
    account: contributor,
    chain: foundry,
    transport: http("http://127.0.0.1:8547"),
  });
  const { abi } = JSON.parse(
    await readFile(
      new URL(
        "../../../contracts/out/Payfold.sol/Payfold.json",
        import.meta.url,
      ),
    ),
  );
  const head = await rpc.getBlock();
  const hash = await signer.writeContract({
    address: config.address,
    abi,
    functionName: "createInvoice",
    args: [
      {
        composite: compute,
        shares: parseEther("0.02"),
        expectedPayer: payer,
        expiresAt: head.timestamp + 3600n,
        clientRef: keccak256(toHex(contributor.address)),
        mode: 0,
        minimumOut: [],
      },
    ],
  });
  const issued = await rpc.waitForTransactionReceipt({ hash });
  assert.equal(issued.status, "success");
  const [event] = parseEventLogs({
    abi,
    logs: issued.logs,
    eventName: "InvoiceCreated",
  });
  const id = event.args.id;
  const sharesLink = blockedLink.replace(/\/\d+$/, "/" + id);
  const team = await page(320);
  const operator = await page();
  try {
    await team.goto(base);
    await team.getByRole("link", { name: "Review team invoices" }).click();
    const field = team.getByLabel("Invoice link");
    async function add(link) {
      await field.fill(link);
      await button(team, "Add invoice").click();
    }
    await add(blockedLink.replace("/31337/", "/99901/"));
    await text(
      team,
      "Paste an invoice link from this site and the current fork.",
    );
    await add(blockedLink);
    await add(sharesLink);
    await team
      .getByText(/0.03 Compute outstanding across 2 open invoices/)
      .waitFor();
    await text(team, "Below minimum");
    await team.getByText("Treasury funding", { exact: true }).click();
    await button(team, "Check funding").click();
    const funding = team.locator(".fundingValues");
    const amounts = funding.getByRole("definition");
    await amounts.first().waitFor();
    assert.match(await amounts.nth(1).innerText(), /0.02 Compute$/);
    assert.match(await amounts.nth(2).innerText(), /0.01 Compute$/);
    assert.match(await amounts.nth(3).innerText(), /0 Compute$/);
    const preparation = team.getByRole("region", {
      name: "Payroll preparation",
    });
    assert.equal(
      await preparation
        .getByRole("link", { name: "Review invoice #" + id })
        .count(),
      1,
    );
    assert.equal(
      await preparation.getByText("Below minimum", { exact: true }).count(),
      0,
    );
    await preparation
      .getByRole("checkbox", { name: "Include eligible unassigned invoices" })
      .check();
    await text(preparation, "Below minimum");
    await auditWidths(team);

    await button(team, "Refresh invoices").click();
    await funding.waitFor({ state: "detached" });
    await text(team, contributor.address);
    await auditWidths(team);
    await add(sharesLink.replace(config.address, config.address.toLowerCase()));
    await text(team, "This invoice is already in the list.");
    await team.reload();
    await team
      .getByText(/0.03 Compute outstanding across 2 open invoices/)
      .waitFor();
    await team.getByRole("link", { name: "Review invoice " + id }).click();
    assert.equal(team.url(), sharesLink);
    await operator.goto(sharesLink);
    await wallet(operator, "payer");
    const before = await Promise.all([
      balance(compute, payer),
      balance(compute, contributor.address),
    ]);
    await approve(operator);
    await button(operator, "Pay invoice").click();
    await button(operator, "Confirm payment").click();
    await text(operator, "Settlement verified");
    assert.equal(
      before[0] - (await balance(compute, payer)),
      parseEther("0.02"),
    );
    assert.equal(
      (await balance(compute, contributor.address)) - before[1],
      parseEther("0.02"),
    );
    await team.goto(base + "#/team");
    await team
      .getByText(/0.01 Compute outstanding across 1 open invoice/)
      .waitFor();
    await text(team, "Verified payment");
    await text(team, "0.02 Compute from " + payer.toLowerCase());
    const downloaded = team.waitForEvent("download");
    await button(team, "Download verified payments CSV").click();
    const download = await downloaded;
    assert.match(download.suggestedFilename(), /^payfold-payments-\d+\.csv$/);
    const csv = await readFile(await download.path(), "utf8");
    const rows = csv.trim().split("\r\n");
    assert.equal(rows.length, 2);
    assert.ok(
      rows[1].includes('"0.02","20000000000000000","Compute shares","0.02"'),
    );
    assert.ok(rows[1].includes('"' + contributor.address + '"'));
    assert.ok(rows[1].endsWith('"' + sharesLink + '"'));
    await button(team, "Clear list").click();
    await team.reload();
    await team.getByLabel("Invoice link").waitFor();
    assert.equal(
      await team.getByRole("list", { name: "Team invoices" }).count(),
      0,
    );
    console.log(
      "Treasury list checked two contributor wallets, exact totals, persisted links and verified share delivery",
    );
  } finally {
    await team.close();
    await operator.close();
  }
}

const creator = await page(375),
  visitor = await page();
try {
  await checkSite();
  await checkUsdDisplay();
  await checkInvitation();
  await creator.goto(base + "#/app");
  await text(creator, "Open");
  await auditWidths(creator);
  await checkDeliveryTable(creator, "Estimated now");
  await keyboardDialog(creator, creator.locator("nav button"), "Sign in");
  await wallet(creator, "recipient");
  const stale = await create(creator, "blocked", "0.01");
  await checkTeamReview(stale);
  const before = await balances();
  await visitor.goto(stale);
  await text(visitor, "Below invoice minimum");
  await auditWidths(visitor);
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
  await auditWidths(visitor);
  assert.equal(await button(visitor, "Pay invoice").count(), 0);
  await visitor.getByRole("link", { name: "Review new invoice" }).click();
  assert.equal(visitor.url(), successor);
  console.log("blocked floor and replacement passed");
  await pay(visitor, successor, "underlying", "0.01");
  await verifyReceiptOutage(successor);
  const unused = await create(creator, "shares", "0.02");
  await rejectedApproval(unused);
  await visitor.goto(unused);
  await approve(visitor);
  await text(visitor, "Ready to submit");
  await raceCancellation(creator, visitor);
  await visitor.reload();
  await text(visitor, "Canceled");
  assert.equal(await button(visitor, "Pay invoice").count(), 0);
  const direct = await create(creator, "shares", "0.02");
  await pay(visitor, direct, "shares", "0.02");
  await checkDashboard(direct);
  await create(creator, "shares", "0.03");
  await keyboardDialog(
    creator,
    button(creator, "Cancel invoice"),
    "Cancel invoice",
  );
  await button(creator, "Cancel invoice").click();
  await button(creator, "Confirm cancellation").click();
  await text(creator, "Canceled");
  await visitor.goto(direct.replace("/31337/", "/99901/"));
  await text(visitor, "Invoice unavailable");
  await auditWidths(visitor);
  await checkQuantityDisplay(creator, visitor);
  await verifySharedRecovery();
  assert.deepEqual(errors, []);
  console.log(
    "Creation, recovery, cancellation and identity passed. Keyboard, delivery table semantics, layout and axe checks passed at widths 320–1440 px.",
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
