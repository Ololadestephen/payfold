// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { describe, afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  TransactionNotices,
  useTransactionNotice,
} from "../src/TransactionNotice";

const hash = "0x" + "a".repeat(64);
import ReceiptPage from "../src/TransactionReceipt";
import { lendingError, RevertedTransaction } from "../src/lending/feedback";

function Trigger() {
  const notify = useTransactionNotice();
  return (
    <>
      <button
        onClick={() =>
          notify("Loan confirmed", "success", hash as `0x${string}`)
        }
      >
        Borrow
      </button>
      <button onClick={() => notify("Request declined", "attention")}>
        Decline
      </button>
    </>
  );
}
describe("Transaction notifications", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    render(
      <TransactionNotices>
        <Trigger />
      </TransactionNotices>,
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const tick = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  it("shows a five-second notification without moving focus", () => {
    const button = screen.getByText("Borrow");
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    tick(4999);
    expect(screen.getByRole("status").textContent).toBe("Loan confirmed");
    tick(1);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("gives the next notification a fresh five seconds", () => {
    fireEvent.click(screen.getByText("Borrow"));
    tick(4000);
    fireEvent.click(screen.getByText("Decline"));
    tick(1000);
    expect(screen.getByRole("status").textContent).toBe("Request declined");
    tick(4000);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("allows early dismissal", () => {
    fireEvent.click(screen.getByText("Borrow"));
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("links to the local receipt and clears the previous hash on a decline", () => {
    fireEvent.click(screen.getByText("Borrow"));
    expect(
      screen
        .getByRole("link", { name: "View transaction" })
        .getAttribute("href"),
    ).toBe("#/transaction/" + hash);
    expect(
      screen.getByRole("button", { name: "Copy transaction hash" }).title,
    ).toBe(hash);
    fireEvent.click(screen.getByText("Decline"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Copy transaction hash" }),
    ).toBeNull();
  });
});
afterEach(cleanup);
it("does not present invalid links as confirmed receipts", async () => {
  render(<ReceiptPage hash="unverified" />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "couldn’t verify",
  );
  expect(screen.queryByText(/Confirmed/)).toBeNull();
});
it("distinguishes a declined request from uncertain delivery and a mined revert", () => {
  expect(lendingError(Error("Request declined."))).toContain(
    "Nothing was sent",
  );
  expect(lendingError(Error("Broadcast uncertain."))).toContain(
    "Check your wallet activity",
  );
  expect(lendingError(Error("Wallet or fork changed."))).toContain("Reconnect");
  expect(lendingError(new RevertedTransaction("0xdead"))).toContain(
    "didn’t go through",
  );
  expect(lendingError(Error("RPC stack trace"))).not.toContain("RPC");
});
