// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, AgentVault, SupplierRegistry, InvoiceRegistry, ServiceRegistry, R} from "./Base.t.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract ValidationTest is Base {
    function test_ConstructorsRejectInvalidDependencies() public {
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        new SupplierRegistry(0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        new ServiceRegistry(owner, 0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        new InvoiceRegistry(outsider, address(suppliers));
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        new InvoiceRegistry(address(token), outsider);
        address[4] memory args = [address(token), address(suppliers), address(invoices), address(services)];
        for (uint256 n; n < 5; n++) {
            address[4] memory a = args; // fixed memory array also aliases: overwrite and restore below
            address prior = n < 4 ? a[n] : address(0);
            if (n < 4) a[n] = outsider;
            vm.expectRevert(R.INVALID_ARGUMENT.selector);
            new AgentVault(owner, a[0], a[1], a[2], a[3], n == 4 ? 0 : DELAY);
            if (n < 4) a[n] = prior;
        }
        vm.mockCall(address(invoices), abi.encodeCall(invoices.token, ()), abi.encode(outsider));
        vm.expectRevert(R.TOKEN_NOT_ALLOWED.selector);
        new AgentVault(owner, address(token), address(suppliers), address(invoices), address(services), DELAY);
        vm.clearMockedCalls();
    }

    function test_DepositAndWithdrawValidation() public {
        assertEq(token.decimals(), 6);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.deposit(0);
        vm.startPrank(owner);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.withdraw(address(0), 1);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.withdraw(owner, 0);
        vm.stopPrank();
        token.mint(outsider, U);
        vm.startPrank(outsider);
        token.approve(address(vault), U);
        vault.deposit(U);
        vm.stopPrank();
        assertEq(vault.balance(), 2001 * U);
        vm.prank(owner);
        vault.withdraw(owner, U);
        assertEq(vault.balance(), 2000 * U);
        assertEq(token.balanceOf(owner), U);
    }

    function test_IssueCardValidation() public {
        vm.startPrank(owner);
        address[3] memory bad = [address(0), owner, address(vault)];
        for (uint256 n; n < bad.length; n++) {
            vm.expectRevert(R.INVALID_ARGUMENT.selector);
            vault.issueCard(bad[n], "", 1, 1, uint64(block.timestamp + 1));
        }
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.issueCard(agent, "", 0, 1, uint64(block.timestamp + 1));
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.issueCard(agent, "", 1, 0, uint64(block.timestamp + 1));
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.issueCard(agent, "", 1, 1, uint64(block.timestamp));
        vm.stopPrank();
    }

    function test_CapsAllowlistAndExceptionValidation() public {
        bytes32 id = _bill(U);
        vm.startPrank(owner);
        vm.expectRevert(R.CARD_UNKNOWN.selector);
        vault.setCaps(999, 1, 1);
        vm.expectRevert(R.CARD_UNKNOWN.selector);
        vault.disallowSupplier(999, supplierId);
        vm.expectRevert(R.CARD_UNKNOWN.selector);
        vault.disallowService(999, serviceId);
        vm.expectRevert(R.CARD_UNKNOWN.selector);
        vault.revokeException(999, id);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.setCaps(card, 0, 1);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.setCaps(card, 1, 0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.allowSupplier(card, 0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.allowSupplier(card, 999);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.allowService(card, 0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.allowService(card, 999);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.approveException(card, id, uint64(block.timestamp));
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vault.approveException(card, id, uint64(block.timestamp + 7 days + 1));
        vm.expectRevert(R.INVOICE_UNKNOWN.selector);
        vault.approveException(card, bytes32(0), uint64(block.timestamp + 1));
        vault.approveException(card, id, uint64(block.timestamp + 7 days));
        vm.stopPrank();
        _pay(id);
        vm.expectRevert(R.INVOICE_UNKNOWN.selector);
        vm.prank(owner);
        vault.approveException(card, id, uint64(block.timestamp + 1));
    }

    function test_LoweringDailyCapBelowSpendBlocksUntilNextDay() public {
        _pay(_bill(320 * U));
        vm.prank(owner);
        vault.setCaps(card, 500 * U, 100 * U);
        bytes32 id = _bill(U);
        _refuse(id, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector);
        vm.warp((vault.currentDay() + 1) * 1 days);
        _pay(id);
    }

    function test_TC21_MeteredAllFirstFailureCodes() public {
        bytes32 req = keccak256("req");
        _meterRefusal(outsider, card, serviceId, req, 50_000, R.Code.NOT_CARD_AGENT, R.NOT_CARD_AGENT.selector);
        _meterRefusal(agent, 999, serviceId, req, 50_000, R.Code.NOT_CARD_AGENT, R.NOT_CARD_AGENT.selector);
        vm.prank(owner);
        vault.suspendCard(card);
        _meterRefusal(agent, card, serviceId, bytes32(0), 0, R.Code.CARD_SUSPENDED, R.CARD_SUSPENDED.selector);
        vm.prank(owner);
        vault.resumeCard(card);
        _meterRefusal(agent, card, serviceId, bytes32(0), 0, R.Code.INVALID_REQUEST, R.INVALID_REQUEST.selector);
        _meterRefusal(agent, card, 999, req, 0, R.Code.SERVICE_INACTIVE, R.SERVICE_INACTIVE.selector);
        vm.prank(owner);
        vault.disallowService(card, serviceId);
        _meterRefusal(
            agent, card, serviceId, req, 0, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector
        );
        vm.prank(owner);
        vault.allowService(card, serviceId);
        uint64 at = vault.serviceAllowedSince(card, serviceId);
        vm.prank(owner);
        vault.allowService(card, serviceId);
        assertEq(vault.serviceAllowedSince(card, serviceId), at);
        vm.warp(at - 1);
        _meterRefusal(
            agent, card, serviceId, req, 0, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector
        );
        vm.warp(at);
        assertTrue(vault.isAllowedService(card, serviceId));
        vm.prank(owner);
        services.removeVault(address(vault));
        _meterRefusal(agent, card, serviceId, req, 0, R.Code.VAULT_NOT_AUTHORIZED, R.VAULT_NOT_AUTHORIZED.selector);
        vm.prank(owner);
        services.addVault(address(vault));
        _meterRefusal(agent, card, serviceId, req, 0, R.Code.PRICE_CHANGED, R.PRICE_CHANGED.selector);
        vm.prank(owner);
        vault.setCaps(card, 49_999, 500_000);
        _meterRefusal(agent, card, serviceId, req, 50_000, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        vm.prank(owner);
        vault.setCaps(card, 50_000, 49_999);
        _meterRefusal(agent, card, serviceId, req, 50_000, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector);
        vm.prank(owner);
        vault.setCaps(card, 50_000, 500_000);
        vm.prank(owner);
        vault.withdraw(owner, 2000 * U);
        _meterRefusal(agent, card, serviceId, req, 50_000, R.Code.INSUFFICIENT_BALANCE, R.INSUFFICIENT_BALANCE.selector);
        token.mint(address(vault), U);
        assertEq(uint256(vault.simulatePayMetered(agent, card, serviceId, req, 50_000)), uint256(R.Code.OK));
        _meter(req);
        vm.warp(vault.getCard(card).expiresAt);
        _meterRefusal(agent, card, serviceId, req, 0, R.Code.CARD_EXPIRED, R.CARD_EXPIRED.selector);
        vm.prank(owner);
        vault.revokeCard(card);
        _meterRefusal(agent, card, serviceId, req, 0, R.Code.CARD_REVOKED, R.CARD_REVOKED.selector);
    }

    function test_ReasonNamesMatchEveryCode() public view {
        for (uint256 c; c <= uint256(R.Code.INVALID_REQUEST); c++) {
            assertEq(bytes(vault.reasonName(R.Code(c))), bytes(R.name(R.Code(c))));
        }
    }

    function test_RegistryCancellationAndSettlementGuards() public {
        vm.expectRevert(R.INVOICE_UNKNOWN.selector);
        invoices.cancelInvoice(bytes32(0));
        bytes32 id = _bill(U);
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(outsider);
        invoices.cancelInvoice(id);
        vm.prank(signer);
        invoices.cancelInvoice(id);
        vm.expectRevert(R.INVOICE_CANCELLED.selector);
        vm.prank(address(vault));
        invoices.markPaid(id, card);
        id = _bill(U);
        _pay(id);
        vm.expectRevert(R.INVOICE_PAID.selector);
        vm.prank(signer);
        invoices.cancelInvoice(id);
        id = _bill(U);
        vm.warp(invoices.getInvoice(id).invoice.dueAt);
        vm.expectRevert(R.INVOICE_EXPIRED.selector);
        vm.prank(address(vault));
        invoices.markPaid(id, card);
    }

    function test_ServiceRegistryGuardsAndImmediatePriceDecrease() public {
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        services.registerService(address(0), 1);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        services.registerService(payee, 0);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vm.prank(owner);
        services.addVault(outsider);
        vm.expectRevert(R.RENOUNCE_DISABLED.selector);
        vm.prank(owner);
        services.renounceOwnership();
        vm.expectRevert(R.UNAUTHORIZED.selector);
        services.suspendService(serviceId);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vm.prank(provider);
        services.setPrice(serviceId, 0);
        vm.prank(provider);
        services.setPrice(serviceId, 70_000);
        vm.prank(provider);
        services.setPrice(serviceId, 40_000);
        assertEq(services.currentPrice(serviceId), 40_000);
        assertEq(services.getService(serviceId).pendingPriceAt, 0);
        bytes32 req = keccak256("req");
        vm.startPrank(address(vault));
        vm.expectRevert(R.VAULT_NOT_AUTHORIZED.selector);
        services.recordPayment(serviceId, outsider, card, req, 40_000);
        vm.expectRevert(R.SERVICE_INACTIVE.selector);
        services.recordPayment(999, address(vault), card, req, 40_000);
        vm.expectRevert(R.INVALID_REQUEST.selector);
        services.recordPayment(serviceId, address(vault), card, bytes32(0), 40_000);
        vm.expectRevert(R.PRICE_CHANGED.selector);
        services.recordPayment(serviceId, address(vault), card, req, 50_000);
        vm.stopPrank();
        _meter(req);
        vm.expectRevert(R.REQUEST_ALREADY_PAID.selector);
        vm.prank(address(vault));
        services.recordPayment(serviceId, address(vault), card, req, 40_000);
        assertTrue(services.isActive(serviceId));
    }

    function test_SupplierProposalReplacementAndCancellationGuards() public {
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        suppliers.registerSupplier(signer, payee, "bad");
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        suppliers.registerSupplier(address(this), address(0), "bad");
        vm.startPrank(signer);
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        suppliers.proposePayee(supplierId, address(0));
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        suppliers.proposeSigner(supplierId, address(0));
        vm.expectRevert(R.NO_PENDING_CHANGE.selector);
        suppliers.cancelPendingSigner(supplierId);
        suppliers.proposeSigner(supplierId, vm.addr(NEXT_KEY));
        suppliers.cancelPendingSigner(supplierId);
        vm.expectRevert(R.NO_PENDING_CHANGE.selector);
        suppliers.finalizeSigner(supplierId);
        suppliers.proposePayee(supplierId, outsider);
        vm.warp(block.timestamp + 100);
        suppliers.proposePayee(supplierId, provider);
        uint64 at = suppliers.getSupplier(supplierId).pendingPayeeAt;
        assertEq(at, block.timestamp + DELAY);
        suppliers.proposeSigner(supplierId, vm.addr(NEXT_KEY));
        vm.stopPrank();
        vm.warp(at);
        vm.expectRevert(R.NO_PENDING_CHANGE.selector);
        vm.prank(vm.addr(NEXT_KEY));
        suppliers.cancelPendingPayee(supplierId);
        vm.expectRevert(R.NO_PENDING_CHANGE.selector);
        vm.prank(vm.addr(NEXT_KEY));
        suppliers.cancelPendingSigner(supplierId);
        vm.prank(vm.addr(NEXT_KEY)); // settles both matured proposals
        suppliers.proposePayee(supplierId, payee);
        assertEq(suppliers.getSupplier(supplierId).signer, vm.addr(NEXT_KEY));
        assertEq(suppliers.getSupplier(supplierId).payee, provider);
        (address pending, uint64 when, address next, uint64 nextAt) = suppliers.pendingChanges(supplierId);
        assertEq(pending, payee);
        assertEq(when, block.timestamp + DELAY);
        assertEq(next, address(0));
        assertEq(nextAt, 0);
    }
}
