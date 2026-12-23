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
  toFunctionSelector,
  toHex,
  zeroAddress,
} from "viem";
import {
  conversionDependencies,
  conversionRegistry,
  conversionRegistryAbi,
  conversionQuoter,
  conversionQuoteAbi,
  conversionUsdc,
  purchasePath,
  referencePath,
  purchaseCall,
  conversionPin,
  conversionPinHash,
} from "../src/network/conversionRoute.ts";
import development from "../src/network/development.json" with { type: "json" };
import { createSandboxGateway } from "./sandbox/gateway.mjs";

import {
  pin as lendingPin,
  pinHash as lendingHash,
} from "../src/lending/market.ts";
import { seedLending, seedTestDollars } from "./seed-lending.mjs";

const { sandbox } = development;
const source = "https://rpc.elysium.kinetiq.xyz";
const [mode, ...addresses] = process.argv.slice(2);
const shared = mode === "--sandbox";
const lending = mode === "--lending";
const fixed = mode === "--fixed";
const buy = mode === "--buy";
const origin = `http://127.0.0.1:${shared ? sandbox.webPort : 5173}`;
const port = shared ? sandbox.nodePort : 8547;
const gatewayPort = Number(new URL(sandbox.gatewayOrigin).port);
const localRpc = `http://127.0.0.1:${port}`;
const chainId = shared ? sandbox.chainId : 31337;
assert(
  (mode === undefined ||
    ((lending || fixed) && !addresses.length) ||
    (mode === "--conversion" && addresses.length <= 1) ||
    (buy && addresses.length === 1) ||
    (shared && addresses.length >= 1 && addresses.length <= 2)) &&
    addresses.every(
      (value) => isAddress(value) && getAddress(value) !== zeroAddress,
    ) &&
    new Set(addresses.map((value) => value.toLowerCase())).size ===
      addresses.length,
  "Usage: npm run fork -- [--fixed | --lending | --buy <wallet> | --conversion [wallet] | --sandbox [recipient wallet] <payer wallet>]",
);
const sandboxPayer = shared ? getAddress(addresses.at(-1)) : undefined;
const pin =
  lending || fixed
    ? lendingPin
    : mode === "--conversion"
      ? conversionPin
      : 28273272n;
const pinHash =
  lending || fixed
    ? lendingHash
    : mode === "--conversion"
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

async function checkPort(target) {
  const probe = createServer().listen(target, "127.0.0.1");
  await once(probe, "listening");
  await new Promise((resolve) => probe.close(resolve));
}

async function verifyInputs() {
  // Do not seed an existing node, even an existing Anvil session.
  await checkPort(port);
  if (shared) await checkPort(gatewayPort);
  execFileSync("bash", ["test/artifact_test.sh"], {
    cwd: contracts,
    stdio: "inherit",
  });
  const artifact = new URL("out/Payfold.sol/Payfold.json", contracts);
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

async function seedInvoice(address, abi, recipient, expectedPayer) {
  const shares = parseEther(expectedPayer === zeroAddress ? "0.25" : "0.04");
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
    expectedPayer,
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
  for (const account of shared ? [recipient] : [recipient, payer]) {
    await write("anvil_impersonateAccount", account);
    await write("anvil_setBalance", account, numberToHex(parseEther("100")));
  }
  if (fixed) {
    await fundPayer(recipient, parseEther("1"));
    await fundPayer(payer, parseEther("1"));
    await seedTestDollars({ local, write, send, payer, recipient });
  } else if (lending) await fundPayer(recipient);
  else if (!shared) await fundPayer(payer);
  for (const address of addresses) {
    const browser = getAddress(address);
    await write(
      "anvil_setBalance",
      browser,
      numberToHex(parseEther(shared || buy ? "3" : "1")),
    );
    if (!buy && (!shared || browser === sandboxPayer))
      await fundPayer(browser, parseEther(shared ? "0.5" : "0.08"));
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
  const invoiceId = await seedInvoice(
    address,
    abi,
    recipient,
    sandboxPayer ?? zeroAddress,
  );
  const deploymentConfig = {
    address: getAddress(address),
    codeHash: keccak256(runtime),
    invoiceId,
    deploymentBlockHash: deployment.blockHash,
    deploymentBlock: deployment.blockNumber.toString(),
  };
  if (shared) {
    await write("anvil_stopImpersonatingAccount", recipient);
    return deploymentConfig;
  }
  if (buy) await preparePools(getAddress(addresses[0]));
  const lendingOracle = lending
    ? await seedLending({
        local,
        write,
        send,
        payer,
        recipient,
        oracle: deploymentConfig.address,
      })
    : undefined;
  const config = {
    ...deploymentConfig,
    recipient,
    payer,
    lendingOracle,
    fixedTerm: fixed || undefined,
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

// Populate Anvil's cold storage cache before the browser's short RPC timeout.
// Both calls are read-only, even when simulating a native payment.
async function preparePools(buyer) {
  const value = parseEther("1.6");
  await Promise.all([
    ...Object.keys(conversionDependencies).map((key) =>
      local.readContract({
        address: conversionRegistry,
        abi: conversionRegistryAbi,
        functionName: "get",
        args: [toHex(key, { size: 32 })],
      }),
    ),
    local.readContract({
      address: conversionUsdc,
      abi: erc20Abi,
      functionName: "decimals",
    }),
    ...[referencePath, purchasePath].map((path) =>
      local.simulateContract({
        address: conversionQuoter,
        abi: conversionQuoteAbi,
        functionName: "quoteExactInput",
        args: [{ exactCurrency: zeroAddress, path, exactAmount: value }],
      }),
    ),
    local.call({
      account: buyer,
      ...purchaseCall({
        value,
        floor: 1n,
        deadline: BigInt(Math.floor(Date.now() / 1000)) + 300n,
      }),
    }),
  ]);
}

function startGateway(config) {
  const entrypoints = new Set([
    "createInvoice",
    "pay",
    "replaceInvoice",
    "cancelInvoice",
  ]);
  const gateway = createSandboxGateway({
    upstream: localRpc,
    origin,
    walletOrigin: process.env.PAYFOLD_SANDBOX_WALLET_ORIGIN,
    port: gatewayPort,
    manifest: {
      ...config,
      computePurchases: process.env.PAYFOLD_SANDBOX_READ_ONLY !== "1",
    },
    scope: {
      chainId,
      settlement: config.address,
      compute,
      selectors: new Set(
        contract.abi
          .filter(
            (item) => item.type === "function" && entrypoints.has(item.name),
          )
          .map(toFunctionSelector),
      ),
      writes: process.env.PAYFOLD_SANDBOX_READ_ONLY !== "1",
    },
  });
  return gateway.listen(gatewayPort, "127.0.0.1");
}

const contract = await verifyInputs();
const node = spawn(
  "anvil",
  [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    ...(shared ? ["--no-cors"] : ["--allow-origin", origin]),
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
    ...(lending || fixed ? [] : ["--no-storage-caching"]),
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
const exited = once(node, "exit");
let gateway;
try {
  await once(node, "spawn");
  console.log(`Starting isolated Anvil fork on ${localRpc} at block ${pin}…`);
  await waitForFork(node);
  const config = await initialize(contract);
  if (config) {
    console.log("Preparing the sandbox pools…");
    await preparePools(sandboxPayer);
    gateway = startGateway(config);
    await once(gateway, "listening");
    console.log(
      `Sandbox ready on ${origin}. Wallet RPC ${sandbox.gatewayOrigin}/rpc, chain ${chainId}.`,
      config,
    );
  }
  await exited;
} finally {
  gateway?.closeAllConnections();
  gateway?.close();
  stop();
}
