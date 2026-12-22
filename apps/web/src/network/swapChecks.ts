import {
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
  stringToHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import {
  conversionDependencies,
  conversionRegistry,
  conversionRegistryAbi,
} from "./conversionRoute";
import { client, checkCode, requireCheck } from "./local";

async function checkRegistryEntry(
  block: bigint,
  [key, [address, digest]]: [string, readonly [Address, Hex]],
) {
  const [resolved] = await Promise.all([
    client.readContract({
      address: conversionRegistry,
      abi: conversionRegistryAbi,
      functionName: "get",
      args: [stringToHex(key, { size: 32 })],
      blockNumber: block,
    }),
    checkCode(address, digest, block),
  ]);
  requireCheck(
    isAddressEqual(resolved, address),
    "Conversion registry changed.",
  );
}

export async function checkSwapDependencies(block: bigint) {
  await Promise.all([
    checkCode(
      conversionRegistry,
      "0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b",
      block,
    ),
    ...Object.entries(conversionDependencies).map(
      checkRegistryEntry.bind(null, block),
    ),
  ]);
}

export function transferDelta(
  logs: TransactionReceipt["logs"],
  holder: Address,
  token: Address,
) {
  return parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: logs.filter((log) => isAddressEqual(log.address, token)),
  }).reduce(
    (net, { args: { to, from, value } }) =>
      net +
      (isAddressEqual(to, holder) ? value : 0n) -
      (isAddressEqual(from, holder) ? value : 0n),
    0n,
  );
}
