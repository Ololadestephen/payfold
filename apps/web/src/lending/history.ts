import { eventBlocks } from "./eventBlocks";
import { MAINNET } from "../network/release";
import { fixedEntry } from "./fixedHistory";
import { checkLocalChain, checkLocalDeployment } from "../network/local";
import type { MinedHeader } from "../network/confirmation";
import {
  decodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { display } from "../amounts";
import { client, requireCheck, SANDBOX, type Config } from "../network/local";
import { blue, compute, core, marketFor, usdc } from "./market";
import { verifyFork } from "./read";

type Call = { from: Address; to: Address | null; input: Hex };
const operations = {
  supplyCollateral: ["Borrow", "Deposit collateral", compute, false],
  withdrawCollateral: ["Borrow", "Release collateral", compute, true],
  borrow: ["Borrow", "Borrow USDC", usdc, true],
  repay: ["Borrow", "Repay loan", usdc, false],
  supply: ["Earn", "Supply USDC", usdc, false],
  withdraw: ["Earn", "Withdraw USDC", usdc, true],
} as const;

function marketOperation(input: Hex, oracle: Address) {
  const { functionName, args } = decodeFunctionData({
    abi: blue,
    data: input,
  });
  if (
    functionName === "market" ||
    functionName === "position" ||
    functionName === "createMarket"
  )
    return;
  const [params] = args;
  const expected = marketFor(oracle).params;
  if (
    params.lltv !== expected.lltv ||
    !isAddressEqual(params.oracle, oracle) ||
    !isAddressEqual(params.loanToken, usdc) ||
    !isAddressEqual(params.collateralToken, compute) ||
    !isAddressEqual(params.irm, expected.irm)
  )
    return;
  const [category, action, token, incoming] = operations[functionName];
  return { category, action, token, incoming };
}
export function lendingCall(tx: Call, oracle?: Address, payfold?: Address) {
  if (!tx.to) return;
  try {
    if (isAddressEqual(tx.to, core)) {
      return oracle ? marketOperation(tx.input, oracle) : undefined;
    }
    if (!isAddressEqual(tx.to, compute) && !isAddressEqual(tx.to, usdc)) return;
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.input });
    if (call.functionName === "transfer") {
      const [recipient, value] = call.args;
      return {
        category: "Transfers" as const,
        action: "Send " + (isAddressEqual(tx.to, compute) ? "Compute" : "USDC"),
        token: tx.to,
        recipient,
        value,
      };
    }
    if (call.functionName !== "approve") return;
    const spender = call.args[0];
    if (
      !(oracle && isAddressEqual(spender, core)) &&
      !(payfold && isAddressEqual(spender, payfold))
    )
      return;
    const value = call.args[1];
    return {
      category: "Approvals" as const,
      spender,
      action: value
        ? "Approve " + (isAddressEqual(tx.to, compute) ? "Compute" : "USDC")
        : "Revoke approval",
      token: tx.to,
      value,
    };
  } catch {
    // Other calls to these shared contracts are outside the lending history.
    return;
  }
}

type Operation = NonNullable<ReturnType<typeof lendingCall>>;
export type LendingEntry = Pick<Operation, "action" | "category"> & {
  hash: Hex;
  block: bigint;
  index: number;
  owner: Address;
  amount?: string;
  reverted: boolean;
  timestamp: bigint;
};

function directAmount(
  operation: Extract<Operation, { category: "Transfers" }>,
  receipt: TransactionReceipt,
) {
  const records = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: receipt.logs,
  });
  const matches = records.filter(
    ({ address, args }) =>
      isAddressEqual(address, operation.token) &&
      isAddressEqual(args.from, receipt.from) &&
      isAddressEqual(args.to, operation.recipient) &&
      args.value === operation.value,
  );
  requireCheck(matches.length === 1, "Expected one matching transfer event.");
  return formattedAmount(operation.token, operation.value);
}
export function settledAmount(
  operation: Operation,
  receipt: TransactionReceipt,
) {
  if (receipt.status === "reverted") return;
  if (operation.category === "Transfers") {
    return directAmount(operation, receipt);
  }
  const owner = receipt.from;
  const events = parseEventLogs({ abi: erc20Abi, logs: receipt.logs });
  const matches = events.filter((event) => {
    if (!isAddressEqual(operation.token, event.address)) return false;
    if (operation.category === "Approvals")
      return (
        event.eventName === "Approval" &&
        isAddressEqual(event.args.owner, owner) &&
        isAddressEqual(event.args.spender, operation.spender) &&
        event.args.value === operation.value
      );
    return (
      event.eventName === "Transfer" &&
      isAddressEqual(event.args.from, operation.incoming ? core : owner) &&
      isAddressEqual(event.args.to, operation.incoming ? owner : core)
    );
  });
  requireCheck(
    matches.length === 1,
    "Expected one matching lending token event.",
  );
  return formattedAmount(operation.token, matches[0].args.value);
}
function formattedAmount(token: Address, value: bigint) {
  return isAddressEqual(token, compute)
    ? display(value) + " Compute"
    : display(value, 6) + " USDC";
}

function relevant(op: Operation, wallet: Address | undefined, from: Address) {
  return (
    !wallet ||
    isAddressEqual(from, wallet) ||
    (op.category === "Transfers" && isAddressEqual(op.recipient, wallet))
  );
}
type MinedCall = Call & { hash: Hex };
async function matchingReceipt(
  tx: MinedCall,
  blockNumber: bigint,
  blockHash: Hex,
) {
  const receipt = await client.getTransactionReceipt({ hash: tx.hash });
  requireCheck(
    receipt.transactionHash === tx.hash &&
      receipt.blockNumber === blockNumber &&
      receipt.blockHash === blockHash &&
      isAddressEqual(receipt.from, tx.from) &&
      tx.to &&
      receipt.to &&
      isAddressEqual(receipt.to, tx.to),
    "Lending receipt changed.",
  );
  return receipt;
}

async function blockEntries(
  blockNumber: bigint,
  config: Config,
  wallet?: Address,
) {
  const block = await client.getBlock({
    blockNumber,
    includeTransactions: true,
  });
  const entries: LendingEntry[] = [];
  for (const tx of block.transactions) {
    const op = lendingCall(tx, config.lendingOracle, config.address);
    const fixed = tx.to && isAddressEqual(tx.to, config.address);
    if (!fixed && (!op || !relevant(op, wallet, tx.from))) continue;
    const incoming = wallet && !isAddressEqual(tx.from, wallet);
    const receipt = await matchingReceipt(tx, blockNumber, block.hash);
    if (fixed) {
      const info = await fixedEntry(receipt, config.address, wallet);
      if (info)
        entries.push({
          ...info,
          hash: tx.hash,
          owner: tx.from,
          block: blockNumber,
          index: receipt.transactionIndex,
          reverted: false,
          timestamp: block.timestamp,
        });
      continue;
    }
    if (!op || (incoming && receipt.status === "reverted")) continue;
    entries.push({
      hash: tx.hash,
      owner: tx.from,
      block: blockNumber,
      index: receipt.transactionIndex,
      action: incoming ? op.action.replace("Send ", "Receive ") : op.action,
      category: op.category,
      amount: settledAmount(op, receipt),
      reverted: receipt.status === "reverted",
      timestamp: block.timestamp,
    });
  }
  return entries;
}

// Local Anvil only mines on demand. Read the session's own blocks in bounded
// batches so reverted calls are visible and internal approvals aren't duplicated.
export async function lendingHistory(
  config: Config,
  head: MinedHeader,
  wallet?: Address,
) {
  const oracle = config.lendingOracle;
  if (SANDBOX) return [];
  if (oracle) await verifyFork(config, oracle, head.number);
  else {
    await checkLocalChain(config, head.number);
    await checkLocalDeployment(config, head.number);
  }
  const entries: LendingEntry[] = [];
  const start = BigInt(config.deploymentBlock);
  const candidates = MAINNET
    ? await eventBlocks(config, head.number, wallet)
    : undefined;
  let current = head.number;
  if (candidates) {
    for (let i = 0; i < candidates.length; i += 4) {
      const batch = await Promise.all(
        candidates
          .slice(i, i + 4)
          .map((number) => blockEntries(number, config, wallet)),
      );
      entries.push(...batch.flat());
    }
  } else
    while (current >= start) {
      const batch = [];
      while (current >= start && batch.length < 12)
        batch.push(blockEntries(current--, config, wallet));
      entries.push(...(await Promise.all(batch)).flat());
    }
  requireCheck(
    (await client.getBlock({ blockNumber: head.number })).hash === head.hash,
    "Lending history changed.",
  );
  return entries;
}
