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
import {
  client,
  requireCheck,
  MAINNET,
  SANDBOX,
  type Config,
} from "../network/local";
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
  requireCheck(collateral >= 5n, "Collateral must be at least 5 base units.");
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
      kind:
        | "acceptOffer"
        | "repayLoan"
        | "cancelOffer"
        | "claimCollateral"
        | "extendGraceOnUsdcPause";
      loan: Listing;
    }
  | { kind: "withdrawRepayment"; to: Address; amount: bigint }
  | { kind: "revoke"; asset: Asset };
export type Book = {
  timestamp: bigint;
  owner: Address;
  count: bigint;
  rows: Listing[];
  open: bigint;
  debts: bigint;
  claimableUsdc?: bigint;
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
function readLoan(address: Address, blockNumber: bigint, id: bigint) {
  return client.readContract({
    address,
    abi,
    blockNumber,
    functionName: "getLoan",
    args: [id],
  });
}
async function readListing(
  app: Address,
  blockNumber: bigint,
  id: bigint,
): Promise<Listing> {
  const loan = await readLoan(app, blockNumber, id);
  const funding =
    loan.status === 0 ? await funds(usdc, loan.lender, app, blockNumber) : null;
  const funded =
    !!funding &&
    funding.balance >= loan.principal &&
    funding.allowance === loan.principal;
  return { ...loan, id, funded };
}
export async function book(
  config: Config,
  owner: Address,
  page: bigint,
): Promise<Book> {
  requireCheck(!SANDBOX, "Lending is unavailable here.");
  const { number: blockNumber, timestamp, hash } = await client.getBlock();
  const app = config.address,
    c = { address: app, abi, blockNumber };
  const [
    version,
    currency,
    decimals,
    count,
    openId,
    debts,
    claimableUsdc,
    cash,
    tokens,
  ] = await Promise.all([
    MAINNET ? null : client.request({ method: "web3_clientVersion" }),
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
    client.readContract({
      ...c,
      functionName: "claimableUsdc",
      args: [owner],
    }),
    funds(usdc, owner, app, blockNumber),
    funds(compute, owner, app, blockNumber),
    checkChain(config, blockNumber),
  ]);
  requireCheck(
    (MAINNET || /^anvil\//i.test(version ?? "")) &&
      isAddressEqual(currency, usdc) &&
      decimals === 6,
    "Unexpected lending network or token.",
  );
  const rows = await listingsForPage(app, blockNumber, count, page);
  const open =
    openId && (await readLoan(app, blockNumber, openId)).status === 0
      ? openId
      : 0n;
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
    claimableUsdc,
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
  if (r.kind === "withdrawRepayment") {
    requireCheck(
      r.amount > 0n &&
        (state.claimableUsdc ?? 0n) >= r.amount &&
        isAddress(r.to) &&
        r.to !== zeroAddress &&
        !isAddressEqual(r.to, usdc) &&
        !isAddressEqual(r.to, compute),
      "Enter a valid personal receiving wallet and available held USDC amount.",
    );
    return { label: "Withdraw held USDC" };
  }
  if (r.kind === "createOffer") {
    requireCheck(
      !state.open && !state.debts && r.terms.offerExpiry > state.timestamp,
      "Finish your other loans or refresh the offer.",
    );
    return payment(state, "USDC", r.terms.principal, "Publish offer");
  }
  const l = reviewedLoan(state.rows, r.loan);
  switch (r.kind) {
    case "cancelOffer":
      if (l.status === 0 && isAddressEqual(l.lender, state.owner))
        return { label: "Cancel offer" };
      break;
    case "acceptOffer":
      if (canBorrow(state, l))
        return payment(state, "Compute", l.collateral, "Accept loan");
      break;
    case "extendGraceOnUsdcPause":
      if (
        l.status === 1 &&
        isAddressEqual(l.borrower, state.owner) &&
        state.timestamp < l.claimAt &&
        l.claimAt < l.dueAt + 14n * day
      ) {
        requireCheck(
          state.USDC.balance >= l.repayment,
          "You need more USDC in this wallet.",
        );
        return { label: "Extend grace (USDC restricted)" };
      }
      break;
    case "repayLoan":
    case "claimCollateral":
      return settleAction(state, l, r.kind);
    default:
      throw Error("Unsupported loan action.");
  }
  throw Error("Position changed. Refresh to review.");
}
function settleAction(
  state: Book,
  loan: Listing,
  kind: "repayLoan" | "claimCollateral",
) {
  requireCheck(loan.status === 1, "Position changed. Refresh to review.");
  if (
    kind === "repayLoan" &&
    isAddressEqual(loan.borrower, state.owner) &&
    state.timestamp < loan.claimAt
  )
    return payment(state, "USDC", loan.repayment, "Repay loan");
  if (
    kind === "claimCollateral" &&
    (isAddressEqual(loan.lender, state.owner) ||
      isAddressEqual(loan.borrower, state.owner)) &&
    state.timestamp >= loan.claimAt
  )
    return { label: "Claim collateral" };
  throw Error("Position changed. Refresh to review.");
}
function canBorrow(state: Book, loan: Listing) {
  return (
    loan.status === 0 &&
    loan.funded &&
    !state.open &&
    !isAddressEqual(loan.lender, state.owner) &&
    (loan.borrower === zeroAddress ||
      isAddressEqual(loan.borrower, state.owner))
  );
}
function reviewedLoan(rows: Listing[], review: Listing) {
  const l = rows.find((x) => x.id === review.id);
  requireCheck(
    l &&
      l.status === review.status &&
      l.lender === review.lender &&
      l.borrower === review.borrower &&
      l.principal === review.principal &&
      l.collateral === review.collateral &&
      l.repayment === review.repayment &&
      l.offerExpiry === review.offerExpiry &&
      l.duration === review.duration &&
      l.claimAt === review.claimAt,
    "Position changed. Refresh to review.",
  );
  return l;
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
  if (r.kind === "withdrawRepayment") {
    requireCheck(
      !isAddressEqual(r.to, app) &&
        !isAddressEqual(r.to, usdc) &&
        !isAddressEqual(r.to, compute),
      "Choose a personal receiving wallet.",
    );
    return {
      to: app,
      data: encodeFunctionData({
        abi,
        functionName: "withdrawRepayment",
        args: [getAddress(r.to), r.amount],
      }),
    };
  }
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

function listingsForPage(
  app: Address,
  blockNumber: bigint,
  count: bigint,
  page: bigint,
) {
  const end = count - page * pageSize;
  const ids = Array.from(
    { length: Number(end < pageSize ? end : pageSize) },
    (_, i) => end - BigInt(i),
  );
  return Promise.all(ids.map((id) => readListing(app, blockNumber, id)));
}
