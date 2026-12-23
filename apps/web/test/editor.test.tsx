// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEther } from "viem";
import { Editor } from "../src/invoice/editor";
import { localAccount } from "../src/account";
import { config, openInvoice } from "./localFixture";
import { assets, compute } from "../src/network/protocol";
import { display } from "../src/amounts";

const chain = vi.hoisted(() => ({
  getBlockNumber: vi.fn(),
  getBlock: vi.fn(),
  checkChain: vi.fn(),
  preview: vi.fn(),
  simulate: vi.fn(),
}));
vi.mock("../src/network/protocol", async (original) => ({
  ...(await original<typeof import("../src/network/protocol")>()),
  client: { getBlockNumber: chain.getBlockNumber, getBlock: chain.getBlock },
  checkChain: chain.checkChain,
  preview: chain.preview,
}));
vi.mock(import("../src/settlement/transactions"), () => ({
  simulate: chain.simulate,
}));

const recipient = localAccount(config, "recipient");
const payer = localAccount(config, "payer");
const estimated = [101n, 1n, 200n, 1_001n];
const floors = [100n, 1n, 198n, 991n];

beforeEach(() => {
  vi.resetAllMocks();
  chain.getBlockNumber.mockResolvedValue(111n);
  chain.getBlock.mockResolvedValue({ timestamp: 100n });
  chain.preview.mockResolvedValue(estimated);
  chain.simulate.mockResolvedValue(95_000n);
});
afterEach(cleanup);

function editorProps() {
  return {
    config,
    session: { blocked: false, send: vi.fn() },
    connect: vi.fn(),
    account: recipient,
  };
}

describe("invoice editor", () => {
  it("reviews and submits the same exact rounded minimums", async () => {
    const props = editorProps();
    render(<Editor {...props} />);
    await screen.findByText(/Estimated at block 111/);
    fireEvent.click(screen.getByRole("button", { name: "Review invoice" }));
    await screen.findByRole("heading", { name: "Review terms" });

    for (const [i, asset] of assets.entries()) {
      expect(
        screen.getAllByText(display(floors[i], asset.decimals)).length,
      ).toBeGreaterThan(0);
    }
    expect(props.session.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create invoice" }));
    const action = {
      kind: "create",
      terms: expect.objectContaining({
        mode: 1,
        shares: parseEther("0.25"),
        minimumOut: floors,
        expiresAt: 604_900n,
      }),
    };
    expect(chain.simulate).toHaveBeenCalledWith(
      config,
      recipient.address,
      action,
    );
    expect(props.session.send).toHaveBeenCalledWith(recipient, action);
  });

  it("keeps the draft but requires a fresh review when the wallet changes", async () => {
    const props = editorProps();
    const { rerender } = render(<Editor {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Keep shares" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Share amount" }), {
      target: { value: "0.000000000000000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review invoice" }));
    await screen.findByRole("heading", { name: "Review terms" });
    expect(chain.simulate).toHaveBeenCalledWith(
      config,
      recipient.address,
      expect.objectContaining({
        terms: expect.objectContaining({ shares: 1n, minimumOut: [] }),
      }),
    );

    rerender(<Editor {...props} account={payer} />);
    expect(screen.queryByRole("button", { name: "Create invoice" })).toBeNull();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Share amount",
        }) as HTMLInputElement
      ).value,
    ).toBe("0.000000000000000001");
    expect(chain.preview).not.toHaveBeenCalled();
    expect(props.session.send).not.toHaveBeenCalled();
  });

  it("ignores an old quote that completes after the replacement estimate", async () => {
    let completeOld!: (value: bigint[]) => void;
    const old = new Promise<bigint[]>((resolve) => {
      completeOld = resolve;
    });
    chain.getBlockNumber.mockResolvedValueOnce(110n);
    chain.preview.mockReturnValueOnce(old);
    render(<Editor {...editorProps()} />);
    await waitFor(() =>
      expect(chain.preview).toHaveBeenCalledWith(parseEther("0.25"), 110n),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Share amount" }), {
      target: { value: "0.50" },
    });
    await screen.findByText(/Estimated at block 111/);
    await act(async () => completeOld([2n, 2n, 2n, 2n]));
    expect(screen.queryByText(/Estimated at block 110/)).toBeNull();
    expect(screen.getByText(/Estimated at block 111/)).toBeDefined();
  });

  it("keeps replacement unavailable to a non-recipient", () => {
    const props = editorProps();
    render(
      <Editor {...props} account={payer} id={4n} old={openInvoice(compute)} />,
    );
    expect(
      screen.getByRole("heading", {
        name: "Only the recipient can replace this invoice",
      }),
    ).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Manage connected wallet" }),
    );
    expect(props.connect).toHaveBeenCalledOnce();
    expect(chain.simulate).not.toHaveBeenCalled();
  });
});

it("explains an invalid payer before wallet review and clears the error on edit", () => {
  const props = editorProps();
  render(<Editor {...props} />);
  const field = screen.getByLabelText("Assigned payer (optional)");
  expect(field.getAttribute("aria-describedby")).toBe("payer-hint");
  expect(
    screen.getByText(/Leave blank so anyone except the recipient can pay/),
  ).toBeTruthy();
  fireEvent.change(field, { target: { value: payer.address } });
  expect(
    screen.getByText("Only this wallet can pay the invoice."),
  ).toBeTruthy();
  fireEvent.change(field, { target: { value: props.account.address } });
  fireEvent.blur(field);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("alert").textContent).toMatch(
    /different from the recipient/,
  );
  fireEvent.change(field, { target: { value: "" } });
  expect(field.getAttribute("aria-invalid")).toBe("false");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(props.session.send).not.toHaveBeenCalled();
});
