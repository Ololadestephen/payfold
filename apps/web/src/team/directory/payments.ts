import { isAddressEqual } from "viem";
import { abi } from "../../abi";
import { amount } from "../../amounts";
import {
  client,
  checkChain,
  type Config,
  type Invoice,
} from "../../network/protocol";
import { reviewInvoices } from "../review";
import type { Invitation } from "./api";

const invoiceDuration = 7n * 24n * 60n * 60n;
const signingWindow = 5n * 60n;
export function matchesProposal(
  row: Invitation,
  invoice: Invoice,
  created: bigint,
) {
  const { terms } = invoice;
  const lifetime = terms.expiresAt - created;
  // The seven-day quote may be signed up to five minutes after preview.
  return (
    !!row.recipient &&
    isAddressEqual(invoice.recipient, row.recipient) &&
    invoice.predecessor === 0n &&
    terms.clientRef === row.reference &&
    isAddressEqual(terms.expectedPayer, row.payer) &&
    terms.shares === amount(row.shares) &&
    lifetime >= invoiceDuration - signingWindow &&
    lifetime <= invoiceDuration
  );
}
export async function payment(config: Config, row: Invitation) {
  if (!row.recipient || !row.reference) throw Error();
  const head = await client.getBlock();
  await checkChain(config, head.number);
  const id = await client.readContract({
    address: config.address,
    abi,
    functionName: "invoiceIdFor",
    args: [row.recipient, row.reference],
    blockNumber: head.number,
  });
  if (!id) return { status: "Awaiting invoice", draft: true };
  const logs = await client.getContractEvents({
    address: config.address,
    abi,
    eventName: "InvoiceCreated",
    args: { id, recipient: row.recipient },
    fromBlock: BigInt(config.deploymentBlock),
    toBlock: head.number,
    strict: true,
  });
  if (logs.length !== 1) throw Error();
  const block = await client.getBlock({ blockNumber: logs[0].blockNumber });
  if (block.hash !== logs[0].blockHash) throw Error();
  const {
    rows: [review],
  } = await reviewInvoices(config, [id], head);
  if (!("invoice" in review)) throw Error();
  if (!matchesProposal(row, review.invoice, block.timestamp))
    return { status: "Terms changed · review separately" };
  return { status: review.status, id };
}
