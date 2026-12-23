import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  keccak256,
  toHex,
  parseEther,
} from "viem";
import {
  core,
  coreHash,
  usdc,
  marketFor,
  blue,
  oracleCode,
  pinHash,
} from "../src/lending/market.ts";
import { conversionDependencies } from "../src/network/conversionRoute.ts";

export async function seedLending({ local, write, send, payer, recipient }) {
  assert.equal(await local.getChainId(), 31337);
  assert.equal(
    (await local.request({ method: "anvil_metadata" })).forkedNetwork
      ?.forkBlockHash,
    pinHash,
  );
  assert.equal(keccak256(await local.getCode({ address: core })), coreHash);
  const oracle = getAddress(toHex(randomBytes(20)));
  assert.equal(await local.getCode({ address: oracle }), undefined);
  await write("anvil_setCode", oracle, oracleCode);
  await write("anvil_setBlockTimestampInterval", 1);
  const { params, id } = marketFor(oracle);
  await send(
    payer,
    encodeFunctionData({
      abi: blue,
      functionName: "createMarket",
      args: [params],
    }),
    core,
  );
  await seedTestDollars({ local, write, send, payer, recipient });
  const seed = 100000000n;
  await send(
    payer,
    encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [core, seed],
    }),
    usdc,
  );
  await send(
    payer,
    encodeFunctionData({
      abi: blue,
      functionName: "supply",
      args: [params, seed, 0n, payer, "0x"],
    }),
    core,
  );
  const [supplied] = await local.readContract({
    address: core,
    abi: blue,
    functionName: "market",
    args: [id],
  });
  assert.equal(supplied, seed);
  assert.equal(
    await local.readContract({
      address: usdc,
      abi: erc20Abi,
      functionName: "allowance",
      args: [payer, core],
    }),
    0n,
  );
  return oracle;
}

export async function seedTestDollars({
  local,
  write,
  send,
  payer,
  recipient,
}) {
  assert.equal(await local.getChainId(), 31337);
  assert.equal(
    (await local.request({ method: "anvil_metadata" })).forkedNetwork
      ?.forkBlockHash,
    pinHash,
  );
  // Move existing fork balances only inside this disposable Anvil session.
  const [inventory] = conversionDependencies.poolManager;
  const nativeBalance = await local.getBalance({ address: inventory });
  await write("anvil_impersonateAccount", inventory);
  try {
    await write(
      "anvil_setBalance",
      inventory,
      toHex(nativeBalance + parseEther("10")),
    );
    for (const [to, amount] of [
      [payer, 200000000n],
      [recipient, 25000000n],
    ]) {
      await send(
        inventory,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: "transfer",
          args: [to, amount],
        }),
        usdc,
      );
    }
  } finally {
    await write("anvil_stopImpersonatingAccount", inventory);
    await write("anvil_setBalance", inventory, toHex(nativeBalance));
  }
}
