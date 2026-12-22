import { expect, it } from "vitest";
import { encodeFunctionData, erc20Abi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { allowedRequest, validRequest } from "../scripts/sandbox/policy.mjs";
import development from "../src/network/development.json" with { type: "json" };

import {
  conversionCompute,
  purchaseCall,
} from "../src/network/conversionRoute.ts";
const { sandbox } = development;

const settlement = "0x0000000000000000000000000000000000000001";
const compute = "0x0000000000000000000000000000000000000002";
const scope = {
  chainId: sandbox.chainId,
  settlement,
  compute,
  selectors: new Set(["0x12345678"]),
  writes: true,
};
const signer = privateKeyToAccount(generatePrivateKey());
const cap = (spender, value) =>
  encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [spender, value],
  });

async function permitted(overrides = {}, policy = scope) {
  const raw = await signer.signTransaction({
    chainId: scope.chainId,
    nonce: 0,
    to: compute,
    gas: 100_000n,
    gasPrice: 1n,
    data: cap(settlement, 50n),
    ...overrides,
  });
  return allowedRequest("eth_sendRawTransaction", [raw], policy);
}

it("allows only signed, chain-bound writes to the scoped invoice and approval calls", async () => {
  expect(await permitted()).toBe(true);
  expect(await permitted({ to: settlement, data: "0x12345678" })).toBe(true);
  expect(await permitted({ chainId: 99901 })).toBe(false);
  expect(await permitted({ to: settlement })).toBe(false);
  expect(await permitted({ data: cap(signer.address, 50n) })).toBe(false);
  expect(await permitted({ data: cap(settlement, 2n ** 256n - 1n) })).toBe(
    false,
  );
  expect(await permitted({ value: 1n })).toBe(false);
  expect(await permitted({ gas: 4_000_000n })).toBe(false);
  expect(await permitted({}, { ...scope, writes: false })).toBe(false);
  expect(await allowedRequest("eth_sendRawTransaction", ["0x01"], scope)).toBe(
    false,
  );
});

it("bounds logging, gas, batch envelopes and RPC methods without privileged paths", async () => {
  for (const method of [
    "eth_sendTransaction",
    "eth_sign",
    "anvil_reset",
    "anvil_impersonateAccount",
    "debug_traceCall",
  ]) {
    expect(await allowedRequest(method, [], scope)).toBe(false);
  }
  expect(
    await allowedRequest("eth_call", [{ to: compute }, "latest", {}], scope),
  ).toBe(false);
  expect(
    await allowedRequest("eth_call", [{ to: compute, gas: "0x400000" }], scope),
  ).toBe(false);
  expect(
    await allowedRequest("eth_call", [{ to: compute }, "latest"], scope),
  ).toBe(true);
  const block = { fromBlock: "0x100", toBlock: "0x110" };
  expect(
    await allowedRequest(
      "eth_getLogs",
      [{ address: settlement, ...block }],
      scope,
    ),
  ).toBe(true);
  expect(
    await allowedRequest(
      "eth_getLogs",
      [{ address: compute, ...block }],
      scope,
    ),
  ).toBe(false);
  expect(
    await allowedRequest(
      "eth_getLogs",
      [{ address: settlement, ...block, toBlock: "0x9999" }],
      scope,
    ),
  ).toBe(false);
  expect(validRequest({ jsonrpc: "2.0", method: "eth_chainId" })).toBe(false);
  expect(validRequest({ jsonrpc: "2.0", method: "eth_chainId", id: 0 })).toBe(
    true,
  );
});

it("restricts native spending to an exact Compute buy for the signer", async () => {
  const policy = { ...scope, compute: conversionCompute };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const terms = { value: 10n ** 18n, floor: 100n, deadline: now + 120n };
  const call = purchaseCall(terms);
  expect(await permitted(call, policy)).toBe(true);
  expect(await permitted(call)).toBe(false);
  for (const changes of [
    { value: 0n },
    { value: terms.value + 1n },
    { to: settlement },
    { chainId: 99901 },
    { data: "0x12345678" },
    { data: call.data + "00" },
    {
      data: call.data.replace(
        conversionCompute.slice(2).toLowerCase(),
        compute.slice(2),
      ),
    },
    { data: call.data.replace("070c0f", "070c0e") },
    purchaseCall({ ...terms, deadline: now - 1n }),
    purchaseCall({ ...terms, deadline: now + 600n }),
  ])
    expect(await permitted({ ...call, ...changes }, policy)).toBe(false);
  expect(() => purchaseCall({ ...terms, floor: 0n })).toThrow();
});
