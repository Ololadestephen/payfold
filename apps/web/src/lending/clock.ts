import { createTestClient, http } from "viem";
import { foundry } from "viem/chains";
import type { Account } from "../account";
import {
  LOCAL_RPC_URL,
  requireCheck,
  SANDBOX,
  type Config,
} from "../network/local";
import { pinHash } from "./market";
import { checkWallet } from "./trade";
import { snapshot } from "./read";

const secondsPerDay = 24n * 60n * 60n;
export async function advanceDay(config: Config, account: Account) {
  requireCheck(
    !SANDBOX &&
      (!account.local ||
        [config.payer, config.recipient].includes(account.address)),
    "Use a test role or connected wallet on local Anvil.",
  );
  const node = createTestClient({
    chain: foundry,
    mode: "anvil",
    transport: http(LOCAL_RPC_URL, {
      retryCount: 0,
      fetchOptions: { redirect: "error" },
    }),
  });
  const state = await snapshot(config, account.address);
  requireCheck(
    state.borrowed > 0n && !state.cashApproval && !state.tokenApproval,
    "Finish approvals and borrow before advancing.",
  );
  const meta = await node.getAutomine();
  requireCheck(meta, "Expected an automining development node.");
  const metadata = await node.getMetadata();
  requireCheck(
    metadata.forkedNetwork?.forkBlockHash === pinHash,
    "Unexpected fork.",
  );
  await checkWallet(config, account);
  const timestamp = state.timestamp + secondsPerDay;
  await node.setNextBlockTimestamp({ timestamp });
  await node.mine({ blocks: 1 });
  const next = await snapshot(config, account.address);
  requireCheck(
    next.timestamp === timestamp,
    "Clock changed. Refresh to see the latest balances.",
  );
  return next;
}
