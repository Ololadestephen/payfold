// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

// Montra ABI subset verified on the pinned Elysium fork.
interface ICompositeFactory {
    function isComposite(address candidate) external view returns (bool);
    function implementation() external view returns (address);
}

interface IComposite {
    function redeem(uint256 shares, address to, uint256 skipMask, uint256[] calldata minOut)
        external
        returns (uint256[] memory);
    function factory() external view returns (address);
    function assets() external view returns (address[] memory);
}

/// @notice Compute invoice settlement and fixed-term USDC lending.
/// @dev No owner or upgrade path. Compute collateral is held during active loans; USDC moves directly between
/// counterparties unless a direct repayment transfer to the lender fails, in which case Payfold holds USDC until
/// withdrawn by the lender.
contract Payfold is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint8 private constant SHARES = 0;
    uint8 private constant UNDERLYING = 1;
    uint64 private constant GRACE_PERIOD = 2 days;
    uint64 private constant MAX_GRACE_EXTENSION = 12 days;

    address public constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;

    enum LoanStatus {
        Open,
        Active,
        Repaid,
        Claimed,
        Cancelled,
        Expired
    }

    struct Loan {
        address lender;
        address borrower;
        uint256 principal;
        uint256 collateral;
        uint256 repayment;
        uint64 offerExpiry;
        uint64 duration;
        uint64 dueAt;
        uint64 claimAt;
        LoanStatus status;
    }

    uint256 public loanCount;
    uint256 public lockedCompute;
    uint256 public lockedUsdc;
    mapping(uint256 => Loan) private loans;
    mapping(address => uint256) public openOffer;
    mapping(address => uint256) public activeDebts;
    mapping(address => uint256) public claimableUsdc;

    event LoanOffered(uint256 indexed id, address indexed lender, address indexed borrower);
    event OfferCancelled(uint256 indexed id, address indexed lender);
    event LoanAccepted(uint256 indexed id, address indexed lender, address indexed borrower);
    event LoanRepaid(uint256 indexed id, address indexed lender, address indexed borrower);
    event RepaymentHeld(uint256 indexed id, address indexed lender, uint256 amount);
    event RepaymentWithdrawn(address indexed lender, address indexed to, uint256 amount);
    event LoanGraceExtended(uint256 indexed id, address indexed borrower, uint64 claimAt);
    event CollateralClaimed(uint256 indexed id, address indexed lender, address indexed borrower);

    error UnsupportedLoanNetwork();
    error InvalidLoanTerms();
    error LoanUnavailable();
    error UnauthorizedLoanParty();
    error ConflictingOfferOrDebt();
    error LoanApprovalMismatch();
    error LoanTransferMismatch();
    error RepaymentClosed();
    error GracePeriodActive();
    error UsdcTransfersRestricted();
    error UsdcNotRestricted();
    error GraceExtensionExhausted();

    enum Status {
        Open,
        Paid,
        Canceled,
        Replaced,
        Expired
    }

    struct InvoiceTerms {
        address composite;
        uint256 shares;
        uint8 mode;
        uint64 expiresAt;
        address expectedPayer;
        bytes32 clientRef;
        uint256[] minimumOut;
    }

    struct Invoice {
        InvoiceTerms terms;
        address recipient;
        Status status;
        address paidBy;
        uint256 settlementBlock;
        address[] assets;
        uint256 predecessor;
        uint256 successor;
    }

    error InvalidBatchSize();
    error UnorderedInvoiceIds();
    error BatchTotalMismatch();
    error BatchAllowanceMismatch();
    error InvoiceAllowanceMismatch();
    error InvalidDirectRecipient();
    error DirectAllowanceMismatch();
    error NativeGiftMismatch();
    error NativeGiftLengthMismatch();
    error NativeTransferFailed(address recipient);
    error NativeResidue();
    error InvalidFactory();
    error UnsupportedComposite();
    error InvalidAssetList();
    error InvalidShareAmount();
    error InvalidMode();
    error InvalidExpiry();
    error InvalidMinimums();
    error InvalidClientRef();
    error DuplicateClientRef();
    error InvoiceNotFound();
    error InvoiceNotOpen();
    error InvoiceExpired();
    error UnauthorizedRecipient();
    error SelfPayment();
    error AssetOrderChanged();
    error UnexpectedPayer();
    error ShareAmountMismatch();
    error RedemptionLengthMismatch(uint256 expected, uint256 actual);
    error RedemptionResultMismatch(uint256 index);
    error PayoutBelowMinimum(uint256 index, uint256 minimum, uint256 actual);
    error ShareResidue();

    event InvoicePaid(
        uint256 indexed id,
        address indexed payer,
        address indexed recipient,
        uint8 mode,
        uint256 shares,
        address[] assets,
        uint256[] amounts
    );

    event InvoiceCreated(
        uint256 indexed id,
        address indexed recipient,
        address indexed composite,
        bytes32 clientRef,
        uint8 mode,
        uint256 shares,
        uint64 expiresAt,
        address expectedPayer
    );
    event InvoiceCanceled(uint256 indexed id, address indexed recipient);
    event InvoiceReplaced(uint256 indexed oldId, uint256 indexed newId, address indexed recipient);
    event DirectPayment(address indexed sender, address indexed recipient, uint256 shares, uint256 nativeGift);
    event GasGiftPaid(uint256 indexed id, address indexed payer, address indexed recipient, uint256 amount);

    address private immutable FACTORY;
    address private immutable SUPPORTED;
    bytes32 private immutable ASSET_COMMITMENT;
    uint256 private lastId;
    mapping(uint256 id => Invoice) private invoices;
    mapping(address recipient => mapping(bytes32 clientRef => uint256 id)) public invoiceIdFor;

    /// @dev The registry address and implementation code hash are checked independently before deployment.
    constructor(address factory_, address[] memory approvedComposites) {
        if (factory_.code.length == 0) revert InvalidFactory();
        if (approvedComposites.length != 1) revert UnsupportedComposite();
        FACTORY = factory_;
        address candidate = approvedComposites[0];
        ICompositeFactory issuer = ICompositeFactory(factory_);
        address implementation = issuer.implementation();
        if (implementation.code.length == 0) revert InvalidFactory();
        bytes32 cloneHash =
            keccak256(abi.encodePacked(hex"363d3d373d3d3d363d73", implementation, hex"5af43d82803e903d91602b57fd5bf3"));
        if (
            candidate == USDC || candidate.codehash != cloneHash || !issuer.isComposite(candidate)
                || IComposite(candidate).factory() != factory_
        ) revert UnsupportedComposite();
        SUPPORTED = candidate;
        address[] memory assets = IComposite(candidate).assets();
        if (assets.length == 0 || assets.length > 16) revert InvalidAssetList();
        address previous;
        for (uint256 i; i < assets.length; ++i) {
            address asset = assets[i];
            if (asset <= previous || asset == candidate || asset.code.length == 0) revert InvalidAssetList();
            previous = asset;
        }
        ASSET_COMMITMENT = keccak256(abi.encode(assets));
    }

    function getLoan(uint256 id) external view returns (Loan memory loan) {
        loan = loans[id];
        if (loan.lender == address(0)) revert LoanUnavailable();
        if (loan.status == LoanStatus.Open && block.timestamp >= loan.offerExpiry) loan.status = LoanStatus.Expired;
    }

    function _hasOffer(address account) private view returns (bool) {
        uint256 id = openOffer[account];
        return id != 0 && block.timestamp < loans[id].offerExpiry;
    }

    /// @notice One offer may be live at a time. An outstanding debt cannot fund an offer
    /// with the USDC allowance intended for repayment. A zero borrower means anyone else.
    function createOffer(
        uint256 principal,
        uint256 collateral,
        uint256 repayment,
        uint64 offerExpiry,
        uint64 duration,
        address borrower
    ) external nonReentrant returns (uint256 id) {
        if (block.chainid != 31337 && block.chainid != 99901) revert UnsupportedLoanNetwork();
        if (
            principal == 0 || collateral < 5 || repayment < principal || repayment - principal > principal / 10
                || offerExpiry <= block.timestamp || offerExpiry > block.timestamp + 7 days || duration < 1 days
                || duration > 90 days || borrower == msg.sender || borrower == address(this)
        ) {
            revert InvalidLoanTerms();
        }
        if (_hasOffer(msg.sender) || activeDebts[msg.sender] != 0) revert ConflictingOfferOrDebt();
        if (
            IERC20(USDC).allowance(msg.sender, address(this)) != principal
                || IERC20(USDC).balanceOf(msg.sender) < principal
        ) {
            revert LoanApprovalMismatch();
        }
        id = ++loanCount;
        loans[id] = Loan({
            lender: msg.sender,
            borrower: borrower,
            principal: principal,
            collateral: collateral,
            repayment: repayment,
            offerExpiry: offerExpiry,
            duration: duration,
            dueAt: 0,
            claimAt: 0,
            status: LoanStatus.Open
        });
        openOffer[msg.sender] = id;
        emit LoanOffered(id, msg.sender, borrower);
    }

    /// @dev Cancellation stops acceptance. Only the lender can revoke the token allowance.
    function cancelOffer(uint256 id) external nonReentrant {
        Loan storage loan = loans[id];
        if (loan.lender != msg.sender) revert UnauthorizedLoanParty();
        if (loan.status != LoanStatus.Open || block.timestamp >= loan.offerExpiry) revert LoanUnavailable();
        loan.status = LoanStatus.Cancelled;
        delete openOffer[msg.sender];
        emit OfferCancelled(id, msg.sender);
    }

    function acceptOffer(uint256 id) external nonReentrant {
        Loan storage loan = loans[id];
        if (loan.status != LoanStatus.Open || block.timestamp >= loan.offerExpiry) revert LoanUnavailable();
        if (msg.sender == loan.lender || (loan.borrower != address(0) && loan.borrower != msg.sender)) {
            revert UnauthorizedLoanParty();
        }
        if (_hasOffer(msg.sender)) revert ConflictingOfferOrDebt();
        _checkedAssets();
        loan.borrower = msg.sender;
        loan.status = LoanStatus.Active;
        loan.dueAt = uint64(block.timestamp) + loan.duration;
        loan.claimAt = loan.dueAt + GRACE_PERIOD;
        delete openOffer[loan.lender];
        ++activeDebts[msg.sender];
        lockedCompute += loan.collateral;
        _moveExact(IERC20(SUPPORTED), msg.sender, address(this), loan.collateral);
        _moveExact(IERC20(USDC), loan.lender, msg.sender, loan.principal);
        emit LoanAccepted(id, loan.lender, msg.sender);
    }

    /// @notice The full agreed amount is due even for early repayment. No late fees.
    /// @dev Falls back to holding USDC in Payfold for lender withdrawal if a direct transfer to the lender fails.
    function repayLoan(uint256 id) external nonReentrant {
        Loan storage loan = loans[id];
        if (loan.status != LoanStatus.Active) revert LoanUnavailable();
        if (msg.sender != loan.borrower) revert UnauthorizedLoanParty();
        if (block.timestamp >= loan.claimAt) revert RepaymentClosed();
        loan.status = LoanStatus.Repaid;
        if (!_tryMoveExact(IERC20(USDC), msg.sender, loan.lender, loan.repayment)) {
            _moveExact(IERC20(USDC), msg.sender, address(this), loan.repayment);
            lockedUsdc += loan.repayment;
            claimableUsdc[loan.lender] += loan.repayment;
            if (IERC20(USDC).balanceOf(address(this)) < lockedUsdc) revert LoanTransferMismatch();
            emit RepaymentHeld(id, loan.lender, loan.repayment);
        }
        _release(loan, 0);
        emit LoanRepaid(id, loan.lender, msg.sender);
    }

    /// @notice Withdraw an exact held USDC repayment amount when direct transfer to the lender failed.
    function withdrawRepayment(address to, uint256 amount) external nonReentrant {
        if (to == address(0) || to == address(this) || to == USDC || to == SUPPORTED || amount == 0) {
            revert InvalidLoanTerms();
        }
        uint256 available = claimableUsdc[msg.sender];
        if (amount > available) revert LoanUnavailable();
        claimableUsdc[msg.sender] = available - amount;
        lockedUsdc -= amount;
        _moveExact(IERC20(USDC), address(this), to, amount);
        emit RepaymentWithdrawn(msg.sender, to, amount);
    }

    /// @notice Moves claimAt to min(block.timestamp + 48 hours, dueAt + 14 days) while repayment is open,
    /// USDC rejects zero-value self-transfers, and the borrower holds the full repayment balance.
    /// @dev Does not require USDC approval (which may be paused) and must be called before claimAt to preserve
    /// default finality. Does not detect borrower-specific or amount-specific restrictions.
    function extendGraceOnUsdcPause(uint256 id) external nonReentrant {
        Loan storage loan = loans[id];
        if (loan.status != LoanStatus.Active) revert LoanUnavailable();
        if (msg.sender != loan.borrower) revert UnauthorizedLoanParty();
        if (block.timestamp >= loan.claimAt) revert RepaymentClosed();
        uint64 cap = loan.dueAt + GRACE_PERIOD + MAX_GRACE_EXTENSION;
        if (IERC20(USDC).balanceOf(msg.sender) < loan.repayment) revert LoanApprovalMismatch();
        if (_usdcTransferable()) revert UsdcNotRestricted();
        uint64 nextClaimAt = uint64(block.timestamp) + GRACE_PERIOD;
        if (nextClaimAt > cap) nextClaimAt = cap;
        if (nextClaimAt <= loan.claimAt) revert GraceExtensionExhausted();
        loan.claimAt = nextClaimAt;
        emit LoanGraceExtended(id, msg.sender, nextClaimAt);
    }

    /// @notice Either party can settle after grace. The lender receives at most 80% of shares, without a price oracle.
    /// @dev Blocks collateral claims before dueAt + 14 days while a zero-value USDC self-transfer fails. If a pause
    /// spans claimAt without an extension recorded before claimAt, repayment stays closed and claims resume once
    /// transfers work or at dueAt + 14 days.
    function claimCollateral(uint256 id) external nonReentrant {
        Loan storage loan = loans[id];
        if (loan.status != LoanStatus.Active) revert LoanUnavailable();
        if (msg.sender != loan.lender && msg.sender != loan.borrower) revert UnauthorizedLoanParty();
        if (block.timestamp < loan.claimAt) revert GracePeriodActive();
        if (block.timestamp < loan.dueAt + GRACE_PERIOD + MAX_GRACE_EXTENSION && !_usdcTransferable()) {
            revert UsdcTransfersRestricted();
        }
        loan.status = LoanStatus.Claimed;
        // Subtract the rounded-up fifth to avoid overflow and favor the borrower on dust.
        uint256 refund = (loan.collateral - 1) / 5 + 1;
        _release(loan, loan.collateral - refund);
        emit CollateralClaimed(id, loan.lender, loan.borrower);
    }

    function _release(Loan storage loan, uint256 lenderShare) private {
        --activeDebts[loan.borrower];
        lockedCompute -= loan.collateral;
        if (lenderShare > 0) _moveExact(IERC20(SUPPORTED), address(this), loan.lender, lenderShare);
        _moveExact(IERC20(SUPPORTED), address(this), loan.borrower, loan.collateral - lenderShare);
    }

    function _callSucceeded(address target, bool ok, bytes memory ret) private view returns (bool) {
        if (!ok) return false;
        if (ret.length == 0) return target.code.length > 0;
        if (ret.length != 32) return false;
        return abi.decode(ret, (uint256)) == 1;
    }

    function _usdcTransferable() private returns (bool) {
        (bool ok, bytes memory ret) = USDC.call(abi.encodeCall(IERC20.transfer, (address(this), 0)));
        return _callSucceeded(USDC, ok, ret);
    }

    function _tryMoveExact(IERC20 token, address from, address to, uint256 amount) private returns (bool) {
        if (token.allowance(from, address(this)) != amount) revert LoanApprovalMismatch();
        uint256 beforeFrom = token.balanceOf(from);
        uint256 beforeTo = token.balanceOf(to);
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!_callSucceeded(address(token), ok, ret)) {
            if (
                token.balanceOf(from) != beforeFrom || token.balanceOf(to) != beforeTo
                    || token.allowance(from, address(this)) != amount
            ) {
                revert LoanTransferMismatch();
            }
            return false;
        }
        if (token.allowance(from, address(this)) != 0) revert LoanApprovalMismatch();
        if (
            !_exactIncrease(token.balanceOf(from), beforeFrom, amount)
                || !_exactIncrease(beforeTo, token.balanceOf(to), amount)
        ) {
            revert LoanTransferMismatch();
        }
        return true;
    }

    function _moveExact(IERC20 token, address from, address to, uint256 amount) private {
        uint256 beforeFrom = token.balanceOf(from);
        uint256 beforeTo = token.balanceOf(to);
        if (from == address(this)) {
            token.safeTransfer(to, amount);
        } else {
            if (token.allowance(from, address(this)) != amount) revert LoanApprovalMismatch();
            token.safeTransferFrom(from, to, amount);
            if (token.allowance(from, address(this)) != 0) revert LoanApprovalMismatch();
        }
        if (
            !_exactIncrease(token.balanceOf(from), beforeFrom, amount)
                || !_exactIncrease(beforeTo, token.balanceOf(to), amount)
        ) {
            revert LoanTransferMismatch();
        }
        if (address(token) == SUPPORTED && token.balanceOf(address(this)) < lockedCompute) {
            revert LoanTransferMismatch();
        }
        if (address(token) == USDC && token.balanceOf(address(this)) < lockedUsdc) {
            revert LoanTransferMismatch();
        }
    }

    function factory() external view returns (address) {
        return FACTORY;
    }

    function isSupportedComposite(address composite) external view returns (bool) {
        return SUPPORTED == composite;
    }

    /// @notice Expiry is derived at read time. Terminal states take precedence.
    function getInvoice(uint256 id) external view returns (Invoice memory invoice) {
        invoice = invoices[id];
        if (invoice.recipient == address(0)) revert InvoiceNotFound();
        if (invoice.status == Status.Open && block.timestamp >= invoice.terms.expiresAt) {
            invoice.status = Status.Expired;
        }
    }

    function createInvoice(InvoiceTerms calldata terms) external nonReentrant returns (uint256) {
        return _create(terms, 0);
    }

    function cancelInvoice(uint256 id) external nonReentrant {
        Invoice storage invoice = _ownedOpen(id);
        invoice.status = Status.Canceled;
        emit InvoiceCanceled(id, msg.sender);
    }

    /// @notice Emits InvoiceCreated for the successor before InvoiceReplaced. No payment follows the link.
    function replaceInvoice(uint256 oldId, InvoiceTerms calldata newTerms)
        external
        nonReentrant
        returns (uint256 newId)
    {
        Invoice storage old = _ownedOpen(oldId);
        newId = _create(newTerms, oldId);
        old.status = Status.Replaced;
        old.successor = newId;
        emit InvoiceReplaced(oldId, newId, msg.sender);
    }

    /// @notice Spend the caller's exact approved shares against the stored terms. Approval is a separate action.
    function pay(uint256 id) external nonReentrant {
        _pay(id, true);
    }

    /// @notice Settle one invoice with exact share approval and optionally deliver native HYPE atomically.
    function payWithGas(uint256 id, uint256 nativeGift) external payable nonReentrant {
        if (msg.value != nativeGift) revert NativeGiftMismatch();
        uint256 openingNative = address(this).balance - msg.value;
        address recipient = _pay(id, true);
        if (nativeGift > 0) {
            _sendNative(recipient, nativeGift);
            emit GasGiftPaid(id, msg.sender, recipient, nativeGift);
        }
        if (address(this).balance != openingNative) revert NativeResidue();
        if (IERC20(SUPPORTED).balanceOf(address(this)) < lockedCompute) revert ShareResidue();
    }

    /// @notice Pay 2 to 12 invoices atomically. Strict ordering prevents duplicate IDs.
    /// @dev Each invoice emits its own receipt. A revert preserves the prior approval.
    function payBatch(uint256[] calldata ids, uint256 expectedTotal) external nonReentrant {
        if (ids.length < 2 || ids.length > 12) revert InvalidBatchSize();
        uint256 total;
        for (uint256 i; i < ids.length; ++i) {
            if (i > 0 && ids[i] <= ids[i - 1]) revert UnorderedInvoiceIds();
            total += _open(ids[i]).terms.shares;
        }
        if (total != expectedTotal) revert BatchTotalMismatch();
        if (IERC20(SUPPORTED).allowance(msg.sender, address(this)) != total) revert BatchAllowanceMismatch();
        for (uint256 i; i < ids.length; ++i) {
            _pay(ids[i], false);
        }
        if (IERC20(SUPPORTED).allowance(msg.sender, address(this)) != 0) revert BatchAllowanceMismatch();
    }

    /// @notice Pay 2 to 12 invoices atomically with optional per-invoice native HYPE gifts.
    /// @dev Destinations come from stored invoices. Any failed transfer reverts the entire batch.
    function payBatchWithGas(uint256[] calldata ids, uint256 expectedTotal, uint256[] calldata nativeGifts)
        external
        payable
        nonReentrant
    {
        if (ids.length < 2 || ids.length > 12) revert InvalidBatchSize();
        if (nativeGifts.length != ids.length) revert NativeGiftLengthMismatch();
        uint256 total;
        uint256 totalGifts;
        for (uint256 i; i < ids.length; ++i) {
            if (i > 0 && ids[i] <= ids[i - 1]) revert UnorderedInvoiceIds();
            total += _open(ids[i]).terms.shares;
            totalGifts += nativeGifts[i];
        }
        if (total != expectedTotal) revert BatchTotalMismatch();
        if (msg.value != totalGifts) revert NativeGiftMismatch();
        IERC20 token = IERC20(SUPPORTED);
        if (token.allowance(msg.sender, address(this)) != total) revert BatchAllowanceMismatch();
        uint256 openingNative = address(this).balance - msg.value;
        for (uint256 i; i < ids.length; ++i) {
            address recipient = _pay(ids[i], false);
            uint256 gift = nativeGifts[i];
            if (gift > 0) {
                _sendNative(recipient, gift);
                emit GasGiftPaid(ids[i], msg.sender, recipient, gift);
            }
        }
        if (token.allowance(msg.sender, address(this)) != 0) revert BatchAllowanceMismatch();
        if (address(this).balance != openingNative) revert NativeResidue();
        if (token.balanceOf(address(this)) < lockedCompute) revert ShareResidue();
    }

    /// @notice Deliver exact Compute shares and an optional native HYPE gift atomically.
    /// @dev Requires exact Compute approval to Payfold. Never retains gift funds or touches locked collateral.
    function sendCompute(address recipient, uint256 shares, uint256 nativeGift) external payable nonReentrant {
        if (
            recipient == address(0) || recipient == msg.sender || recipient == address(this) || recipient == SUPPORTED
                || recipient == USDC
        ) revert InvalidDirectRecipient();
        if (shares == 0) revert InvalidShareAmount();
        if (msg.value != nativeGift) revert NativeGiftMismatch();
        IERC20 token = IERC20(SUPPORTED);
        if (token.allowance(msg.sender, address(this)) != shares) revert DirectAllowanceMismatch();
        uint256 openingShares = token.balanceOf(address(this));
        uint256 openingNative = address(this).balance - msg.value;
        uint256 payerBefore = token.balanceOf(msg.sender);
        uint256 recipientBefore = token.balanceOf(recipient);
        token.safeTransferFrom(msg.sender, recipient, shares);
        if (token.allowance(msg.sender, address(this)) != 0) revert DirectAllowanceMismatch();
        if (
            !_exactIncrease(token.balanceOf(msg.sender), payerBefore, shares)
                || !_exactIncrease(recipientBefore, token.balanceOf(recipient), shares)
        ) revert ShareAmountMismatch();
        if (token.balanceOf(address(this)) != openingShares || openingShares < lockedCompute) revert ShareResidue();
        if (nativeGift > 0) _sendNative(recipient, nativeGift);
        if (address(this).balance != openingNative) revert NativeResidue();
        emit DirectPayment(msg.sender, recipient, shares, nativeGift);
    }

    function _sendNative(address recipient, uint256 amount) private {
        (bool ok,) = recipient.call{value: amount}("");
        if (!ok) revert NativeTransferFailed(recipient);
    }

    function _pay(uint256 id, bool exactAllowance) private returns (address recipient) {
        Invoice storage invoice = _open(id);
        InvoiceTerms storage terms = invoice.terms;
        recipient = invoice.recipient;
        if (recipient == msg.sender) revert SelfPayment();
        if (terms.expectedPayer != address(0) && terms.expectedPayer != msg.sender) revert UnexpectedPayer();

        address[] memory assets = _checkedAssets();
        bool keepShares = terms.mode == SHARES;
        if (keepShares) {
            assets = new address[](1);
            assets[0] = SUPPORTED;
        }
        IERC20 token = IERC20(SUPPORTED);
        uint256 shares = terms.shares;
        if (exactAllowance && token.allowance(msg.sender, address(this)) != shares) revert InvoiceAllowanceMismatch();
        uint256 payerBefore = token.balanceOf(msg.sender);
        uint256 opening = token.balanceOf(address(this));
        uint256[] memory balances = _balances(assets, recipient);

        // A failed transfer, redemption or postcondition rolls back all three fields.
        invoice.status = Status.Paid;
        invoice.paidBy = msg.sender;
        invoice.settlementBlock = block.number;

        uint256[] memory delivered;
        if (keepShares) {
            token.safeTransferFrom(msg.sender, recipient, shares);
            delivered = _balances(assets, recipient);
            if (!_exactIncrease(balances[0], delivered[0], shares)) revert ShareAmountMismatch();
            delivered[0] -= balances[0];
        } else {
            token.safeTransferFrom(msg.sender, address(this), shares);
            if (!_exactIncrease(opening, token.balanceOf(address(this)), shares)) revert ShareAmountMismatch();
            delivered = _redeem(invoice, assets, balances);
        }

        uint256 payerAfter = token.balanceOf(msg.sender);
        if (payerAfter > payerBefore || payerBefore - payerAfter != shares) revert ShareAmountMismatch();
        if (token.balanceOf(address(this)) != opening) revert ShareResidue();
        if (exactAllowance && token.allowance(msg.sender, address(this)) != 0) revert InvoiceAllowanceMismatch();
        emit InvoicePaid(id, msg.sender, recipient, terms.mode, shares, assets, delivered);
    }

    function _exactIncrease(uint256 beforeBalance, uint256 afterBalance, uint256 amount) private pure returns (bool) {
        return afterBalance >= beforeBalance && afterBalance - beforeBalance == amount;
    }

    function _balances(address[] memory assets, address recipient) private view returns (uint256[] memory values) {
        values = new uint256[](assets.length);
        for (uint256 i; i < assets.length; ++i) {
            values[i] = IERC20(assets[i]).balanceOf(recipient);
        }
    }

    function _redeem(Invoice storage invoice, address[] memory assets, uint256[] memory beforeBalances)
        private
        returns (uint256[] memory delivered)
    {
        uint256[] memory floors = invoice.terms.minimumOut;
        uint256[] memory reported = IComposite(SUPPORTED).redeem(invoice.terms.shares, invoice.recipient, 0, floors);
        if (reported.length != assets.length) revert RedemptionLengthMismatch(assets.length, reported.length);

        // Montra measures amounts leaving the basket. Independently measure arrival.
        delivered = _balances(assets, invoice.recipient);
        for (uint256 i; i < assets.length; ++i) {
            uint256 credit = delivered[i] > beforeBalances[i] ? delivered[i] - beforeBalances[i] : 0;
            if (credit < floors[i]) revert PayoutBelowMinimum(i, floors[i], credit);
            if (credit != reported[i]) revert RedemptionResultMismatch(i);
            delivered[i] = credit;
        }
    }

    function _open(uint256 id) private view returns (Invoice storage invoice) {
        invoice = invoices[id];
        if (invoice.recipient == address(0)) revert InvoiceNotFound();
        if (invoice.status != Status.Open) revert InvoiceNotOpen();
        if (block.timestamp >= invoice.terms.expiresAt) revert InvoiceExpired();
    }

    function _ownedOpen(uint256 id) private view returns (Invoice storage invoice) {
        invoice = _open(id);
        if (invoice.recipient != msg.sender) revert UnauthorizedRecipient();
    }

    function _checkedAssets() private view returns (address[] memory assets) {
        assets = IComposite(SUPPORTED).assets();
        if (keccak256(abi.encode(assets)) != ASSET_COMMITMENT) revert AssetOrderChanged();
    }

    function _create(InvoiceTerms calldata terms, uint256 predecessor) private returns (uint256 id) {
        if (terms.composite != SUPPORTED) revert UnsupportedComposite();
        if (terms.shares == 0) revert InvalidShareAmount();
        if (terms.mode > UNDERLYING) revert InvalidMode();
        if (terms.expiresAt <= block.timestamp || terms.expiresAt > block.timestamp + 30 days) revert InvalidExpiry();
        if (terms.expectedPayer == msg.sender) revert SelfPayment();
        if (terms.clientRef == 0) revert InvalidClientRef();
        if (invoiceIdFor[msg.sender][terms.clientRef] != 0) revert DuplicateClientRef();

        address[] memory assets = _checkedAssets();
        uint256 count = terms.mode == SHARES ? 0 : assets.length;
        if (terms.minimumOut.length != count) revert InvalidMinimums();
        for (uint256 i; i < count; ++i) {
            if (terms.minimumOut[i] == 0) revert InvalidMinimums();
        }

        id = ++lastId;
        invoiceIdFor[msg.sender][terms.clientRef] = id;
        Invoice storage invoice = invoices[id];
        invoice.recipient = msg.sender;
        invoice.terms = terms;
        invoice.predecessor = predecessor;
        if (terms.mode == UNDERLYING) invoice.assets = assets;
        emit InvoiceCreated(
            id, msg.sender, SUPPORTED, terms.clientRef, terms.mode, terms.shares, terms.expiresAt, terms.expectedPayer
        );
    }
}
