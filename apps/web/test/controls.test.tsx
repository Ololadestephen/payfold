// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InvoiceControls } from "../src/invoice/controls";
import { localAccount } from "../src/account";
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

describe("invoice controls", () => {
  it("confirms the spender and exact shares before asking the wallet to approve", () => {
    const props = invoiceProps();
    const account = localAccount(config, "payer");
    render(
      <InvoiceControls
        {...props}
        label="Open"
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
});
