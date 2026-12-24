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
import { encodeAbiParameters, encodeEventTopics } from "viem";
import { abi } from "../src/abi";
import * as local from "../src/network/local";
import ReceiptPage from "../src/TransactionReceipt";
import { lendingError, RevertedTransaction } from "../src/lending/feedback";
import { config } from "./localFixture";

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

  it("pauses auto-dismiss while hovered so links remain clickable", () => {
    fireEvent.click(screen.getByText("Borrow"));
    const panel = screen.getByRole("status").closest(".txNotice")!;
    fireEvent.mouseEnter(panel);
    tick(10000);
    expect(screen.getByRole("status").textContent).toBe("Loan confirmed");
    fireEvent.mouseLeave(panel);
    tick(4999);
    expect(screen.getByRole("status").textContent).toBe("Loan confirmed");
    tick(1);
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
      screen.queryByRole("button", { name: "Copy transaction hash" }),
    ).toBeNull();
    fireEvent.click(screen.getByText("Decline"));
    expect(screen.queryByRole("link")).toBeNull();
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

it("renders dedicated transaction details for held repayment, held withdrawal and grace extension receipts", async () => {
  vi.spyOn(local, "loadConfig").mockResolvedValue(config);
  vi.spyOn(local, "checkLocalChain").mockResolvedValue(undefined);
  vi.spyOn(local, "checkLocalDeployment").mockResolvedValue(undefined);
  const blockHash = config.deploymentBlockHash;
  const setupReceipt = (from: `0x${string}`, logs: unknown[]) => {
    vi.spyOn(local.client, "getTransactionReceipt").mockResolvedValueOnce({
      transactionHash: hash,
      blockHash,
      blockNumber: 15n,
      transactionIndex: 0,
      from,
      to: config.address,
      status: "success",
      logs,
    } as never);
    vi.spyOn(local.client, "getBlock").mockResolvedValueOnce({
      hash: blockHash,
      number: 15n,
      timestamp: 1_700_000_000n,
      transactions: [{ hash, from, to: config.address, input: "0x" }],
    } as never);
  };

  // 1) RepaymentHeld + LoanRepaid
  setupReceipt(config.recipient, [
    {
      address: config.address,
      topics: encodeEventTopics({
        abi,
        eventName: "RepaymentHeld",
        args: { id: 1n, lender: config.payer },
      }),
      data: encodeAbiParameters([{ type: "uint256" }], [20_200_000n]),
      removed: false,
      transactionHash: hash,
      blockHash,
    },
    {
      address: config.address,
      topics: encodeEventTopics({
        abi,
        eventName: "LoanRepaid",
        args: { id: 1n, lender: config.payer, borrower: config.recipient },
      }),
      data: "0x",
      removed: false,
      transactionHash: hash,
      blockHash,
    },
  ]);
  const first = render(<ReceiptPage hash={hash} />);
  expect(
    await screen.findByText(/Held USDC repayment · 20\.2 USDC/),
  ).toBeTruthy();
  expect(screen.getByText(/held in Payfold for lender/i)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Copy sender address" }).textContent,
  ).toBe(config.recipient);
  expect(
    screen.getByRole("button", { name: "Copy transaction destination" })
      .textContent,
  ).toBe(config.address);
  first.unmount();

  // 2) RepaymentWithdrawn
  setupReceipt(config.payer, [
    {
      address: config.address,
      topics: encodeEventTopics({
        abi,
        eventName: "RepaymentWithdrawn",
        args: { lender: config.payer, to: config.recipient },
      }),
      data: encodeAbiParameters([{ type: "uint256" }], [20_200_000n]),
      removed: false,
      transactionHash: hash,
      blockHash,
    },
  ]);
  const second = render(<ReceiptPage hash={hash} />);
  expect(
    await screen.findByText(/Held USDC withdrawn · 20\.2 USDC/),
  ).toBeTruthy();
  expect(screen.getByText("Destination " + config.recipient)).toBeTruthy();
  second.unmount();

  // 3) LoanGraceExtended
  setupReceipt(config.recipient, [
    {
      address: config.address,
      topics: encodeEventTopics({
        abi,
        eventName: "LoanGraceExtended",
        args: { id: 2n, borrower: config.recipient },
      }),
      data: encodeAbiParameters([{ type: "uint64" }], [1_700_172_800n]),
      removed: false,
      transactionHash: hash,
      blockHash,
    },
  ]);
  render(<ReceiptPage hash={hash} />);
  expect(
    await screen.findByText(/Grace deadline extended · Loan #2/),
  ).toBeTruthy();
  expect(screen.getByText(/No funds transferred/)).toBeTruthy();
  vi.restoreAllMocks();
});

it("links transaction hashes directly to the Elysium explorer on mainnet", async () => {
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { TransactionNotices: MainnetNotices, useTransactionNotice: useNotice } =
    await import("../src/TransactionNotice");
  const { TxHash } = await import("../src/ui");
  function MainnetTrigger() {
    const notify = useNotice();
    return (
      <>
        <button
          onClick={() =>
            notify(
              "Transaction signed. Waiting for Elysium confirmation…",
              "success",
              hash as `0x${string}`,
            )
          }
        >
          Send
        </button>
        <TxHash full hash={hash} label="pending transfer hash" />
      </>
    );
  }
  render(
    <MainnetNotices>
      <MainnetTrigger />
    </MainnetNotices>,
  );
  const inlineExplorer = screen.getByRole("link", { name: hash });
  expect(inlineExplorer.getAttribute("href")).toBe(
    "https://elysium.kinetiq.xyz/tx/" + hash,
  );
  expect(inlineExplorer.getAttribute("target")).toBe("_blank");
  expect(
    screen.getByRole("button", { name: "Copy pending transfer hash" })
      .textContent,
  ).toBe("");

  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const toastExplorer = screen.getByRole("link", {
    name: hash.slice(0, 6) + "…" + hash.slice(-4),
  });
  expect(toastExplorer.getAttribute("href")).toBe(
    "https://elysium.kinetiq.xyz/tx/" + hash,
  );
  expect(toastExplorer.getAttribute("target")).toBe("_blank");
  expect(screen.queryByRole("link", { name: "View transaction" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Copy transaction hash" }),
  ).toBeNull();
  vi.unstubAllEnvs();
});
