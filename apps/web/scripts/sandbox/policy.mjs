import {
  isAddress,
  isAddressEqual,
  isHash,
  parseTransaction,
  recoverTransactionAddress,
} from "viem";

const reads = new Map([
  ["web3_clientVersion", [0, 0]],
  ["net_version", [0, 0]],
  ["eth_chainId", [0, 0]],
  ["eth_blockNumber", [0, 0]],
  ["eth_gasPrice", [0, 0]],
  ["eth_maxPriorityFeePerGas", [0, 0]],
  ["eth_feeHistory", [3, 3]],
  ["eth_getBalance", [1, 2]],
  ["eth_getTransactionCount", [1, 2]],
  ["eth_getCode", [1, 2]],
  ["eth_getStorageAt", [2, 3]],
  ["eth_getBlockByNumber", [2, 2]],
  ["eth_getBlockByHash", [2, 2]],
  ["eth_getTransactionByHash", [1, 1]],
  ["eth_getTransactionReceipt", [1, 1]],
  ["eth_getLogs", [1, 1]],
  ["eth_call", [1, 2]],
  ["eth_estimateGas", [1, 2]],
]);

export const maxGas = 3_000_000n;
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const quantity = (value) =>
  typeof value === "string" && /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(value);
const address = (value) => typeof value === "string" && isAddress(value);
const hash = (value) => typeof value === "string" && isHash(value);
const matches = (a, b) => address(a) && isAddressEqual(a, b);

function scopedLogs(filter, settlement) {
  if (!object(filter) || !matches(filter.address, settlement)) return false;
  if (filter.blockHash !== undefined)
    return (
      hash(filter.blockHash) &&
      filter.fromBlock === undefined &&
      filter.toBlock === undefined
    );
  return (
    quantity(filter.fromBlock) &&
    quantity(filter.toBlock) &&
    BigInt(filter.toBlock) >= BigInt(filter.fromBlock) &&
    BigInt(filter.toBlock) - BigInt(filter.fromBlock) < 2_048n
  );
}

function boundedRead(method, params, settlement) {
  if (method === "eth_getLogs") return scopedLogs(params[0], settlement);
  if (method === "eth_feeHistory")
    return (
      quantity(params[0]) &&
      BigInt(params[0]) <= 64n &&
      Array.isArray(params[2]) &&
      params[2].length <= 10
    );
  if (method === "eth_call" || method === "eth_estimateGas") {
    const [call] = params;
    return (
      object(call) &&
      address(call.to) &&
      (!Object.hasOwn(call, "gas") ||
        (quantity(call.gas) && BigInt(call.gas) <= maxGas)) &&
      Object.keys(call).every((key) =>
        [
          "to",
          "from",
          "data",
          "input",
          "gas",
          "gasPrice",
          "maxFeePerGas",
          "maxPriorityFeePerGas",
          "value",
          "nonce",
          "accessList",
          "type",
        ].includes(key),
      )
    );
  }
  return true;
}

export const rpcError = (id, code, message) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

export function validRequest(request) {
  return (
    object(request) &&
    request.jsonrpc === "2.0" &&
    (typeof request.id === "string" || Number.isSafeInteger(request.id)) &&
    typeof request.method === "string" &&
    (request.params === undefined || Array.isArray(request.params))
  );
}

// Accept settlement writes and Compute spending caps for this deployment only.
async function allowedWrite(
  params,
  { chainId, settlement, compute, selectors },
) {
  const [raw] = params;
  if (
    params.length !== 1 ||
    typeof raw !== "string" ||
    !/^0x(?:[a-f0-9]{2}){1,8192}$/i.test(raw)
  )
    return false;
  try {
    const tx = parseTransaction(raw);
    if (
      !["legacy", "eip2930", "eip1559"].includes(tx.type) ||
      tx.chainId !== chainId ||
      !tx.gas ||
      tx.gas > maxGas ||
      (tx.value ?? 0n) !== 0n ||
      !tx.data
    )
      return false;
    const data = tx.data.toLowerCase();
    const settlementWrite =
      matches(tx.to, settlement) && selectors.has(data.slice(0, 10));
    const approval =
      matches(tx.to, compute) &&
      data.length === 138 &&
      data.startsWith(
        "0x095ea7b3" + "0".repeat(24) + settlement.slice(2).toLowerCase(),
      );
    if (!settlementWrite && !approval) return false;
    if (approval && BigInt("0x" + data.slice(74)) >= 2n ** 128n) return false;
    await recoverTransactionAddress({ serializedTransaction: raw });
    return true;
  } catch {
    return false;
  }
}

export async function allowedRequest(method, params, scope) {
  if (method === "eth_sendRawTransaction")
    return scope.writes && (await allowedWrite(params, scope));
  const range = reads.get(method);
  return (
    !!range &&
    params.length >= range[0] &&
    params.length <= range[1] &&
    boundedRead(method, params, scope.settlement)
  );
}
