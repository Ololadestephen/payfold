// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  TransactionNotices,
  useTransactionNotice,
} from "../src/TransactionNotice";

function Trigger() {
  const notify = useTransactionNotice();
  return (
    <>
      <button onClick={() => notify("Loan confirmed")}>Borrow</button>
      <button onClick={() => notify("Request declined", "attention")}>
        Decline
      </button>
    </>
  );
}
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
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByRole("status")).toBeNull();
});
