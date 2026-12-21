// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DraftSteps, PaymentSteps } from "../src/invoice/Stepper";
import { compute } from "../src/network/montra";
import { config, openInvoice } from "./localFixture";

afterEach(cleanup);
const data = { invoice: openInvoice(compute), block: 20n };
const current = () =>
  screen.getByRole("listitem", { current: "step" }).textContent;

it("reserves link sharing for an open invoice viewed by its recipient", () => {
  const { rerender } = render(<DraftSteps reviewing={false} />);
  expect(current()).toBe("Terms");
  rerender(<DraftSteps reviewing />);
  expect(current()).toBe("Review & sign");
  rerender(<PaymentSteps data={data} address={config.recipient} />);
  expect(current()).toBe("Share link");
  expect(screen.queryByRole("button")).toBeNull();
});

it("only advances a connected payer when simulation yields an action", () => {
  const { rerender } = render(<PaymentSteps data={data} />);
  expect(current()).toBe("Review");
  rerender(
    <PaymentSteps
      data={{ ...data, action: "approve" }}
      address={config.payer}
    />,
  );
  expect(current()).toBe("Allowance");
  rerender(
    <PaymentSteps data={{ ...data, action: "pay" }} address={config.payer} />,
  );
  expect(current()).toBe("Payment");
  rerender(
    <PaymentSteps
      data={{ ...data, action: "pay", failure: "Recheck" }}
      address={config.payer}
    />,
  );
  expect(current()).toBe("Review");
  rerender(<PaymentSteps data={{ ...data, action: "pay" }} />);
  expect(current()).toBe("Review");
});

it.each([1, 2, 3, 4])(
  "omits progress for a closed invoice without verified evidence (status %i)",
  (status) => {
    render(
      <PaymentSteps
        data={{ ...data, invoice: { ...data.invoice, status }, action: "pay" }}
        address={config.payer}
      />,
    );
    expect(screen.queryByRole("list")).toBeNull();
  },
);

it("shows the receipt step to a signed-out visitor only after verification", () => {
  render(
    <PaymentSteps
      data={{
        ...data,
        invoice: { ...data.invoice, status: 1 },
        receipt: {
          hash: config.codeHash,
          blockHash: config.deploymentBlockHash,
          logIndex: 0,
          amounts: [100n],
          timestamp: 123n,
        },
      }}
    />,
  );
  expect(current()).toBe("Receipt");
});
