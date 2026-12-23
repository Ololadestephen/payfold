import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isAddress,
  isHash,
  zeroHash,
  maxUint256,
  type Address,
  type ContractFunctionArgs,
  type Hex,
} from "viem";
import { abi } from "../abi";
import { assets, compute, type Config } from "../network/protocol";

export type Terms = ContractFunctionArgs<
  typeof abi,
  "nonpayable",
  "createInvoice"
>[0];
export type Action =
  | import("./batch").BatchAction
  | { kind: "create"; terms: Terms }
  | { kind: "replace"; id: bigint; terms: Terms }
  | { kind: "cancel" | "approve" | "revoke"; id: bigint }
  | { kind: "pay"; id: bigint; nativeGift?: bigint };
export type Call = { to: Address; data: Hex; value?: bigint };
export type Attempt = {
  account: Address;
  action: Action;
  hash?: Hex;
  createdAt: number;
  call: Call;
  session: string;
  requestId: string;
};
export function positive(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n && value <= maxUint256;
}

export function validTerms(terms: Terms) {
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

export function approvalAmount(config: Config, call: Call) {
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

export function isRevocationCall(config: Config, call: Call) {
  return (
    isAddressEqual(call.to, compute) &&
    (call.value ?? 0n) === 0n &&
    call.data ===
      encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [config.address, 0n],
      })
  );
}

export function sameTerms(expected: Terms, actual: Terms) {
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

export function issueCall(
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

export function invoiceCall(
  config: Config,
  kind: "pay" | "cancel",
  id: bigint,
  nativeGift = 0n,
): Call {
  if (kind === "pay" && nativeGift > 0n) {
    if (nativeGift > maxUint256) throw Error("Invalid HYPE gift amount.");
    return {
      to: config.address,
      data: encodeFunctionData({
        abi,
        functionName: "payWithGas",
        args: [id, nativeGift],
      }),
      value: nativeGift,
    };
  }
  const data =
    kind === "pay"
      ? encodeFunctionData({ abi, functionName: "pay", args: [id] })
      : encodeFunctionData({ abi, functionName: "cancelInvoice", args: [id] });
  return { to: config.address, data };
}
