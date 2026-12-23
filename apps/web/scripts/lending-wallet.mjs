// Local-only funding. Never request a signature from or impersonate the recipient.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createTestClient,
  publicActions,
  http,
  erc20Abi,
  getAddress,
  isAddress,
  keccak256,
  parseEther,
  zeroAddress,
  encodeFunctionData,
  toHex,
} from "viem";
import { foundry } from "viem/chains";
import {
  compute,
  usdc,
  blue,
  core,
  coreHash,
  marketFor,
  oracleCode,
  pinHash,
} from "../src/lending/market.ts";
import { settlementHash } from "../src/network/settlement.ts";
import { conversionDependencies } from "../src/network/conversionRoute.ts";

const [inventory] = conversionDependencies.poolManager;
export const node = createTestClient({
  mode: "anvil",
  chain: foundry,
  cacheTime: 0,
  transport: http("http://127.0.0.1:8547", {
    retryCount: 0,
    timeout: 60000,
    fetchOptions: { redirect: "error" },
  }),
}).extend(publicActions);

export async function lendingSession() {
  const config = JSON.parse(
    await readFile(new URL("../public/local.json", import.meta.url)),
  );
  assert(
    isAddress(config.lendingOracle) || config.fixedTerm === true,
    "Start the --fixed or --lending fork first.",
  );
  const meta = await node.getMetadata();
  assert.equal(await node.getChainId(), 31337);
  assert.match(meta.clientVersion, /^anvil\//i);
  assert.equal(meta.forkedNetwork?.forkBlockHash, pinHash);
  assert.equal(
    (await node.getBlock({ blockNumber: BigInt(config.deploymentBlock) })).hash,
    config.deploymentBlockHash,
  );
  assert.equal(
    keccak256(await node.getCode({ address: config.address })),
    settlementHash,
  );
  if (config.fixedTerm === true && !config.lendingOracle)
    return { config, instance: meta.instanceId };
  if (config.lendingOracle !== config.address)
    assert.equal(
      await node.getCode({ address: config.lendingOracle }),
      oracleCode,
    );
  assert.equal(keccak256(await node.getCode({ address: core })), coreHash);
  const { id } = marketFor(config.lendingOracle);
  const totals = await node.readContract({
    address: core,
    abi: blue,
    functionName: "market",
    args: [id],
  });
  assert(totals[4] > 0n, "Missing local market.");
  return { config, id, instance: meta.instanceId };
}

export async function balances(owner) {
  const read = (address) =>
    node.readContract({
      address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
    });
  const [shares, cash, gas] = await Promise.all([
    read(compute),
    read(usdc),
    node.getBalance({ address: owner }),
  ]);
  return { shares, cash, gas };
}

export async function fundWallet(address) {
  assert(isAddress(address), "Supply one public wallet address.");
  const owner = getAddress(address);
  const { config, instance } = await lendingSession();
  for (const excluded of [
    zeroAddress,
    inventory,
    core,
    usdc,
    compute,
    config.address,
    ...(config.lendingOracle ? [config.lendingOracle] : []),
    config.payer,
    config.recipient,
  ])
    assert.notEqual(
      owner,
      getAddress(excluded),
      "Choose an external test wallet.",
    );
  assert.equal(
    await node.getCode({ address: owner }),
    undefined,
    "Expected a test wallet.",
  );
  const before = await balances(owner);
  const amounts = [
    [compute, parseEther("1") - before.shares],
    [usdc, 25000000n - before.cash],
  ];
  const native = await node.getBalance({ address: inventory });
  assert.equal((await node.getMetadata()).instanceId, instance);
  if (amounts.some(([, n]) => n > 0n)) {
    await node.impersonateAccount({ address: inventory });
    try {
      await node.setBalance({
        address: inventory,
        value: native + parseEther("1"),
      });
      for (const [to, n] of amounts) {
        if (n <= 0n) continue;
        const data = encodeFunctionData({
          abi: erc20Abi,
          functionName: "transfer",
          args: [owner, n],
        });
        const gas = await node.estimateGas({ account: inventory, to, data });
        const hash = await node.request({
          method: "eth_sendTransaction",
          params: [
            { from: inventory, to, data, gas: toHex((gas * 12n) / 10n) },
          ],
        });
        const receipt = await node.waitForTransactionReceipt({
          hash,
          pollingInterval: 250,
          timeout: 45000,
        });
        assert.equal(receipt.status, "success");
      }
    } finally {
      await node.stopImpersonatingAccount({ address: inventory });
      await node.setBalance({ address: inventory, value: native });
    }
  }
  if (before.gas < parseEther("3"))
    await node.setBalance({ address: owner, value: parseEther("3") });
  const after = await balances(owner);
  assert.equal(
    after.shares,
    before.shares > parseEther("1") ? before.shares : parseEther("1"),
  );
  assert.equal(after.cash, before.cash > 25000000n ? before.cash : 25000000n);
  assert.equal(
    after.gas,
    before.gas > parseEther("3") ? before.gas : parseEther("3"),
  );
  return { before, after };
}
if (import.meta.main) {
  assert.equal(
    process.argv.length,
    3,
    "Usage: node scripts/lending-wallet.mjs <public test address>",
  );
  console.log(await fundWallet(process.argv[2]));
}
