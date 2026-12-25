# Payfold

Send Montra Compute to an email address or wallet on Elysium. Pay one person, run team payroll, request payment by invoice, or borrow and lend USDC against Compute.

**[Open Payfold](https://payfold.heclab.xyz/)** · **[Watch the demo](https://youtu.be/MCDAMTWPj-s)** · **[View a mainnet payment](https://payfold.heclab.xyz/#/transaction/0x4d4ac66f64b16f17ac3d4cdefc51aaa78e25cce5a8fc14fb80f834b82e5fc2c1)**

## See a payment without signing in

Open the receipt above. At block 30,453,834, the sender transferred 0.023096545280900705 Compute and included 0.001 HYPE for the recipient’s network fees. Follow the transaction link to compare the amounts and wallet addresses on Elysium. Viewing the receipt requires no wallet or funds.

## What you can do

| Feature | How it works |
| --- | --- |
| **Send** | Enter an email or Elysium wallet, review the receiving address and amount, then approve and send. Optionally include HYPE so the recipient can make their first transaction. The sender pays their own network fee separately. |
| **Team payroll** | Invite teammates, confirm receiving wallets and review each payment. Settle 2 to 12 eligible invoices in one transaction, with optional HYPE per recipient. If any transfer fails, the whole batch reverts. |
| **Invoices** | Share a payment link with the amount, recipient and delivery terms. Request Compute or the four underlying tokens with a minimum for each. Pay through the link to close the invoice. A direct transfer leaves it open. |
| **Lending** | Borrow USDC against Compute or offer USDC at fixed terms. Review the collateral, total repayment and deadlines before signing. |

### Receiving by email

A recipient can start without a wallet. Payfold uses Privy to find or create a receiving wallet and Resend to notify the recipient after the transfer is verified. Sign in with the recipient email or its matching Google account to access the wallet.

If the email is delayed, check **Activity** before sending again. Email delivery and payment settlement are separate. Wallet addresses, amounts and transaction history are public onchain.

### What’s inside Compute?

Compute is a [Montra composite](https://composites.montramarkets.xyz/docs/integrate). Each share represents a basket of four tokens with exposure to NVIDIA (wNVDAx), Anthropic (EQANT), SpaceX (EQSPCX) and Micron (EQMU).

In **Overview**, keep the shares, redeem them for the underlying tokens, or request a quote to convert to USDC. You can send USDC to another Elysium wallet. Market estimates can differ from executable quotes, and conversion depends on liquidity.

### How fixed-term loans settle

Payfold matches individual borrowers and lenders without a price oracle. An offer leaves USDC in the lender’s wallet until acceptance, so funding depends on the lender’s balance and approval at that time.

- **Acceptance** transfers USDC to the borrower and locks Compute in Payfold in the same transaction.
- **Repayment** returns all collateral when the borrower pays the full agreed amount, even if repaid early. If direct delivery fails, Payfold can hold USDC for the lender to withdraw.
- **Default** normally becomes claimable 48 hours after the due date. Either party can settle. The lender receives up to 80% of the collateral and the borrower receives the rest. The collateral can be worth more or less than the debt.

There are no price-triggered liquidations. During certain USDC pauses, a borrower with sufficient USDC can request an extension before the claim deadline, capped at 14 days after the due date. Individual account restrictions may still prevent repayment. See the [loan rules](contracts/src/Payfold.sol) and [boundary tests](contracts/test/FixedLoans.t.sol).

## Mainnet deployment

One [Payfold contract](contracts/src/Payfold.sol) handles direct payments, invoices, batches and fixed-term lending. Conversions use external swap infrastructure.

| Elysium mainnet | Reference |
| --- | --- |
| Chain ID | 99901 |
| Payfold | [`0x543b6Be18c0191108b7B8c3a8aB381950527b16a`](https://elysium.kinetiq.xyz/address/0x543b6Be18c0191108b7B8c3a8aB381950527b16a) |
| Deployment | [Block 30,111,367](https://elysium.kinetiq.xyz/tx/0x6f008c0f69092bd9a41d6598230bbb5bea82bf9af81df2a93ee13f494fbc2022) |
| Compute | [`0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1`](https://elysium.kinetiq.xyz/address/0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1) |
| Expected runtime hash | [`0xf0f5f48fe55098ecc97cb197645e831b50118052ce6c60543eb42809e062f1a8`](apps/web/src/network/settlement.ts) |

The live app uses real funds. Check the network, recipient, exact approval and minimum outputs before signing. Contract tests and bytecode checks do not constitute an independent audit.

## Roadmap

Planned work beyond the current Compute mainnet release. The deployed contract remains fixed to Compute; multi-composite settlement and lending updates would follow separate review and deployment.

- **All four Montra composites** — Extend Send, Overview and asset redemption across Compute, Bedrock, Elon and Megacap so teams and recipients can hold or redeem any core Montra basket.
- **Custom payroll composites** — Let employers create compensation baskets with fixed asset quantities directly through Montra’s Composite Factory (including combinations of existing Montra composites) and distribute one transferable, redeemable token to any email or wallet.
- **Sponsored gas onboarding** — Pair optional sender-funded HYPE gifts with paymaster-backed first transactions where supported so new email recipients can convert, redeem or borrow without acquiring HYPE first.
- **Generalized settlement and independent audit** — Support any factory-verified Montra composite in invoices, atomic gas gifts and batch payroll, alongside an independent smart-contract audit before expanding liquidity.

## Run locally

Use Node.js 24, npm, Bash and [Foundry](https://getfoundry.sh/) 1.5.1 with Forge, Cast and Anvil. The contract build uses Solidity 0.8.26, Cancun, 800 optimizer runs and OpenZeppelin Contracts 5.6.1.

From the repository root, install dependencies and run the checks.

```sh
(cd contracts && npm ci --ignore-scripts && npm run check)
(cd apps/web && npm ci --ignore-scripts && npm test && npm run mainnet:check)
```

The web checks use the compiled contract ABI. The mainnet packaging check uses synthetic deployment metadata and sends no transactions.

For integration tests, use an Elysium RPC with historical state at block 28,273,272. Set `ELYSIUM_RPC_URL` in your shell to override the default. Run the settlement tests, then leave the [local launcher](apps/web/scripts/fork.mjs) running.

```sh
(cd contracts && npm run test:fork)
(cd apps/web && npm run fork)
```

In a second terminal, run `cd apps/web && npm run dev` and open [the local app](http://127.0.0.1:5173/). Keep Anvil on loopback, chain 31337, port 8547. Use disposable test accounts only.

The local blockchain runs separately from hosted authentication and email services. Keep server credentials outside the repository. Browser settings prefixed with `VITE_` are public. Never put private keys, Privy secrets or email API keys in them.

## Explore the code

- [Contract and tests](contracts/) cover settlement, exact allowances, collateral and repayment recovery.
- [Web app](apps/web/src/) contains the payment flows, wallet integration and receipt verification.
- [Team services](apps/web/scripts/teams/) handle workspaces, recipient onboarding and email.
- [Release checks](apps/web/scripts/release/) cover packaging, browser flows and network checks.
