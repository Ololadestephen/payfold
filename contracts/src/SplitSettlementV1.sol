// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

// Montra ABI subset verified on the pinned Elysium fork.
interface ICompositeFactory {
    function isComposite(address candidate) external view returns (bool);
    function implementation() external view returns (address);
}

interface IComposite {
    function factory() external view returns (address);
    function assets() external view returns (address[] memory);
}

/// @notice Recipient-issued invoices for one reviewed Montra basket. No owner or upgrade path.
contract SplitSettlementV1 is ReentrancyGuardTransient {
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
