// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { config } from "../localFixture";
import {
  describeTransferOutcome,
  StepApprovedNotice,
  TransferSuccess,
} from "../../src/payroll/TransferSuccess";

const txHash = ("0x" + "cd".repeat(32)) as `0x${string}`;

afterEach(cleanup);

it("describes reverted, approval step, and completed transfer outcomes accurately", () => {
  const revertedGift = describeTransferOutcome(
    {
      order: {
        currency: "Compute",
        from: config.payer,
        to: config.recipient,
        value: 50_000_000_000_000_000n,
        nativeGift: 100_000_000_000_000n,
      },
      step: "send",
      hash: txHash,
      status: "reverted",
      finalized: true,
    },
    "Review payment",
  );
  expect(revertedGift.kind).toBe("reverted");
  expect(revertedGift.message).toMatch(/No Compute or HYPE moved/);

  const approved = describeTransferOutcome(
    {
      order: {
        currency: "Compute",
        from: config.payer,
        to: config.recipient,
        value: 50_000_000_000_000_000n,
        nativeGift: 100_000_000_000_000n,
      },
      step: "approve",
      hash: txHash,
      status: "success",
      finalized: false,
    },
    "Review payment",
  );
  expect(approved).toMatchObject({ kind: "step", step: "approve" });
  expect(approved.message).toMatch(/awaiting finality/);
  expect(approved.message).toMatch(/Click Review payment/);

  const sent = describeTransferOutcome(
    {
      order: {
        currency: "Compute",
        from: config.payer,
        to: config.recipient,
        value: 50_000_000_000_000_000n,
        nativeGift: 100_000_000_000_000n,
      },
      step: "send",
      hash: txHash,
      status: "success",
      finalized: false,
    },
    "Review payment",
  );
  expect(sent.kind).toBe("sent");
  if (sent.kind === "sent") {
    expect(sent.completed).toMatchObject({
      currency: "Compute",
      amountText: "0.05",
      giftText: "0.0001",
      to: config.recipient,
      hash: txHash,
      finalized: false,
    });
    expect(sent.message).toContain("0.05 Compute + 0.0001 HYPE");
  }
});

it("renders StepApprovedNotice with next-step guidance for approve and revoke", () => {
  const { rerender } = render(
    <StepApprovedNotice
      approved={{ step: "approve", hash: txHash }}
      buttonLabel="Review Compute transfer"
    />,
  );
  expect(
    screen.getByText("Step 1 of 2 complete: Compute approved."),
  ).toBeTruthy();
  expect(
    screen.getByText(/Click Review Compute transfer below to finish sending/),
  ).toBeTruthy();

  rerender(
    <StepApprovedNotice
      approved={{ step: "revoke", hash: txHash }}
      buttonLabel="Review payment"
    />,
  );
  expect(screen.getByText("Previous Compute approval cleared.")).toBeTruthy();
  expect(
    screen.getByText(/Click Review payment below to approve the exact amount/),
  ).toBeTruthy();
});

it("renders TransferSuccess with summary, receipt link, email retry, and Send again", () => {
  const onSendAgain = vi.fn();
  const onRetryEmail = vi.fn();
  render(
    <TransferSuccess
      completed={{
        currency: "Compute",
        amountText: "0.025",
        giftText: "0.0001",
        to: config.recipient,
        email: "friend@example.com",
        hash: txHash,
        finalized: false,
        emailId: "pay-1",
        mailNotice: "Transfer is included, waiting for finality before email.",
        mailRetryable: true,
      }}
      onSendAgain={onSendAgain}
      onRetryEmail={onRetryEmail}
    />,
  );

  expect(
    screen.getByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(
    screen.getByText("Included on Elysium (awaiting finality)."),
  ).toBeTruthy();
  expect(screen.getByText("0.025 Compute + 0.0001 HYPE")).toBeTruthy();
  expect(screen.getByText("friend@example.com")).toBeTruthy();
  expect(screen.getByText(config.recipient)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "View receipt" }).getAttribute("href"),
  ).toBe("#/transaction/" + txHash);
  expect(
    screen.getByRole("link", { name: "View activity" }).getAttribute("href"),
  ).toBe("#/activity");

  fireEvent.click(
    screen.getByRole("button", { name: "Check & send notification email" }),
  );
  expect(onRetryEmail).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  expect(onSendAgain).toHaveBeenCalledOnce();
});
