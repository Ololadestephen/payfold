import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  decodeEventLog,
  encodeFunctionResult,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  isHash,
  keccak256,
  maxUint256,
  numberToHex,
  padHex,
  parseAbi,
  stringToHex,
  toEventSelector,
  zeroAddress,
  zeroHash,
  type Address,
  type ContractFunctionReturnType,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { foundry } from "viem/chains";
import { abi } from "./abi";

export type Config = {
  address: Address;
  codeHash: Hex;
  recipient: Address;
  payer: Address;
  invoiceId: string;
  genesisHash: Hex;
  deploymentBlock: string;
};
export type Invoice = ContractFunctionReturnType<
  typeof abi,
  "view",
  "getInvoice"
>;

export const client = createPublicClient({
  chain: foundry,
  cacheTime: 0,
  transport: http("http://127.0.0.1:8547", {
    batch: true,
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
});

// Pinned on Elysium 28,273,272. See contracts/test/ComputeIdentity.t.sol.
// These values must never be derived from a payment link or a wallet.
export const compute: Address = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
export const assets = [
  {
    address: "0x11265018bF2d5a99fb71EFaE73aD670203C1dF44",
    symbol: "wNVDAx",
    decimals: 18,
  },
  {
    address: "0x529F5B123D6782f0A09f59587Bc87D86aDC65652",
    symbol: "EQANT",
    decimals: 8,
  },
  {
    address: "0x8264c91CedFE6CC078116083d5a3e198c16B1898",
    symbol: "EQSPCX",
    decimals: 8,
  },
  {
    address: "0x85854E22a602FFF395240d0739D42E51f542018a",
    symbol: "EQMU",
    decimals: 8,
  },
] as const;
const ordered = assets.map((asset) => asset.address);
const registry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const factory = "0x8263E6DA770ee872c48A57E934Fc633f519205ab";
const implementation = "0x8a9a58A362e829E5fb4c2f6e206ae86093AcA5d5";
const beacon = "0x659f40EFD07d70224B7Ac61E4721F6f3E11B625E";
const beaconOwner = "0xce4Ceced412aA9359840C7D52bbD99827a5d42b9";
const bridge = "0xbD080eeF044a3E6226757487C5cef33568AfEfD6";
const beaconSlot =
  "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const proxyHash =
  "0x487e3e7ba0f6ef76ccd39c373954f0edcdfe15c8817bdca4ef73f6df3963e694";
// Gate 1 runtime after substituting the factory, Compute and ordered asset commitment.
const settlementHash =
  "0xa12d25add37566a9ca568fb90ef8c26d42d06ddff8e1a176537873efe694dee8";
const dependencies: [Address, Hex][] = [
  [
    registry,
    "0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b",
  ],
  [
    factory,
    "0x2838f71d9da34617ef2654f038f04bdcd519127e6d984f559be4c42c94f17247",
  ],
  [
    compute,
    "0xb9435a6c6991b6213b6ee22c7867070b2f182c67d368dd84428031cf38f15c90",
  ],
  [
    implementation,
    "0x6023346f7b47727f5109add14f2021bf4a361e25295f0f2e5ca15e69cf56a437",
  ],
  [
    beacon,
    "0xc56839de3666971ce2ca986d3b5b7e43baf1049b79e51d5180bad2ff542afc3c",
  ],
  [
    bridge,
    "0xec38c2f07c2af086825cdfc7baa4d23d57fc0e802fca6b56073ecd8d87a56acd",
  ],
];

const montra = parseAbi([
  "function get(bytes32 key) view returns (address)",
  "function isComposite(address token) view returns (bool)",
  "function factory() view returns (address)",
  "function implementation() view returns (address)",
  "function owner() view returns (address)",
  "function assets() view returns (address[])",
  "function claimMask() view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function previewRedeem(uint256 shares) view returns (uint256[])",
]);

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function positiveId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,77}$/.test(value) &&
    BigInt(value) <= maxUint256
  );
}

function localAddress(value: unknown): Address {
  requireCheck(
    typeof value === "string" && isAddress(value) && value !== zeroAddress,
    "Invalid local address.",
  );
  return getAddress(value);
}

export async function loadConfig(): Promise<Config> {
  const response = await fetch("/local.json", { cache: "no-store" });
  requireCheck(
    response.ok &&
      response.headers.get("content-type")?.includes("application/json"),
    "Local fork configuration unavailable.",
  );
  const data: Record<string, unknown> = await response.json();
  requireCheck(
    data &&
      data.codeHash === settlementHash &&
      typeof data.genesisHash === "string" &&
      isHash(data.genesisHash) &&
      data.genesisHash !== zeroHash,
    "Unrecognized local deployment.",
  );
  requireCheck(
    positiveId(data.invoiceId) && positiveId(data.deploymentBlock),
    "Invalid fork identifiers.",
  );
  const address = localAddress(data.address);
  const recipient = localAddress(data.recipient);
  const payer = localAddress(data.payer);
  requireCheck(
    new Set([address, recipient, payer]).size === 3,
    "Invalid local accounts.",
  );
  return {
    address,
    codeHash: data.codeHash,
    recipient,
    payer,
    invoiceId: data.invoiceId,
    genesisHash: data.genesisHash,
    deploymentBlock: data.deploymentBlock,
  };
}

function sameAssets(actual: readonly Address[], expected: readonly Address[]) {
  return (
    actual.length === expected.length &&
    actual.every((address, i) => isAddressEqual(address, expected[i]))
  );
}

async function checkCode(address: Address, expected: Hex, blockNumber: bigint) {
  const code = await client.getCode({ address, blockNumber });
  requireCheck(
    code && keccak256(code) === expected,
    "Contract code changed. Signing disabled.",
  );
}

async function checkConstituent(
  asset: (typeof assets)[number],
  blockNumber: bigint,
) {
  const { address } = asset;
  const [slot, decimals] = await Promise.all([
    client.getStorageAt({ address, slot: beaconSlot, blockNumber }),
    client.readContract({
      address,
      abi: montra,
      functionName: "decimals",
      blockNumber,
    }),
    checkCode(address, proxyHash, blockNumber),
  ]);
  requireCheck(
    slot?.toLowerCase() === padHex(beacon).toLowerCase() &&
      decimals === asset.decimals,
    "Constituent configuration changed.",
  );
}

async function checkMontra(blockNumber: bigint) {
  const base = { abi: montra, blockNumber };
  const [
    entry,
    recognized,
    origin,
    logic,
    order,
    claims,
    precision,
    bridgeLogic,
    owner,
  ] = await Promise.all([
    client.readContract({
      ...base,
      address: registry,
      functionName: "get",
      args: [stringToHex("compositeFactory", { size: 32 })],
    }),
    client.readContract({
      ...base,
      address: factory,
      functionName: "isComposite",
      args: [compute],
    }),
    client.readContract({ ...base, address: compute, functionName: "factory" }),
    client.readContract({
      ...base,
      address: factory,
      functionName: "implementation",
    }),
    client.readContract({ ...base, address: compute, functionName: "assets" }),
    client.readContract({
      ...base,
      address: compute,
      functionName: "claimMask",
    }),
    client.readContract({
      ...base,
      address: compute,
      functionName: "decimals",
    }),
    client.readContract({
      ...base,
      address: beacon,
      functionName: "implementation",
    }),
    client.readContract({ ...base, address: beacon, functionName: "owner" }),
  ]);
  requireCheck(
    entry === factory &&
      recognized &&
      origin === factory &&
      logic === implementation,
    "Montra factory verification failed.",
  );
  requireCheck(
    sameAssets(order, ordered) && claims === 0n && precision === 18,
    "Compute composition changed.",
  );
  requireCheck(
    bridgeLogic === bridge && owner === beaconOwner,
    "Bridge implementation or owner changed.",
  );
}

// No cross-block caching. Run this on a fresh block before every wallet request.
export async function checkChain(config: Config, block: bigint) {
  requireCheck(
    config.codeHash === settlementHash &&
      block >= BigInt(config.deploymentBlock),
    "Unknown settlement deployment.",
  );
  requireCheck(
    (await client.getChainId()) === foundry.id,
    "Wrong network. Select the local fork.",
  );
  const [deployment] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(config.deploymentBlock) }),
    checkCode(config.address, settlementHash, block),
    checkMontra(block),
    ...dependencies.map(([address, hash]) => checkCode(address, hash, block)),
    ...assets.map((asset) => checkConstituent(asset, block)),
  ]);
  requireCheck(
    deployment.hash === config.genesisHash,
    "Local fork changed. Reload the current invoice link.",
  );
}

function validateInvoice(invoice: Invoice) {
  const { terms, recipient } = invoice;
  const expected = terms.mode === 0 ? [] : ordered;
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

export async function preview(
  shares: bigint,
  block: bigint,
): Promise<readonly bigint[]> {
  requireCheck(
    shares > 0n && shares <= maxUint256,
    "Enter a positive share amount.",
  );
  const amounts = await client.readContract({
    address: compute,
    abi: montra,
    functionName: "previewRedeem",
    args: [shares],
    blockNumber: block,
  });
  requireCheck(
    amounts.length === ordered.length && amounts.every((value) => value > 0n),
    "Every estimated amount must be positive. Increase the share amount.",
  );
  return amounts;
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
  return log;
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

// Local Anvil only: one canonical mined block. No cached transaction hash required.
export async function verifyReceipt(
  config: Config,
  id: bigint,
  invoice: Invoice,
): Promise<{ hash: Hex; amounts: readonly bigint[] }> {
  const blockNumber = invoice.settlementBlock;
  requireCheck(
    invoice.status === 1 && blockNumber >= BigInt(config.deploymentBlock),
    "No confirmed payment.",
  );
  const { number: head, hash: headHash } = await client.getBlock();
  requireCheck(head >= blockNumber, "Waiting for local confirmation.");
  requireCheck(
    isHash(headHash) && headHash !== zeroHash,
    "Invalid local head.",
  );
  const [state, logs] = await Promise.all([
    readInvoice(config, id, head),
    client.getLogs({
      address: config.address,
      fromBlock: blockNumber,
      toBlock: blockNumber,
    }),
    checkChain(config, head),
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
  const amounts = confirmedAmounts(config.address, id, invoice, {
    block,
    receipt,
    logs,
  });
  // Re-read by height so a newly mined block can extend the chain without
  // invalidating results, while a reorg during verification discards them.
  const canonicalHead = await client.getBlock({ blockNumber: head });
  requireCheck(
    canonicalHead.number === head && canonicalHead.hash === headHash,
    "Local chain changed during receipt verification. Recheck settlement.",
  );
  return { hash, amounts };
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
