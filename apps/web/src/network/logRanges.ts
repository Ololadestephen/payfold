// Both endpoints support 10,000 inclusive blocks without an indexed topic.
export async function readLogRanges<T>(
  first: bigint,
  last: bigint,
  read: (bounds: { fromBlock: bigint; toBlock: bigint }) => Promise<T[]>,
) {
  if (last < first) throw Error("The network is behind this deployment.");
  const logs: T[] = [];
  for (let fromBlock = first; fromBlock <= last; fromBlock += 10000n) {
    const end = fromBlock + 9999n;
    const rows = await read({ fromBlock, toBlock: end < last ? end : last });
    for (const row of rows) logs.push(row);
  }
  return logs;
}
