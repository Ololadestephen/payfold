// Both endpoints support 10,000 inclusive blocks without an indexed topic,
// and 100,000 inclusive blocks with a contract address and an indexed topic.
export const UNINDEXED_LOG_SPAN = 10000n;
export const INDEXED_LOG_SPAN = 100000n;
const MAX_CONCURRENT_RANGES = 5;

export type BlockBounds = { fromBlock: bigint; toBlock: bigint };

export async function readLogRanges<T>(
  first: bigint,
  last: bigint,
  read: (bounds: BlockBounds) => Promise<T[]>,
  span = UNINDEXED_LOG_SPAN,
) {
  if (last < first) throw Error("The network is behind this deployment.");
  const ranges: BlockBounds[] = [];
  for (let fromBlock = first; fromBlock <= last; fromBlock += span) {
    const end = fromBlock + span - 1n;
    ranges.push({ fromBlock, toBlock: end < last ? end : last });
  }
  const logs: T[] = [];
  for (let i = 0; i < ranges.length; i += MAX_CONCURRENT_RANGES) {
    const batch = await Promise.all(
      ranges.slice(i, i + MAX_CONCURRENT_RANGES).map((bounds) => read(bounds)),
    );
    for (const rows of batch) for (const row of rows) logs.push(row);
  }
  return logs;
}
