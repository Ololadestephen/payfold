// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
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

  it("confirms the spender and exact shares before asking the wallet to approve", () => {
    const props = invoiceProps();
    const account = localAccount(config, "payer");
    render(
      <InvoiceCard
        {...props}
        account={account}
        data={{
          invoice: openInvoice(compute),
          block: 21n,
          gas: 49_460n,
          action: "approve",
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve shares" }));
    const dialog = within(
      screen.getByRole("dialog", { name: "Approve shares" }),
    );
    expect(
      dialog.getByText(
        /Allow Payfold to spend exactly 0\.0000000000000001 Compute/,
      ),
    ).toBeDefined();
    expect(
      dialog.getByRole("button", { name: "Copy destination" }).textContent,
    ).toBe(config.address);
    expect(props.session.send).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm approval" }));
    expect(props.session.send).toHaveBeenCalledOnce();
    expect(props.session.send).toHaveBeenCalledWith(account, {
      kind: "approve",
      id: 2n,
    });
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
          receipt: { hash: config.deploymentBlockHash, amounts: [100n] },
        }}
      />,
    );
    expect(screen.getByText("Settlement verified")).toBeDefined();
    expect(screen.getByText("Recipient received")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Copy transaction hash" }).textContent,
    ).toBe(config.deploymentBlockHash);
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull();
  });
});
