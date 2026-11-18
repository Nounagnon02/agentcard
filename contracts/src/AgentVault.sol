// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReasonCodes as R} from "./ReasonCodes.sol";
import {SupplierRegistry} from "./SupplierRegistry.sol";
import {InvoiceRegistry} from "./InvoiceRegistry.sol";
import {ServiceRegistry} from "./ServiceRegistry.sol";

/// @title AgentVault
/// @notice Holds tUSD8 for one operator and lets AI agent keys spend it only through two
///         policy-checked entry points: `payInvoice` and `payMetered`. Every rule (caps, UTC day,
///         allowlist with delay, expiry, revocation, one-time exceptions) is enforced here.
/// @dev Not an ERC-4337 account. The agent key has no withdraw, approve, generic call or delegatecall.
contract AgentVault is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum CardStatus { None, Active, Suspended, Revoked }

    struct Card {
        address agent;
        bytes32 label;
        uint64 issuedAt;
        uint64 expiresAt;
        CardStatus status;
        uint256 perTxCap;
        uint256 dailyCap;
    }

    IERC20 public immutable token;
    SupplierRegistry public immutable suppliers;
    InvoiceRegistry public immutable invoices;
    ServiceRegistry public immutable services;
    uint64 public immutable allowlistDelay;

    uint64 public constant MAX_EXCEPTION_VALIDITY = 7 days;

    uint256 public cardCount;
    mapping(uint256 => Card) private cards;
    mapping(uint256 => mapping(uint256 => uint256)) private spent; // cardId => UTC day => units
    mapping(uint256 => mapping(uint256 => uint64)) private supplierAllowedAt; // cardId => supplierId => effectiveAt
    mapping(uint256 => mapping(uint256 => uint64)) private serviceAllowedAt; // cardId => serviceId => effectiveAt
    mapping(uint256 => mapping(bytes32 => uint64)) private exceptionUntil; // cardId => invoiceId => validUntil

    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event CardIssued(uint256 indexed cardId, address indexed agent, bytes32 label, uint256 perTxCap, uint256 dailyCap, uint64 expiresAt);
    event CardUpdated(uint256 indexed cardId, uint256 perTxCap, uint256 dailyCap);
    event CardSuspended(uint256 indexed cardId);
    event CardResumed(uint256 indexed cardId);
    event CardRevoked(uint256 indexed cardId);
    event SupplierAllowed(uint256 indexed cardId, uint256 indexed supplierId, uint64 effectiveAt);
    event SupplierDisallowed(uint256 indexed cardId, uint256 indexed supplierId);
    event ServiceAllowed(uint256 indexed cardId, uint256 indexed serviceId, uint64 effectiveAt);
    event ServiceDisallowed(uint256 indexed cardId, uint256 indexed serviceId);
    event ExceptionApproved(uint256 indexed cardId, bytes32 indexed invoiceId, uint64 validUntil);
    event ExceptionRevoked(uint256 indexed cardId, bytes32 indexed invoiceId);
    event ExceptionConsumed(uint256 indexed cardId, bytes32 indexed invoiceId);
    event InvoicePaid(bytes32 indexed invoiceId, uint256 indexed cardId, address indexed payee, uint256 amount, uint256 dayIndex);
    event MeteredPaid(uint256 indexed serviceId, bytes32 indexed requestId, uint256 indexed cardId, address payee, uint256 amount, uint256 dayIndex);

    constructor(
        address owner_,
        address token_,
        address suppliers_,
        address invoices_,
        address services_,
        uint64 allowlistDelay_
    ) Ownable(owner_) {
        if (token_.code.length == 0 || suppliers_.code.length == 0 || invoices_.code.length == 0
            || services_.code.length == 0 || allowlistDelay_ == 0) revert R.INVALID_ARGUMENT();
        if (InvoiceRegistry(invoices_).token() != token_) revert R.TOKEN_NOT_ALLOWED();
        token = IERC20(token_);
        suppliers = SupplierRegistry(suppliers_);
        invoices = InvoiceRegistry(invoices_);
        services = ServiceRegistry(services_);
        allowlistDelay = allowlistDelay_;
    }

    // ───────────────────────────── Funding (owner) ─────────────────────────────

    /// @notice Pull `amount` tUSD8 from the caller into the vault (requires prior approve).
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert R.INVALID_ARGUMENT();
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - before != amount) revert R.EXACT_TRANSFER_REQUIRED();
        emit Deposited(msg.sender, amount);
    }

    /// @notice Owner-only withdrawal. Agent keys can never call this.
    function withdraw(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0) || amount == 0) revert R.INVALID_ARGUMENT();
        token.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    /// @notice Disabled: an ownerless vault would lock its funds forever.
    function renounceOwnership() public view override onlyOwner {
        revert R.RENOUNCE_DISABLED();
    }

    // ───────────────────────────── Cards (owner) ─────────────────────────────

    /// @notice Issue a card to an agent key with per-transaction and per-UTC-day caps.
    function issueCard(address agent, bytes32 label, uint256 perTxCap, uint256 dailyCap, uint64 expiresAt)
        external
        onlyOwner
        returns (uint256 cardId)
    {
        if (agent == address(0) || agent == owner() || agent == address(this)) revert R.INVALID_ARGUMENT();
        if (perTxCap == 0 || dailyCap == 0 || expiresAt <= block.timestamp) revert R.INVALID_ARGUMENT();
        cardId = ++cardCount;
        cards[cardId] = Card(agent, label, uint64(block.timestamp), expiresAt, CardStatus.Active, perTxCap, dailyCap);
        emit CardIssued(cardId, agent, label, perTxCap, dailyCap, expiresAt);
    }

    /// @notice Change caps of a non-revoked card. Lowering below today's spend blocks further spend today.
    function setCaps(uint256 cardId, uint256 perTxCap, uint256 dailyCap) external onlyOwner {
        _mutable(cardId);
        if (perTxCap == 0 || dailyCap == 0) revert R.INVALID_ARGUMENT();
        cards[cardId].perTxCap = perTxCap;
        cards[cardId].dailyCap = dailyCap;
        emit CardUpdated(cardId, perTxCap, dailyCap);
    }

    /// @notice Temporarily block a card.
    function suspendCard(uint256 cardId) external onlyOwner {
        _mutable(cardId);
        cards[cardId].status = CardStatus.Suspended;
        emit CardSuspended(cardId);
    }

    /// @notice Re-activate a suspended card.
    function resumeCard(uint256 cardId) external onlyOwner {
        _mutable(cardId);
        cards[cardId].status = CardStatus.Active;
        emit CardResumed(cardId);
    }

    /// @notice Permanently revoke a card. Effective once included; past payments are untouched.
    function revokeCard(uint256 cardId) external onlyOwner {
        _mutable(cardId);
        cards[cardId].status = CardStatus.Revoked;
        emit CardRevoked(cardId);
    }

    /// @notice Allow a supplier for a card; effective after `allowlistDelay`. Re-allowing keeps the original time.
    function allowSupplier(uint256 cardId, uint256 supplierId) external onlyOwner {
        _mutable(cardId);
        if (supplierId == 0 || supplierId > suppliers.supplierCount()) revert R.INVALID_ARGUMENT();
        uint64 at = supplierAllowedAt[cardId][supplierId];
        if (at == 0) {
            at = uint64(block.timestamp) + allowlistDelay;
            supplierAllowedAt[cardId][supplierId] = at;
        }
        emit SupplierAllowed(cardId, supplierId, at);
    }

    /// @notice Remove a supplier from a card's allowlist immediately.
    function disallowSupplier(uint256 cardId, uint256 supplierId) external onlyOwner {
        _exists(cardId);
        delete supplierAllowedAt[cardId][supplierId];
        emit SupplierDisallowed(cardId, supplierId);
    }

    /// @notice Allow a metered service for a card; effective after `allowlistDelay`.
    function allowService(uint256 cardId, uint256 serviceId) external onlyOwner {
        _mutable(cardId);
        if (serviceId == 0 || serviceId > services.serviceCount()) revert R.INVALID_ARGUMENT();
        uint64 at = serviceAllowedAt[cardId][serviceId];
        if (at == 0) {
            at = uint64(block.timestamp) + allowlistDelay;
            serviceAllowedAt[cardId][serviceId] = at;
        }
        emit ServiceAllowed(cardId, serviceId, at);
    }

    /// @notice Remove a metered service from a card's allowlist immediately.
    function disallowService(uint256 cardId, uint256 serviceId) external onlyOwner {
        _exists(cardId);
        delete serviceAllowedAt[cardId][serviceId];
        emit ServiceDisallowed(cardId, serviceId);
    }

    /// @notice Authorize ONE payment of `invoiceId` by `cardId` above the per-tx cap, until `validUntil`.
    ///         The daily cap and every other control still apply.
    function approveException(uint256 cardId, bytes32 invoiceId, uint64 validUntil) external onlyOwner {
        _mutable(cardId);
        if (validUntil <= block.timestamp || validUntil > block.timestamp + MAX_EXCEPTION_VALIDITY) revert R.INVALID_ARGUMENT();
        InvoiceRegistry.Record memory r = invoices.getInvoice(invoiceId);
        if (r.status != InvoiceRegistry.Status.Registered) revert R.INVOICE_UNKNOWN();
        if (r.invoice.payerVault != address(this)) revert R.WRONG_VAULT();
        exceptionUntil[cardId][invoiceId] = validUntil;
        emit ExceptionApproved(cardId, invoiceId, validUntil);
    }

    /// @notice Withdraw an unconsumed exception.
    function revokeException(uint256 cardId, bytes32 invoiceId) external onlyOwner {
        _exists(cardId);
        delete exceptionUntil[cardId][invoiceId];
        emit ExceptionRevoked(cardId, invoiceId);
    }

    // ───────────────────────────── Payments (agent) ─────────────────────────────

    /// @notice Pay a registered, signed invoice addressed to this vault. Only the card's agent key.
    /// @dev The agent supplies no payee and no amount: both come from the authenticated invoice.
    function payInvoice(uint256 cardId, bytes32 invoiceId) external nonReentrant {
        (R.Code code, uint256 amount, address payee) = _checkInvoice(msg.sender, cardId, invoiceId);
        R.enforce(code);
        uint256 day = block.timestamp / 1 days;
        spent[cardId][day] += amount;
        uint64 until = exceptionUntil[cardId][invoiceId];
        if (until != 0) {
            // Any exception for a paid invoice is cleared; only a still-valid one counts as consumed.
            delete exceptionUntil[cardId][invoiceId];
            if (block.timestamp < until) emit ExceptionConsumed(cardId, invoiceId);
        }
        invoices.markPaid(invoiceId, cardId);
        _exactTransfer(payee, amount);
        emit InvoicePaid(invoiceId, cardId, payee, amount, day);
    }

    /// @notice Pay one metered API request. `maxAmount` protects against a price increase.
    function payMetered(uint256 cardId, uint256 serviceId, bytes32 requestId, uint256 maxAmount) external nonReentrant {
        (R.Code code, uint256 price, address payee) = _checkMetered(msg.sender, cardId, serviceId, requestId, maxAmount);
        R.enforce(code);
        uint256 day = block.timestamp / 1 days;
        spent[cardId][day] += price;
        services.recordPayment(serviceId, address(this), cardId, requestId, price);
        _exactTransfer(payee, price);
        emit MeteredPaid(serviceId, requestId, cardId, payee, price, day);
    }

    // ───────────────────────────── Simulation (read-only) ─────────────────────────────

    /// @notice First refusal code `payInvoice` would revert with, or OK. Authorizes nothing.
    function simulatePayInvoice(address agent, uint256 cardId, bytes32 invoiceId) external view returns (R.Code code) {
        (code,,) = _checkInvoice(agent, cardId, invoiceId);
    }

    /// @notice First refusal code `payMetered` would revert with, or OK. Authorizes nothing.
    function simulatePayMetered(address agent, uint256 cardId, uint256 serviceId, bytes32 requestId, uint256 maxAmount)
        external
        view
        returns (R.Code code)
    {
        (code,,) = _checkMetered(agent, cardId, serviceId, requestId, maxAmount);
    }

    /// @notice Human-readable name of a reason code.
    function reasonName(R.Code code) external pure returns (string memory) {
        return R.name(code);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function getCard(uint256 cardId) external view returns (Card memory) { return cards[cardId]; }
    function currentDay() public view returns (uint256) { return block.timestamp / 1 days; }
    function spentToday(uint256 cardId) external view returns (uint256) { return spent[cardId][currentDay()]; }
    function spentOn(uint256 cardId, uint256 dayIndex) external view returns (uint256) { return spent[cardId][dayIndex]; }
    function supplierAllowedSince(uint256 cardId, uint256 supplierId) external view returns (uint64) { return supplierAllowedAt[cardId][supplierId]; }
    function serviceAllowedSince(uint256 cardId, uint256 serviceId) external view returns (uint64) { return serviceAllowedAt[cardId][serviceId]; }
    function exceptionOf(uint256 cardId, bytes32 invoiceId) external view returns (uint64) { return exceptionUntil[cardId][invoiceId]; }
    function balance() external view returns (uint256) { return token.balanceOf(address(this)); }

    function isAllowedSupplier(uint256 cardId, uint256 supplierId) public view returns (bool) {
        uint64 at = supplierAllowedAt[cardId][supplierId];
        return at != 0 && block.timestamp >= at;
    }

    function isAllowedService(uint256 cardId, uint256 serviceId) public view returns (bool) {
        uint64 at = serviceAllowedAt[cardId][serviceId];
        return at != 0 && block.timestamp >= at;
    }

    // ───────────────────────────── Internal checks ─────────────────────────────

    function _checkCard(address agent, uint256 cardId) internal view returns (R.Code) {
        Card storage c = cards[cardId];
        if (c.status == CardStatus.None || agent != c.agent) return R.Code.NOT_CARD_AGENT;
        if (c.status == CardStatus.Revoked) return R.Code.CARD_REVOKED;
        if (c.status == CardStatus.Suspended) return R.Code.CARD_SUSPENDED;
        if (block.timestamp >= c.expiresAt) return R.Code.CARD_EXPIRED;
        return R.Code.OK;
    }

    function _checkCaps(uint256 cardId, uint256 amount, bool exceptionValid) internal view returns (R.Code) {
        Card storage c = cards[cardId];
        if (amount > c.perTxCap && !exceptionValid) return R.Code.OVER_TX_CAP;
        if (spent[cardId][block.timestamp / 1 days] + amount > c.dailyCap) return R.Code.OVER_DAILY_CAP;
        if (token.balanceOf(address(this)) < amount) return R.Code.INSUFFICIENT_BALANCE;
        return R.Code.OK;
    }

    function _checkInvoice(address agent, uint256 cardId, bytes32 invoiceId)
        internal
        view
        returns (R.Code code, uint256 amount, address payee)
    {
        code = _checkCard(agent, cardId);
        if (code != R.Code.OK) return (code, 0, address(0));

        InvoiceRegistry.Record memory r = invoices.getInvoice(invoiceId);
        if (r.status == InvoiceRegistry.Status.Unknown) return (R.Code.INVOICE_UNKNOWN, 0, address(0));
        if (r.status == InvoiceRegistry.Status.Paid) return (R.Code.INVOICE_PAID, 0, address(0));
        if (r.status == InvoiceRegistry.Status.Cancelled) return (R.Code.INVOICE_CANCELLED, 0, address(0));
        if (block.timestamp >= r.invoice.dueAt) return (R.Code.INVOICE_EXPIRED, 0, address(0));
        if (r.invoice.payerVault != address(this)) return (R.Code.WRONG_VAULT, 0, address(0));
        if (r.invoice.token != address(token)) return (R.Code.TOKEN_NOT_ALLOWED, 0, address(0));

        uint256 sid = r.invoice.supplierId;
        if (!suppliers.isActive(sid)) return (R.Code.SUPPLIER_INACTIVE, 0, address(0));
        if (suppliers.signerOf(sid) != r.signerAtRegistration) return (R.Code.SIGNER_ROTATED, 0, address(0));
        if (suppliers.currentPayee(sid) != r.invoice.payee) return (R.Code.PAYEE_MISMATCH, 0, address(0));
        if (!isAllowedSupplier(cardId, sid)) return (R.Code.BENEFICIARY_NOT_ALLOWED, 0, address(0));

        amount = r.invoice.amount;
        payee = r.invoice.payee;
        code = _checkCaps(cardId, amount, block.timestamp < exceptionUntil[cardId][invoiceId]);
    }

    function _checkMetered(address agent, uint256 cardId, uint256 serviceId, bytes32 requestId, uint256 maxAmount)
        internal
        view
        returns (R.Code code, uint256 price, address payee)
    {
        code = _checkCard(agent, cardId);
        if (code != R.Code.OK) return (code, 0, address(0));
        if (requestId == bytes32(0)) return (R.Code.INVALID_REQUEST, 0, address(0));

        ServiceRegistry.Service memory s = services.getService(serviceId);
        if (s.provider == address(0) || !s.active) return (R.Code.SERVICE_INACTIVE, 0, address(0));
        if (!isAllowedService(cardId, serviceId)) return (R.Code.BENEFICIARY_NOT_ALLOWED, 0, address(0));
        if (!services.authorizedVaults(address(this))) return (R.Code.VAULT_NOT_AUTHORIZED, 0, address(0));
        if (services.isPaid(serviceId, address(this), requestId)) return (R.Code.REQUEST_ALREADY_PAID, 0, address(0));

        price = services.currentPrice(serviceId);
        if (price > maxAmount) return (R.Code.PRICE_CHANGED, 0, address(0));
        payee = s.payee;
        code = _checkCaps(cardId, price, false);
    }

    function _exactTransfer(address to, uint256 amount) internal {
        uint256 before = token.balanceOf(address(this));
        uint256 recipientBefore = token.balanceOf(to);
        token.safeTransfer(to, amount);
        if (before - token.balanceOf(address(this)) != amount
            || token.balanceOf(to) - recipientBefore != amount) revert R.EXACT_TRANSFER_REQUIRED();
    }

    function _exists(uint256 cardId) internal view {
        if (cards[cardId].status == CardStatus.None) revert R.CARD_UNKNOWN();
    }

    function _mutable(uint256 cardId) internal view {
        _exists(cardId);
        if (cards[cardId].status == CardStatus.Revoked) revert R.CARD_REVOKED();
    }
}
