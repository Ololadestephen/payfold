import { defaultSplit } from "../src/lending/defaultSplit";
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { decodeFunctionData, erc20Abi, maxUint256, zeroAddress } from "viem";
import { abi } from "../src/abi";
import { config } from "./localFixture";
import { localAccount } from "../src/account";
import { Lending } from "../src/lending/Lending";
import * as fixed from "../src/lending/fixed";
import { usdc, compute } from "../src/lending/market";
const { payer, recipient, address } = config;
const fields = {
  principal: "1",
  repayment: "1.01",
  collateral: "0.05",
  duration: "1",
  borrower: "",
};
const terms = fixed.offer(fields, payer, address, 100n);
const loan = {
  ...terms,
  lender: payer,
  id: 1n,
  dueAt: 0n,
  claimAt: 0n,
  status: 0,
  funded: true,
};
const state: fixed.Book = {
  owner: recipient,
  count: 1n,
  open: 0n,
  debts: 0n,
  rows: [loan],
  timestamp: 200n,
  USDC: { balance: 5000000n, allowance: 0n },
  Compute: { balance: 10n ** 18n, allowance: 0n },
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("validates exact decimals, counterparties, interest and term caps", () => {
  expect(terms).toMatchObject({
    offerExpiry: 100n + 7n * fixed.day,
    principal: 1000000n,
    repayment: 1010000n,
    borrower: zeroAddress,
  });
  for (const changes of [
    { principal: "1.0000001" },
    { repayment: "1.100001" },
    { repayment: "0.9" },
    { duration: "0" },
    { duration: "91" },
    { borrower: payer },
    { borrower: zeroAddress },
    { borrower: address },
    { borrower: "invalid" },
  ])
    expect(() =>
      fixed.offer({ ...fields, ...changes }, payer, address, 100n),
    ).toThrow();
});
it("requires the exact lender approval and blocks conflicting positions", () => {
  const r = { kind: "createOffer", terms } as const;
  const lender = { ...state, owner: payer };
  const approve = fixed.buildFixedCall(address, lender, r);
  expect(approve.to).toBe(usdc);
  expect(
    decodeFunctionData({ abi: erc20Abi, data: approve.data }).args,
  ).toEqual([address, terms.principal]);
  const posted = fixed.buildFixedCall(
    address,
    { ...lender, USDC: { ...state.USDC, allowance: terms.principal } },
    r,
  );
  expect(decodeFunctionData({ abi, data: posted.data }).functionName).toBe(
    "createOffer",
  );
  for (const changes of [
    { open: 1n },
    { debts: 1n },
    { USDC: { balance: 10000000n, allowance: maxUint256 } },
  ])
    expect(() => fixed.action({ ...lender, ...changes }, r)).toThrow();
  expect(
    fixed.action({ ...lender, open: 1n }, { kind: "cancelOffer", loan }).label,
  ).toBe("Cancel offer");
});
it("requires available funding and checks borrower eligibility before approval", () => {
  const r = { kind: "acceptOffer", loan } as const;
  const approve = fixed.buildFixedCall(address, state, r);
  expect(approve.to).toBe(compute);
  expect(
    decodeFunctionData({ abi: erc20Abi, data: approve.data }).args,
  ).toEqual([address, loan.collateral]);
  for (const changes of [
    { owner: payer },
    { open: 1n },
    { rows: [{ ...loan, funded: false }] },
    { rows: [{ ...loan, status: 5 }] },
    { rows: [{ ...loan, principal: 2n }] },
  ])
    expect(() => fixed.action({ ...state, ...changes }, r)).toThrow();
  const approved = {
    ...state,
    Compute: { ...state.Compute, allowance: loan.collateral },
  };
  expect(fixed.action(approved, r).label).toBe("Accept loan");
  expect(
    decodeFunctionData({
      abi: erc20Abi,
      data: fixed.buildFixedCall(address, approved, {
        kind: "revoke",
        asset: "Compute",
      }).data,
    }).args,
  ).toEqual([address, 0n]);
});
it("separates repayment from default at the exact claim boundary", () => {
  const active = {
    ...loan,
    status: 1,
    borrower: recipient,
    dueAt: 500n,
    claimAt: 500n + 2n * fixed.day,
  };
  const borrower = { ...state, rows: [active], timestamp: active.claimAt - 1n };
  const lender = { ...borrower, owner: payer };
  const repay = { kind: "repayLoan", loan: active } as const,
    claim = { kind: "claimCollateral", loan: active } as const;
  expect(defaultSplit(11n)).toEqual({ lender: 8n, borrower: 3n });
  expect(
    fixed.action({ ...borrower, timestamp: active.claimAt }, claim).label,
  ).toBe("Claim collateral");
  expect(() =>
    fixed.action(
      { ...borrower, owner: address, timestamp: active.claimAt },
      claim,
    ),
  ).toThrow();
  expect(fixed.action(borrower, repay).value).toBe(active.repayment);
  expect(() => fixed.action(lender, claim)).toThrow();
  expect(() =>
    fixed.action({ ...borrower, timestamp: active.claimAt }, repay),
  ).toThrow();
  expect(
    fixed.action({ ...lender, timestamp: active.claimAt }, claim).label,
  ).toBe("Claim collateral");
});
it("displays the forfeiture warning and refreshes after approving without automatically accepting", async () => {
  vi.spyOn(fixed, "book")
    .mockResolvedValueOnce(state)
    .mockResolvedValue({
      ...state,
      Compute: { ...state.Compute, allowance: terms.collateral },
    });
  const send = vi
    .spyOn(fixed, "submitFixed")
    .mockResolvedValue(config.codeHash);
  render(
    <Lending
      account={localAccount(config, "recipient")}
      config={config}
      view="Borrow"
    />,
  );
  expect(await screen.findByText(/lose up to 80%/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Approve Compute" }));
  expect(
    await screen.findByRole("button", { name: "Accept loan" }),
  ).toBeTruthy();
  expect(send).toHaveBeenCalledOnce();
});
it("offers a separate publish step and shows the gross interest", async () => {
  const wallet = { ...state, owner: payer, rows: [] };
  vi.spyOn(fixed, "book")
    .mockResolvedValueOnce(wallet)
    .mockResolvedValue({
      ...wallet,
      USDC: { ...wallet.USDC, allowance: terms.principal },
    });
  const send = vi
    .spyOn(fixed, "submitFixed")
    .mockResolvedValue(config.codeHash);
  render(
    <Lending
      account={localAccount(config, "payer")}
      config={config}
      view="Earn"
    />,
  );
  await screen.findByText("Offer a loan");
  for (const [name, value] of [
    ["Lend (USDC)", "1"],
    ["Collateral (Compute)", "0.05"],
    ["Total repayment (USDC)", "1.01"],
  ])
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  expect(screen.getByText(/0.01 USDC in interest/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Approve USDC" }));
  await screen.findByRole("button", { name: "Publish offer" });
  expect(send).toHaveBeenCalledOnce();
});

it("binds held USDC withdrawal to an exact reviewed amount and supports grace extension when USDC is restricted", async () => {
  const active = {
    ...loan,
    status: 1,
    borrower: recipient,
    dueAt: 500n,
    claimAt: 500n + 2n * fixed.day,
  };
  const lenderWithHeld: fixed.Book = {
    ...state,
    owner: payer,
    claimableUsdc: active.repayment,
    rows: [],
  };
  const withdrawCall = fixed.buildFixedCall(address, lenderWithHeld, {
    kind: "withdrawRepayment",
    to: recipient,
    amount: active.repayment,
  });
  expect(decodeFunctionData({ abi, data: withdrawCall.data })).toEqual({
    functionName: "withdrawRepayment",
    args: [recipient, active.repayment],
  });
  expect(() =>
    fixed.action(lenderWithHeld, {
      kind: "withdrawRepayment",
      to: recipient,
      amount: active.repayment + 1n,
    }),
  ).toThrow();
  expect(() =>
    fixed.action(lenderWithHeld, {
      kind: "withdrawRepayment",
      to: recipient,
      amount: 0n,
    }),
  ).toThrow();

  const borrowerWithApproval: fixed.Book = {
    ...state,
    owner: recipient,
    timestamp: active.dueAt + fixed.day,
    rows: [active],
    USDC: { balance: active.repayment, allowance: active.repayment },
  };
  const extendCall = fixed.buildFixedCall(address, borrowerWithApproval, {
    kind: "extendGraceOnUsdcPause",
    loan: active,
  });
  expect(decodeFunctionData({ abi, data: extendCall.data })).toEqual({
    functionName: "extendGraceOnUsdcPause",
    args: [active.id],
  });

  vi.spyOn(fixed, "book").mockResolvedValue(lenderWithHeld);
  const send = vi
    .spyOn(fixed, "submitFixed")
    .mockResolvedValue(config.codeHash);
  render(
    <Lending
      account={localAccount(config, "payer")}
      config={config}
      view="Earn"
    />,
  );
  await screen.findByText(/Held USDC repayment/);
  expect(screen.getByText(/any later held repayment stays separate/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Destination wallet"), {
    target: { value: recipient },
  });
  fireEvent.click(screen.getByRole("button", { name: "Withdraw 1.01 USDC" }));
  expect(send).toHaveBeenCalledExactlyOnceWith(
    config,
    expect.objectContaining({ address: payer }),
    lenderWithHeld,
    0n,
    { kind: "withdrawRepayment", to: recipient, amount: active.repayment },
  );
});
