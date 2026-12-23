import {
  BaseError,
  ContractFunctionRevertedError,
  decodeEventLog,
  encodeFunctionResult,
  isAddressEqual,
  isHash,
  maxUint256,
  numberToHex,
  toEventSelector,
  zeroAddress,
  zeroHash,
  type Address,
  type ContractFunctionReturnType,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { abi } from "../abi";
import { type MinedHeader, verifyAtConfirmationHead } from "./confirmation";
import {
  checkLocalChain,
  checkLocalDeployment,
  client,
  requireCheck,
  type Config,
} from "./local";
import { basketAddresses, checkMontra, compute, sameAssets } from "./montra";

export { client, loadConfig, type Config } from "./local";
export { assets, compute, preview } from "./montra";

export type Invoice = ContractFunctionReturnType<
  typeof abi,
  "view",
  "getInvoice"
>;

// No cross-block caching. Run this on a fresh block before every wallet request.
export async function checkChain(config: Config, blockNumber: bigint) {
  await checkLocalChain(config, blockNumber);
  await Promise.all([
    checkLocalDeployment(config, blockNumber),
    checkMontra(blockNumber),
  ]);
}

function validateInvoice(invoice: Invoice) {
  const { terms, recipient } = invoice;
  const expected = terms.mode === 0 ? [] : basketAddresses;
  requireCheck(
    isAddressEqual(terms.composite, compute) &&
      (terms.mode === 0 || terms.mode === 1) &&
      sameAssets(invoice.assets, expected) &&
      terms.minimumOut.length === expected.length &&
      terms.minimumOut.every((value) => value > 0n) &&
      terms.shares > 0n &&
      recipient !== zeroAddress &&
      !isAddressEqual(terms.expectedPayer, recipient) &&
      invoice.status <= 4,
    "Invalid invoice terms.",
  );
}

export async function readInvoice(
  config: Config,
  id: bigint,
  block: bigint,
): Promise<Invoice> {
  requireCheck(id > 0n && id <= maxUint256, "Unknown invoice.");
  try {
    const invoice = await client.readContract({
      address: config.address,
      abi,
      functionName: "getInvoice",
      args: [id],
      blockNumber: block,
    });
    validateInvoice(invoice);
    return invoice;
  } catch (error) {
    if (error instanceof BaseError) {
      const revert = error.walk(
        (e) => e instanceof ContractFunctionRevertedError,
      );
      if (
        revert instanceof ContractFunctionRevertedError &&
        revert.data?.errorName === "InvoiceNotFound"
      )
        throw new Error("Unknown invoice.");
    }
    throw error;
  }
}

const paidTopic = toEventSelector(
  "InvoicePaid(uint256,address,address,uint8,uint256,address[],uint256[])",
);

function paymentLog(logs: readonly Log[], emitter: Address, id: bigint) {
  const topicId = numberToHex(id, { size: 32 });
  const matches = logs.filter(
    (log) =>
      isAddressEqual(log.address, emitter) &&
      log.topics[0] === paidTopic &&
      log.topics[1] === topicId,
  );
  requireCheck(matches.length === 1, "Expected exactly one settlement event.");
  const log = matches[0];
  requireCheck(
    log.removed === false &&
      log.topics.length === 4 &&
      log.transactionHash &&
      isHash(log.transactionHash) &&
      log.transactionHash !== zeroHash &&
      log.logIndex !== null &&
      Number.isSafeInteger(log.logIndex) &&
      log.logIndex >= 0,
    "Invalid settlement log.",
  );
  return { ...log, logIndex: log.logIndex };
}

function checkDelivery(log: Log, invoice: Invoice) {
  const { terms, paidBy, recipient } = invoice;
  const { args } = decodeEventLog({
    abi,
    eventName: "InvoicePaid",
    topics: log.topics,
    data: log.data,
  });
  const expected = terms.mode === 0 ? [compute] : invoice.assets;
  requireCheck(
    isAddressEqual(args.payer, paidBy) &&
      !isAddressEqual(paidBy, recipient) &&
      paidBy !== zeroAddress &&
      (terms.expectedPayer === zeroAddress ||
        isAddressEqual(terms.expectedPayer, paidBy)) &&
      isAddressEqual(args.recipient, recipient) &&
      args.mode === terms.mode &&
      args.shares === terms.shares,
    "Settlement parties or amount disagree with the invoice.",
  );
  requireCheck(
    sameAssets(args.assets, expected) &&
      args.amounts.length === expected.length &&
      (terms.mode === 0
        ? args.amounts[0] === terms.shares
        : args.amounts.every((v, i) => v >= terms.minimumOut[i])),
    "Delivery does not match the invoice.",
  );
  return args.amounts;
}

function encodedInvoice(result: Invoice) {
  return encodeFunctionResult({ abi, functionName: "getInvoice", result });
}

export type VerifiedReceipt = {
  hash: Hex;
  amounts: readonly bigint[];
  blockHash: Hex;
  timestamp: bigint;
  logIndex: number;
};

// Local Anvil only: one canonical mined block. No cached transaction hash required.
export async function verifyReceipt(
  config: Config,
  id: bigint,
  invoice: Invoice,
): Promise<VerifiedReceipt> {
  const blockNumber = invoice.settlementBlock;
  requireCheck(
    invoice.status === 1 && blockNumber >= BigInt(config.deploymentBlock),
    "No confirmed payment.",
  );
  return await verifyAtConfirmationHead(
    import.meta.env.MODE === "mainnet" ? "finalized" : "local",
    blockNumber,
    (reference) => client.getBlock(reference),
    (head) => verifyReceiptEvidence(config, id, invoice, head),
  );
}

async function verifyReceiptEvidence(
  config: Config,
  id: bigint,
  invoice: Invoice,
  head: MinedHeader,
): Promise<VerifiedReceipt> {
  const blockNumber = invoice.settlementBlock;
  const [state, logs] = await Promise.all([
    readInvoice(config, id, head.number),
    client.getLogs({
      address: config.address,
      fromBlock: blockNumber,
      toBlock: blockNumber,
    }),
    checkChain(config, head.number),
  ]);
  requireCheck(
    encodedInvoice(state) === encodedInvoice(invoice),
    "Invoice state changed.",
  );
  const log = paymentLog(logs, config.address, id);
  const hash = log.transactionHash;
  requireCheck(hash, "Missing transaction hash.");
  const [receipt, block] = await Promise.all([
    client.getTransactionReceipt({ hash }),
    client.getBlock({ blockNumber }),
  ]);
  requireCheck(
    blockNumber !== head.number || block.hash === head.hash,
    "Settlement block disagrees with confirmation head.",
  );
  const amounts = confirmedAmounts(config.address, id, invoice, {
    block,
    receipt,
    logs,
  });
  return {
    hash,
    amounts,
    blockHash: block.hash,
    timestamp: block.timestamp,
    logIndex: log.logIndex,
  };
}

type Evidence = {
  block: { number: bigint; hash: Hex; transactions: readonly Hex[] };
  receipt: Pick<
    TransactionReceipt,
    | "status"
    | "blockHash"
    | "blockNumber"
    | "transactionIndex"
    | "transactionHash"
    | "logs"
  >;
  logs: readonly Log[];
};

// Pure cross-check for a canonical block, its RPC logs, and the payer's receipt.
// Call verifyReceipt to also establish deployment identity and refresh invoice state.
export function confirmedAmounts(
  emitter: Address,
  id: bigint,
  invoice: Invoice,
  { block, receipt, logs }: Evidence,
) {
  validateInvoice(invoice);
  const blockNumber = invoice.settlementBlock;
  const log = paymentLog(logs, emitter, id);
  const hash = log.transactionHash;
  requireCheck(
    invoice.status === 1 && blockNumber > 0n && hash,
    "Missing payment evidence.",
  );
  requireCheck(
    receipt.status === "success" &&
      receipt.transactionHash === hash &&
      receipt.blockNumber === blockNumber &&
      isHash(block.hash) &&
      block.hash !== zeroHash &&
      block.hash === receipt.blockHash &&
      block.number === blockNumber &&
      Number.isSafeInteger(receipt.transactionIndex) &&
      receipt.transactionIndex >= 0 &&
      block.transactions[receipt.transactionIndex] === hash,
    "Payment receipt is not canonical.",
  );
  const included = paymentLog(receipt.logs, emitter, id);
  requireCheck(
    [included, log].every(
      (item) =>
        item.transactionHash === hash &&
        item.blockNumber === blockNumber &&
        item.blockHash === block.hash &&
        item.transactionIndex === receipt.transactionIndex,
    ) &&
      included.logIndex === log.logIndex &&
      included.data === log.data &&
      included.topics.every((t, i) => t === log.topics[i]),
    "Payment event disagrees with the transaction.",
  );
  return checkDelivery(log, invoice);
}
