# Payfold

Payfold is a proposed invoicing app for people who already hold [Montra Composites](https://composites.montramarkets.xyz/docs/integrate). A contractor requests an exact number of basket shares and chooses how to receive payment. They can keep the shares or receive the assets inside the basket.

Montra supports redemption to a designated address. Payfold adds a recipient-defined agreement that can settle once, a way to replace obsolete terms, and a receipt anyone can check without a wallet.

## How an invoice would work

1. **Create.** The recipient sets an expiry and can restrict payment to one wallet. For underlying assets, they review the exact minimum quantity of each asset before signing. Automatic minimums round up in each token's smallest unit. They protect quantities only. Market values can change.
2. **Review.** A public link shows the recipient, exact share cost and agreed minimums. A separate estimate names its source block. New estimates never change the agreement.
3. **Pay.** If allowance is insufficient, the payer approves the exact shares in a separate transaction. The app waits for confirmation, checks the terms and wallet again, then simulates payment before requesting a signature. Conditions can still change before execution.
4. **Verify.** The planned contract checks the exact share debit and recipient credits. If any minimum fails, the entire payment reverts. A prior approval can remain. A verified receipt shows the actual delivery alongside the agreement.

One application contract would support both modes, cancellation and atomic replacement. Replacing an open invoice retires its link and requires fresh review of the successor. There is no escrow between transactions, swapping or fiat payout.

## Gate 0 · Protocol compatibility

**Six fork tests passed on December 20, 2026.** These exercise Montra's deployed code in a local EVM. No Payfold contract, user interface or public payment exists. Do not send funds.

### Reproduce the checks

Use Bash and [Foundry](https://getfoundry.sh/) (tested with forge and cast 1.5.1, build b0a9dd9). The project pins Solidity 0.8.26, Cancun and 800 optimizer runs. Forge can fetch the compiler on first use. No external Solidity packages, wallet, private key or funded account are needed.

Run from the repository root. The two fork commands need historical reads from the public [Elysium RPC](https://rpc.elysium.kinetiq.xyz). The launcher checks the chain and block hash before starting Forge. Rate limits or unavailable state can interrupt a run. Keep the pinned block unchanged.

```sh
bash contracts/test/gate0_test.sh  # Offline launcher checks
contracts/gate0.sh identity       # Three protocol identity and preview tests
contracts/gate0.sh                # All six tests, including local redemption and mint
(cd contracts && forge fmt --check && forge build && forge lint)
```

### What the fork proves

The snapshot is Kinetiq Elysium chain 99901, block 28,273,272, hash `0x34ef76d566e51edacbfc9b4dad7be3bae964ddde3d6f1f14c2349474da957a44`. The [identity tests](contracts/test/ComputeIdentity.t.sol) check the [documented registry](https://composites.montramarkets.xyz/docs/addresses), factory membership, EIP-1167 clone target, code hashes, bridge beacon and ordered preview. The factory recognizes [Compute](https://composites.montramarkets.xyz/c/0x78dcc3cd151357faf207bdc126bef46ef5d01df1) at index 4. Its claim mask is zero.

The [redemption test](contracts/test/ComputeRedemption.t.sol) impersonates an existing [holder](https://api.montramarkets.xyz/api/composites/0x78dcc3cd151357faf207bdc126bef46ef5d01df1/holders) only inside Forge. It approves one share to the test harness, which pulls and redeems it to a separate local recipient (`address(0xCAFE)`) with no skipped assets. The holder went from 2.264515936767817698 to 1.264515936767817698 shares. Supply fell by one share. The harness retained no additional shares.

| Asset in contract order | Exact minimum in base units | Recipient before | Recipient after (token units) |
| --- | ---: | ---: | ---: |
| wNVDAx | 116185928011683799 | 0 | 0.116185928011683799 |
| EQANT | 7716390 | 0 | 0.07716390 |
| EQSPCX | 8794266 | 0 | 0.08794266 |
| EQMU | 1290234 | 0 | 0.01290234 |

Every recipient increase matched both the basket debit and the return value. In a fresh test, setting the last minimum to 1,290,235 base units triggered the exact `UnderMin` error. The share pull, burn and all asset transfers rolled back. **The earlier one-share allowance remained.**

A separate [mint test](contracts/test/ComputeMint.t.sol) redeemed one share and used those proceeds to mint half a share with exact input approvals. It verified the share credit, supply increase, input debits and zero remaining input allowances. No token balances were injected.

### Limits

All four constituents use a shared upgradeable beacon. The [security model](https://composites.montramarkets.xyz/docs/security) and issuer controls matter even when factory membership passes. These results describe a single snapshot. Independent source verification of the implementation and review of bridge and issuer controls remain open before release. The next engineering milestone is to enforce the same delivery checks inside the invoice contract.

[Montra competition](https://composites.montramarkets.xyz/competition) · [Protocol integration](https://composites.montramarkets.xyz/docs/integrate) · [Contract reference](https://composites.montramarkets.xyz/docs/contracts)
