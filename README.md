# Payfold

Payfold is a proposed invoicing app for people who already hold [Montra Composites](https://composites.montramarkets.xyz/docs/integrate). A contractor requests an exact number of basket shares and chooses how to receive payment. They can keep the shares or receive the assets inside the basket.

Montra supports redemption to a designated address. Payfold adds a recipient-defined agreement that can settle once, a way to replace obsolete terms, and a receipt anyone can check without a wallet.

## How an invoice would work

1. **Create.** The recipient sets an expiry and can restrict payment to one wallet. For underlying assets, they review the exact minimum quantity of each asset before signing. Automatic minimums round up in each token's smallest unit. They protect quantities only. Market values can change.
2. **Review.** A public link shows the recipient, exact share cost and agreed minimums. A separate estimate names its source block. New estimates never change the agreement.
3. **Pay.** If allowance is insufficient, the payer approves the exact shares in a separate transaction. The app waits for confirmation, checks the terms and wallet again, then simulates payment before requesting a signature. Conditions can still change before execution.
4. **Verify.** The planned contract checks the exact share debit and recipient credits. If any minimum fails, the entire payment reverts. A prior approval can remain. A verified receipt shows the actual delivery alongside the agreement.

One application contract would support both modes, cancellation and atomic replacement. Replacing an open invoice retires its link and requires fresh review of the successor. There is no escrow between transactions, swapping or fiat payout.

## Current status

Planning only. No application contract, UI or deployment exists. Do not send funds. Recorded read-only calls returned a redemption estimate for Compute on Kinetiq Elysium at block 28,273,272. Factory recognition, implementation compatibility and actual redemption on a pinned local fork remain unverified.

The first milestone is to reproduce those reads and prove direct delivery on an isolated fork. The app demonstration will need both a successful settlement and a failed minimum check with unchanged token balances.

[Montra competition](https://composites.montramarkets.xyz/competition) · [Protocol integration](https://composites.montramarkets.xyz/docs/integrate) · [Contract reference](https://composites.montramarkets.xyz/docs/contracts)
