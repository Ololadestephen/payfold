import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEther,
  parseEventLogs,
  publicActions,
  stringToHex,
  walletActions,
  zeroAddress,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { minimum } from "../src/amounts.ts";
import endpoints from "../src/network/montra-endpoints.json" with { type: "json" };

const pin = 28_803_052n;
const pinHash =
  "0xd20813ac15184481904956dd023926fcc30a67680e3e455c20f21a2153e07996";
const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
const usdc = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
const holder = "0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF";
const registry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const dependencies = {
  universalRouter: [
    "0xA13f7611115752DEB2B13813BDDE16A5073e4b45",
    "0x1a7af429c3883cbf53ec7e54fad35a99232faffe04505efb971a799a993ca6a8",
  ],
  permit2: [
    "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    "0xecc8810a534829aab9326a3f868a21ed05f1c62b57dcc82429c8a78b3a27cfdc",
  ],
  quoter: [
    "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5",
    "0x469aa0c619f9e32d2e75aaf4e6d86c2d3ddeb43349936a912b4e0bd49fef7e9f",
  ],
  poolManager: [
    "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
    "0xbb5fb2091cfd38e71f56d14a2b6b5e71a22ac2b8e5881faa422ccf92b40df7a1",
  ],
};
const [router] = dependencies.universalRouter;
const [permit2] = dependencies.permit2;
const [quoter] = dependencies.quoter;
const shares = parseEther("0.04");
const path = [zeroAddress, usdc].map((intermediateCurrency) => ({
  intermediateCurrency,
  fee: 3000,
  tickSpacing: 60,
  hooks: zeroAddress,
  hookData: "0x",
}));

const pathKey =
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }";
const quoteAbi = parseAbi([
  pathKey,
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) returns (uint256, uint256)",
]);
const swapAbi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
  "error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)",
]);
const swapParams = parseAbi([
  pathKey,
  "struct ExactInputParams { address currencyIn; PathKey[] path; uint256[] minHopPriceX36; uint128 amountIn; uint128 amountOutMinimum; }",
  "function params(ExactInputParams value)",
])[0].inputs;
const settleTakeParams = [{ type: "address" }, { type: "uint256" }];
const permitAbi = parseAbi([
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
  "function allowance(address owner,address token,address spender) view returns (uint160,uint48,uint48)",
]);
const registryAbi = parseAbi([
  "function get(bytes32 key) view returns (address)",
]);

function swapArguments(floor, deadline) {
  const swap = encodeAbiParameters(swapParams, [
    {
      currencyIn: compute,
      path,
      minHopPriceX36: [],
      amountIn: shares,
      amountOutMinimum: floor,
    },
  ]);
  const settle = encodeAbiParameters(settleTakeParams, [compute, shares]);
  const take = encodeAbiParameters(settleTakeParams, [usdc, floor]);
  // V4_SWAP wraps SWAP_EXACT_IN, SETTLE_ALL and TAKE_ALL from the pinned ABI.
  const input = encodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes[]" }],
    ["0x070c0f", [swap, settle, take]],
  );
  return ["0x10", [input], deadline];
}

function transport(url) {
  return http(url, {
    timeout: 45_000,
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  });
}

async function checkRoute(local, blockNumber) {
  await Promise.all(
    Object.entries(dependencies).map(async ([key, [address, digest]]) => {
      const [resolved, code] = await Promise.all([
        local.readContract({
          address: registry,
          abi: registryAbi,
          functionName: "get",
          args: [stringToHex(key, { size: 32 })],
          blockNumber,
        }),
        local.getCode({ address, blockNumber }),
      ]);
      assert(
        isAddressEqual(resolved, address),
        `Changed registry entry: ${key}`,
      );
      assert(code && keccak256(code) === digest, `Changed runtime: ${key}`);
    }),
  );
}

async function confirm(local, hash) {
  const receipt = await local.waitForTransactionReceipt({
    hash,
    timeout: 45_000,
    checkReplacement: false,
  });
  assert.equal(
    receipt.status,
    "success",
    `Local transaction reverted: ${hash}`,
  );
  assert.equal(
    (await local.getBlock({ blockNumber: receipt.blockNumber })).hash,
    receipt.blockHash,
  );
  return receipt;
}

async function sign(
  local,
  account,
  address,
  abi,
  functionName,
  args,
  reviewedBlock,
) {
  const data = encodeFunctionData({ abi, functionName, args });
  const request = await local.prepareTransactionRequest({
    account,
    to: address,
    data,
    value: 0n,
  });
  assert.equal(await local.getChainId(), foundry.id);
  if (reviewedBlock)
    assert.equal(
      (await local.getBlock()).hash,
      reviewedBlock,
      "Quote block changed before signing",
    );
  const signed = await account.signTransaction({
    ...request,
    chainId: foundry.id,
  });
  const hash = await local.sendRawTransaction({
    serializedTransaction: signed,
  });
  console.log(`${functionName} submitted on Anvil: ${hash}`);
  const receipt = await confirm(local, hash);
  const tx = await local.getTransaction({ hash });
  assert(isAddressEqual(tx.from, account.address));
  assert(tx.to && isAddressEqual(tx.to, address));
  assert.equal(tx.input, data);
  assert.equal(tx.value, 0n);
  return receipt;
}

async function fund(local, recipient) {
  await local.setBalance({ address: recipient, value: parseEther("1") });
  await local.setBalance({ address: holder, value: parseEther("10") });
  await local.impersonateAccount({ address: holder });
  try {
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [recipient, shares],
    });
    await confirm(
      local,
      await local.sendTransaction({ account: holder, to: compute, data }),
    );
  } finally {
    await local.stopImpersonatingAccount({ address: holder });
  }
}

function transferDelta(receipt, token, recipient) {
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, token)),
  });
  return transfers.reduce(
    (net, { args: { from, to, value } }) =>
      net +
      (isAddressEqual(to, recipient) ? value : 0n) -
      (isAddressEqual(from, recipient) ? value : 0n),
    0n,
  );
}

async function rehearse(local) {
  await checkRoute(local, pin);
  const account = privateKeyToAccount(generatePrivateKey());
  const recipient = account.address;
  await fund(local, recipient);
  const balance = (address, blockNumber) =>
    local.readContract({
      address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [recipient],
      blockNumber,
    });
  async function allowances(blockNumber) {
    const [token, [permit, expires]] = await Promise.all([
      local.readContract({
        address: compute,
        abi: erc20Abi,
        functionName: "allowance",
        args: [recipient, permit2],
        blockNumber,
      }),
      local.readContract({
        address: permit2,
        abi: permitAbi,
        functionName: "allowance",
        args: [recipient, compute, router],
        blockNumber,
      }),
    ]);
    return { token, permit, expires };
  }
  const start = await local.getBlockNumber();
  assert.equal(await balance(compute, start), shares);
  const initial = await allowances(start);
  assert.equal(initial.token, 0n);
  assert.equal(initial.permit, 0n);
  console.log(
    `Signing exact approvals for ${formatEther(shares)} Compute: ${recipient} approves Permit2 ${permit2}, then grants router ${router} a five-minute allowance.`,
  );
  const tokenApproval = await sign(
    local,
    account,
    compute,
    erc20Abi,
    "approve",
    [permit2, shares],
  );
  const expiration = Number((await local.getBlock()).timestamp + 300n);
  const permitApproval = await sign(
    local,
    account,
    permit2,
    permitAbi,
    "approve",
    [compute, router, shares, expiration],
  );

  const head = await local.getBlock();
  await checkRoute(local, head.number);
  assert.deepEqual(await allowances(head.number), {
    token: shares,
    permit: shares,
    expires: expiration,
  });
  const {
    result: [quoted],
  } = await local.simulateContract({
    address: quoter,
    abi: quoteAbi,
    functionName: "quoteExactInput",
    args: [{ exactCurrency: compute, path, exactAmount: shares }],
    blockNumber: head.number,
  });
  const floor = minimum(quoted, 100n);
  const deadline = BigInt(expiration);
  const swap = {
    address: router,
    abi: swapAbi,
    functionName: "execute",
    account: recipient,
    blockNumber: head.number,
  };
  await assert.rejects(
    local.simulateContract({
      ...swap,
      args: swapArguments(quoted + 1n, deadline),
    }),
    (error) => {
      const revert = error.walk?.(
        (cause) => cause instanceof ContractFunctionRevertedError,
      );
      return (
        revert?.data?.errorName === "V4TooLittleReceived" &&
        revert.data.args[0] === quoted + 1n &&
        revert.data.args[1] === quoted
      );
    },
  );
  const args = swapArguments(floor, deadline);
  await local.simulateContract({ ...swap, args });
  const [beforeShares, beforeUsdc] = await Promise.all([
    balance(compute, head.number),
    balance(usdc, head.number),
  ]);
  console.log(
    `Review at local block ${head.number}: ${formatEther(shares)} Compute, estimated ${formatUnits(quoted, 6)} USDC, minimum ${formatUnits(floor, 6)} USDC, recipient ${recipient}, deadline ${deadline}.`,
  );
  const receipt = await sign(
    local,
    account,
    router,
    swapAbi,
    "execute",
    args,
    head.hash,
  );
  const after = receipt.blockNumber;
  const [afterShares, afterUsdc, left] = await Promise.all([
    balance(compute, after),
    balance(usdc, after),
    allowances(after),
  ]);
  assert.equal(beforeShares - afterShares, shares);
  assert.equal(afterUsdc - beforeUsdc, quoted);
  assert.equal(transferDelta(receipt, compute, recipient), -shares);
  assert.equal(transferDelta(receipt, usdc, recipient), afterUsdc - beforeUsdc);
  assert.equal(left.token, 0n);
  assert.equal(left.permit, 0n);
  const gas = [tokenApproval, permitApproval, receipt].reduce(
    (sum, tx) => sum + tx.gasUsed * tx.effectiveGasPrice,
    0n,
  );
  console.log(
    `Verified local credit: ${formatUnits(afterUsdc - beforeUsdc, 6)} USDC at block ${after}, both allowances consumed, total signing fees ${formatEther(gas)} HYPE.`,
  );
}

const remote = createPublicClient({
  transport: transport(endpoints.marketRpc),
});
assert.equal(await remote.getChainId(), 99901);
assert.equal((await remote.getBlock({ blockNumber: pin })).hash, pinHash);
const child = spawn(
  "anvil",
  [
    "--host",
    "127.0.0.1",
    "--port",
    "0",
    "--accounts",
    "0",
    "--chain-id",
    String(foundry.id),
    "--hardfork",
    "cancun",
    "--fork-url",
    endpoints.marketRpc,
    "--fork-block-number",
    String(pin),
    "--no-storage-caching",
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
);
const stop = () => child.kill("SIGTERM");
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
const timer = setTimeout(stop, 90_000).unref();
try {
  await once(child, "spawn");
  const lines = createInterface({ input: child.stdout });
  let port;
  for await (const line of lines) {
    port = /^Listening on 127\.0\.0\.1:(\d+)$/.exec(line)?.[1];
    if (port) break;
  }
  assert(port && child.exitCode === null, "Isolated Anvil failed to start");
  clearTimeout(timer);
  const local = createTestClient({
    mode: "anvil",
    chain: foundry,
    transport: transport(`http://127.0.0.1:${port}`),
    cacheTime: 0,
  })
    .extend(publicActions)
    .extend(walletActions);
  assert.equal(await local.getChainId(), foundry.id);
  const metadata = await local.request({ method: "anvil_metadata" });
  assert.equal(metadata.forkedNetwork?.forkBlockHash, pinHash);
  assert.equal(await local.getBlockNumber(), pin);
  assert.equal((await local.getBlock({ blockNumber: pin })).hash, pinHash);
  await rehearse(local);
} finally {
  clearTimeout(timer);
  stop();
}
