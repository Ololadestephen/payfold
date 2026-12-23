# Payfold

**Send Compute to any email or wallet — for individuals or teams.**

Payfold lets anyone send [Montra Composites](https://composites.montramarkets.xyz/docs/integrate) to an email address or Elysium wallet — with no existing wallet required to receive — alongside recipient-defined invoices, team batch payroll, optional native HYPE gas gifts, USDC conversion, and fixed-term P2P lending.

Montra supports redemption to a designated address. Payfold builds on that primitive for both direct payments and invoices: recipients can keep Compute shares, redeem the four underlying assets in kind with enforced minimums, convert to USDC, send onward, or borrow USDC against Compute when a lender is available — with receipts anyone can verify without a wallet.

**Payments run locally.** Invoices, direct transfers, optional HYPE gas gifts, cash-out, Borrow and Earn run on an isolated Anvil fork. There is no public settlement contract or supported address to fund. The [hosted team pilot](https://payfold.heclab.xyz) handles invitations and receiving wallet confirmation only.

## Elysium release candidate · undeployed

The release candidate centers on **Send Payment** (`#/send`) for individuals and teams, alongside Team Payroll (`#/team`), Invoices (`#/invoices`), Portfolio (`#/portfolio`), Fixed-Term Borrow & Earn (`#/borrow`, `#/earn`), Activity (`#/activity`), and Settings (`#/settings`). Each verified email or Google sender can also manage independent teams. The existing hosted pilot remains separate. Production records use a separate database. No funds, team records or wallet sessions migrate automatically.

### Single production contract & Morpho research history

All payment, invoice, batch, optional HYPE gas gift, and fixed-term lending paths live in one immutable contract ([contracts/src/Payfold.sol](contracts/src/Payfold.sol)).

- **Removed simulator:** The fork-only price simulator (`setLocalPrices`, `localPrices`, `price`, `localReporter`) from the earlier local Morpho basket-oracle experiment (preserved as local research in Git commits `21e742a`, `f5e6363`, and `b2c4605`) was removed from `Payfold.sol`. No production oracle, relayer, pool, liquidation bot, proxy, or token was added.
- **Optional atomic HYPE gas delivery:** Relative to the `f85bf5b` fixed-term baseline (14,045 bytes), `Payfold.sol` adds three `payable` `nonReentrant` entry points — `sendCompute(recipient, shares, nativeGift)`, `payWithGas(id, nativeGift)`, and `payBatchWithGas(ids, expectedTotal, nativeGifts)` — emitting `DirectPayment` and `GasGiftPaid` events. Zero-gift payments preserve the ordinary non-payable paths; positive gifts require exact `msg.value`, skip zero-value calls, retain zero native balance, never touch locked loan collateral (`lockedCompute`), and roll back the entire single payment or batch if any transfer fails.
- **Recipient gas guidance:** Recipients can receive and view Compute with zero native HYPE. Verified holders with zero or insufficient HYPE see a dismissible **You need a little HYPE** prompt with copyable Elysium funding instructions (**Add HYPE** · **Maybe later**), and pre-sign checks distinguish zero, insufficient, and unavailable native balance data before approvals and follow-up actions.
- **Verified artifact hashes:** Runtime **21,347 bytes** (initcode 23,123 bytes; 3,229 bytes below the 24,576-byte EVM limit). ABI hash `0x77cf312d98ea5053b05227e47063c7ef45de8c58a8e50e0c74e23e4fe1c6a1ed`, creation bytecode hash `0x9eec9c92724cc7e499fe871c1bfa80755868cab6e6bcd24577b2f0830b3123d9`, and deployed Elysium runtime hash `0xf0f5f48fe55098ecc97cb197645e831b50118052ce6c60543eb42809e062f1a8` (pinned in `apps/web/src/network/settlement.ts` and reproduced on the pinned Elysium fork at block 28,273,272).

### Local release checks

From `apps/web` with Node 24+, run `npm test`, `npm run build`, `npm run mainnet:check` and `node scripts/release/browser.mjs`. The offline package check discards a build with synthetic metadata. The browser check blocks remote requests and verifies public browsing and unavailable deployment handling at 360 and 1280 pixels across home, `#/send`, `#/borrow`, `#/earn`, and `#/team`. Neither proves live wallet operation. Use `npm run finality:sample` and `node scripts/release/estimate.mjs` for read-only checks after building the reviewed contract.

Both Elysium RPCs estimated 4,768,318 gas for creation at blocks 30,071,671 and 30,071,692 (`0.5007` vs `1.0001` gwei, implying 0.00239–0.00477 HYPE for deployment alone). Refresh before approval. The $10 pilot ceiling is a planning limit, not authorization to spend, and must cover actual funding, purchase and transaction costs across wallets. Lender USDC is separate. The UI limits individual fee requests and cannot enforce an aggregate dollar limit.

### Release and recovery

After independent review and a separately authorized deployment, export only the public build settings `VITE_PRIVY_APP_ID`, `VITE_PAYFOLD_ADDRESS`, `VITE_PAYFOLD_BLOCK` (decimal), `VITE_PAYFOLD_BLOCK_HASH`, `VITE_PAYFOLD_MAX_GAS_PRICE_WEI` and `VITE_PAYFOLD_MAX_FEE_WEI`. Run `npm run mainnet:package` to verify the deployment on both endpoints and assemble an isolated directory. This command does not publish. Inspect the directory and obtain release authorization separately.

The server expects a dedicated production Privy application with identity tokens, email, Google and embedded wallets. Keep `PRIVY_APP_SECRET`, `PAYFOLD_DATA_KEY` (32 random bytes as hex) and a sending-only `RESEND_API_KEY` in server secrets. Set matching `PRIVY_APP_ID` and use the packaged origin and sender. Verify hosted wallet recovery, invitation delivery, exact recipient binding and payment notification before expanding access. Identical email drafts are restricted for five minutes. When uncertain, reconcile the original hash before initiating another transfer.

With the same app ID and data key available to the process, run `node recovery.mjs backup /data/mainnet-APPID.sqlite /data/unique.backup` in the packaged service, substituting the actual ID. Keep an off-volume copy and store the key separately. Use `node recovery.mjs restore /data/unique.backup /data/new.sqlite` to validate a copy. It refuses existing destinations. Verify records offline before a supervised cutover with the writer stopped. Schedule backups and rehearse recovery on production infrastructure before launch.

## Payment experience

1. **Create.** The recipient sets an expiry and can restrict payment to one wallet. For underlying assets, they review the exact minimum quantity of each asset before signing. Automatic minimums round up in each token's smallest unit. They protect quantities only. Market values can change.
2. **Review.** An invoice link shows the recipient, exact share cost and agreed minimums. A separate estimate names its source block. New estimates never change the agreement.
3. **Pay.** If allowance is insufficient, the payer approves the exact shares in a separate transaction. The app waits for confirmation, checks the terms and wallet again, then simulates payment before requesting a signature. Conditions can still change before execution.
4. **Verify.** The contract checks the exact share debit and recipient credits. If any minimum fails, the entire payment reverts. A prior approval can remain. A verified receipt shows the actual delivery alongside the agreement.

One application contract supports both modes, cancellation and atomic replacement. Replacing an open invoice retires its link and requires fresh review of the successor. Invoice payments leave no share balance behind. The fixed-term loan feature holds pledged Compute until repayment or default; USDC moves directly between counterparties in normal repayments, and Payfold can hold USDC repayments indefinitely if a direct transfer to a lender fails until the lender withdraws an exact reviewed amount via `withdrawRepayment`. Swaps run separately through an external router. Payfold has no fiat payout.

### Dollar estimates

Invoices, receipts and team totals show a current USD estimate alongside the exact Compute amount. In the editor, choose **Calculate shares from USD**, enter a target and select **Use share amount**. The invoice fixes the resulting share quantity. Its market value can change.

The app checks [Montra’s public valuation](https://composites.montramarkets.xyz/docs/api) every minute. A receipt values the shares at the displayed market timestamp. Historical settlement prices and sale proceeds require separate evidence. The app falls back to exact shares when a price is missing, incomplete, untrusted or based on inputs at least five minutes old. The local fork uses test balances.

## Run the checks

Use Bash, npm and [Foundry](https://getfoundry.sh/) 1.5.1 (forge and cast build b0a9dd9). The project pins solc 0.8.26, Cancun, 800 optimizer runs and OpenZeppelin Contracts 5.6.1. Forge may fetch solc on first build. Cancun support is required for the transient reentrancy guard. The offline tests use local stubs. Wallets, keys and funded accounts are unnecessary.

```sh
cd contracts
npm ci --ignore-scripts
npm run check           # Format check, build, lint, launcher, offline tests and artifact checks
npm run test:fork       # Three identity checks and one complete Payfold scenario
bash gate0.sh           # Six protocol checks, including mint and direct redemption
```

The fork commands read historical state from the [Elysium RPC](https://rpc.elysium.kinetiq.xyz). The launcher checks chain ID and block hash before executing in a local EVM. Rate limits or unavailable state can interrupt a run. Keep the pin unchanged. These Forge checks run entirely in a local EVM.

## Gate 2 · Local browser app

Start with the contract install and `npm run check` above. Use Node 24, npm and Anvil from the same Foundry release. From the repository root, start [the launcher](apps/web/scripts/fork.mjs) and leave it running.

```sh
cd apps/web
npm ci --ignore-scripts
npm test
npm run fork
```

After the launcher creates its first invoice, use a second terminal from the repository root.

```sh
cd apps/web
npm run build
npm run preview
```

Open [Payfold on loopback](http://127.0.0.1:5173/) using that exact origin. The default launcher reads Elysium block 28,273,272. The conversion launcher uses block 28,803,052. Both write only to Anvil on port 8547, chain 31337. Keep both ports private. The launcher creates two throwaway accounts using local impersonation. These test accounts need no extension or real funds. To sign with OKX Wallet, see [Network](http://127.0.0.1:5173/#/network) and choose **Browser wallet** with a disposable account funded on this fork. Signing requires local HYPE for gas. Paying also requires local Compute.

1. Use the home page to compare estimated quantities and minimums for one Compute share. Inspect the [first invoice](http://127.0.0.1:5173/#/app) without connecting, or choose [Create invoice](http://127.0.0.1:5173/#/create), connect as **Test recipient** and copy the link after creation.
2. Open the link in a separate browser profile on the same computer. Choose **Test payer**. The payer starts with 2 Compute. Review any exact approval, then review payment separately.
3. Sign out and [open the invoice](http://127.0.0.1:5173/#/open) by link or invoice number. Compare the agreed terms with the amounts delivered. [Receipt verification](apps/web/src/network/protocol.ts) checks the contract, invoice, event and canonical receipt. One mined block is sufficient for this local fork only.

Run `npm run e2e` from `apps/web` in a third terminal with Google Chrome installed and the seed invoice open. The [browser tests](apps/web/scripts/e2e.mjs) create fresh invoices and consume local test shares. Restarting the launcher creates a new deployment and invalidates old links. Rebuild and restart preview after each reset because the build copies the generated session configuration. An unknown broadcast can block further writes while the app checks it. Never assume it failed or retry blindly.

### Compare payouts and open the workspace

Start on the [homepage](http://127.0.0.1:5173/) with a dollar target. The folder and calculator share the same estimate. Choose **Receive assets** to check four token quantities and their 1% minimums, or **Keep portfolio** to receive Compute. **Use these terms** opens an editable invoice with the calculated share amount and delivery choice. The editor refreshes the asset estimate before review. If Montra’s price is unavailable, select **Enter Compute directly**.

**Convert to USDC** requests a read-only Elysium market quote for the entered amount. **Create share invoice** requests Compute. After settlement the recipient can review a separate swap on the conversion fork. Market conditions and local liquidity can differ.

Select [Launch app](http://127.0.0.1:5173/#/dashboard) to see the 12 most recent invoices on the local deployment. Connect a wallet to check its Compute balance and narrow the records to invoices it received, was assigned or paid. The account stays connected while navigating the workspace. Reloading the page requires reconnecting.

- [Invoices](http://127.0.0.1:5173/#/invoices) opens links and numbers, filters the current page and lets you browse older invoices.
- [Activity](http://127.0.0.1:5173/#/activity) lists creation, cancellation, replacement and verified payment transactions for each page of invoices. Open the invoice for the full terms and receipt.
- [Settings](http://127.0.0.1:5173/#/settings) shows the connected account and contract, links to the local network details and saves the compact list preference in this browser.

### Check a recipient portfolio

Open [Wallet portfolio](http://127.0.0.1:5173/#/portfolio) and enter a public address, or follow **View recipient portfolio** from a verified receipt. The page shows current Compute and constituent token balances at one checked block. It separately estimates what redeeming the wallet’s Compute would yield. Dollar estimates use Montra’s current Compute valuation. Looking up an address requires no wallet connection.

For a funded wallet, enter a share amount under **Preview a redemption** and select a quantity tolerance. Payfold checks the amount against the portfolio balance and shows estimated outputs and suggested minimums for each token at the same block. The preview requires no signature.

To redeem on the local fork, select **Review redemption**, choose the wallet holding Compute, then check each minimum in the confirmation dialog before clicking **Sign redemption**. The wallet sends one simulated Montra redemption to itself. Use **Check previous redemption** after a reload to verify a saved transaction hash. If the wallet never returned a hash, use **Check previous redemption** and paste the transaction hash from wallet activity. Payfold checks the saved nonce, call data, and submission block before clearing the request. Older requests saved without a hash and nonce require manual inspection in the wallet. A verified redemption shows actual delivery from the transaction. Check the portfolio again to refresh balances.

### Sample the direct Compute to HYPE market

In **Wallet portfolio**, use **Preview a conversion** to check a USDC or HYPE quote. The entered Compute amount is checked against the portfolio balance on the local fork. The estimate and suggested minimum use market data from the displayed Elysium mainnet block. Pool fees are included in the output and network fees are separate. Payfold sends the amount to the public market RPC without the portfolio address and requests no wallet signature.

From `apps/web`, run `npm run quote:compute-hype`. The command reads Montra’s registry and simulates four exact-input sales through its Uniswap v4 quoter at one checked Elysium mainnet block. It prints HYPE output and quote gas units for each size. Each sample starts from the same pool state. A wallet, token approval and transaction signature are unnecessary. Execution gas and live proceeds can differ.

Run `npm run quote:compute-usdc` to sample the direct Compute → HYPE → canonical Elysium USDC path. It checks token decimals and both pool IDs, then compares the two-hop quote with the two single-pool simulations at the same block. At block 28,803,052, the route quoted 2.071886 USDC for 0.04 Compute before transaction gas. From `contracts`, run `npm run test:usdc-fork` to reproduce the router execution in a local Forge EVM at that block. The success test checks the exact Compute debit, USDC credit, no router residue and both allowances consumed. A minimum one raw USDC unit higher causes the swap to revert and leaves the two prior approvals intact.

The fork also checks registry ownership, dependency runtime hashes and the standard EIP-1967 implementation, admin and beacon slots. At blocks 28,803,052 and 28,838,721, the registry owner was Safe `0x21219961aE9c7eBC2733a371d8b1acd66b003cf4`, reporting a 2-of-3 threshold, zero enabled modules and no pending registry owner. The standard slots were empty on the registry, router, Permit2, quoter and pool manager at both blocks. Those slot checks cover that proxy standard. The owner can repoint the registry keys used to find these dependencies. [Montra registry documentation](https://composites.montramarkets.xyz/docs/addresses)

Elysium Permit2 matches the verified Ethereum Permit2 compiler output byte for byte after checking and zeroing the two documented immutable words for the chain ID and EIP-712 domain separator. The fork reproduces the comparison against the digest of Sourcify's recompiled runtime. [Permit2 compiler record](https://sourcify.dev/server/v2/contract/1/0x000000000022D473030F116dDEE9F6B43aC78BA3?fields=runtimeBytecode.recompiledBytecode,runtimeBytecode.immutableReferences,compilation)

Uniswap lists Montra's router `0xA13f7611115752DEB2B13813BDDE16A5073e4b45` as Universal Router 2.1.2, source revision `802fe4c18f47300e0f183e2a42e9146ec2ea9fc3`. The Elysium creation transaction `0x73e48145f1764a76e4be4b2b04306e93c4744bda57d4515e17e1e1f378318f9f` succeeded at block 256,483. Its receipt confirms the address, and its input hashes to the published initcode hash `0x671141780239344d70783fdcb282cb6c34736e3628869d89901cd8f98d7b6c9b`. The creation input includes the expected Permit2 and pool manager addresses. [Uniswap Elysium deployment manifest](https://github.com/Uniswap/contracts/blob/main/deployments/json/99901.json) · [Universal Router 2.1.2 source](https://github.com/Uniswap/universal-router/tree/802fe4c18f47300e0f183e2a42e9146ec2ea9fc3)

The upstream build reproduced all 26,238 bytes of creation code. A read-only `eth_call` at the deployment's parent block used the original sender, nonce and creation input. It reproduced all 24,380 deployed runtime bytes, including the immutables. The runtime hash also matches the pinned USDC fork. Wallet signing still needs an approval and simulation flow with its own tests.

To reproduce this result, check out Uniswap's `2.1.2` tag with its recorded submodules in a separate directory. With Foundry 1.5.1 and Solidity 0.8.26 installed, run the following from that checkout in Bash. The build uses the tag's Cancun settings, IR and 3,000 optimizer runs.

```sh
set -euo pipefail
git submodule update --init --recursive
for spec in '@openzeppelin/contracts/5.0.2' '@uniswap/v2-core/1.0.1' '@uniswap/v3-core/1.0.0'; do
  package="${spec%/*}"
  version="${spec##*/}"
  name="${package##*/}"
  mkdir -p "node_modules/$package"
  curl -fsSL "https://registry.npmjs.org/$package/-/$name-$version.tgz" |
    tar -xz -C "node_modules/$package" --strip-components=1 || exit 1
done
forge build --offline contracts/UniversalRouter.sol --skip test --skip script \
  --remappings '@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/'
```

From Payfold's `contracts` directory, run `npm run verify:router -- /path/to/universal-router/out/UniversalRouter.sol/UniversalRouter.json`. The verifier uses Foundry's `cast`, `jq`, and the public Elysium RPC.

### Rehearse a USDC conversion with a disposable signer

From `apps/web`, run `npm run rehearse:usdc` with Node 24 and Anvil 1.5.1. The command starts and stops its own loopback fork of Elysium block 28,803,052, on a separate ephemeral port. It generates a wallet in memory and funds it with local balances. The signer submits two exact approvals for 0.04 Compute, with a five-minute Permit2 allowance to the router. After confirmation, it rechecks route dependencies, quotes at a fresh local block, and simulates both the reviewed swap and a one-unit-above-quote floor. Only the reviewed swap is signed.

The rehearsal quoted and delivered 2.071886 USDC at a reviewed minimum of 2.051168 USDC. It checks the signed transaction, canonical receipt, token transfers and balance changes. Both allowances must finish at zero. The output lists the three signed transaction hashes and actual fork gas paid.

### Buy Compute for payroll

Open [Team invoices](http://127.0.0.1:5174/#/team) in a fresh sandbox and choose **Buy now**. Connect a disposable browser wallet and enter a budget such as $100. A separate local session can start with only test HYPE for the browser wallet. Run `npm run fork -- --buy <wallet-address>` from `apps/web`, then `npm run dev` in another terminal and open [Team on Anvil](http://127.0.0.1:5173/#/team). This replaces the local 31337 session. The sandbox on 420031337 runs separately.

The budget is an estimate. Payfold quotes 0.01 HYPE against USDC on the same fork block, assumes $1 per USDC and rounds the HYPE input down to whole wei. It then quotes the direct HYPE/Compute pool using [Montra’s registry and router](https://composites.montramarkets.xyz/docs/addresses). The buy screen shows the exact HYPE input, estimated shares, minimum shares and receiving wallet. Gas is extra. Quotes with over 2% price impact relative to a small purchase are blocked. The 1% output tolerance rounds the minimum up in Compute units. It protects the share quantity only.

**Buy Compute** simulates the purchase and requests one payable swap from the connected wallet. No token approval is needed for native HYPE. The router pays the signer. The app verifies the canonical receipt, exact transaction and net Compute credit before showing success. If the wallet loses the hash, reopen **Buy now** and enter the hash from wallet activity to check the original request. Invoice approval and settlement remain separate. All buys use test funds on loopback.

### Try USDC conversion with a browser wallet

Start the conversion fork from `apps/web` with `npm run fork -- --conversion`. To fund a disposable browser wallet with 0.08 local Compute and local HYPE, add its public address after `--conversion` when starting the fork. Starting a fresh fork replaces the previous local session and its invoice links. Build and serve the app after the launcher writes the current configuration.

Connect the wallet to **Anvil 31337**, RPC `http://127.0.0.1:8547`, and open that address in [Wallet portfolio](http://127.0.0.1:5173/#/portfolio). Use **Convert to USDC on the local fork**. Review and sign the exact Compute approval for Permit2, the five-minute router allowance, and the freshly simulated swap separately. The confirmation displays estimated USDC, the exact minimum at 1% tolerance, and the signing wallet as recipient.

If you decline the swap, the portfolio shows both remaining allowances and lets you revoke them independently. If the wallet loses the transaction hash, reload the portfolio and paste the hash from wallet activity. Payfold checks the saved request against the sender, nonce, calldata and canonical receipt. A successful swap shows the USDC transfer credit. Run `npm run e2e:conversion` against the conversion fork and built preview to exercise this flow in Chrome using an injected disposable signer.

A browser wallet can retain a nonce from a previous Anvil session. If the wallet signs a future nonce, use **Verify conversion request** to see the nonce Anvil expects. **Discard queued local request** removes the matching transaction from the local Anvil pool so you can review again. If the wallet keeps proposing its previous nonce, select the current Anvil nonce in the wallet or switch to a fresh disposable account.

A manual OKX Wallet run confirmed both exact approvals and the swap on Anvil at blocks 28,803,057–28,803,059. The swap debited 0.04 Compute and credited 2.071886 USDC to the signing wallet. The balance change matched the USDC transfer event, and both allowances returned to zero.

### Pay someone directly and cash out on the local fork

Use the running lending fork on chain 31337. Starting a new fork invalidates the current session’s invoices and invitations. All balances and transfers here are local test funds. The sender and employee each need test HYPE to sign transactions. Receiving a transfer alone needs no gas.

On [Team](http://127.0.0.1:5173/#/team), connect your wallet and choose a route.

- **Pay a wallet** accepts a personal Elysium address and a Compute amount. No Payfold account is needed to receive tokens. Verify the full address in the confirmation. The pilot excludes contract recipients.
- **Employees & invitations → Pay team member** uses the receiving wallet of an accepted employee. Direct transfers are independent of invoice settlement. Check outstanding invoices and [Activity → Transfers](http://127.0.0.1:5173/#/activity) to avoid paying twice.
- **Pay by email** supports immediate payment with [Privy wallet pregeneration](https://docs.privy.io/recipes/pregenerate-wallets). Only the treasury signs the transfer. The recipient can be new to Payfold and sign in later.
- **Request wallet confirmation first** keeps the original invitation flow. This is the default without pregeneration. The first signature requests a wallet. After the recipient confirms, select **Refresh team → Pay confirmed wallet**, check the address and amount, then sign. For this route, choose **Private link only** for addresses outside the Resend test account. Copy the link immediately. Invitations expire in seven days and can be revoked before confirmation.

#### Test immediate email payroll

1. Configure the team service below. Put the test app’s `PRIVY_APP_SECRET` and the public `PAYFOLD_TREASURY` address in `~/.payfold/team.env`. Restart `npm run teams` from `apps/web`. Keep the secret out of the web directory and browser. Remove the secret and restart to disable immediate payments. Preview mode suppresses Resend delivery but still contacts Privy.
2. Connect the treasury, enter a consenting test email and amount, and select **Find or create wallet**. Payfold checks up to five pages of the test app’s users for email and Google matches. An unknown email creates a real Privy account and Ethereum wallet even if you stop before signing. Use the confirmation route for an ambiguous match or existing account without a suitable wallet.
3. Verify the complete email address, wallet and amount. The transfer sends local Compute directly to the wallet. A typo or an unread email cannot reverse it. No email address appears in token calldata.
4. After verifying the transfer, Payfold requests one email when Resend is enabled. The test sender only delivers to the Resend account address. For other addresses, share the receipt link privately on this computer. Open it in a separate profile and sign in with the matching account to open Portfolio. The link grants no wallet access by itself. Payment records belong to this fork and are cleaned up after 90 days on subsequent preparations.
5. If email fails, share the receipt link. If the browser closed after signing, check Activity, verify pending transfers and enter the original hash under **Prepared** to record it and notify the recipient. Never pay again to retry an email.

After receiving Compute, keep the shares by taking no further action. For a USDC payout, open [Portfolio](http://127.0.0.1:5173/#/portfolio) with the receiving wallet, enter the payment amount or choose **Use all Compute**. This includes any older shares in that wallet. Review the exact approval, short-lived router allowance and swap separately. The swap pays your own wallet. **Send USDC** prefills the verified swap proceeds. Check the destination and amount before confirming. **Use all USDC** includes any pre-existing USDC. This is an on-chain token transfer within the local fork, with no bank withdrawal or bridge.

If the wallet loses its response, use **Verify transfer** with the original wallet transaction hash. Check Activity before attempting another payment. From `apps/web`, `node scripts/e2e-payroll.mjs` exercises the direct payment, conversion and outgoing transfer with disposable Chrome wallet adapters on the running local lending fork. It leaves the test transfers visible in Activity and does not send email.

### Review team invoices

Open [Team invoices](http://127.0.0.1:5173/#/team) and paste up to 12 invoice links from the current fork. The list shows each recipient, delivery mode, expiry and expected payer. Totals use exact Compute units at the displayed block. An open invoice below its minimum remains outstanding. Verified payments are grouped by the wallet that sent them. Use **Review invoice** for the individual payment and **Refresh invoices** to check changes made elsewhere.

Open **Contributors** to label checked recipient addresses. Labels stay in this browser and never enter invoice terms, links or exports. Leave a label blank to remove it. Clearing the list removes its saved links and labels.

Open **Treasury funding**, enter a payer address and select **Check funding**. The panel reads Compute and HYPE balances at the invoice review block. It shows assigned obligations and the Compute shortfall, with eligible unassigned invoices listed separately. Open invoices below their minimum are included in the totals. If an invoice cannot be read, the panel marks the assigned amount as partial and withholds the shortfall.

The preparation list below the funding check puts assigned invoices first and orders each group by expiry. You can include eligible unassigned invoices. It accounts for the cumulative Compute needed, flags requests with blocked minimums or missing estimates, and links to each invoice for individual review and signing.

Choose **Download verified payments CSV** after a paid invoice has been verified. The file covers verified payments in the current list and includes exact shares, delivered token quantities, UTC settlement time, block and transaction identifiers, and receipt links. It records the review block and rechecks its hash before download. Historical USD values appear as unavailable. Import address, hash and exact quantity columns as text to preserve precision in spreadsheet apps.

### Sign in with email or Google

This optional integration uses [Privy React](https://docs.privy.io/basics/react/quickstart). Payfold loads the hosted SDK when you choose a sign-in method or return from Google. Signed-out invoice links, receipts, test roles and existing browser wallets still work without an app ID.

1. Use a dedicated test app in the [Privy dashboard](https://dashboard.privy.io/). Enable email OTP, Google and Ethereum embedded wallets. Allow the exact development origin `http://127.0.0.1:5173`. For sandbox testing, configure the sandbox origin separately. Keep any Google client secret in the provider dashboard.
2. Put only the public ID in `apps/web/.env.local` as `VITE_PRIVY_APP_ID=your_public_app_id`. Restart Vite or rebuild the preview. Vite exposes client variables to browsers. Never put an app secret, wallet key, or verification code there.
3. Open [Overview](http://127.0.0.1:5173/#/dashboard), select **Sign in**, then **Continue with email** or **Continue with Google**. Authentication uses the hosted service, even when blockchain transactions run locally. Use disposable test identities. Avoid using the same address for both methods while the provider permits automatic account merging. Disable automatic merging before testing independent identities with matching email addresses.
4. Review the wallet explanation. Choose **Create embedded wallet** only if you need a new wallet. Check the receiving address and network before selecting **Use this wallet**. Payfold checks the linked Ethereum address, wallet chain ID and deployment block. It stores the confirmed address by Privy user ID and app ID in this browser to detect changes on return. Clearing site data removes that local comparison.
5. Use the header wallet menu to **Sign out**. Return with the same login method and verify the original address. Stop if the wallet differs. Closing a dialog alone does not end a Privy session.

The wallet starts without automatic funding. A local invoice creator needs test HYPE. On the lending fork the local funding script described below accepts the public address. Test one invoice creation, verify the creator on its receipt and repeat the address check after signing out. Verify recovery on another device before relying on the provider. A successful dialog or mocked test cannot establish wallet recovery or signing compatibility. Never expose raw Anvil to the internet.

### Hosted team pilot

The hosted service uses a separate team directory. Local records, local receipt links, test balances and fork state stay on the development computer. Wallet confirmation shares the address with the treasury. It never transfers tokens. Use only consenting test participants.

1. Add `https://payfold.heclab.xyz` to the Privy test app’s allowed origins. Keep the local origin for fork testing. Check the Fly TLS certificate before sign-in.
2. Sign in as the configured treasury and review the email and proposed Compute amount. Signing the invitation requests one real email from `payments@payfold.heclab.xyz`. Check Resend for delivery. A submitted message can still bounce.
3. In a separate profile, open the link, sign in with the invited email, review the treasury and receiving wallet, then confirm or decline. Refresh the treasury view to see the response. The pilot has no chain RPC or payment actions.

#### Operating the hosted service

From `apps/web`, run `node scripts/hosted/build.mjs` after installing locked dependencies. It prints a new isolated release directory containing the server bundle, public assets, Dockerfile and Fly configuration. Inspect the directory before any authorized release. Never deploy the workspace root. Run `flyctl config validate -c scripts/hosted/fly.toml` and check `flyctl status -a payfold-heclab`. For an approved release, run `flyctl deploy --remote-only --ha=false --volume-initial-size 1` from the printed directory.

Fly runs one auto-stopping Machine in Frankfurt with a 1 GB volume mounted at `/data`. Keep a single writer. The app expects `PRIVY_APP_ID`, `PAYFOLD_TREASURY`, a sending-only `RESEND_API_KEY` and a separate 32-byte hex `PAYFOLD_DATA_KEY` through Fly Secrets. Never rotate the data key without migrating the encrypted records. Back up the volume and key separately and rehearse recovery before expanding access. The Privy app secret is unnecessary here. Use `/healthz` to check availability. The Fly hostname links to the canonical domain where sign-in and API calls are enabled.

### Manage a team and preview an email invitation

Use Node 24, the local lending fork, and two separate Privy test accounts with different emails and embedded wallets. Enable [Privy identity tokens](https://docs.privy.io/user-management/users/identity-tokens) under **User management → Authentication → Advanced**. Keep the existing public app ID in `apps/web/.env.local`.

1. With the fork and `npm run dev` running, run `npm run teams` in another terminal from `apps/web`. Vite forwards `/api/team` to the loopback Node service on port 8552. The sandbox build omits the directory.
2. On [Team](http://127.0.0.1:5173/#/team), connect the treasury through email or Google and open **Employees & invitations**. Enter the employee name, email and proposed Compute amount. **Sign and create preview** requests an off-chain wallet signature. Preview mode sends no email. Copy the private link while it is visible.
3. Open the link on this machine in a separate browser profile. Sign in with the invited email, check both wallets and the amount, then decline or accept. Acceptance opens a draft. Creating the invoice still requires test gas and a separate signature. A link expires after seven days and can be used once. Revoke a lost link before issuing another.
4. Choose delivery and review the seven-day invoice before signing. **Refresh team** checks the deployment, receiving wallet, random reference, treasury, amount and invoice lifetime (up to five minutes between preview and mining). Changed terms and replacements require separate review. Follow the invoice link to review payment. Only a verified settlement receipt counts as payment.
5. Treasury users can rename accepted profiles and remove records. Removing a record removes it for both parties and leaves all on-chain invoices intact. Records are scoped to the Privy account, wallet and fork deployment. Remove test records before resetting a fork. Inactive invitations are purged after 90 days on subsequent use. Accepted records persist until removed.

The single-server pilot uses SQLite under `~/.payfold`. Contact details are encrypted with a local `team.key`. Keep this directory private and back up the key separately from the database. The server stores a keyed digest of the invitation token. The browser keeps the token in tab storage through sign-in and clears it on acceptance, decline or dismissal. Never share invitation URLs publicly or enable email click tracking for these links.

#### Enable real invitations deliberately

Verify a [Resend sending domain](https://resend.com/docs/dashboard/domains/introduction) and create a [sending-only API key](https://resend.com/docs/dashboard/api-keys/introduction) scoped to it. In the generated **server-only** file `~/.payfold/team.env`, set `PAYFOLD_FROM` to a bare sender email, `PAYFOLD_TREASURY` to the authorized public embedded wallet address and `RESEND_API_KEY` to the private key. Never put the key in Vite settings, Git or chat. Set `PAYFOLD_MAIL=resend` and restart `npm run teams` only when ready. Revert to `PAYFOLD_MAIL=preview` and restart to disable delivery.

**Sign and send invitation** requests one real email. The limit is 25 invitations and wallet preparations combined per treasury account and wallet per rolling day, including previews. Submitted means the provider accepted the request. Check Resend for actual delivery or ambiguous results. There are no automatic retries.

Loopback links work only on the development machine. Before inviting remote employees, provide a reviewed HTTPS deployment with a persistent private volume, same-origin API reverse proxy, protected chain gateway, matching Privy allowed origin and exact `PAYFOLD_ORIGIN`. This implementation reads the local deployment manifest. Never expose the development server or raw Anvil. Hosting and mainnet are separate release steps.

### Try a terminal-only contributor invitation

With the local fork and preview running, open a third terminal in `apps/web`.

```sh
npm run invite -- contributor@team.test 0.005
```

The command uses the local **Test payer** address and writes the invitation link and eight-digit verification code to the terminal mailbox. Open the link on this machine, enter the code and review the proposal. Accepting opens an invoice with the amount and payer filled in. Connect **Test recipient** or a funded disposable browser wallet, choose delivery, and review before signing. Copy the invoice link into a second browser profile and pay as **Test payer**.

Use fictional `.test` addresses. One invitation is available per process for 15 minutes and can be accepted or declined once. Stop the process to revoke it. Stop any running invitation process before `npm run e2e` so the browser tests can use port 8551. Privy sign-in and the terminal mailbox are separate. This command does not deliver email invitations.

### Remote testing

[Kinetiq lists an Elysium testnet](https://elysium.kinetiq.xyz/docs/connecting-to-elysium) on chain 99801. [Montra’s published addresses](https://composites.montramarkets.xyz/docs/addresses) cover chain 99901. At testnet block 37,523,433, hash `0x26bed710418ff0f9006bdf79e13aa2e46cc537c1324d93384787748f5ef221e1`, `eth_getCode` returned empty code at all seven [configured addresses](apps/web/src/network/montra.ts) for the registry, factory, Compute and its four assets. Equivalent testnet deployments and a source of test Compute remain unverified.

### Rehearse the shared testing setup locally

From `apps/web`, run `npm run sandbox:build` and `npm run sandbox:check` with Node 24, Foundry and Chrome. The check starts a separate fork and two disposable software signers behind the Chrome wallet interface. It starts the test payer with zero Compute, verifies one signed $100-equivalent purchase, then checks invoice creation, exact approval, payer debit, recipient credits and signed-out receipts for both settlement modes. The check exits and discards its fork.

To pay the pre-created 0.04 Compute invoice with one disposable wallet, run:

```sh
npm run sandbox:fork -- <payer-address>
```

For a full create-to-pay exercise, also pass a separate disposable recipient address:

```sh
npm run sandbox:fork -- <recipient-address> <payer-address>
```

Leave the fork running. In another terminal, run `npm run sandbox:build` and `npm run sandbox:preview`. Open the [seed invoice](http://127.0.0.1:5174/#/app). Add a custom network to the browser wallet with chain ID **420031337**, RPC **http://127.0.0.1:8657/rpc** and currency symbol **HYPE**. Each supplied address starts with 3 test HYPE. The payer also receives 0.5 forked Compute, with the credit checked before the gateway starts. The seed invoice is assigned to that payer and delivers the four underlying assets to a fixture recipient. The app checks the deployment block before using the connected wallet.

The browser build fetches a deployment manifest without unlocked roles. The gateway accepts bounded reads and signed transactions for this sandbox’s Payfold contract, its Compute approvals and the single direct HYPE/Compute purchase. Older sessions can preview purchases until a fresh gateway starts. If the wallet sends its own Chrome extension origin, set `PAYFOLD_SANDBOX_WALLET_ORIGIN` to that exact origin when launching. Use `PAYFOLD_SANDBOX_READ_ONLY=1` to rehearse with writes disabled. The sandbox runs on loopback and resets on restart. Remote access, faucet claims, persisted sessions and signed USDC conversions on the shared profile are pending.

With the OKX extension installed, choose **OKX Wallet on Payfold sandbox**. If that provider reports a different chain ID, use **Switch network in OKX Wallet** to request the switch. Payfold checks the chain ID and deployment block again before connecting.

### Browser evidence

The workspace revision passed `npm test` (176 client tests), `npm run build`, `npm run e2e` and `npm run e2e:conversion`. Chrome exercised the calculator handoff, wallet changes, dashboard records, payment and recovery on the conversion fork. The calculator test uses a fixed market price and fork-backed token quantities. The conversion suite uses a disposable injected signer. Layout and accessibility checks covered widths from 320 to 1440 pixels.

The built app passed the following checks on the local fork. The rejection test uses a mock browser provider. Successful writes and the racing cancellation execute on Anvil.

| Scenario | Observed result |
| --- | --- |
| Minimum too high | Payment blocked before approval. Replacement retired the old ID and required fresh review. |
| Underlying payment | Payer spent 0.01 Compute. Recipient gained 0.001161859280116837 wNVDAx, 0.00077163 EQANT, 0.00087942 EQSPCX and 0.00012902 EQMU. |
| Cancellation mined after simulation and before payment | Payment reverted with zero logs and unchanged balances. The UI showed the remaining 0.02 Compute allowance. |
| Share payment using that allowance | Recipient gained exactly 0.02 Compute. Reload after broadcast recovered the receipt without another approval or payment. |
| Recovery across tabs | A pending request blocks its own account. A second account can proceed, and a peer tab can recover the invoice link while keeping its current route. |
| Signed-out verification | New browser contexts verified both settlements. Keyboard focus, table headers, six viewport widths from 320 to 1440 pixels, and automated axe checks passed on the exercised screens. |

The app checks the pinned dependency identities before writes. A change after simulation remains possible. The Node 24 clean export passed 22 offline contract tests, 70 client tests and the production build. Both pinned Forge runs and the Chrome suite passed. A previous fork link was rejected after reset. The open invoice and wallet dialog also passed at 200% browser zoom.

A disposable MetaMask 13.61.1 profile connected to local Anvil. The test verified connection rejection, wrong-network handling and approval rejection. MetaMask displayed the exact 0.025 Compute spending cap and Payfold spender. The isolated wallet could not complete its external security check, so that MetaMask run ended before settlement. The later OKX Wallet run completed settlement. Both settlement modes passed in Chrome with the local test accounts. Human usability testing and screen reader testing remain open.

## Gate 1 · Invoice settlement

[Payfold](contracts/src/Payfold.sol) takes one factory and a one-element address array. The [fork scenario](contracts/test/SettlementFork.t.sol) used factory `0x8263E6DA770ee872c48A57E934Fc633f519205ab` and Compute `0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1`. These are test inputs only. The contract checks the factory's EIP-1167 clone target and commits to the ordered asset list. It accepts 1–16 constituent contracts and invoices expiring within 30 days.

The recipient chooses mode 0 for shares or 1 for underlying assets. Single payments take only the invoice ID. For a paid invoice, read `getInvoice(id)`, then find the contract's `InvoicePaid` event for that ID at `settlementBlock`. Check the canonical transaction receipt and confirmation policy before presenting a payment as confirmed. A replaced invoice retains its original terms and links to a new ID.

### One instance, three invoices

In the pinned local fork the payer started with 2.264515936767817698 Compute shares. The recipient was the separate test address `address(0xCAFE)`.

| Invoice | Result | Payer shares after |
| --- | --- | ---: |
| 1 · Shares | Recipient gained exactly one share | 1.264515936767817698 |
| 2 · Underlying | EQMU minimum exceeded available output by one base unit. No payment event, invoice or token changes. Prior allowance remained. | 1.264515936767817698 |
| 3 · Replacement | The old ID rejected payment. The successor delivered all four assets. | 0.264515936767817698 |

The successor used 1% tolerance with upward rounding. Each amount below matched the measured credit and the event. The settlement contract retained no additional shares.

| Asset | Agreed minimum | Delivered |
| --- | ---: | ---: |
| wNVDAx | 0.115024068731566962 | 0.116185928011683799 |
| EQANT | 0.07639227 | 0.07716390 |
| EQSPCX | 0.08706324 | 0.08794266 |
| EQMU | 0.01277332 | 0.01290234 |

Measured gas for warm calls in a single Forge test was 172,831 for share creation, 372,366 for underlying creation, 415,272 for replacement, 92,259 for share payment and 258,540 for underlying payment. These exclude separate approvals and transaction overhead. The RPC header and Forge both reported a block limit of 2^50 gas. Confirm practical transaction limits and fees separately before release.

### Reproducibility and coverage

The 22 offline Forge tests include three 256-case fuzz tests and a stateful model with 128 runs of 32 actions. [Delivery checks](contracts/test/DeliveryChecks.t.sol) cover malformed returns, short credits, callbacks and a successful simulation followed by lower output. [Invariant checks](contracts/test/InvoiceInvariant.t.sol) compare terms, history, debits, credits, supply and allowance with an independent model. Foundry 1.5.1 logs warnings when probing optional invariant hooks. Check that all five modeled actions run.

Use `forge inspect Payfold abi --json` from the contracts directory for client generation. [The artifact check](contracts/test/artifact_test.sh) pins the exact Forge ABI representation and creation bytecode before constructor arguments. The current compiled runtime is 13,844 bytes. Immutable values affect deployed bytecode. A release requires a separate review of the actual runtime and configuration.

## Gate 0 · Protocol compatibility

The six protocol tests exercise Montra's deployed code at the same fork block. Three identity tests also run in the Gate 1 command.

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

All four constituents use a shared upgradeable beacon. The [security model](https://composites.montramarkets.xyz/docs/security) and issuer controls matter even when factory membership passes. These results describe a single snapshot. Before public release, verify the implementation against source, review bridge controls and establish who can upgrade the beacon or pause or freeze the [underlying assets](https://composites.montramarkets.xyz/c/0x78dcc3cd151357faf207bdc126bef46ef5d01df1). Obtain an independent contract review and document target-chain finality, practical gas limits and fees. The [RPC documentation](https://montramarkets.xyz/docs/rpc) gives a 32 KiB signed transaction limit. That limit does not establish a gas budget or a confirmation count for invoices. Public deployment requires separate approval.

### Test Borrow and Earn locally

From `apps/web`, run `npm run fork -- --lending` and wait for “Local fork ready”. In another terminal in the same directory, run `npm run dev`. This mode needs the local fork port 8547 and web port 5173. Each new session creates a fresh market on the pinned Anvil fork. Use disposable roles only. The simulated price stays at 50 USDC per Compute. The fork gives the test recipient 2 Compute and 25 USDC and the test payer 200 USDC, of which 100 USDC starts supplied. The USDC comes from impersonating the pool manager locally, so this session is unsuitable for measuring swap liquidity.

1. Open [Borrow](http://127.0.0.1:5173/#/borrow), choose **Test recipient**, enter 1, approve Compute and deposit. Select **Borrow** and borrow 15 USDC. The liquidation threshold for one share is 19.25 USDC.
2. Select **Advance one day** to accrue interest. This moves time for the entire local chain and can expire invoices. Otherwise the fork advances one second per mined block. Refresh to see changes made in another tab.
3. Disconnect from the wallet menu. In [Earn](http://127.0.0.1:5173/#/earn), choose **Test payer** to inspect the supplied balance and variable APR. Supply another 10 USDC, then withdraw 10. Only unborrowed liquidity is available.
4. Switch back to **Test recipient**. Under Borrow, use **Repay → Max**, approve USDC and repay. Use **Release → Max** to recover the Compute. The payer can now withdraw the remaining supply and interest. Revoke leftover approvals if you change amounts.

Run `node scripts/e2e-lending.mjs` against a fresh session with Chrome installed and no concurrent users. It snapshots the local fork, exercises both roles, checks balances and allowances, and restores the snapshot. Run builds separately because regenerating the ABI can reload the dev page. The test does not simulate a market crash or real lender commitments.

### Use OKX for Borrow and Earn

With the lending fork running, use `node scripts/lending-wallet.mjs <public-test-wallet-address>` from `apps/web` to top up that wallet to 1 Compute, 25 USDC and 3 test HYPE on Anvil. Use a disposable public address only. The script checks the fork and market, draws tokens from the local pool manager and leaves existing positions intact. Running it again after a deposit replenishes the wallet, so use it only when you want additional test funds.

In OKX select chain 31337 with RPC `http://127.0.0.1:8547`. Disconnect any test role in Payfold. Open [Borrow](http://127.0.0.1:5173/#/borrow), select **Sign in → Wallet → OKX Wallet** and check the account. Deposit 1 Compute and borrow 10 USDC. In [Earn](http://127.0.0.1:5173/#/earn), supply 5 USDC from the same account. Approve only the amount shown for each deposit or repayment. The optional day advance affects every user and invoice on this fork. Withdraw the supplied funds, repay the debt in full and release the collateral. Review each wallet prompt on the local network.

For automated verification, run `node scripts/e2e-lending-wallet.mjs` only on a fresh, unused lending session. It restores a chain snapshot on exit. Chrome uses an injected OKX-compatible adapter with a disposable signer. This checks the provider path, including a declined request, without operating the extension.

### Check page layout and accessibility

With the lending fork and app running, use `node scripts/audit-pages.mjs` from `apps/web` with Chrome installed. It checks 24 page states at 320, 360 and 1366 pixels, including signed-out views, error pages, and a transaction receipt opened by keyboard from Activity. It checks titles, main headings, horizontal overflow, visible receipt-link focus and automated axe rules. It uses no wallet, signatures or snapshots. Review the visual layout and screen reader experience separately.

### Replay a completed lending session

Keep the original Anvil process running. A new fork starts a separate history. This walkthrough uses existing receipts and requires no new signatures.

1. Open [Activity](http://127.0.0.1:5173/#/activity). With no wallet connected, the page shows the session across wallets. Use **Sign in** and choose the original test account to see just its activity. Dates follow the fork clock.
2. Choose **Borrow**. Read from oldest to newest to follow the collateral deposit, USDC loan, repayment and release. Open the repayment and release in turn. Check the status, sender, transfer amounts and destination. The release receipt shows the Compute returned to the wallet.
3. Choose **Earn**. Compare the supply and withdrawal receipts. For a single deposit followed by a full withdrawal, the difference is the interest received in test USDC.
4. Choose **Approvals** to show which spending permissions the wallet signed. An approval alone does not move funds. Choose **All** to see the sequence alongside invoice events. A transaction link opens its receipt in a separate tab.
5. Open [Borrow](http://127.0.0.1:5173/#/borrow) and [Earn](http://127.0.0.1:5173/#/earn) to check the remaining debt, collateral and supplied balance. After full repayment, release and withdrawal, all three should be zero for that account.

When presenting, identify the simulated USDC liquidity and fixed test price up front. These receipts show local execution only. They cannot establish public liquidity or future returns.

### Compute-backed borrowing feasibility

Run `bash contracts/gate0.sh lending` for the [five local fork tests](contracts/test/LendingFork.t.sol). The Elysium snapshot is chain 99901, block 29,326,150 (2026-12-22 10:13:30 UTC), hash `0xfefdbdbdecd916d476ddeb8c619abf0d2d16ac1fc14501d82b65e42ed79534ca`. No public market was created. The settlement ABI and production contracts are unchanged.

On the fork the [Kinlend-listed Blue core and adaptive rate model](https://kinlend.org/docs/contracts) accepted a new Compute/USDC market at 38.5% liquidation LTV. The test sold one share for 50.272184 USDC, supplied 25 USDC and borrowed 15 USDC against another share. It rejected liquidation while healthy. Dropping a **synthetic** oracle from 50 to 35 USDC made the loan liquidatable. A simulated stale feed blocked liquidation. After restoring the feed, repaying 15 USDC seized 0.492857142857142857 Compute and cleared the debt. The sale returned 24.709746 USDC before gas. Only the oracle fell, so this difference cannot estimate profit in a falling market.

| Compute | Direct USDC quote | Sum of independent constituent USDC quotes |
| ---: | ---: | ---: |
| 1 | 50.272184 | 50.120907 |
| 2 | 100.361004 | 100.213109 |
| 5 | 249.238105 | 250.317680 |
| 10 | 494.365369 | 499.927649 |
| 20 | 980.239350 | 997.083529 |
| 40 | 1927.536685 | 1982.706111 |
| 100 | 4587.795683 | EQSPCX/HYPE insufficient liquidity |

Actual sequential redemption and sale of one share returned 50.120721 USDC on the fork. wNVDAx and EQSPCX share the HYPE/USDC exit. EQANT and EQMU use Nest pools. Larger rows are hypothetical quotes before gas. [Montra's holder snapshot](https://api.montramarkets.xyz/api/composites/0x78dcc3cd151357faf207bdc126bef46ef5d01df1/holders) showed about 97.26% of the 138.44 shares at the pool manager during the investigation. The table cannot establish a safe loan cap.

**Oracle blocker.** [Montra's API](https://api.montramarkets.xyz/api/composites/0x78dcc3cd151357faf207bdc126bef46ef5d01df1) reported prices for all four tokens at valuation block 29,329,057. [Montra prices them off-chain](https://composites.montramarkets.xyz/docs/pricing). The published EQSPCX oracle reverted with `stale` at blocks 29,326,150 and 29,329,017. No suitable Elysium feed was verified for wNVDAx, EQANT or EQMU. EQNVDA is a different token. A launch would require reliable token-specific pricing, stressed liquidation tests, independent security review and committed USDC suppliers.

## One Payfold deployment · local candidate

All teams share [one immutable contract](contracts/src/Payfold.sol). Public deployment remains on hold pending review of collateral custody and the release checks. There is no second Payfold contract planned. Rebuild the ABI and use a fresh isolated session for this artifact. Existing sessions have a different runtime hash.

**Batch settlement.** A payer may call `payBatch(ids, expectedTotal)` for 2–12 strictly increasing invoice IDs with one approval for exactly the aggregate Compute amount. Each invoice retains its own recipient, delivery mode, payer restriction, expiry, minimums and event. One failure rolls back the whole batch. Check the remaining allowance and revoke it if abandoning the payment. Never retry as individual payments automatically. The browser verifies per-ID receipts sharing a transaction. In Team, add invoice links, select eligible invoices and review the batch. Sign the exact approval, review again, then pay. Each invoice links to its receipt. Direct wallet transfers remain separate from invoice settlement.

**Earlier uncapped loan rehearsal.** The loan-enabled deployment used 3,107,395 gas in a disposable fork rehearsal. Its runtime is 13,844 bytes. The verification run passed 32 offline contract tests, 5 pinned fork tests, 290 application tests and both web builds. Chrome checks covered membership with simulated accounts, two mixed-mode invoices, repayment and collateral release, direct payroll, conversion and USDC delivery. Re-estimate after any artifact change. No mainnet deployment has been made.

**Historical rehearsal before lending.** At fork block 29,614,630, deploying used 1,976,964 gas. The unsigned estimate was 1,993,821 gas (about $0.068 at the historical rates below). Buying, registering three invoices, approving once and settling together used another 1,516,928 gas including 530,660 for the batch. Seven transactions cost approximately $2.18 including the 0.03 HYPE purchase, using the higher deployment estimate. Funding fees and loan capital are excluded. The three invoices paid 0.02 Compute in shares and redeemed another 0.02 for the four quantities recorded below. Reprice after any contract change.

### Local end-to-end testing

From `apps/web`, run `npm run fork -- --fixed`, `npm run teams` and `npm run dev` in separate terminals. Use [Payfold locally](http://127.0.0.1:5173/) with chain 31337. The fixed-term session forks block 29,326,150 and deploys Payfold once without a Morpho market or price oracle. It seeds two test roles. For a separate Privy wallet, run `node scripts/lending-wallet.mjs <public-address>` once per wallet on a fresh session. This brings each to at least 1 Compute, 25 USDC and 3 HYPE locally. Restarting the fork changes the payment deployment. The local team service keeps membership in the same Privy app database across fork restarts.

1. Use two browser profiles. Sign in as the owner and open **Team → My teams**. Select an existing team or create one if needed. The configured treasury owner can email an invitation through Resend. Other teams and admins share private links manually. For an existing pending link, choose **Send invitation email → Confirm and send** to replace the old link. A submitted email still needs inbox confirmation. Open the new link on the same computer in the second profile and select **Join team**. Refresh the owner's roster. The link expires after seven days.
2. Switch teams with **Active team**. Owners control membership and payments. Admins manage invitations and members. Members see their own record. Teams with the same owner share the treasury and wallet history. Membership never delegates signing authority. Local link onboarding defaults to enabled. Provider email and wallet pregeneration remain restricted to the configured treasury.
3. As the member, create two 0.01 Compute invoices with the owner as assigned payer. Keep shares on one and choose underlying assets on the other. Send both links to the owner to test batch settlement. Direct payroll is independent of invoice settlement.
4. As owner in **Earn**, offer 1 USDC for 0.05 Compute collateral, 1.01 USDC repayment and one day, restricted to the member wallet. Approve USDC, then publish. In **Borrow**, the member approves Compute, accepts, approves USDC and repays. Check both wallets in Activity. Only convert or transfer remaining shares after checking the repayment and pledge release.

Run `npm run check` and `npm run test:fork` in contracts, then `npm test` and `npm run build` in apps/web. The normal Sign in menu groups browser providers under Wallet alongside email and Google. Start Vite with `npm run dev -- --mode e2e` only for browser fixtures needing test payer and recipient buttons. Chrome regressions in apps/web use `node scripts/e2e-workspaces.mjs` with simulated identities and SQLite, then `node scripts/e2e-batch.mjs`, `node scripts/e2e-fixed.mjs` and `node scripts/e2e-payroll.mjs` with disposable local accounts. These tests do not sign in to real Privy accounts.

## Borrow and Earn · fixed-term release candidate

At Elysium block 29,620,199, the [Kinlend core](https://kinlend.org/docs/contracts) returned 12 markets, none with Compute collateral. Their combined supplied balances were 0.011457 USDC. [Morpho markets](https://github.com/morpho-org/morpho-blue/blob/main/src/Morpho.sol) account for liquidity separately. One constituent oracle (EQSPCX) reverted as stale. A spot sale quote alone cannot secure a pooled lending market.

Payfold matches individual USDC lenders and borrowers. The contract accepts offers on Elysium 99901 and local chain 31337. The contract holds Compute during active loans and transfers USDC directly between wallets. One live offer per lender is allowed, and borrowers with outstanding debt cannot open offers. Terms run 1–90 days with a flat premium of 0–10% and a 48-hour grace period.

1. **Earn** publishes a cancellable, expiring offer specifying exact principal, collateral, repayment, duration, grace period and optional borrower. Funds stay with the lender until acceptance. Display available funding only after checking balance and approval. An offer earns nothing while waiting.
2. **Borrow** reviews the total cost, deadlines and exact default split. Acceptance consumes the offer once, transfers USDC directly from lender to borrower and locks Compute atomically. A failed transfer cancels the whole transaction. Reject self-loans, expired or canceled offers and approvals inconsistent with the terms.
3. **Repay** sends the exact USDC due to the lender and releases all collateral to the original borrower. Allow repayment until the end of a disclosed grace period. Starting at that boundary, either party can settle once. The lender gets four fifths of pledged Compute rounded down in base units and the borrower gets the remainder. No automatic rollover, partial payments or early liquidation.
4. **Before any public release**, review the proposed 80% share cap. The dollar loss can exceed the debt. A freeze on either recipient can block both transfers because the split is atomic. Require explicit review of borrower protections and frozen assets. Prove aggregate locked shares stay covered and inaccessible to settlement, test competing claims, replay, cancellation, approval reuse, rounding, failed transfers, late repayment and default. Rehearse with simulated funds before considering real capital.

At the same block, separate read-only Compute sale quotes returned 1.988603 USDC for 0.04 Compute, 49.665391 for 1, 247.399860 for 5 and 492.635923 for 10. For illustration, borrowing 20 USDC against 1 Compute for 30 days at a flat 1% costs 0.20 USDC. That is the lender’s entire gross gain if repaid. If sale proceeds drop 60%, the lender’s 0.8 Compute would be worth roughly 15.89 USDC assuming proportional proceeds on default before fees. If the quote holds, the borrower could forfeit roughly $39.73 for a $20.20 debt. A frozen or illiquid asset may recover nothing. A lender must actually supply USDC. HYPE for deployment does not fund these loans.

## Historical Phase 4A · December 22, 2026

**Hold mainnet deployment.** Public calls were read-only. All signatures and balance changes below used disposable accounts on isolated forks. The hosted team pilot remains payment-disabled.

The rehearsal used chain 99901 at block 29,614,630 (`0xbbb44bf9d2a79864a67fda90f781603fab9c040ee0bfe1cb9bc08640df135e25`). The earlier single-payment build used factory `0x8263E6DA770ee872c48A57E934Fc633f519205ab` and a one-element list containing Compute `0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1`. The 9,551-byte constructor payload has keccak256 `0xee8b418956d90e2e292e3621fdf48cac6d86f043afbafb1472c485a229e76d08`.

All 22 offline tests passed. Four fork tests passed in a temporary copy after refreshing the block, amount, preview and supply fixtures. The old supply assertion initially failed. Both RPCs returned 164.538554704262916275 Compute at the new block. The original pinned suite stays unchanged.

### Cost of the three-payment rehearsal

The budget uses 0.50015 gwei and $68.5895 per HYPE from the [Montra Compute snapshot endpoint](https://api.montramarkets.xyz/api/composites/0x78dcc3cd151357faf207bdc126bef46ef5d01df1) for the USD conversion. The gas price came from RPC. These are sample prices. Refresh quotes, maximum fees and wallet balances before signing.

| Step | Gas units | Estimated USD |
| --- | ---: | ---: |
| Deploy once, unsigned RPC estimate (fork used 1,795,963) | 1,811,384 | $0.0621 |
| Buy Compute, gas only | 120,312 | $0.0041 |
| Recipient registers three invoices | 816,796 | $0.0280 |
| Payer approves exact amounts and pays three times | 763,124 | $0.0262 |
| Total gas across 11 transactions | 3,511,616 | $0.1205 |

The exact-output quote for 0.04 Compute was 0.029307672879955581 HYPE. The fork instead spent a fixed 0.03 HYPE ($2.0577) with a 0.04 Compute minimum and received 0.040944869631774385. Total modeled spend was **0.03175633 HYPE ($2.18)** including gas. A $3 ceiling with $0.50 reserved leaves about **$0.32** for funding, bridging, additional network fees and price changes. The model excludes failures, revocations, cash-out and hosting. Stop if maximum all-wallet costs exceed the ceiling.

The recipient kept 0.01 Compute, redeemed 0.02 for 0.002323718560233675 wNVDAx, 0.00154327 EQANT, 0.00175885 EQSPCX and 0.00025804 EQMU, then kept another 0.01 Compute. Each successful payment consumed the exact allowance and left settlement holdings unchanged. A separate test raised the EQMU minimum by one base unit. Payment reverted, balances stayed unchanged and the invoice stayed open. The earlier 0.02 Compute approval survived. Check and revoke any unused allowance when abandoning a payment.

A separate fork sale of 0.04 Compute credited 1.9803 USDC and consumed both approvals. This only demonstrates a sale on Elysium at the sampled state. None of the 12 market creation events returned by the checked lending deployment through the pin used Compute as collateral. Borrow and Earn remain local until an oracle, funded market and liquidation liquidity are verified.

### Before public signing

- Reproduce external implementation bytecode from published sources, verify upgrade and freeze authority, and obtain independent review of the final artifact.
- Require canonical receipt and block-hash checks. [Montra](https://rpc.montramarkets.xyz) missed finalized data at 21:45 UTC. At 21:50 UTC both Montra and [Kinetiq](https://rpc.elysium.kinetiq.xyz) reported head 29,616,484 and finalized 29,611,040, still behind the rehearsal pin. Keep payments pending when evidence is missing or inconsistent.
- Build and test a chain-99901-only release with verified deployment metadata, explorer links, bounded fees and no local funding, impersonation or test controls. Keep public browsing and optional sign-in. Verify the deployed runtime before enabling payments.
- Confirm distinct controlled wallets, native gas funding, total costs and explicit approval for each public action. Start with one 0.01 Compute payment and reconcile actual debits, credits, fees and allowance before continuing.

## Gate 3 · Deployment rehearsal

A fresh isolated Anvil fork of Elysium block 28,273,272 deployed the checked Payfold artifact with the Gate 0 factory and Compute. The full initcode was 9,551 bytes including constructor arguments. The local deployment used 1,795,963 gas, and the 7,773-byte runtime matched the hash pinned by the app. The constructor getters confirmed the configured factory and composite. The Forge fork suite also passed all four identity and settlement tests.

Read-only Elysium checks at block 28,490,226 matched the pinned dependency hashes and reported the same bridge beacon owner. Published source and the owner's governance remain unverified. Both RPC URLs initially agreed on finalized block 28,486,108. On a later sample the Montra RPC returned `finalized block not found` while the Elysium RPC still reported that finalized block. Public confirmation policy, practical gas limits and independent review remain open.

Run `npm run finality:sample` in `apps/web` to compare `latest`, `safe`, and `finalized` on both public RPC URLs. Four samples over about 80 seconds reproduced an intermittent `finalized block not found` response on Montra. Elysium continued reporting block 28,486,108 as finalized throughout that window. The 82-test client suite covers a lagging, missing, regressing, or inconsistent finalized head. When settlement occurs at the confirmation height, its block hash must match the original head even if a later read returns the original hash again. The browser app still uses its local Anvil confirmation rule.

On December 20, 2026, six further samples from 20:09:07 to 20:11:53 UTC showed both endpoints reporting finalized block 28,513,767. The gap between Elysium's latest and finalized block timestamps grew from 30 minutes 40 seconds to 33 minutes 24 seconds. Montra returned `safe block not found` twice. Both endpoints reproduced the recorded hashes at heights 28,486,108, 28,494,281 and 28,513,767 when queried by number. These observations establish neither a confirmation deadline nor the chain's finality guarantees.

The beacon owner's ERC-1967 slots identify an implementation and an admin contract. The admin reports the same controller as its owner, so verified controller source and the authority behind it remain necessary. The Chrome suite also verified that a walletless receipt stays unverified and withholds delivery amounts during an RPC outage, then recovers when receipt evidence returns.

## Gate 4 · Competition rehearsal

In the local Chrome rehearsal, the payer spent 0.01 Compute and the recipient received four underlying assets. A fresh browser verified the signed-out receipt and showed 0.001161859280116837 wNVDAx, 0.00077163 EQANT, 0.00087942 EQSPCX and 0.00012902 EQMU. The browser also blocked an invoice with an unmet EQMU minimum before approval and required fresh review after replacement. The separate pinned Forge test exercised an execution-time minimum failure and confirmed rollback. Run the two rehearsals with `npm run e2e` in `apps/web` and `npm run test:fork` in `contracts`. All settlement evidence here comes from isolated forks of Elysium block 28,273,272.

A user also completed the local browser extension flow with OKX Wallet. Invoice 67 recorded a separate exact approval and payment of 0.025 Compute. The four recipient balance increases matched the receipt, Payfold retained no shares from the payment, and the allowance was zero at settlement. A fresh Chrome session with no wallet verified the receipt at local block 28,273,417.

[Montra competition](https://composites.montramarkets.xyz/competition) · [Protocol integration](https://composites.montramarkets.xyz/docs/integrate) · [Contract reference](https://composites.montramarkets.xyz/docs/contracts)
