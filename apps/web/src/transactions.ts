import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isAddress,
  isHash,
  zeroHash,
  maxUint256,
  numberToHex,
  zeroAddress,
  type Address,
  type ContractFunctionArgs,
  type EIP1193Provider,
  type Hex,
} from "viem";
import { abi } from "./abi";
import {
  assets,
  checkChain,
  client,
  compute,
  preview,
  readInvoice,
  verifyReceipt,
  type Config,
  type Invoice,
} from "./protocol";

export type Terms = ContractFunctionArgs<
  typeof abi,
  "nonpayable",
  "createInvoice"
>[0];
export type Action =
  | { kind: "create"; terms: Terms }
  | { kind: "replace"; id: bigint; terms: Terms }
  | { kind: "cancel" | "approve" | "pay"; id: bigint };
type Call = { to: Address; data: Hex };
export type Attempt = {
  account: Address;
  action: Action;
  hash?: Hex;
  createdAt: number;
  call: Call;
  session: string;
  requestId: string;
};
type Outcome =
  | { status: "checking" | "reverted" | "allowance-observed" }
  | { status: "confirmed"; invoiceId: bigint };

function session(config: Config) {
  return `payfold:31337:${config.genesisHash}:${config.address}:`;
}

function attemptKey(scope: string, account: Address) {
  return scope + account.toLowerCase();
}

// Serialize actions as well as call data, so a reload can recover the exact
// reviewed clientRef even if the wallet never returned a transaction hash.
function save(attempt: Attempt) {
  localStorage.setItem(
    attemptKey(attempt.session, attempt.account),
    JSON.stringify(attempt, (_, value) =>
      typeof value === "bigint" ? `${value}n` : value,
    ),
  );
}

function positive(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n && value <= maxUint256;
}

function validTerms(terms: Terms) {
  return (
    (terms.mode === 0 || terms.mode === 1) &&
    positive(terms.shares) &&
    positive(terms.expiresAt) &&
    isHash(terms.clientRef) &&
    terms.clientRef !== zeroHash &&
    isAddress(terms.expectedPayer) &&
    isAddressEqual(terms.composite, compute) &&
    Array.isArray(terms.minimumOut) &&
    terms.minimumOut.length === (terms.mode === 0 ? 0 : assets.length) &&
    terms.minimumOut.every(positive)
  );
}

function approvalAmount(config: Config, call: Call) {
  if (!isAddressEqual(call.to, compute)) return;
  const decoded = decodeFunctionData({ abi: erc20Abi, data: call.data });
  if (decoded.functionName !== "approve") return;
  const [spender, amount] = decoded.args;
  if (
    isAddressEqual(spender, config.address) &&
    positive(amount) &&
    amount < maxUint256 &&
    call.data ===
      encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [spender, amount],
      })
  )
    return amount;
}

// Treat storage as untrusted. Neither invoice status nor payment success is persisted.
function consistent(config: Config, attempt: Attempt, key: string) {
  const {
    account,
    session: scope,
    action,
    hash,
    requestId,
    createdAt,
    call,
  } = attempt;
  if (
    !isAddress(account) ||
    account === zeroAddress ||
    scope !== session(config) ||
    key !== attemptKey(scope, account) ||
    !Number.isSafeInteger(createdAt) ||
    createdAt <= 0 ||
    typeof requestId !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(requestId) ||
    (hash !== undefined && (!isHash(hash) || hash === zeroHash)) ||
    "status" in attempt ||
    "status" in action ||
    "mode" in action ||
    !isAddress(call.to) ||
    typeof call.data !== "string"
  )
    return false;
  if (action.kind !== "create" && !positive(action.id)) return false;
  if (action.kind === "approve")
    return !("terms" in action) && approvalAmount(config, call) !== undefined;
  if (!isAddressEqual(call.to, config.address)) return false;
  if (action.kind === "create" || action.kind === "replace") {
    return (
      (action.kind !== "create" || !("id" in action)) &&
      validTerms(action.terms) &&
      !isAddressEqual(action.terms.expectedPayer, account) &&
      issueCall(config, action).data === call.data
    );
  }
  if ((action.kind !== "pay" && action.kind !== "cancel") || "terms" in action)
    return false;
  return (
    call.data ===
    encodeFunctionData({
      abi,
      functionName: action.kind === "pay" ? "pay" : "cancelInvoice",
      args: [action.id],
    })
  );
}

function restore(config: Config, key: string): Attempt | undefined {
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  try {
    const attempt = JSON.parse(raw, (_, value) =>
      typeof value === "string" && /^\d{1,78}n$/.test(value)
        ? BigInt(value.slice(0, -1))
        : value,
    );
    if (consistent(config, attempt, key)) return attempt;
  } catch {
    // The same blocker covers unreadable JSON and invalid ABI shapes.
  }
  throw Error(
    "Cannot verify a saved wallet request. Check wallet history before retrying.",
  );
}

function clear(config: Config, attempt: Attempt) {
  const key = attemptKey(attempt.session, attempt.account);
  if (restore(config, key)?.requestId === attempt.requestId)
    localStorage.removeItem(key);
}

export function pending(config: Config): Attempt[] {
  const result: Attempt[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(session(config))) continue;
    const attempt = restore(config, key);
    if (attempt) result.push(attempt);
  }
  return result;
}

function sameTerms(expected: Terms, actual: Terms) {
  return (
    isAddressEqual(expected.composite, actual.composite) &&
    isAddressEqual(expected.expectedPayer, actual.expectedPayer) &&
    expected.clientRef.toLowerCase() === actual.clientRef.toLowerCase() &&
    expected.mode === actual.mode &&
    expected.shares === actual.shares &&
    expected.expiresAt === actual.expiresAt &&
    expected.minimumOut.length === actual.minimumOut.length &&
    expected.minimumOut.every((amount, i) => amount === actual.minimumOut[i])
  );
}

function issueCall(
  config: Config,
  action: Extract<Action, { terms: Terms }>,
): Call {
  if (!validTerms(action.terms)) throw Error("Invalid invoice terms.");
  const data =
    action.kind === "create"
      ? encodeFunctionData({
          abi,
          functionName: "createInvoice",
          args: [action.terms],
        })
      : encodeFunctionData({
          abi,
          functionName: "replaceInvoice",
          args: [action.id, action.terms],
        });
  const decoded = decodeFunctionData({ abi, data });
  const matches =
    action.kind === "create"
      ? decoded.functionName === "createInvoice" &&
        sameTerms(action.terms, decoded.args[0])
      : decoded.functionName === "replaceInvoice" &&
        decoded.args[0] === action.id &&
        sameTerms(action.terms, decoded.args[1]);
  if (!matches) throw Error("Invoice terms changed. Review again.");
  return { to: config.address, data };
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
): Promise<Call> {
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
    client.readContract({
      address: compute,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
      blockNumber,
    }),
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
  if (action.kind === "approve") {
    if (allowed >= terms.shares || terms.shares === maxUint256)
      throw Error("Approval is unnecessary or unsafe.");
    return {
      to: compute,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [config.address, terms.shares],
      }),
    };
  }
  if (allowed < terms.shares) throw Error("Approval required.");
  return {
    to: config.address,
    data: encodeFunctionData({ abi, functionName: "pay", args: [action.id] }),
  };
}

async function prepare(config: Config, account: Address, action: Action) {
  const { number: blockNumber, hash: blockHash } = await client.getBlock();
  if (!isHash(blockHash) || blockHash === zeroHash)
    throw Error("Invalid local block. Check conditions again.");
  await checkChain(config, blockNumber);
  let call: Call;
  if ("terms" in action) {
    call = issueCall(config, action);
  } else if (action.kind === "cancel") {
    call = {
      to: config.address,
      data: encodeFunctionData({
        abi,
        functionName: "cancelInvoice",
        args: [action.id],
      }),
    };
  } else {
    const invoice = await readInvoice(config, action.id, blockNumber);
    if (invoice.status !== 0) throw Error("This invoice is no longer open.");
    call = await payerCall(config, account, invoice, action, blockNumber);
  }
  const request = { ...call, account, blockNumber };
  const { data } = await client.call(request);
  if (
    action.kind === "approve" &&
    (!data ||
      !decodeFunctionResult({ abi: erc20Abi, functionName: "approve", data }))
  ) {
    throw Error("Approval simulation failed.");
  }
  const gas = await client.estimateGas(request);
  return { call, gas, blockNumber, blockHash };
}

export async function simulate(
  config: Config,
  account: Address,
  action: Action,
): Promise<bigint> {
  return (await prepare(config, account, action)).gas;
}

async function checkWallet(
  config: Config,
  provider: EIP1193Provider,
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
  if (Number(chainId) !== 31337 || deployment?.hash !== config.genesisHash)
    throw Error("Select this local Anvil fork.");
  if (!accounts[0] || !isAddressEqual(accounts[0], account))
    throw Error("Wallet account changed. Review again.");
}

export async function submit(
  config: Config,
  provider: EIP1193Provider,
  account: Address,
  action: Action,
  onUpdate: (attempt: Attempt) => void,
): Promise<Attempt> {
  const key = attemptKey(session(config), account);
  const reviewed = structuredClone(action);
  const send = async () => {
    if (restore(config, key))
      throw Error("Checking an earlier transaction. Do not retry.");
    const { call, blockNumber, blockHash, gas } = await prepare(
      config,
      account,
      reviewed,
    );
    await checkWallet(config, provider, account);
    const head = await client.getBlock();
    if (head.number !== blockNumber || head.hash !== blockHash)
      throw Error("Chain head changed. Check conditions again.");
    if (restore(config, key))
      throw Error("Another transaction is already pending.");
    let attempt: Attempt = {
      call,
      account,
      action: reviewed,
      session: session(config),
      requestId: crypto.randomUUID(),
      createdAt: Date.now(),
    };
    save(attempt);
    onUpdate(attempt);
    let hash: Hex;
    try {
      // One direct request only. Never retry a wallet write after transport failure.
      hash = await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: account, ...call, gas: numberToHex(gas + gas / 5n) }],
      });
    } catch (error) {
      if (error instanceof Object && "code" in error) {
        if (error.code === 4001 || error.code === 4100) {
          clear(config, attempt);
          throw Error(
            error.code === 4001
              ? "Wallet request rejected."
              : "Wallet permission denied. Check this site's account and network permissions in your wallet.",
          );
        }
      }
      return attempt;
    }
    if (!isHash(hash) || hash === zeroHash) return attempt;
    attempt = { ...attempt, hash };
    save(attempt);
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
    tx.value !== 0n
  )
    return "checking";
  return receipt.status;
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
  if ("terms" in action) {
    const id = await client.readContract({
      abi,
      address: config.address,
      functionName: "invoiceIdFor",
      args: [account, action.terms.clientRef],
      blockNumber,
    });
    if (!id) return { status: "checking" };
    const created = await readInvoice(config, id, blockNumber);
    if (
      !isAddressEqual(created.recipient, account) ||
      !sameTerms(created.terms, action.terms) ||
      created.predecessor !== (action.kind === "replace" ? action.id : 0n)
    )
      return { status: "checking" };
    return { status: "confirmed", invoiceId: id };
  }
  const invoice = await readInvoice(config, action.id, blockNumber);
  if (action.kind === "approve") {
    const allowed = await allowance(config, account, blockNumber);
    if (
      approvalAmount(config, attempt.call) !== invoice.terms.shares ||
      (!hash && allowed !== invoice.terms.shares)
    )
      return { status: "checking" };
    if (!hash) return { status: "allowance-observed" };
  } else if (action.kind === "cancel") {
    if (invoice.status !== 2 || !isAddressEqual(invoice.recipient, account))
      return { status: "checking" };
  } else {
    if (invoice.status !== 1 || !isAddressEqual(invoice.paidBy, account))
      return { status: "checking" };
    const verified = await verifyReceipt(config, action.id, invoice);
    if (hash && verified.hash !== hash) return { status: "checking" };
  }
  return { status: "confirmed", invoiceId: action.id };
}

export async function reconcile(
  config: Config,
  attempt: Attempt,
): Promise<Outcome> {
  const checking: Outcome = { status: "checking" };
  if (attempt.session !== session(config)) return checking;
  const key = attemptKey(attempt.session, attempt.account);
  const check = async () => {
    // Another tab may have saved a hash, cleared this request or started a new one.
    const current = restore(config, key);
    if (current?.requestId !== attempt.requestId) return checking;
    const outcome = await resolveAttempt(config, current);
    if (outcome.status !== "checking") clear(config, current);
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
