import {
  type BatchAction,
  prepareBatch,
  batchStep,
  batchAllowance,
  verifyBatch,
} from "./batch";
import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isHash,
  zeroHash,
  zeroAddress,
  maxUint256,
  numberToHex,
  type Address,
  type Hex,
} from "viem";
import { abi } from "../abi";
import type { WalletRequests } from "../account";
import { assertSufficientGas, checkNativeFeeFunds } from "../network/gas";
import { LOCAL_CHAIN_ID } from "../network/local";
import {
  checkChain,
  client,
  compute,
  preview,
  readInvoice,
  verifyReceipt,
  type Config,
  type Invoice,
} from "../network/protocol";

import {
  approvalAmount,
  invoiceCall,
  isRevocationCall,
  issueCall,
  sameTerms,
  type Action,
  type Attempt,
  type Call,
  type Terms,
} from "./actions";
import {
  attemptKey,
  requireIdleWallet,
  attemptScope,
  clearAttempt,
  readAttempt,
  saveAttempt,
} from "./journal";

export type { Action, Attempt, Terms } from "./actions";

export type Outcome =
  | { status: "batch-confirmed"; hash: Hex }
  | { status: "checking" | "reverted" | "allowance-observed" }
  | { status: "confirmed"; invoiceId: bigint };

function shareBalance(account: Address, blockNumber: bigint) {
  return client.readContract({
    address: compute,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account],
    blockNumber,
  });
}

function approvalCall(config: Config, shares: bigint): Call {
  return {
    to: compute,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [config.address, shares],
    }),
  };
}

function allowance(config: Config, account: Address, blockNumber: bigint) {
  return client.readContract({
    address: compute,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account, config.address],
    blockNumber,
  });
}

async function payerCall(
  config: Config,
  account: Address,
  invoice: Invoice,
  action: Action & { id: bigint },
  blockNumber: bigint,
): Promise<{ call: Call; allowed: bigint }> {
  const { terms, recipient } = invoice;
  if (isAddressEqual(account, recipient))
    throw Error("Recipients cannot pay their own invoices.");
  if (
    !isAddressEqual(terms.expectedPayer, zeroAddress) &&
    !isAddressEqual(terms.expectedPayer, account)
  ) {
    throw Error("This invoice is assigned to another payer.");
  }
  const [balance, allowed, estimate] = await Promise.all([
    shareBalance(account, blockNumber),
    allowance(config, account, blockNumber),
    terms.mode === 1 ? preview(terms.shares, blockNumber) : [],
  ]);
  if (
    terms.minimumOut.length !== estimate.length ||
    estimate.some((q, i) => q < terms.minimumOut[i])
  ) {
    throw Error("Below invoice minimum.");
  }
  if (balance < terms.shares) throw Error("Insufficient shares.");
  if (action.kind === "revoke") {
    if (allowed === 0n) throw Error("No approval to clear.");
    if (allowed === terms.shares)
      throw Error("Approval already matches this invoice.");
    return { call: approvalCall(config, 0n), allowed };
  }
  if (action.kind === "approve") {
    if (allowed === terms.shares || terms.shares === maxUint256)
      throw Error("Approval is unnecessary or unsafe.");
    if (allowed > 0n)
      throw Error(
        "Clear your existing Compute approval before approving this exact amount.",
      );
    return { call: approvalCall(config, terms.shares), allowed };
  }
  if (allowed < terms.shares) throw Error("Approval required.");
  if (allowed > terms.shares)
    throw Error(
      "Your current approval exceeds this invoice. Clear it before approving the exact amount.",
    );
  return {
    call: invoiceCall(
      config,
      "pay",
      action.id,
      action.kind === "pay" ? (action.nativeGift ?? 0n) : 0n,
    ),
    allowed,
  };
}

async function prepare(
  config: Config,
  account: Address,
  action: Action,
  atBlock?: { number: bigint; hash: Hex },
) {
  const { number: blockNumber, hash: blockHash } =
    atBlock ?? (await client.getBlock());
  if (!isHash(blockHash) || blockHash === zeroHash)
    throw Error("Invalid block. Check conditions again.");
  await checkChain(config, blockNumber);
  let call: Call;
  let allowed: bigint | undefined;
  if (action.kind === "batch") {
    call = await prepareBatch(config, account, action, blockNumber);
    allowed = action.allowed;
  } else if ("terms" in action) {
    call = issueCall(config, action);
  } else if (action.kind === "cancel") {
    call = invoiceCall(config, "cancel", action.id);
  } else {
    const invoice = await readInvoice(config, action.id, blockNumber);
    if (invoice.status !== 0) throw Error("This invoice is no longer open.");
    ({ call, allowed } = await payerCall(
      config,
      account,
      invoice,
      action,
      blockNumber,
    ));
  }
  const request = {
    to: call.to,
    data: call.data,
    ...(call.value ? { value: call.value } : {}),
    account,
    blockNumber,
  };
  const { data } = await client.call(request);
  if (
    (action.kind === "approve" ||
      action.kind === "revoke" ||
      (action.kind === "batch" && batchStep(action) !== "pay")) &&
    (!data ||
      !decodeFunctionResult({ abi: erc20Abi, functionName: "approve", data }))
  ) {
    throw Error("Approval simulation failed.");
  }
  const gas = await client.estimateGas(request);
  const feeCheck = await checkNativeFeeFunds(
    account,
    gas,
    call.value ?? 0n,
    blockNumber,
  );
  assertSufficientGas(feeCheck.status);
  return { call, gas, blockNumber, blockHash, allowed };
}

export async function simulate(
  config: Config,
  account: Address,
  action: Action,
): Promise<bigint> {
  return (await prepare(config, account, action)).gas;
}

const WALLET_REJECTED = 4001;
const WALLET_UNAUTHORIZED = 4100;

export async function checkWallet(
  config: Config,
  provider: WalletRequests,
  account: Address,
) {
  const [chainId, accounts, deployment] = await Promise.all([
    provider.request({ method: "eth_chainId" }),
    provider.request({ method: "eth_accounts" }),
    provider.request({
      method: "eth_getBlockByNumber",
      params: [numberToHex(BigInt(config.deploymentBlock)), false],
    }),
  ]);
  if (
    Number(chainId) !== LOCAL_CHAIN_ID ||
    deployment?.hash !== config.deploymentBlockHash
  )
    throw Error(
      import.meta.env.MODE === "mainnet"
        ? "Select Elysium mainnet."
        : "Select this local Anvil fork.",
    );
  if (!accounts[0] || !isAddressEqual(accounts[0], account))
    throw Error("Wallet account changed. Review again.");
}

export async function submit(
  config: Config,
  provider: WalletRequests,
  account: Address,
  action: Action,
  onUpdate: (attempt: Attempt) => void,
): Promise<Attempt> {
  const key = attemptKey(config, account);
  const reviewed = structuredClone(action);
  const send = async () => {
    requireIdleWallet(config, account);
    await checkWallet(config, provider, account);
    const prepared = await prepare(config, account, reviewed);
    const [canonical, head, preparedNonce, pendingNonce] = await Promise.all([
      client.getBlock({ blockNumber: prepared.blockNumber }),
      client.getBlock(),
      client.getTransactionCount({
        address: account,
        blockNumber: prepared.blockNumber,
      }),
      client.getTransactionCount({ address: account, blockTag: "pending" }),
    ]);
    if (
      canonical.number !== prepared.blockNumber ||
      canonical.hash !== prepared.blockHash ||
      !isHash(head.hash) ||
      head.hash === zeroHash ||
      head.number < prepared.blockNumber ||
      (head.number === prepared.blockNumber &&
        head.hash !== prepared.blockHash)
    )
      throw Error("Chain head changed. Check conditions again.");
    if (
      !Number.isSafeInteger(preparedNonce) ||
      preparedNonce < 0 ||
      pendingNonce !== preparedNonce
    )
      throw Error(
        "This wallet already has a pending transaction. Check conditions again.",
      );
    let active = prepared;
    if (head.number > prepared.blockNumber) {
      const fresh = await prepare(config, account, reviewed, head);
      const [freshCanonical, freshNonce, freshPendingNonce] = await Promise.all(
        [
          client.getBlock({ blockNumber: fresh.blockNumber }),
          client.getTransactionCount({
            address: account,
            blockNumber: fresh.blockNumber,
          }),
          client.getTransactionCount({ address: account, blockTag: "pending" }),
        ],
      );
      if (
        freshCanonical.number !== fresh.blockNumber ||
        freshCanonical.hash !== fresh.blockHash
      )
        throw Error("Chain head changed. Check conditions again.");
      if (freshNonce !== preparedNonce || freshPendingNonce !== freshNonce)
        throw Error(
          "This wallet already has a pending transaction. Check conditions again.",
        );
      if (
        fresh.allowed !== prepared.allowed ||
        fresh.call.to !== prepared.call.to ||
        fresh.call.data !== prepared.call.data ||
        (fresh.call.value ?? 0n) !== (prepared.call.value ?? 0n)
      )
        throw Error("Transaction conditions changed. Check conditions again.");
      active = fresh;
    }
    const { call, gas } = active;
    if (readAttempt(config, account))
      throw Error("Another transaction is already pending.");
    let attempt: Attempt = {
      call,
      account,
      action: reviewed,
      session: attemptScope(config),
      requestId: crypto.randomUUID(),
      createdAt: Date.now(),
    };
    saveAttempt(attempt);
    onUpdate(attempt);
    let hash: Hex;
    try {
      // One direct request only. Never retry a wallet write after transport failure.
      hash = await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: account,
            to: call.to,
            data: call.data,
            ...(call.value ? { value: numberToHex(call.value) } : {}),
            nonce: numberToHex(preparedNonce),
            gas: numberToHex(gas + gas / 5n),
          },
        ],
      });
    } catch (error) {
      if (error instanceof Object && "code" in error) {
        if (
          error.code === WALLET_REJECTED ||
          error.code === WALLET_UNAUTHORIZED
        ) {
          clearAttempt(config, attempt);
          throw Error(
            error.code === WALLET_REJECTED
              ? "Wallet request rejected."
              : "Wallet permission denied. Check this site's account and network permissions in your wallet.",
          );
        }
      }
      return attempt;
    }
    if (!isHash(hash) || hash === zeroHash) return attempt;
    attempt = { ...attempt, hash };
    saveAttempt(attempt);
    onUpdate(attempt);
    return attempt;
  };
  // Prevent two tabs from checking then prompting simultaneously.
  if (!globalThis.navigator?.locks) return send();
  return navigator.locks.request(key, { ifAvailable: true }, (lock) => {
    if (!lock) throw Error("Another wallet request is in progress.");
    return send();
  });
}

async function receiptStatus(attempt: Attempt & { hash: Hex }) {
  const [receipt, tx] = await Promise.all([
    client.getTransactionReceipt({ hash: attempt.hash }),
    client.getTransaction({ hash: attempt.hash }),
  ]);
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  if (
    block.hash !== receipt.blockHash ||
    tx.blockHash !== block.hash ||
    receipt.transactionHash !== attempt.hash ||
    tx.hash !== attempt.hash ||
    block.transactions[receipt.transactionIndex] !== attempt.hash ||
    !tx.to ||
    !isAddressEqual(tx.to, attempt.call.to) ||
    !isAddressEqual(tx.from, attempt.account) ||
    tx.input !== attempt.call.data ||
    tx.value !== (attempt.call.value ?? 0n)
  )
    return "checking";
  return receipt.status;
}

async function resolveIssue(
  config: Config,
  attempt: Attempt,
  terms: Terms,
  predecessor: bigint,
  blockNumber: bigint,
): Promise<Outcome> {
  const { account } = attempt;
  const invoiceId = await client.readContract({
    abi,
    address: config.address,
    functionName: "invoiceIdFor",
    args: [account, terms.clientRef],
    blockNumber,
  });
  if (invoiceId) {
    const created = await readInvoice(config, invoiceId, blockNumber);
    if (
      isAddressEqual(created.recipient, account) &&
      sameTerms(created.terms, terms) &&
      created.predecessor === predecessor
    )
      return { status: "confirmed", invoiceId };
  }
  return { status: "checking" };
}

async function resolveApproval(
  config: Config,
  attempt: Attempt,
  invoice: Invoice,
  invoiceId: bigint,
  blockNumber: bigint,
): Promise<Outcome> {
  if (approvalAmount(config, attempt.call) === invoice.terms.shares) {
    if (attempt.hash) return { status: "confirmed", invoiceId };
    if (
      (await allowance(config, attempt.account, blockNumber)) ===
      invoice.terms.shares
    )
      return { status: "allowance-observed" };
  }
  return { status: "checking" };
}

async function resolveBatch(
  config: Config,
  attempt: Attempt,
  action: BatchAction,
  blockNumber: bigint,
): Promise<Outcome> {
  const { account, hash } = attempt;
  const step = batchStep(action);
  if (step === "pay") {
    const verified = await verifyBatch(
      config,
      account,
      action,
      blockNumber,
      hash,
    );
    if (
      !hash &&
      (await receiptStatus({ ...attempt, hash: verified })) !== "success"
    )
      return { status: "checking" };
    return { status: "batch-confirmed", hash: verified };
  }
  if (hash) return { status: "batch-confirmed", hash };
  const observed = await batchAllowance(config, account, blockNumber);
  return {
    status:
      observed === (step === "approve" ? action.total : 0n)
        ? "allowance-observed"
        : "checking",
  };
}

async function resolveAttempt(
  config: Config,
  attempt: Attempt,
): Promise<Outcome> {
  const { account, action, hash } = attempt;
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  await checkChain(config, blockNumber);
  if (hash) {
    const status = await receiptStatus({ ...attempt, hash });
    if (status !== "success") return { status };
  }
  if ("terms" in action)
    return resolveIssue(
      config,
      attempt,
      action.terms,
      action.kind === "replace" ? action.id : 0n,
      blockNumber,
    );

  if (action.kind === "batch")
    return resolveBatch(config, attempt, action, blockNumber);
  const invoiceId = action.id;
  const invoice = await readInvoice(config, invoiceId, blockNumber);
  switch (action.kind) {
    case "approve":
      return resolveApproval(config, attempt, invoice, invoiceId, blockNumber);
    case "revoke":
      if (isRevocationCall(config, attempt.call)) {
        if (attempt.hash) return { status: "confirmed", invoiceId };
        if ((await allowance(config, attempt.account, blockNumber)) === 0n)
          return { status: "allowance-observed" };
      }
      return { status: "checking" };
    case "cancel":
      return invoice.status === 2 && isAddressEqual(invoice.recipient, account)
        ? { status: "confirmed", invoiceId }
        : { status: "checking" };
    case "pay":
      if (invoice.status === 1 && isAddressEqual(invoice.paidBy, account)) {
        const verified = await verifyReceipt(config, invoiceId, invoice);
        if (!hash || verified.hash === hash)
          return { status: "confirmed", invoiceId };
      }
      return { status: "checking" };
    default:
      return { status: "checking" };
  }
}

// Other tabs can clear the shared journal after verifying an issue. The tab
// that requested it can still look up those exact terms using its clientRef.
export async function recoverIssuance(config: Config, attempt: Attempt) {
  if (!("terms" in attempt.action) || attempt.session !== attemptScope(config))
    return;
  try {
    const outcome = await resolveAttempt(config, attempt);
    if (outcome.status === "confirmed" || outcome.status === "reverted")
      return outcome;
  } catch {
    // The origin can try the read again. This path cannot submit a transaction.
  }
}

export async function reconcile(
  config: Config,
  attempt: Attempt,
): Promise<Outcome> {
  const checking: Outcome = { status: "checking" };
  if (attempt.session !== attemptScope(config)) return checking;
  const key = attemptKey(config, attempt.account);
  const check = async () => {
    // Another tab may have saved a hash, cleared this request or started a new one.
    const current = readAttempt(config, attempt.account);
    if (current?.requestId !== attempt.requestId) return checking;
    const outcome = await resolveAttempt(config, current);
    if (outcome.status !== "checking") clearAttempt(config, current);
    return outcome;
  };
  try {
    const locks = globalThis.navigator?.locks;
    if (!locks) return await check();
    return await locks.request(key, { ifAvailable: true }, (lock) =>
      lock ? check() : checking,
    );
  } catch {
    // Missing, pruned, unavailable or inconsistent evidence cannot prove success.
    return checking;
  }
}
