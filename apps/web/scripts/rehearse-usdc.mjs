import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
  isAddressEqual,
  keccak256,
  parseEther,
  parseEventLogs,
  publicActions,
  stringToHex,
  walletActions,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { minimum } from "../src/amounts.ts";
import endpoints from "../src/network/montra-endpoints.json" with { type: "json" };

import {
  conversionCompute as compute,
  conversionDependencies as dependencies,
  conversionPath as path,
  conversionPermit2 as permit2,
  conversionPermitAbi as permitAbi,
  conversionPin as pin,
  conversionPinHash as pinHash,
  conversionQuoteAbi as quoteAbi,
  conversionQuoter as quoter,
  conversionRegistry as registry,
  conversionRegistryAbi as registryAbi,
  conversionRouter as router,
  conversionSwapAbi as swapAbi,
  conversionUsdc as usdc,
  swapArguments,
} from "../src/network/conversionRoute.ts";

const holder = "0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF";
const shares = parseEther("0.04");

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
      args: swapArguments(shares, quoted + 1n, deadline),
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
  const args = swapArguments(shares, floor, deadline);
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
