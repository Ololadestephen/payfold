import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  http,
  isAddressEqual,
  parseEther,
  parseAbi,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import development from "../src/network/development.json" with { type: "json" };

const { sandbox } = development;

const require = createRequire(import.meta.url);
const recipient = privateKeyToAccount(generatePrivateKey());
const payer = privateKeyToAccount(generatePrivateKey());
const site = `http://127.0.0.1:${sandbox.webPort}/`;
const gateway = sandbox.gatewayOrigin;
const transport = http(gateway + "/rpc", {
  retryCount: 0,
  fetchOptions: { redirect: "error" },
});
const rpc = createPublicClient({ transport, cacheTime: 0 });
const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
const children = [];

function start(script, args, ready) {
  const process = spawn("node", [script, ...args], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const done = once(process, "exit");
  children.push({ process, done });
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timeout = setTimeout(
      () => reject(Error("Sandbox startup timed out.")),
      150_000,
    );
    process.stdout.on("data", (chunk) => {
      globalThis.process.stdout.write(chunk);
      buffer = (buffer + chunk).slice(-4096);
      if (buffer.includes(ready)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    process.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    done.then(([code]) => {
      clearTimeout(timeout);
      reject(Error(`Sandbox process exited with code ${code}.`));
    }, reject);
  });
}

async function checkBoundary() {
  const response = await fetch(gateway + "/rpc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      [
        "eth_chainId",
        "eth_sendTransaction",
        "anvil_impersonateAccount",
        "anvil_reset",
      ].map((method, id) => ({
        jsonrpc: "2.0",
        id,
        method,
      })),
    ),
  });
  const replies = await response.json();
  assert.equal(Number(replies[0].result), sandbox.chainId);
  assert.deepEqual(
    replies.slice(1).map((reply) => reply.error.code),
    [-32601, -32601, -32601],
  );
  const foreign = await fetch(gateway + "/rpc", {
    headers: { Origin: "https://example.org" },
  });
  assert.equal(foreign.status, 403);
  const rawNode = await fetch(`http://127.0.0.1:${sandbox.nodePort}`, {
    method: "OPTIONS",
    headers: {
      Origin: new URL(site).origin,
      "Access-Control-Request-Method": "POST",
    },
  });
  assert.equal(rawNode.headers.get("access-control-allow-origin"), null);
  const manifest = await (await fetch(gateway + "/sandbox.json")).json();
  assert.equal(manifest.recipient, undefined);
  assert.equal(manifest.payer, undefined);
  const localResponse = await fetch(site + "local.json");
  assert(
    !localResponse.headers.get("content-type")?.includes("application/json"),
  );
  return manifest;
}

async function walletPage(browser, account) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(30_000);
  page.on("response", (response) => {
    if (response.url() === gateway + "/rpc" && !response.ok())
      console.error("Sandbox gateway HTTP status", response.status());
  });
  const signer = createWalletClient({ account, transport });
  const sent = [];
  let wrongChain = false;
  await page.exposeFunction("sandboxWallet", async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts")
      return [account.address];
    if (method === "eth_chainId" && wrongChain) return "0x7a69";
    if (method === "eth_chainId" || method === "eth_getBlockByNumber")
      return rpc.request({ method, params });
    assert.equal(method, "eth_sendTransaction");
    const [tx] = params;
    assert(isAddressEqual(tx.from, account.address));
    const hash = await signer.sendTransaction({
      to: tx.to,
      data: tx.data,
      gas: BigInt(tx.gas),
      value: BigInt(tx.value ?? 0),
    });
    sent.push(hash);
    return hash;
  });
  await page.addInitScript(() => {
    window.ethereum = {
      on() {},
      removeListener() {},
      request: window.sandboxWallet,
    };
  });
  return {
    page,
    sent,
    setWrongChain: (wrong) => {
      wrongChain = wrong;
    },
  };
}

const button = (page, name) => page.getByRole("button", { name, exact: true });

async function connect(page) {
  await button(page, "Sign in").first().click();
  await button(page, "Continue with wallet").click();
  const picker = page.getByRole("dialog", { name: "Choose a wallet" });
  assert.equal(
    await picker
      .getByRole("button", { name: /Test payer|Test recipient/ })
      .count(),
    0,
  );
  await button(picker, "Browser wallet").click();
  await picker.waitFor({ state: "hidden" });
}

const balance = (address, token = compute) =>
  rpc.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [address],
  });

async function checkPurchase(browser) {
  const { page, sent } = await walletPage(browser, payer);
  page.setDefaultTimeout(60000);
  const address = payer.address;
  const before = await rpc.getBalance({ address });
  assert.equal(await balance(address), 0n);
  await page.goto(site + "#/team");
  await button(page, "Buy now").click();
  await button(page, "Browser wallet").click();
  const modal = page.getByRole("dialog", { name: "Buy Compute" });
  try {
    const budget = modal.getByLabel("Budget in USD");
    await budget.fill("210");
    await modal.getByText(/Insufficient test HYPE/).waitFor();
    assert(await button(modal, "Buy Compute").isDisabled());
    await budget.fill("100");
    await modal.getByText("Minimum", { exact: true }).waitFor();
    const exact = parseEther(
      (await modal.locator("dd").nth(0).innerText()).split(" ")[0],
    );
    const estimate = parseEther(
      (await modal.locator("dd").nth(1).innerText()).split(" ")[0],
    );
    const floor = parseEther(
      (await modal.locator("dd").nth(2).innerText()).split(" ")[0],
    );
    assert.equal(floor, estimate - estimate / 100n);
    assert.equal(sent.length, 0);
    assert(
      await modal.evaluate(
        (el) =>
          el.contains(document.activeElement) &&
          el.scrollWidth <= el.clientWidth,
      ),
    );
    await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () =>
      (
        await window.axe.run("dialog", {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
        })
      ).violations.map((v) => v.id),
    );
    assert.deepEqual(violations, []);
    await button(modal, "Buy Compute").click();
    await modal.getByText("Purchase verified").waitFor();
    assert.equal(sent.length, 1);
    const receipt = await rpc.getTransactionReceipt({ hash: sent[0] });
    const received = await balance(address);
    assert.equal(received, estimate);
    assert.equal(
      before - (await rpc.getBalance({ address })),
      exact + receipt.gasUsed * receipt.effectiveGasPrice,
    );
    assert.equal(await button(modal, "Buy Compute").count(), 0);
    console.log("Verified one signed Compute buy", {
      exact,
      received,
      floor,
      block: receipt.blockNumber,
    });
  } catch (e) {
    console.error(await page.getByRole("main").innerText());
    throw e;
  } finally {
    await page.close();
  }
}

async function checkSettlement(browser, config, underlying) {
  const shares = parseEther("0.025");
  const abi = parseAbi([
    "function previewRedeem(uint256 shares) view returns (uint256[])",
    "function assets() view returns (address[])",
  ]);
  const tokens = underlying
    ? await rpc.readContract({
        address: compute,
        abi,
        functionName: "assets",
      })
    : [compute];
  const expected = underlying
    ? await rpc.readContract({
        address: compute,
        abi,
        functionName: "previewRedeem",
        args: [shares],
      })
    : [shares];
  assert.equal(tokens.length, underlying ? 4 : 1);
  assert.equal(tokens.length, expected.length);
  assert(expected.every((amount) => amount > 0n));
  const balances = () =>
    Promise.all([
      balance(payer.address),
      balance(config.address),
      ...tokens.map((token) => balance(recipient.address, token)),
    ]);
  const creator = await walletPage(browser, recipient);
  await creator.page.goto(site + "#/create");
  if (!underlying) {
    creator.setWrongChain(true);
    await button(creator.page, "Sign in").first().click();
    await button(creator.page, "Continue with wallet").click();
    const picker = creator.page.getByRole("dialog", {
      name: "Choose a wallet",
    });
    await button(picker, "Browser wallet").click();
    await picker
      .getByText(
        "Wrong network. Browser wallet reported chain ID 31337. Select Payfold sandbox (420031337).",
      )
      .waitFor();
    assert.equal(creator.sent.length, 0);
    creator.setWrongChain(false);
    await button(picker, "Browser wallet").click();
    await picker.waitFor({ state: "hidden" });
  } else {
    await connect(creator.page);
  }
  await creator.page.getByRole("heading", { name: "Create invoice" }).waitFor();
  await creator.page.getByLabel("Share amount").fill("0.025");
  await button(
    creator.page,
    underlying ? "Underlying assets" : "Keep shares",
  ).click();
  await button(creator.page, "Review invoice").click();
  await button(creator.page, "Create invoice").click();
  await creator.page.waitForURL(`**/#/invoice/${sandbox.chainId}/**`);
  const link = creator.page.url();

  const operator = await walletPage(browser, payer);
  await operator.page.goto(link);
  await connect(operator.page);
  const before = await balances();
  try {
    await button(operator.page, "Approve shares").click();
  } catch (error) {
    console.error(await operator.page.getByRole("main").innerText());
    throw error;
  }
  await button(operator.page, "Confirm approval").click();
  await button(operator.page, "Pay invoice").click();
  await button(operator.page, "Confirm payment").click();
  await operator.page
    .getByText("Settlement verified", { exact: true })
    .waitFor();
  const after = await balances();
  assert.equal(before[0] - after[0], shares);
  assert.equal(after[1], before[1]);
  assert.deepEqual(
    after.slice(2).map((amount, index) => amount - before[index + 2]),
    expected,
  );
  assert.equal(
    await rpc.readContract({
      address: compute,
      abi: erc20Abi,
      functionName: "allowance",
      args: [payer.address, config.address],
    }),
    0n,
  );
  assert.equal(creator.sent.length, 1);
  assert.equal(operator.sent.length, 2);

  const visitor = await browser.newPage({
    viewport: { width: 320, height: 844 },
  });
  await visitor.goto(link);
  await visitor.getByText("Settlement verified", { exact: true }).waitFor();
  assert.equal(await button(visitor, "Verify settlement").count(), 0);
  assert(
    await visitor.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await visitor.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await visitor.evaluate(async () =>
    (
      await window.axe.run({
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      })
    ).violations.map(({ id }) => id),
  );
  assert.deepEqual(violations, []);
  await visitor.goto(link.replace(`/${sandbox.chainId}/`, "/31337/"));
  await visitor
    .getByText(
      "Invalid invoice link. Check the network, deployment and invoice ID.",
    )
    .waitFor();
  console.log(
    `Verified signed ${underlying ? "underlying" : "share"} payment and signed-out receipt.`,
    operator.sent[1],
  );
  await Promise.all([
    creator.page.close(),
    operator.page.close(),
    visitor.close(),
  ]);
}

let browser;
try {
  await start(
    "scripts/fork.mjs",
    // Only the second address gets seeded Compute. The payroll payer buys its own.
    ["--sandbox", payer.address, recipient.address],
    "Sandbox ready on",
  );
  await start(
    "node_modules/vite/bin/vite.js",
    ["preview", "--mode", "sandbox"],
    site,
  );
  const config = await checkBoundary();
  browser = await chromium.launch({ channel: "chrome" });
  await checkPurchase(browser);
  await checkSettlement(browser, config, false);
  await checkSettlement(browser, config, true);
} finally {
  await browser?.close();
  for (const child of children) child.process.kill("SIGTERM");
  await Promise.allSettled(children.map(({ done }) => done));
}
