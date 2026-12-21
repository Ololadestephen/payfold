// Development only. No wallet, keys, or configurable write endpoint.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createPublicClient,
  encodeDeployData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  isAddress,
  keccak256,
  numberToHex,
  parseAbi,
  parseEther,
  toHex,
  zeroAddress,
} from "viem";
import {
  conversionPin,
  conversionPinHash,
} from "../src/network/conversionRoute.ts";

const source = "https://rpc.elysium.kinetiq.xyz";
const origin = "http://127.0.0.1:5173";
const port = 8547;
const localRpc = `http://127.0.0.1:${port}`;
const chainId = 31337;
const [mode, browserAddress, ...extra] = process.argv.slice(2);
assert(
  (mode === undefined || mode === "--conversion") &&
    extra.length === 0 &&
    (!browserAddress ||
      (isAddress(browserAddress) && browserAddress !== zeroAddress)),
  "Usage: npm run fork -- [--conversion [disposable wallet address]]",
);
const pin = mode === "--conversion" ? conversionPin : 28273272n;
const pinHash =
  mode === "--conversion"
    ? conversionPinHash
    : "0x34ef76d566e51edacbfc9b4dad7be3bae964ddde3d6f1f14c2349474da957a44";
const factory = "0x8263E6DA770ee872c48A57E934Fc633f519205ab";
const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
const holder = "0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF";
const contracts = new URL("../../../contracts/", import.meta.url);
const publicDir = new URL("../public/", import.meta.url);
const local = createPublicClient({
  transport: http(localRpc, {
    retryCount: 0,
    timeout: 120_000,
    fetchOptions: { redirect: "error" },
  }),
  cacheTime: 0,
});

async function verifyInputs() {
  // Do not seed an existing node, even an existing Anvil session.
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening");
  probe.close();
  execFileSync("bash", ["test/artifact_test.sh"], {
    cwd: contracts,
    stdio: "inherit",
  });
  const artifact = new URL(
    "out/SplitSettlementV1.sol/SplitSettlementV1.json",
    contracts,
  );
  const contract = JSON.parse(await readFile(artifact, "utf8"));
  const remote = createPublicClient({ transport: http(source) });
  assert.equal(await remote.getChainId(), 99901, "Wrong fork source chain");
  assert.equal(
    (await remote.getBlock({ blockNumber: pin })).hash,
    pinHash,
    "Wrong fork block hash",
  );
  return contract;
}

async function checkNode() {
  assert.equal(node.exitCode, null, "Local Anvil exited");
  assert.ok(!node.killed, "Fork stopped");
  assert.match(
    await local.request({ method: "web3_clientVersion" }),
    /^anvil\//i,
  );
  assert.equal(
    await local.getChainId(),
    chainId,
    "Not a local development chain",
  );
}

async function waitForFork(child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    assert.equal(child.exitCode, null, "Anvil exited before startup");
    try {
      await local.getBlockNumber();
      break;
    } catch {
      await sleep(500);
    }
  }
  await checkNode();
  const metadata = await local.request({ method: "anvil_metadata" });
  assert.equal(
    metadata.forkedNetwork?.forkBlockHash,
    pinHash,
    "Incorrect Anvil fork",
  );
  assert.equal(await local.getBlockNumber(), pin, "Expected a fresh fork");
}

// All state-changing requests use this loopback-only, redirect-free transport.
async function write(method, ...params) {
  await checkNode();
  return local.request({ method, params });
}

async function send(from, data, to) {
  const gas = await local.estimateGas({ account: from, data, to });
  const hash = await write("eth_sendTransaction", {
    from,
    data,
    to,
    gas: numberToHex((gas * 12n) / 10n),
  });
  const receipt = await local.waitForTransactionReceipt({
    hash,
    timeout: 90_000,
    pollingInterval: 250,
  });
  assert.equal(
    receipt.status,
    "success",
    `Local transaction reverted: ${hash}`,
  );
  return receipt;
}

async function fundPayer(payer, amount = parseEther("2")) {
  const before = await local.readContract({
    address: compute,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [payer],
  });
  await write("anvil_impersonateAccount", holder);
  try {
    await write("anvil_setBalance", holder, numberToHex(parseEther("10")));
    await send(
      holder,
      encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [payer, amount],
      }),
      compute,
    );
  } finally {
    await write("anvil_stopImpersonatingAccount", holder);
  }
  const balance = await local.readContract({
    address: compute,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [payer],
  });
  assert.equal(balance - before, amount, "Unexpected Compute transfer");
}

async function seedInvoice(address, abi, recipient) {
  const shares = parseEther("0.25");
  const clientRef = toHex(randomBytes(32));
  const quote = await local.readContract({
    address: compute,
    abi: parseAbi(["function previewRedeem(uint256) view returns (uint256[])"]),
    functionName: "previewRedeem",
    args: [shares],
  });
  assert.ok(
    quote.length === 4 && quote.every((q) => q > 0n),
    "Invalid Compute preview",
  );
  const terms = {
    composite: compute,
    shares,
    mode: 1,
    expectedPayer: zeroAddress,
    clientRef,
    expiresAt: (await local.getBlock()).timestamp + 7n * 86400n,
    minimumOut: quote.map((q) => q - q / 100n), // ceil(q * 0.99) in token units
  };
  await send(
    recipient,
    encodeFunctionData({ abi, functionName: "createInvoice", args: [terms] }),
    address,
  );
  const id = await local.readContract({
    address,
    abi,
    functionName: "invoiceIdFor",
    args: [recipient, clientRef],
  });
  assert.equal(id, 1n, "Expected the first invoice");
  return id.toString();
}

async function initialize({ abi, bytecode }) {
  // Fresh addresses keep links distinct across local resets. No private keys are created.
  const recipient = getAddress(toHex(randomBytes(20)));
  const payer = getAddress(toHex(randomBytes(20)));
  for (const account of [recipient, payer]) {
    await write("anvil_impersonateAccount", account);
    await write("anvil_setBalance", account, numberToHex(parseEther("100")));
  }
  await fundPayer(payer);
  if (browserAddress) {
    const browser = getAddress(browserAddress);
    await write("anvil_setBalance", browser, numberToHex(parseEther("1")));
    await fundPayer(browser, parseEther("0.08"));
  }
  const deployment = await send(
    recipient,
    encodeDeployData({
      abi,
      bytecode: bytecode.object,
      args: [factory, [compute]],
    }),
  );
  const address = deployment.contractAddress;
  assert.ok(address);
  const runtime = await local.getCode({ address });
  assert.ok(runtime && runtime !== "0x", "Settlement code unavailable");
  const invoiceId = await seedInvoice(address, abi, recipient);
  const config = {
    address: getAddress(address),
    codeHash: keccak256(runtime),
    recipient,
    payer,
    invoiceId,
    deploymentBlockHash: deployment.blockHash,
    deploymentBlock: deployment.blockNumber.toString(),
  };
  await mkdir(publicDir, { recursive: true });
  const temporary = new URL("../node_modules/.local.json.tmp", publicDir);
  await writeFile(temporary, JSON.stringify(config, null, 2) + "\n");
  await rename(temporary, new URL("local.json", publicDir));
  console.log(
    "Local fork ready. Leave this process running. Stop with Ctrl+C.",
    config,
  );
}

const contract = await verifyInputs();
const node = spawn(
  "anvil",
  [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--allow-origin",
    origin,
    "--accounts",
    "0",
    "--quiet",
    "--chain-id",
    String(chainId),
    "--hardfork",
    "cancun",
    "--fork-url",
    source,
    "--fork-block-number",
    String(pin),
    "--no-storage-caching",
    "--compute-units-per-second",
    "80",
    "--fork-retry-backoff",
    "2000",
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);
const stop = () => node.kill("SIGTERM");
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await once(node, "spawn");
  console.log(`Starting isolated Anvil fork on ${localRpc} at block ${pin}…`);
  await waitForFork(node);
  await initialize(contract);
  await once(node, "exit");
} finally {
  stop();
}
