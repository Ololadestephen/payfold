import {
  decodeFunctionData,
  isAddressEqual,
  isHash,
  numberToHex,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import type { Account } from "../../account";
import { client, type Config } from "../../network/local";
import {
  attemptKey,
  requireIdleWallet,
  redemptionKey,
} from "../../settlement/journal";
import { checkWallet } from "../../settlement/transactions";
import {
  prepareRedemption,
  redemptionAbi,
  redemptionCall,
  type RedemptionTerms,
  type RedemptionOrigin,
} from "./redemption";

const walletRejected = 4001;

export type RedemptionAttempt = {
  terms: RedemptionTerms;
  hash?: Hex;
  origin?: RedemptionOrigin;
  stored: string;
};

type StoredOrigin = { block: string; hash: Hex; nonce: number };

function parseOrigin(origin: StoredOrigin): RedemptionOrigin {
  if (
    typeof origin.block !== "string" ||
    !/^[0-9]{1,24}$/.test(origin.block) ||
    !isHash(origin.hash) ||
    origin.hash === zeroHash ||
    !Number.isSafeInteger(origin.nonce) ||
    origin.nonce < 0
  )
    throw Error("Invalid redemption origin.");
  return { ...origin, block: BigInt(origin.block) };
}

export function clearRedemption(config: Config, attempt: RedemptionAttempt) {
  const key = redemptionKey(config, attempt.terms.holder);
  if (localStorage.getItem(key) === attempt.stored)
    localStorage.removeItem(key);
}

export function readRedemption(
  config: Config,
  holder: Address,
): RedemptionAttempt | undefined {
  const stored = localStorage.getItem(redemptionKey(config, holder));
  if (!stored) return;
  try {
    const { data, hash, origin } = JSON.parse(stored) as {
      data: Hex;
      hash?: Hex;
      origin?: StoredOrigin;
    };
    const {
      args: [shares, to, skipMask, floors],
    } = decodeFunctionData({ abi: redemptionAbi, data });
    const terms = { holder, shares, floors };
    if (
      !isAddressEqual(holder, to) ||
      skipMask !== 0n ||
      redemptionCall(terms).data !== data ||
      (hash !== undefined && (!isHash(hash) || hash === zeroHash))
    )
      throw Error("The saved redemption request could not be read.");
    return {
      terms,
      hash,
      origin: origin === undefined ? undefined : parseOrigin(origin),
      stored,
    };
  } catch {
    throw Error("The saved redemption request could not be read.");
  }
}

export async function submitRedemption(
  config: Config,
  account: Account,
  terms: RedemptionTerms,
) {
  if (!isAddressEqual(account.address, terms.holder))
    throw Error("Connect the holder wallet.");
  const key = redemptionKey(config, terms.holder);
  async function send() {
    requireIdleWallet(config, terms.holder);
    await checkWallet(config, account.provider, terms.holder);
    const prepared = await prepareRedemption(config, terms);
    const [canonical, head, nonce, pendingNonce] = await Promise.all([
      client.getBlock({ blockNumber: prepared.blockNumber }),
      client.getBlock(),
      client.getTransactionCount({
        address: terms.holder,
        blockNumber: prepared.blockNumber,
      }),
      client.getTransactionCount({
        address: terms.holder,
        blockTag: "pending",
      }),
    ]);
    if (
      !isHash(prepared.blockHash) ||
      prepared.blockHash === zeroHash ||
      canonical.number !== prepared.blockNumber ||
      canonical.hash !== prepared.blockHash ||
      !isHash(head.hash) ||
      head.hash === zeroHash ||
      head.number < prepared.blockNumber ||
      (head.number === prepared.blockNumber &&
        head.hash !== prepared.blockHash)
    )
      throw Error("The chain changed during simulation. Review again.");
    if (!Number.isSafeInteger(nonce) || nonce < 0 || pendingNonce !== nonce)
      throw Error("This wallet already has a pending transaction.");
    let active = prepared;
    if (head.number > prepared.blockNumber) {
      const fresh = await prepareRedemption(config, terms, head);
      const [freshCanonical, freshNonce, freshPendingNonce] = await Promise.all(
        [
          client.getBlock({ blockNumber: fresh.blockNumber }),
          client.getTransactionCount({
            address: terms.holder,
            blockNumber: fresh.blockNumber,
          }),
          client.getTransactionCount({
            address: terms.holder,
            blockTag: "pending",
          }),
        ],
      );
      if (
        freshCanonical.number !== fresh.blockNumber ||
        freshCanonical.hash !== fresh.blockHash ||
        fresh.call.to !== prepared.call.to ||
        fresh.call.data !== prepared.call.data
      )
        throw Error("The chain changed during simulation. Review again.");
      if (freshNonce !== nonce || freshPendingNonce !== freshNonce)
        throw Error("This wallet already has a pending transaction.");
      active = fresh;
    }
    const origin = {
      block: active.blockNumber.toString(),
      hash: active.blockHash,
      nonce,
    };
    localStorage.setItem(
      key,
      JSON.stringify({ data: active.call.data, origin }),
    );
    let hash: Hex;
    try {
      hash = await account.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: terms.holder,
            ...active.call,
            nonce: numberToHex(nonce),
            gas: numberToHex(active.gas + active.gas / 5n),
          },
        ],
      });
    } catch (error) {
      if (
        error instanceof Object &&
        "code" in error &&
        error.code === walletRejected
      ) {
        localStorage.removeItem(key);
        throw Error("Wallet request rejected.");
      }
      return;
    }
    if (!isHash(hash) || hash === zeroHash) return;
    localStorage.setItem(
      key,
      JSON.stringify({ data: active.call.data, hash, origin }),
    );
  }
  if (!navigator.locks) return send();
  return navigator.locks.request(
    attemptKey(config, terms.holder),
    { ifAvailable: true },
    (lock) => {
      if (!lock) throw Error("Another wallet request is in progress.");
      return send();
    },
  );
}
