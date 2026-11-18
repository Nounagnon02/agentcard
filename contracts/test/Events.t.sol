// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, AgentVault, InvoiceRegistry, R, Vm} from "./Base.t.sol";

contract EventsTest is Base {
    function _expect(address emitter) internal {
        vm.expectEmit(true, true, true, true, emitter);
    }

    function test_TC25_VaultPolicyEvents() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        _expect(address(vault));
        emit AgentVault.CardIssued(2, agent, "Agent", U, 2 * U, expiry);
        uint256 c = _issue(vault, agent, U, 2 * U);
        vm.startPrank(owner);
        _expect(address(vault));
        emit AgentVault.CardUpdated(c, 2 * U, 3 * U);
        vault.setCaps(c, 2 * U, 3 * U);
        _expect(address(vault));
        emit AgentVault.SupplierAllowed(c, supplierId, uint64(block.timestamp + DELAY));
        vault.allowSupplier(c, supplierId);
        _expect(address(vault));
        emit AgentVault.ServiceAllowed(c, serviceId, uint64(block.timestamp + DELAY));
        vault.allowService(c, serviceId);
        _expect(address(vault));
        emit AgentVault.SupplierDisallowed(c, supplierId);
        vault.disallowSupplier(c, supplierId);
        _expect(address(vault));
        emit AgentVault.ServiceDisallowed(c, serviceId);
        vault.disallowService(c, serviceId);
        _expect(address(vault));
        emit AgentVault.CardSuspended(c);
        vault.suspendCard(c);
        _expect(address(vault));
        emit AgentVault.CardResumed(c);
        vault.resumeCard(c);
        _expect(address(vault));
        emit AgentVault.CardRevoked(c);
        vault.revokeCard(c);
        vm.stopPrank();
    }

    function test_TC25_FundingAndPaymentEvents() public {
        token.mint(owner, U);
        vm.prank(owner);
        token.approve(address(vault), U);
        _expect(address(vault));
        emit AgentVault.Deposited(owner, U);
        vm.prank(owner);
        vault.deposit(U);
        _expect(address(vault));
        emit AgentVault.Withdrawn(owner, U);
        vm.prank(owner);
        vault.withdraw(owner, U);
        InvoiceRegistry.Invoice memory i = _invoice(600 * U);
        bytes32 id = _digest(i, block.chainid, address(invoices));
        _expect(address(invoices));
        emit InvoiceRegistry.InvoiceRegistered(id, supplierId, address(vault), 600 * U);
        _register(i);
        _expect(address(vault));
        emit AgentVault.ExceptionApproved(card, id, uint64(block.timestamp + 1 days));
        _exception(card, id);
        _expect(address(vault));
        emit AgentVault.ExceptionRevoked(card, id);
        vm.prank(owner);
        vault.revokeException(card, id);
        _exception(card, id);
        _expect(address(vault));
        emit AgentVault.ExceptionConsumed(card, id);
        _expect(address(invoices));
        emit InvoiceRegistry.InvoiceMarkedPaid(id, address(vault), card);
        _expect(address(vault));
        emit AgentVault.InvoicePaid(id, card, payee, 600 * U, vault.currentDay());
        _pay(id);
        bytes32 req = keccak256("req");
        _expect(address(services));
        emit PaymentRecorded(serviceId, address(vault), req, card, 50_000);
        _expect(address(vault));
        emit AgentVault.MeteredPaid(serviceId, req, card, servicePayee, 50_000, vault.currentDay());
        _meter(req);
        id = _bill(U);
        _expect(address(invoices));
        emit InvoiceRegistry.InvoiceCancelled(id);
        vm.prank(signer);
        invoices.cancelInvoice(id);
    }
    event PaymentRecorded(
        uint256 indexed serviceId, address indexed payerVault, bytes32 indexed requestId, uint256 cardId, uint256 amount
    );
    event SupplierRegistered(uint256 indexed supplierId, address indexed signer, address indexed payee, bytes32 label);
    event PayeeProposed(uint256 indexed supplierId, address payee, uint64 effectiveAt);
    event SignerProposed(uint256 indexed supplierId, address signer, uint64 effectiveAt);
    event PayeeChanged(uint256 indexed supplierId, address payee);
    event SignerChanged(uint256 indexed supplierId, address signer);
    event PendingPayeeCancelled(uint256 indexed supplierId);
    event PendingSignerCancelled(uint256 indexed supplierId);
    event SupplierStatusChanged(uint256 indexed supplierId, bool active);
    event ServiceRegistered(uint256 indexed serviceId, address indexed provider, address indexed payee, uint256 price);
    event PriceProposed(uint256 indexed serviceId, uint256 price, uint64 effectiveAt);
    event PriceChanged(uint256 indexed serviceId, uint256 price);
    event ServiceStatusChanged(uint256 indexed serviceId, bool active);
    event VaultAuthorizationChanged(address indexed vault, bool authorized);

    function test_TC25_SupplierEvents() public {
        vm.startPrank(signer);
        _expect(address(suppliers));
        emit SupplierRegistered(2, signer, payee, "Other");
        suppliers.registerSupplier(signer, payee, "Other");
        _expect(address(suppliers));
        emit PayeeProposed(supplierId, outsider, uint64(block.timestamp + DELAY));
        suppliers.proposePayee(supplierId, outsider);
        _expect(address(suppliers));
        emit PendingPayeeCancelled(supplierId);
        suppliers.cancelPendingPayee(supplierId);
        _expect(address(suppliers));
        emit SignerProposed(supplierId, outsider, uint64(block.timestamp + DELAY));
        suppliers.proposeSigner(supplierId, outsider);
        _expect(address(suppliers));
        emit PendingSignerCancelled(supplierId);
        suppliers.cancelPendingSigner(supplierId);
        _expect(address(suppliers));
        emit SupplierStatusChanged(supplierId, false);
        suppliers.suspendSupplier(supplierId);
        _expect(address(suppliers));
        emit SupplierStatusChanged(supplierId, true);
        suppliers.resumeSupplier(supplierId);
        suppliers.proposePayee(supplierId, outsider);
        suppliers.proposeSigner(supplierId, outsider);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        _expect(address(suppliers));
        emit PayeeChanged(supplierId, outsider);
        suppliers.finalizePayee(supplierId);
        _expect(address(suppliers));
        emit SignerChanged(supplierId, outsider);
        suppliers.finalizeSigner(supplierId);
    }

    function test_TC25_ServiceEvents() public {
        vm.startPrank(provider);
        _expect(address(services));
        emit ServiceRegistered(2, provider, servicePayee, 50_000);
        services.registerService(servicePayee, 50_000);
        _expect(address(services));
        emit PriceProposed(serviceId, 100_000, uint64(block.timestamp + DELAY));
        services.setPrice(serviceId, 100_000);
        _expect(address(services));
        emit PriceChanged(serviceId, 40_000);
        services.setPrice(serviceId, 40_000);
        _expect(address(services));
        emit ServiceStatusChanged(serviceId, false);
        services.suspendService(serviceId);
        _expect(address(services));
        emit ServiceStatusChanged(serviceId, true);
        services.resumeService(serviceId);
        vm.stopPrank();
        _expect(address(services));
        emit VaultAuthorizationChanged(address(vault), false);
        vm.prank(owner);
        services.removeVault(address(vault));
        _expect(address(services));
        emit VaultAuthorizationChanged(address(vault), true);
        vm.prank(owner);
        services.addVault(address(vault));
    }

    function test_TC25_NoPaymentEventsOnPolicyRevert() public {
        bytes32 id = _bill(600 * U);
        vm.recordLogs();
        _refuse(id, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0);
        assertFalse(invoices.isPaid(id));
        assertEq(vault.spentToday(card), 0);
    }

    function test_TC25_ExceptionConsumedBelowCapEmitsEvent() public {
        bytes32 id = _bill(U);
        _exception(card, id);
        _expect(address(vault));
        emit AgentVault.ExceptionConsumed(card, id);
        _pay(id);
        assertEq(vault.exceptionOf(card, id), 0);
    }
}
