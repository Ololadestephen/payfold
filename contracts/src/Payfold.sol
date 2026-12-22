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

/// @notice Recipient-issued invoices for one reviewed Montra basket. No owner or upgrade path.
contract Payfold is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint8 private constant SHARES = 0;
    uint8 private constant UNDERLYING = 1;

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
            candidate.codehash != cloneHash || !issuer.isComposite(candidate)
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

    /// @notice Spend the caller's shares against the stored terms. Approval is a separate action.
    function pay(uint256 id) external nonReentrant {
        _pay(id);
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
            _pay(ids[i]);
        }
        if (IERC20(SUPPORTED).allowance(msg.sender, address(this)) != 0) revert BatchAllowanceMismatch();
    }

    function _pay(uint256 id) private {
        Invoice storage invoice = _open(id);
        InvoiceTerms storage terms = invoice.terms;
        address recipient = invoice.recipient;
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
