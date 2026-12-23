import { isAddressEqual, parseAbiItem, type Address } from "viem";
import { client, type Config } from "../network/local";
import { readLogRanges } from "../network/logRanges";
import { compute, usdc } from "./market";

const transfer = parseAbiItem(
  "event Transfer(address indexed from,address indexed to,uint256 value)",
);
const approval = parseAbiItem(
  "event Approval(address indexed owner,address indexed spender,uint256 value)",
);

// Logs are candidates only. Re-read each matching block and verify the actual
// transaction and receipt in history.ts before displaying any payment.
export async function eventBlocks(
  config: Pick<Config, "address" | "deploymentBlock">,
  head: bigint,
  wallet?: Address,
) {
  const tokens: Address[] = [compute, usdc];
  const numbers = await readLogRanges(
    BigInt(config.deploymentBlock),
    head,
    async (bounds) => {
      const options = { ...bounds, address: tokens, strict: true } as const;
      const results = await Promise.all([
        client.getLogs({ ...bounds, address: config.address }),
        client.getLogs({
          ...options,
          event: approval,
          args: { owner: wallet, spender: config.address },
        }),
        ...(wallet
          ? [
              client.getLogs({
                ...options,
                event: transfer,
                args: { from: wallet },
              }),
              client.getLogs({
                ...options,
                event: transfer,
                args: { to: wallet },
              }),
            ]
          : []),
      ]);
      const blocks = new Set<bigint>();
      for (const group of results)
        for (const log of group) {
          if (
            log.removed ||
            log.blockNumber === null ||
            log.blockNumber < bounds.fromBlock ||
            log.blockNumber > bounds.toBlock
          )
            continue;
          if (
            isAddressEqual(log.address, config.address) ||
            tokens.some((token) => isAddressEqual(token, log.address))
          )
            blocks.add(log.blockNumber);
        }
      return [...blocks];
    },
  );
  return numbers.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}
