import { maxUint256 } from "viem";
import type { Config } from "./protocol";

export function invoiceLink(config: Config, id: bigint) {
  return `#/invoice/31337/${config.address}/${config.genesisHash}/${id}`;
}

export type Route =
  | { page: "invoice" | "replace"; id: bigint }
  | { page: "create" | "invalid"; id?: never };

export function routeFor(config: Config, hash: string): Route {
  if (!hash) return { page: "invoice", id: BigInt(config.invoiceId) };
  if (hash === "#/create") return { page: "create" };
  const match = hash.match(
    /^#\/invoice\/31337\/(0x[a-fA-F0-9]{40})\/(0x[a-fA-F0-9]{64})\/([1-9]\d{0,77})(\/replace)?$/,
  );
  if (
    !match ||
    match[1].toLowerCase() !== config.address.toLowerCase() ||
    match[2] !== config.genesisHash ||
    BigInt(match[3]) > maxUint256
  )
    return { page: "invalid" };
  return { page: match[4] ? "replace" : "invoice", id: BigInt(match[3]) };
}
