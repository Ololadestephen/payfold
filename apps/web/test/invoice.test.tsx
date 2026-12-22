// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InvoiceCard } from "../src/invoice/card";
import { localAccount } from "../src/account";
import { invoiceLink } from "../src/links";
import { compute } from "../src/network/protocol";
import { config, openInvoice } from "./localFixture";
import { installDialogShim } from "./dom";

beforeAll(installDialogShim);

afterEach(cleanup);

function invoiceProps() {
  return {
    config,
    id: 2n,
    connect: vi.fn(),
    session: {
      blocked: false,
      send: vi.fn(),
      refresh: vi.fn(),
      setMessage: vi.fn(),
    },
  };
}

describe("invoice card", () => {
  it("links to the successor and hides a stale payment action on a replaced invoice", () => {
    const props = invoiceProps();
    render(
      <InvoiceCard
        {...props}
        account={localAccount(config, "payer")}
        data={{
          invoice: { ...openInvoice(compute), status: 3, successor: 4n },
          block: 21n,
          action: "pay",
        }}
      />,
    );
    expect(
      screen
        .getByRole("link", { name: "Review new invoice" })
        .getAttribute("href"),
    ).toBe(invoiceLink(config, 4n));
    expect(screen.queryByRole("button", { name: "Pay invoice" })).toBeNull();
    expect(props.session.send).not.toHaveBeenCalled();
  });

  it("withholds paid and received labels until a walletless receipt is verified", () => {
    const props = invoiceProps();
    const invoice = {
      ...openInvoice(compute),
      status: 1,
      paidBy: config.payer,
      settlementBlock: 20n,
    };
    const { rerender } = render(
      <InvoiceCard
        {...props}
        data={{ invoice, block: 21n, failure: "Unable to verify settlement." }}
      />,
    );
    expect(screen.getByText("Unverified")).toBeDefined();
    expect(screen.queryByText("Settlement verified")).toBeNull();
    expect(screen.queryByText("Recipient received")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Verify settlement" }));
    expect(props.session.refresh).toHaveBeenCalledOnce();

    rerender(
      <InvoiceCard
        {...props}
        data={{
          invoice,
          block: 21n,
          receipt: {
            hash: config.deploymentBlockHash,
            amounts: [100n],
            blockHash: config.deploymentBlockHash,
            timestamp: 1_800_000_000n,
            logIndex: 0,
          },
        }}
      />,
    );
    expect(screen.getByText("Settlement verified")).toBeDefined();
    expect(screen.getByText("Recipient received")).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Verify settlement" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Copy transaction hash" }).textContent,
    ).toBe(config.deploymentBlockHash);
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull();
  });
});
