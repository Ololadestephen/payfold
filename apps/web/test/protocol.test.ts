import { afterEach, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  keccak256,
  numberToHex,
  padHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Block,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { abi } from "../src/abi";
import {
  LOCAL_CHAIN_ID,
  client,
  loadConfig,
  type Config,
} from "../src/network/local";
import { assets, checkMontra, compute, preview } from "../src/network/montra";
import {
  checkChain,
  confirmedAmounts,
  readInvoice,
  verifyReceipt,
  type Invoice,
} from "../src/network/protocol";

vi.mock("viem", async (importOriginal) => {
  const original = await importOriginal<typeof import("viem")>();
  return { ...original, keccak256: vi.fn(original.keccak256) };
});

const address = (n: number): Address => numberToHex(n, { size: 20 });
const hash = (n: number) => numberToHex(n, { size: 32 });
const config: Required<Omit<Config, "lendingOracle" | "fixedTerm">> = {
  computePurchases: true,
  address: address(1),
  payer: address(2),
  recipient: address(3),
  codeHash:
    "0xd82ff17575d9dc5098b9662cedcc21338970f8d4da773e9a8d7e79f29be3ea7a",
  deploymentBlockHash: hash(9),
  invoiceId: "12",
  deploymentBlock: "100",
};
const id = 12n;
const legs = assets.map((a) => a.address);
const floors = [100n, 101n, 102n, 103n];

function fixture(
  mode = 1,
  quantities = mode === 1 ? floors : [25n],
  delivered: Address[] = mode === 1 ? legs : [compute],
) {
  const invoice: Invoice = {
    terms: {
      composite: compute,
      shares: 25n,
      mode,
      expiresAt: 500n,
      expectedPayer: zeroAddress,
      clientRef: hash(12),
      minimumOut: mode === 1 ? floors : [],
    },
    recipient: config.recipient,
    paidBy: config.payer,
    status: 1,
    settlementBlock: 105n,
    assets: mode === 1 ? legs : [],
    predecessor: 0n,
    successor: 0n,
  };
  const transactionHash = hash(19);
  const block = {
    number: 105n,
    hash: hash(20),
    timestamp: 1_800_000_000n,
    transactions: [hash(18), transactionHash],
  };
  const log: Log<bigint, number, false> = {
    address: config.address,
    blockHash: block.hash,
    blockNumber: block.number,
    transactionHash,
    transactionIndex: 1,
    logIndex: 7,
    removed: false,
    topics: encodeEventTopics({
      abi,
      eventName: "InvoicePaid",
      args: { id, payer: config.payer, recipient: config.recipient },
    }) as Log["topics"],
    data: encodeAbiParameters(
      [
        { type: "uint8" },
        { type: "uint256" },
        { type: "address[]" },
        { type: "uint256[]" },
      ],
      [mode, 25n, delivered, quantities],
    ),
  };
  const evidence = {
    block,
    logs: [log],
    receipt: {
      blockHash: block.hash,
      blockNumber: block.number,
      transactionHash,
      transactionIndex: 1,
      status: "success" as TransactionReceipt["status"],
      logs: [{ ...log }],
    },
  };
  return {
    invoice,
    evidence,
    check: () => confirmedAmounts(config.address, id, invoice, evidence),
  };
}

function mockReceiptReads(
  { evidence, invoice }: ReturnType<typeof fixture>,
  reorg: boolean,
  head = { number: 106n, hash: hash(106) },
) {
  const factory = "0x8263E6DA770ee872c48A57E934Fc633f519205ab";
  const implementation = "0x8a9a58A362e829E5fb4c2f6e206ae86093AcA5d5";
  const bridge = "0xbD080eeF044a3E6226757487C5cef33568AfEfD6";
  const proxyHash =
    "0x487e3e7ba0f6ef76ccd39c373954f0edcdfe15c8817bdca4ef73f6df3963e694";
  const codeHashes = new Map<Address, Hex>([
    [config.address, config.codeHash],
    [
      "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7",
      "0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b",
    ],
    [
      factory,
      "0x2838f71d9da34617ef2654f038f04bdcd519127e6d984f559be4c42c94f17247",
    ],
    [
      compute,
      keccak256(
        `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`,
      ),
    ],
    [
      implementation,
      "0x6023346f7b47727f5109add14f2021bf4a361e25295f0f2e5ca15e69cf56a437",
    ],
    [
      "0x659f40EFD07d70224B7Ac61E4721F6f3E11B625E",
      "0xc56839de3666971ce2ca986d3b5b7e43baf1049b79e51d5180bad2ff542afc3c",
    ],
    [
      bridge,
      "0xec38c2f07c2af086825cdfc7baa4d23d57fc0e802fca6b56073ecd8d87a56acd",
    ],
    ...assets.map(({ address }): [Address, Hex] => [address, proxyHash]),
  ]);
  // Stand-ins for pinned code keep this test independent of RPC availability.
  vi.mocked(keccak256).mockImplementation((bytes) => {
    const digest = codeHashes.get(bytes as Address);
    if (!digest) throw Error("Unexpected code lookup");
    return digest;
  });
  vi.spyOn(client, "getCode").mockImplementation(
    async ({ address }) => address,
  );
  vi.spyOn(client, "getChainId").mockResolvedValue(LOCAL_CHAIN_ID);
  vi.spyOn(client, "getStorageAt").mockResolvedValue(
    padHex("0x659f40EFD07d70224B7Ac61E4721F6f3E11B625E"),
  );
  let settlementReads = 0;
  vi.spyOn(client, "getBlock").mockImplementation(async (params) => {
    if (!params || params.blockTag === "latest") return head as Block;
    switch (params.blockNumber) {
      case 100n:
        return { number: 100n, hash: config.deploymentBlockHash } as Block;
      case 105n:
        if (++settlementReads > 1 && head.number === 105n) return head as Block;
        return evidence.block as Block;
      case 106n:
        return { ...head, hash: reorg ? hash(109) : head.hash } as Block;
      default:
        throw Error("Unexpected block lookup");
    }
  });
  vi.spyOn(client, "getTransactionReceipt").mockResolvedValue(
    evidence.receipt as TransactionReceipt,
  );
  vi.spyOn(client, "getLogs").mockResolvedValue(evidence.logs);
  const values = {
    get: factory,
    factory,
    isComposite: true,
    assets: legs,
    claimMask: 0n,
    owner: "0xce4Ceced412aA9359840C7D52bbD99827a5d42b9",
    getInvoice: invoice,
  };
  vi.spyOn(client, "readContract").mockImplementation(
    async ({ address, functionName }) => {
      if (functionName === "implementation")
        return address === factory ? implementation : bridge;
      if (functionName === "decimals")
        return (
          assets.find((asset) => asset.address === address)?.decimals ?? 18
        );
      if (functionName in values)
        return values[functionName as keyof typeof values];
      throw Error(`Unexpected read: ${functionName}`);
    },
  );
}

afterEach(() => {
  vi.mocked(keccak256).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("validates the local deployment identity independently of links", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(Response.json({ ...config, codeHash: zeroHash }))
      .mockResolvedValueOnce(Response.json({ ...config, invoiceId: "0" })),
  );
  expect(await loadConfig()).toEqual(config);
  await expect(loadConfig()).rejects.toThrow("Unrecognized");
  await expect(loadConfig()).rejects.toThrow("identifiers");
});

it("blocks wrong-chain reads before checking contract addresses", async () => {
  vi.spyOn(client, "getChainId").mockResolvedValue(99901);
  await expect(checkChain(config, 105n)).rejects.toThrow("Wrong network");
  await expect(
    checkChain({ ...config, codeHash: zeroHash }, 105n),
  ).rejects.toThrow("Unknown settlement");
});

it("rejects a fork that no longer contains the configured deployment", async () => {
  mockReceiptReads(fixture(), false);
  await expect(
    checkChain({ ...config, deploymentBlockHash: hash(77) }, 105n),
  ).rejects.toThrow("Local fork changed");
});

it("rejects constituent beacon drift even when code and factory still match", async () => {
  mockReceiptReads(fixture(), false);
  await expect(checkMontra(105n)).resolves.toBeUndefined();
  vi.mocked(client.getStorageAt).mockResolvedValueOnce(zeroHash);
  await expect(checkMontra(105n)).rejects.toThrow(
    "Constituent configuration changed",
  );
});

it("rejects zero estimates and changed basket order", async () => {
  const { invoice } = fixture();
  const reader = vi.spyOn(client, "readContract");
  reader
    .mockResolvedValueOnce([1n, 2n, 3n, 0n])
    .mockResolvedValueOnce({ ...invoice, assets: [...legs].reverse() });
  await expect(preview(25n, 105n)).rejects.toThrow("positive");
  await expect(readInvoice(config, id, 105n)).rejects.toThrow("terms");
  expect(reader).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ blockNumber: 105n, args: [25n] }),
  );
});

it("rejects open invoices or a settlement above local head", async () => {
  const { invoice } = fixture();
  await expect(
    verifyReceipt(config, id, { ...invoice, status: 0 }),
  ).rejects.toThrow("No confirmed payment");
  vi.spyOn(client, "getBlock").mockResolvedValue({
    number: 104n,
    hash: hash(18),
  } as Block);
  await expect(verifyReceipt(config, id, invoice)).rejects.toThrow("Waiting");
});

it("reports an unavailable RPC without returning a verified settlement", async () => {
  const { invoice } = fixture();
  const evidenceLookup = vi.spyOn(client, "getLogs");
  vi.spyOn(client, "getBlock").mockRejectedValue(new Error("RPC offline"));
  await expect(verifyReceipt(config, id, invoice)).rejects.toThrow(
    "RPC offline",
  );
  expect(evidenceLookup).not.toHaveBeenCalled();
});

it("rechecks the original local head after reading settlement evidence", async () => {
  const payment = fixture();
  mockReceiptReads(payment, false);
  await expect(verifyReceipt(config, id, payment.invoice)).resolves.toEqual({
    hash: payment.evidence.receipt.transactionHash,
    amounts: floors,
    blockHash: payment.evidence.block.hash,
    timestamp: payment.evidence.block.timestamp,
    logIndex: 7,
  });
  expect(client.getBlock).toHaveBeenLastCalledWith({ blockNumber: 106n });
});

it("rejects a conflicting settlement block even when the original head returns", async () => {
  const payment = fixture();
  const head = { number: 105n, hash: hash(999) };
  mockReceiptReads(payment, false, head);
  await expect(verifyReceipt(config, id, payment.invoice)).rejects.toThrow(
    "Settlement block disagrees with confirmation head.",
  );
});

it("withholds an otherwise matching receipt when its verification head is reorganized", async () => {
  const payment = fixture();
  mockReceiptReads(payment, true);
  await expect(verifyReceipt(config, id, payment.invoice)).rejects.toThrow(
    "Local chain changed during receipt verification.",
  );
});

it("compares exact shares and all underlying quantities with their terms", () => {
  expect(fixture(0).check()).toEqual([25n]);
  expect(fixture().check()).toEqual(floors);
  const more = [110n, 111n, 112n, 113n];
  expect(fixture(1, more).check()).toEqual(more);
  expect(fixture(0, [24n]).check).toThrow("Delivery");
  expect(fixture(1, [100n, 101n, 102n, 102n]).check).toThrow("Delivery");
  expect(fixture(1, [100n]).check).toThrow("Delivery");
  expect(fixture(1, floors, [...legs].reverse()).check).toThrow("Delivery");
});

it("selects the requested invoice from a shared batch receipt", () => {
  const { evidence, check } = fixture();
  const other = fixture(0).evidence.logs[0];
  other.topics[1] = numberToHex(id + 1n, { size: 32 });
  other.logIndex = 6;
  evidence.logs.unshift(other);
  evidence.receipt.logs.unshift(other);
  expect(check()).toEqual(floors);
});

it("requires a unique event from the correct contract in both log sources", () => {
  const { evidence, check } = fixture();
  const log = evidence.logs[0];
  evidence.logs = [];
  expect(check).toThrow();
  evidence.logs = [log, log];
  expect(check).toThrow();
  evidence.logs = [{ ...log, address: compute }];
  expect(check).toThrow();
  evidence.logs = [log];
  evidence.receipt.logs = [];
  expect(check).toThrow();
  evidence.receipt.logs = [log, log];
  expect(check).toThrow();
  evidence.receipt.logs = [{ ...log, data: "0x" }];
  expect(check).toThrow();
});

it("withholds delivery after a reorg or a reverted transaction", () => {
  const { evidence, invoice, check } = fixture();
  const { block, receipt } = evidence;
  expect(() =>
    confirmedAmounts(config.address, id, invoice, {
      ...evidence,
      receipt: { ...receipt, status: "reverted" },
    }),
  ).toThrow();
  block.transactions.reverse();
  expect(check).toThrow();
  block.transactions.reverse();
  block.hash = hash(100);
  expect(check).toThrow();
});

it("rejects inconsistent receipt and log metadata", () => {
  const { evidence, check } = fixture();
  const { receipt } = evidence;
  const log = evidence.logs[0];
  for (const change of [
    { blockHash: hash(504) },
    { blockNumber: 106n },
    { transactionHash: hash(18) },
    { transactionIndex: 0 },
    { logIndex: 8 },
    { removed: true },
  ]) {
    receipt.logs = [{ ...log, ...change }];
    expect(check).toThrow();
  }
  receipt.logs = [log];
  receipt.transactionIndex = 0;
  expect(check).toThrow("not canonical");
});

it.each([-1, 3.5])(
  "rejects malformed log index %s in both sources",
  (logIndex) => {
    const { evidence, check } = fixture();
    evidence.logs[0].logIndex = logIndex;
    evidence.receipt.logs[0].logIndex = logIndex;
    expect(check).toThrow("Invalid settlement log");
  },
);

it("rejects a different payer, recipient, invoice ID or amount", () => {
  const { evidence, invoice } = fixture();
  for (const change of [
    { paidBy: address(44) },
    { recipient: address(45) },
    { terms: { ...invoice.terms, expectedPayer: address(44) } },
    { terms: { ...invoice.terms, shares: 24n } },
  ]) {
    expect(() =>
      confirmedAmounts(config.address, id, { ...invoice, ...change }, evidence),
    ).toThrow();
  }
  expect(() =>
    confirmedAmounts(config.address, id + 1n, invoice, evidence),
  ).toThrow();
});
