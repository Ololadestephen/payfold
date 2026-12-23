import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  isAddressEqual,
  maxUint256,
  zeroAddress,
  type Address,
  type Hex,
  type ContractFunctionReturnType,
} from "viem";
import { abi } from "../abi";
import { amount } from "../amounts";
import type { Account } from "../account";
import { client, requireCheck, SANDBOX, type Config } from "../network/local";
import { checkChain } from "../network/protocol";
import { compute, usdc } from "./market";
import { sendLendingCall } from "./trade";

export const day = 86400n;
export const pageSize = 12n;
type Loan = ContractFunctionReturnType<typeof abi, "view", "getLoan">;
export type Listing = Loan & { id: bigint; funded: boolean };
export type Offer = Pick<
  Loan,
  | "principal"
  | "collateral"
  | "repayment"
  | "borrower"
  | "duration"
  | "offerExpiry"
>;
export function offer(
  values: Record<string, string>,
  owner: Address,
  app: Address,
  now: bigint,
): Offer {
  const principal = amount(values.principal, 6),
    collateral = amount(values.collateral),
    repayment = amount(values.repayment, 6);
  requireCheck(
    !values.borrower.trim() ||
      (isAddress(values.borrower.trim()) &&
        values.borrower.trim() !== zeroAddress),
    "Enter a valid borrower wallet or leave it blank for anyone.",
  );
  const borrower = values.borrower.trim()
    ? getAddress(values.borrower.trim())
    : zeroAddress;
  requireCheck(
    !isAddressEqual(borrower, owner) && !isAddressEqual(borrower, app),
    "Choose another wallet for this offer.",
  );
  requireCheck(
    repayment >= principal && repayment - principal <= principal / 10n,
    "Total repayment must be between the original amount and 110% of it.",
  );
  requireCheck(
    principal < maxUint256 && collateral < maxUint256 && repayment < maxUint256,
    "Choose a smaller amount.",
  );
  const duration = amount(values.duration, 0) * day;
  requireCheck(duration <= 90n * day, "Choose 1 to 90 days.");
  return {
    principal,
    collateral,
    repayment,
    borrower,
    duration,
    offerExpiry: now + 7n * day,
  };
}

export type Asset = "USDC" | "Compute";
export type Request =
  | { kind: "createOffer"; terms: Offer }
  | {
      kind: "acceptOffer" | "repayLoan" | "cancelOffer" | "claimCollateral";
      loan: Listing;
    }
  | { kind: "revoke"; asset: Asset };
export type Book = {
  timestamp: bigint;
  owner: Address;
  count: bigint;
  rows: Listing[];
  open: bigint;
  debts: bigint;
  USDC: Funds;
  Compute: Funds;
};
type Funds = { balance: bigint; allowance: bigint };
async function funds(
  token: Address,
  owner: Address,
  app: Address,
  blockNumber: bigint,
) {
  const c = { address: token, abi: erc20Abi, blockNumber };
  const [balance, allowance] = await Promise.all([
    client.readContract({ ...c, functionName: "balanceOf", args: [owner] }),
    client.readContract({
      ...c,
      functionName: "allowance",
      args: [owner, app],
    }),
  ]);
  return { balance, allowance };
}
export async function book(
  config: Config,
  owner: Address,
  page: bigint,
): Promise<Book> {
  requireCheck(!SANDBOX, "Use a local fork.");
  const { number: blockNumber, timestamp, hash } = await client.getBlock();
  const app = config.address,
    c = { address: app, abi, blockNumber };
  const [version, currency, decimals, count, openId, debts, cash, tokens] =
    await Promise.all([
      client.request({ method: "web3_clientVersion" }),
      client.readContract({ ...c, functionName: "USDC" }),
      client.readContract({
        address: usdc,
        abi: erc20Abi,
        blockNumber,
        functionName: "decimals",
      }),
      client.readContract({ ...c, functionName: "loanCount" }),
      client.readContract({ ...c, functionName: "openOffer", args: [owner] }),
      client.readContract({ ...c, functionName: "activeDebts", args: [owner] }),
      funds(usdc, owner, app, blockNumber),
      funds(compute, owner, app, blockNumber),
      checkChain(config, blockNumber),
    ]);
  requireCheck(
    /^anvil\//i.test(version) &&
      isAddressEqual(currency, usdc) &&
      decimals === 6,
    "Unexpected lending fork.",
  );
  const get = (id: bigint) =>
    client.readContract({ ...c, functionName: "getLoan", args: [id] });
  const end = count - page * pageSize;
  const ids = Array.from(
    { length: Number(end < pageSize ? end : pageSize) },
    (_, i) => end - BigInt(i),
  );
  const rows = await Promise.all(
    ids.map(async (id) => {
      const loan = await get(id);
      const funding =
        loan.status === 0
          ? await funds(usdc, loan.lender, app, blockNumber)
          : null;
      return {
        ...loan,
        id,
        funded:
          !!funding &&
          funding.balance >= loan.principal &&
          funding.allowance === loan.principal,
      };
    }),
  );
  const open = openId && (await get(openId)).status === 0 ? openId : 0n;
  requireCheck(
    (await client.getBlock({ blockNumber })).hash === hash,
    "Position changed. Refresh to review.",
  );
  return {
    owner,
    timestamp,
    count,
    open,
    debts,
    rows,
    USDC: cash,
    Compute: tokens,
  };
}

export function action(state: Book, r: Request) {
  if (r.kind === "revoke") {
    requireCheck(state[r.asset].allowance > 0n, "Approval changed.");
    return { asset: r.asset, value: 0n, label: "Revoke " + r.asset };
  }
  if (r.kind === "createOffer") {
    requireCheck(
      !state.open && !state.debts && r.terms.offerExpiry > state.timestamp,
      "Finish your other loans or refresh the offer.",
    );
    return payment(state, "USDC", r.terms.principal, "Publish offer");
  }
  const l = state.rows.find((x) => x.id === r.loan.id);
  requireCheck(
    l &&
      l.status === r.loan.status &&
      l.lender === r.loan.lender &&
      l.borrower === r.loan.borrower &&
      l.principal === r.loan.principal &&
      l.collateral === r.loan.collateral &&
      l.repayment === r.loan.repayment &&
      l.offerExpiry === r.loan.offerExpiry &&
      l.duration === r.loan.duration &&
      l.claimAt === r.loan.claimAt,
    "Position changed. Refresh to review.",
  );
  const lender = isAddressEqual(l.lender, state.owner),
    borrower = isAddressEqual(l.borrower, state.owner);
  if (r.kind === "cancelOffer" && lender && l.status === 0)
    return { label: "Cancel offer" };
  if (
    r.kind === "acceptOffer" &&
    l.status === 0 &&
    !lender &&
    (borrower || l.borrower === zeroAddress) &&
    l.funded &&
    !state.open
  )
    return payment(state, "Compute", l.collateral, "Accept loan");
  if (
    r.kind === "repayLoan" &&
    borrower &&
    l.status === 1 &&
    state.timestamp < l.claimAt
  )
    return payment(state, "USDC", l.repayment, "Repay loan");
  if (
    r.kind === "claimCollateral" &&
    lender &&
    l.status === 1 &&
    state.timestamp >= l.claimAt
  )
    return { label: "Claim collateral" };
  throw Error("Position changed. Refresh to review.");
}
function payment(state: Book, asset: Asset, value: bigint, label: string) {
  const { balance, allowance } = state[asset];
  requireCheck(
    value > 0n && value < maxUint256 && balance >= value,
    "You need more " + asset + " in this wallet.",
  );
  requireCheck(
    !allowance || allowance === value,
    "Revoke your previous " + asset + " approval first.",
  );
  return allowance ? { label } : { asset, value, label: "Approve " + asset };
}
export function buildFixedCall(
  app: Address,
  state: Book,
  r: Request,
): { to: Address; data: Hex } {
  const step = action(state, r);
  if (step.asset)
    return {
      to: step.asset === "Compute" ? compute : usdc,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [app, step.value],
      }),
    };
  if (r.kind === "revoke") throw Error("No approval.");
  if (r.kind === "createOffer") {
    const t = r.terms;
    return {
      to: app,
      data: encodeFunctionData({
        abi,
        functionName: r.kind,
        args: [
          t.principal,
          t.collateral,
          t.repayment,
          t.offerExpiry,
          t.duration,
          t.borrower,
        ],
      }),
    };
  }
  return {
    to: app,
    data: encodeFunctionData({ abi, functionName: r.kind, args: [r.loan.id] }),
  };
}
export async function submitFixed(
  config: Config,
  account: Account,
  state: Book,
  page: bigint,
  r: Request,
) {
  const expected = buildFixedCall(config.address, state, r);
  const fresh = await book(config, account.address, page);
  const call = buildFixedCall(config.address, fresh, r);
  requireCheck(
    isAddressEqual(state.owner, account.address) &&
      call.to === expected.to &&
      call.data === expected.data &&
      fresh.USDC.allowance === state.USDC.allowance &&
      fresh.Compute.allowance === state.Compute.allowance,
    "Approval changed.",
  );
  return sendLendingCall(config, account, call, true);
}
