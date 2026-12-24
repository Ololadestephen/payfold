import {
  isAddressEqual,
  numberToHex,
  padHex,
  parseAbiItem,
  toEventSelector,
  type Address,
  type Hex,
} from "viem";
import { client, type Config } from "../network/local";
import {
  INDEXED_LOG_SPAN,
  readLogRanges,
  UNINDEXED_LOG_SPAN,
  type BlockBounds,
} from "../network/logRanges";
import { compute, usdc } from "./market";

const transfer = parseAbiItem(
  "event Transfer(address indexed from,address indexed to,uint256 value)",
);
const approval = parseAbiItem(
  "event Approval(address indexed owner,address indexed spender,uint256 value)",
);
const loanOfferedTopic = toEventSelector(
  "LoanOffered(uint256,address,address)",
);
const loanAcceptedTopic = toEventSelector(
  "LoanAccepted(uint256,address,address)",
);
const loanGraceExtendedTopic = toEventSelector(
  "LoanGraceExtended(uint256,address,uint64)",
);
const TOKENS: Address[] = [compute, usdc];
const TOPIC_BATCH_SIZE = 50;

type RawLog = {
  address: Address;
  blockNumber: Hex | bigint | null;
  removed?: boolean;
  topics?: readonly Hex[];
};

type TopicFilter = readonly (Hex | readonly Hex[] | null)[];

function parseBlockNumber(value: Hex | bigint | null) {
  if (value === null) return null;
  return typeof value === "bigint" ? value : BigInt(value);
}

async function rawContractLogs(
  address: Address,
  bounds: BlockBounds,
  topics: TopicFilter,
): Promise<RawLog[]> {
  return (await client.request({
    method: "eth_getLogs",
    params: [
      {
        address,
        fromBlock: numberToHex(bounds.fromBlock),
        toBlock: numberToHex(bounds.toBlock),
        topics: topics as Hex[],
      },
    ],
  })) as RawLog[];
}

function collectValidBlocks(
  groups: readonly (readonly RawLog[])[],
  bounds: BlockBounds,
  allowed: readonly Address[],
) {
  const blocks = new Set<bigint>();
  for (const group of groups) {
    for (const log of group) {
      const blockNumber = parseBlockNumber(log.blockNumber);
      if (
        log.removed ||
        blockNumber === null ||
        blockNumber < bounds.fromBlock ||
        blockNumber > bounds.toBlock
      )
        continue;
      if (allowed.some((address) => isAddressEqual(address, log.address)))
        blocks.add(blockNumber);
    }
  }
  return blocks;
}

function collectLenderLoanIds(
  logs: readonly RawLog[],
  app: Address,
  target: Set<Hex>,
) {
  for (const log of logs) {
    const sig = log.topics?.[0]?.toLowerCase();
    const idTopic = log.topics?.[1];
    if (
      !log.removed &&
      idTopic &&
      isAddressEqual(log.address, app) &&
      (sig === loanOfferedTopic || sig === loanAcceptedTopic)
    ) {
      target.add(idTopic);
    }
  }
}

async function readUnindexedRange(
  app: Address,
  bounds: BlockBounds,
  allowed: readonly Address[],
) {
  const results = await Promise.all([
    client.getLogs({ ...bounds, address: app }),
    client.getLogs({
      ...bounds,
      address: TOKENS,
      strict: true,
      event: approval,
      args: { spender: app },
    }),
  ]);
  return [...collectValidBlocks(results, bounds, allowed)];
}

async function readWalletRange(
  app: Address,
  wallet: Address,
  walletTopic: Hex,
  bounds: BlockBounds,
  allowed: readonly Address[],
  lenderLoanIds: Set<Hex>,
) {
  const options = { ...bounds, address: TOKENS, strict: true } as const;
  const [topic1, topic2, topic3, approvals, sent, received] = await Promise.all(
    [
      rawContractLogs(app, bounds, [null, walletTopic]),
      rawContractLogs(app, bounds, [null, null, walletTopic]),
      rawContractLogs(app, bounds, [null, null, null, walletTopic]),
      client.getLogs({
        ...options,
        event: approval,
        args: { owner: wallet, spender: app },
      }),
      client.getLogs({ ...options, event: transfer, args: { from: wallet } }),
      client.getLogs({ ...options, event: transfer, args: { to: wallet } }),
    ],
  );
  collectLenderLoanIds(topic2, app, lenderLoanIds);
  return [
    ...collectValidBlocks(
      [topic1, topic2, topic3, approvals, sent, received],
      bounds,
      allowed,
    ),
  ];
}

async function readLenderGraceBlocks(
  app: Address,
  start: bigint,
  head: bigint,
  loanIds: readonly Hex[],
) {
  const graceBlocks: bigint[] = [];
  for (let i = 0; i < loanIds.length; i += TOPIC_BATCH_SIZE) {
    const idBatch = loanIds.slice(i, i + TOPIC_BATCH_SIZE);
    const matched = await readLogRanges(
      start,
      head,
      async (bounds) => {
        const logs = await rawContractLogs(app, bounds, [
          loanGraceExtendedTopic,
          idBatch,
        ]);
        return [...collectValidBlocks([logs], bounds, [app])];
      },
      INDEXED_LOG_SPAN,
    );
    graceBlocks.push(...matched);
  }
  return graceBlocks;
}

function sortDescendingUnique(values: readonly bigint[]) {
  return [...new Set(values)].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}

// Logs are candidates only. Re-read each matching block and verify the actual
// transaction and receipt in history.ts before displaying any payment.
export async function eventBlocks(
  config: Pick<Config, "address" | "deploymentBlock">,
  head: bigint,
  wallet?: Address,
) {
  const allowed: Address[] = [config.address, ...TOKENS];
  const start = BigInt(config.deploymentBlock);

  if (!wallet) {
    const numbers = await readLogRanges(
      start,
      head,
      (bounds) => readUnindexedRange(config.address, bounds, allowed),
      UNINDEXED_LOG_SPAN,
    );
    return sortDescendingUnique(numbers);
  }

  const walletTopic = padHex(wallet.toLowerCase() as Address, { size: 32 });
  const lenderLoanIds = new Set<Hex>();
  const numbers = await readLogRanges(
    start,
    head,
    (bounds) =>
      readWalletRange(
        config.address,
        wallet,
        walletTopic,
        bounds,
        allowed,
        lenderLoanIds,
      ),
    INDEXED_LOG_SPAN,
  );
  const graceBlocks = await readLenderGraceBlocks(
    config.address,
    start,
    head,
    [...lenderLoanIds],
  );
  return sortDescendingUnique([...numbers, ...graceBlocks]);
}
