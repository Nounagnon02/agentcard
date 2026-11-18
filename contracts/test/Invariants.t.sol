// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, AgentVault, SupplierRegistry, InvoiceRegistry, ServiceRegistry, R} from "./Base.t.sol";
import {TestSupport, Vm} from "./TestSupport.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";

/// @dev Stateful model: real signatures and transfers, bounded identifiers encourage replay.
/// All expected failures are caught and checked. Unexpected outcomes set persistent violation flags,
/// so fail_on_revert=false cannot swallow an assertion in a handler action.
contract VaultHandler is TestSupport {
    AgentVault public vault;
    SupplierRegistry public suppliers;
    InvoiceRegistry public invoices;
    ServiceRegistry public services;
    MockUSD8 public token;
    address internal owner;
    address internal agent;
    address internal signer;
    address internal provider;
    uint256 internal signerKey;
    uint256 internal sid;
    uint256 internal serviceId;
    uint256[] public cards;
    bytes32[] public invoiceIds;
    bytes32[] public requestIds;
    uint256 internal nonce;
    uint256 public deposits;
    uint256 public withdrawals;
    uint256 public payments;
    uint256 public successfulInvoices;
    uint256 public successfulRequests;
    uint256 public refusedPayments;
    bool public unexpectedOutcome;
    bool public unauthorizedTransfer;
    mapping(uint256 => bool) public revoked;
    mapping(bytes32 => uint256) public invoiceTransfers;
    mapping(bytes32 => uint256) public invoiceSuccesses;
    mapping(bytes32 => uint256) public requestSuccesses;
    mapping(uint256 => mapping(uint256 => uint256)) public expectedSpend;

    struct Observation {
        uint256 cardId;
        uint256 day;
        uint256 spend;
        uint256 cap;
    }
    Observation[] public observations;

    constructor(
        AgentVault v,
        address owner_,
        address agent_,
        address provider_,
        uint256 key,
        uint256 supplierId,
        uint256 serviceId_
    ) {
        vault = v;
        suppliers = v.suppliers();
        invoices = v.invoices();
        services = v.services();
        token = MockUSD8(address(v.token()));
        owner = owner_;
        agent = agent_;
        signerKey = key;
        signer = vm.addr(key);
        provider = provider_;
        sid = supplierId;
        serviceId = serviceId_;
        deposits = token.balanceOf(address(v));
        for (uint256 c = 1; c <= v.cardCount(); c++) {
            cards.push(c);
        }
    }

    function cardCount() external view returns (uint256) {
        return cards.length;
    }

    function invoiceCount() external view returns (uint256) {
        return invoiceIds.length;
    }

    function requestCount() external view returns (uint256) {
        return requestIds.length;
    }

    function observationCount() external view returns (uint256) {
        return observations.length;
    }

    function deposit(uint256 seed) external {
        uint256 amount = bound(seed, 1, 5000e6);
        token.mint(owner, amount);
        vm.startPrank(owner);
        token.approve(address(vault), amount);
        vault.deposit(amount);
        vm.stopPrank();
        deposits += amount;
    }

    function withdraw(uint256 seed) external {
        uint256 balance = token.balanceOf(address(vault));
        if (balance == 0) return;
        uint256 amount = bound(seed, 1, balance);
        vm.prank(owner);
        vault.withdraw(owner, amount);
        withdrawals += amount;
    }

    function advance(uint256 seed) external {
        vm.warp(block.timestamp + bound(seed, 0, 2 days));
    }

    function policy(uint256 seed, uint256 txSeed, uint256 dailySeed, uint8 action) external {
        uint256 c = cards[seed % cards.length];
        bytes memory callData;
        uint8 mode = action % 7;
        if (mode == 0) {
            callData = abi.encodeCall(vault.setCaps, (c, bound(txSeed, 1, 1000e6), bound(dailySeed, 1, 2000e6)));
        } else if (mode == 1) {
            callData = abi.encodeCall(vault.suspendCard, (c));
        } else if (mode == 2) {
            callData = abi.encodeCall(vault.resumeCard, (c));
        } else if (mode == 3) {
            callData = abi.encodeCall(vault.revokeCard, (c));
        } else if (mode == 4) {
            callData = abi.encodeCall(vault.allowSupplier, (c, sid));
        } else if (mode == 5) {
            callData = abi.encodeCall(vault.allowService, (c, serviceId));
        } else {
            vm.startPrank(owner);
            vault.disallowSupplier(c, sid);
            vault.disallowService(c, serviceId);
            vm.stopPrank();
            return;
        }
        vm.prank(owner);
        (bool ok, bytes memory data) = address(vault).call(callData);
        if (revoked[c]) {
            if (ok || keccak256(data) != keccak256(abi.encodeWithSelector(R.CARD_REVOKED.selector))) {
                unexpectedOutcome = true;
            }
        } else if (!ok) {
            unexpectedOutcome = true;
        }
        if (ok && mode == 3) revoked[c] = true;
    }

    function newCard(uint256 seed) external {
        if (cards.length >= 12) return;
        vm.startPrank(owner);
        uint64 expiresAt = uint64(block.timestamp + 180 days);
        uint256 c = vault.issueCard(agent, "invariant", bound(seed, 50_000, 1000e6), 2000e6, expiresAt);
        vault.allowSupplier(c, sid);
        vault.allowService(c, serviceId);
        vm.stopPrank();
        cards.push(c);
    }

    function beneficiary(uint256 seed) external {
        if (seed % 4 == 0) {
            vm.prank(signer);
            suppliers.suspendSupplier(sid);
        } else if (seed % 4 == 1) {
            vm.prank(signer);
            suppliers.resumeSupplier(sid);
        } else if (seed % 4 == 2) {
            address next = address(uint160(0x2000 + (seed % 8)));
            vm.prank(signer);
            suppliers.proposePayee(sid, next);
        } else {
            bool active = services.isActive(serviceId);
            vm.prank(provider);
            if (active) services.suspendService(serviceId);
            else services.resumeService(serviceId);
        }
    }

    function exception(uint256 cardSeed, uint256 billSeed, bool revoke) external {
        if (invoiceIds.length == 0) return;
        uint256 c = cards[cardSeed % cards.length];
        bytes32 id = invoiceIds[billSeed % invoiceIds.length];
        vm.prank(owner);
        if (revoke) {
            vault.revokeException(c, id);
        } else {
            (bool ok, bytes memory data) =
                address(vault).call(abi.encodeCall(vault.approveException, (c, id, uint64(block.timestamp + 1 days))));
            bytes4 expected = revoked[c] ? R.CARD_REVOKED.selector : R.INVOICE_UNKNOWN.selector;
            bool shouldSucceed = !revoked[c] && invoices.getInvoice(id).status == InvoiceRegistry.Status.Registered;
            if (ok != shouldSucceed || (!ok && keccak256(data) != keccak256(abi.encodeWithSelector(expected)))) {
                unexpectedOutcome = true;
            }
        }
    }

    function payInvoice(uint256 cardSeed, uint256 billSeed, uint256 amountSeed, bool fresh) external {
        uint256 c = cards[cardSeed % cards.length];
        bytes32 id;
        if (fresh || invoiceIds.length == 0) {
            if (!suppliers.isActive(sid)) return;
            InvoiceRegistry.Invoice memory i = InvoiceRegistry.Invoice(
                sid,
                suppliers.currentPayee(sid),
                address(token),
                bound(amountSeed, 1, 1200e6),
                address(vault),
                keccak256(abi.encode(++nonce)),
                uint64(block.timestamp),
                uint64(block.timestamp + 3 days),
                keccak256("handler")
            );
            id = invoices.computeInvoiceId(i);
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, id);
            invoices.registerInvoice(i, abi.encodePacked(r, s, v));
            invoiceIds.push(id);
        } else {
            id = invoiceIds[billSeed % invoiceIds.length];
        }
        R.Code code = vault.simulatePayInvoice(agent, c, id);
        vm.recordLogs();
        vm.prank(agent);
        (bool ok, bytes memory result) = address(vault).call(abi.encodeCall(vault.payInvoice, (c, id)));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        _outcome(code, ok, result);
        if (ok) {
            InvoiceRegistry.Record memory r = invoices.getInvoice(id);
            uint256 sent = _transfers(logs, c, true, r.invoice.supplierId);
            invoiceTransfers[id] += sent;
            invoiceSuccesses[id]++;
            successfulInvoices++;
            _account(c, sent);
        }
    }

    function payMetered(uint256 cardSeed, uint256 requestSeed, uint256 maxSeed) external {
        uint256 c = cards[cardSeed % cards.length];
        bytes32 req = bytes32(1 + requestSeed % 12);
        uint256 max = maxSeed % 4 == 0 ? 49_999 : 50_000;
        R.Code code = vault.simulatePayMetered(agent, c, serviceId, req, max);
        vm.recordLogs();
        vm.prank(agent);
        (bool ok, bytes memory result) = address(vault).call(abi.encodeCall(vault.payMetered, (c, serviceId, req, max)));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        _outcome(code, ok, result);
        if (ok) {
            uint256 sent = _transfers(logs, c, false, serviceId);
            if (requestSuccesses[req] == 0) requestIds.push(req);
            requestSuccesses[req]++;
            successfulRequests++;
            _account(c, sent);
        }
    }

    function _outcome(R.Code code, bool ok, bytes memory data) internal {
        if (ok != (code == R.Code.OK)) unexpectedOutcome = true;
        if (!ok) {
            refusedPayments++;
            bytes4 expected = bytes4(keccak256(bytes(string.concat(R.name(code), "()"))));
            if (keccak256(data) != keccak256(abi.encodeWithSelector(expected))) unexpectedOutcome = true;
        }
    }

    function _transfers(Vm.Log[] memory logs, uint256 c, bool invoice, uint256 beneficiaryId)
        internal
        returns (uint256 sent)
    {
        address destination = invoice ? suppliers.currentPayee(beneficiaryId) : services.getService(beneficiaryId).payee;
        bool allowed = invoice ? vault.isAllowedSupplier(c, beneficiaryId) : vault.isAllowedService(c, beneficiaryId);
        for (uint256 n; n < logs.length; n++) {
            Vm.Log memory log = logs[n];
            if (
                log.emitter == address(token) && log.topics.length == 3
                    && log.topics[0] == keccak256("Transfer(address,address,uint256)")
                    && address(uint160(uint256(log.topics[1]))) == address(vault)
            ) {
                if (!allowed || address(uint160(uint256(log.topics[2]))) != destination) {
                    unauthorizedTransfer = true;
                }
                sent += abi.decode(log.data, (uint256));
            }
        }
        if (sent == 0) unexpectedOutcome = true;
    }

    function _account(uint256 c, uint256 amount) internal {
        payments += amount;
        uint256 day = block.timestamp / 1 days;
        expectedSpend[c][day] += amount;
        observations.push(Observation(c, day, vault.spentOn(c, day), vault.getCard(c).dailyCap));
    }
}

contract InvariantsTest is Base {
    VaultHandler internal handler;

    struct FuzzSelector {
        address addr;
        bytes4[] selectors;
    }

    function setUp() public override {
        super.setUp();
        for (uint256 n; n < 3; n++) {
            uint256 c = _issue(vault, agent, 500 * U, 1000 * U);
            _allow(vault, c);
        }
        vm.warp(block.timestamp + DELAY);
        handler = new VaultHandler(vault, owner, agent, provider, SIGNER_KEY, supplierId, serviceId);
        // Seed real successful invoice/request/deposit/withdraw operations: invariants are never vacuous.
        handler.deposit(U);
        handler.withdraw(1);
        handler.payInvoice(0, 0, U, true);
        handler.payMetered(1, 0, 1);
        handler.payInvoice(0, 0, U, false); // replay attempts
        handler.payMetered(1, 0, 1);
        handler.policy(3, 1, 1, 3); // revoked card cannot resume
        handler.policy(3, 1, 1, 2);
    }

    function targetContracts() external view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    function targetSelectors() external view returns (FuzzSelector[] memory targets) {
        bytes4[] memory selectors = new bytes4[](10);
        selectors[0] = handler.deposit.selector;
        selectors[1] = handler.withdraw.selector;
        selectors[2] = handler.advance.selector;
        selectors[3] = handler.policy.selector;
        selectors[4] = handler.newCard.selector;
        selectors[5] = handler.beneficiary.selector;
        selectors[6] = handler.exception.selector;
        selectors[7] = handler.payInvoice.selector;
        selectors[8] = handler.payMetered.selector;
        selectors[9] = handler.payInvoice.selector;
        targets = new FuzzSelector[](1);
        targets[0] = FuzzSelector(address(handler), selectors);
    }

    function invariant_I01_DailyCapAtEveryPayment() public view {
        assertFalse(handler.unexpectedOutcome());
        for (uint256 n; n < handler.observationCount(); n++) {
            (uint256 c, uint256 day, uint256 spend, uint256 cap) = handler.observations(n);
            assertTrue(spend <= cap);
            assertEq(vault.spentOn(c, day), handler.expectedSpend(c, day));
        }
    }

    function invariant_I02_OnlyAuthorizedEffectiveBeneficiaries() public view {
        assertFalse(handler.unauthorizedTransfer());
        assertFalse(handler.unexpectedOutcome());
    }

    function invariant_I03_InvoicesNeverPaidTwice() public view {
        assertTrue(handler.successfulInvoices() > 0);
        for (uint256 n; n < handler.invoiceCount(); n++) {
            bytes32 id = handler.invoiceIds(n);
            uint256 count = handler.invoiceSuccesses(id);
            assertTrue(count <= 1);
            assertTrue(handler.invoiceTransfers(id) <= invoices.getInvoice(id).invoice.amount);
            assertEq(count, invoices.isPaid(id) ? 1 : 0);
        }
    }

    function invariant_I04_ServiceRequestNeverPaidTwice() public view {
        assertTrue(handler.successfulRequests() > 0);
        for (uint256 n; n < handler.requestCount(); n++) {
            bytes32 req = handler.requestIds(n);
            assertEq(handler.requestSuccesses(req), 1);
            assertTrue(services.isPaid(serviceId, address(vault), req));
            assertEq(services.paymentOf(serviceId, address(vault), req).amount, 50_000);
        }
    }

    function invariant_I05_RevocationIsTerminal() public view {
        for (uint256 n; n < handler.cardCount(); n++) {
            uint256 c = handler.cards(n);
            if (handler.revoked(c)) assertEq(uint256(vault.getCard(c).status), uint256(AgentVault.CardStatus.Revoked));
        }
    }

    function invariant_I06_ExactConservationOfFunds() public view {
        assertEq(token.balanceOf(address(vault)) + handler.withdrawals() + handler.payments(), handler.deposits());
    }
}
