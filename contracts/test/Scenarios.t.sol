// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, InvoiceRegistry, R} from "./Base.t.sol";

contract ScenariosTest is Base {
    function test_S01_320Then600ExceptionTotal920Refuse100() public {
        assertEq(vault.balance(), 2000 * U);
        assertEq(vault.getCard(card).perTxCap, 500 * U);
        assertEq(vault.getCard(card).dailyCap, 1000 * U);
        bytes32 f1 = _bill(320 * U);
        bytes32 f2 = _bill(600 * U);
        bytes32 f3 = _bill(100 * U);
        _pay(f1);
        _refuse(f2, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        _exception(card, f2);
        _pay(f2);
        assertEq(vault.spentToday(card), 920 * U);
        assertEq(token.balanceOf(payee), 920 * U);
        assertEq(vault.balance(), 1080 * U);
        _refuse(f3, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector);
    }

    function test_S02_MeterPay005TimesTenDaily050() public {
        vm.prank(owner);
        vault.setCaps(card, 50_000, 500_000);
        for (uint256 n = 1; n <= 10; n++) {
            _meter(bytes32(n));
            assertTrue(services.isPaid(serviceId, address(vault), bytes32(n)));
        }
        assertEq(vault.spentToday(card), 500_000);
        assertEq(token.balanceOf(servicePayee), 500_000);
        _meterRefusal(
            agent, card, serviceId, bytes32(uint256(11)), 50_000, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector
        );
    }

    function test_S03_RevocationPreservesHistory() public {
        bytes32 f1 = _bill(320 * U);
        bytes32 f2 = _bill(100 * U);
        _pay(f1);
        vm.prank(owner);
        vault.revokeCard(card);
        _refuse(f2, R.Code.CARD_REVOKED, R.CARD_REVOKED.selector);
        assertTrue(invoices.isPaid(f1));
        assertEq(vault.spentToday(card), 320 * U);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vm.prank(owner);
        vault.resumeCard(card);
    }

    function test_S04_TamperedInvoiceCannotRegisterOrPay() public {
        InvoiceRegistry.Invoice memory i = _invoice(320 * U);
        bytes memory signature = _signature(i);
        bytes32 original = _register(i);
        i.amount = 600 * U;
        bytes32 altered = invoices.computeInvoiceId(i);
        assertTrue(original != altered);
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, signature);
        _refuse(altered, R.Code.INVOICE_UNKNOWN, R.INVOICE_UNKNOWN.selector);
        _pay(original);
        assertEq(token.balanceOf(payee), 320 * U);
        assertEq(token.balanceOf(outsider), 0);
    }

    function test_S05_PayeeDelayCancellationThenOldInvoiceRefused() public {
        bytes32 during = _bill(320 * U);
        bytes32 old = _bill(100 * U);
        vm.prank(signer);
        suppliers.proposePayee(supplierId, outsider);
        vm.warp(block.timestamp + 1 minutes);
        _pay(during);
        assertEq(token.balanceOf(payee), 320 * U);
        // Operator has no global supplier authority: it can immediately remove trust from its own vault.
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(owner);
        suppliers.cancelPendingPayee(supplierId);
        vm.prank(owner);
        vault.disallowSupplier(card, supplierId);
        assertFalse(vault.isAllowedSupplier(card, supplierId));
        vm.prank(signer);
        suppliers.cancelPendingPayee(supplierId);
        assertEq(suppliers.currentPayee(supplierId), payee);
        vm.prank(owner);
        vault.allowSupplier(card, supplierId);
        vm.prank(signer);
        suppliers.proposePayee(supplierId, outsider);
        vm.warp(block.timestamp + DELAY);
        suppliers.finalizePayee(supplierId);
        _refuse(old, R.Code.PAYEE_MISMATCH, R.PAYEE_MISMATCH.selector);
        InvoiceRegistry.Invoice memory stale = _invoice(100 * U);
        bytes memory sig = _signature(stale);
        vm.expectRevert(R.PAYEE_MISMATCH.selector);
        invoices.registerInvoice(stale, sig);
        stale.payee = outsider;
        bytes32 fresh = _register(stale);
        _pay(fresh);
        assertEq(token.balanceOf(outsider), 100 * U);
    }

    function test_S06_ExceptionRevokedThenConsumed() public {
        bytes32 f2 = _bill(600 * U);
        _exception(card, f2);
        vm.prank(owner);
        vault.revokeException(card, f2);
        assertEq(vault.exceptionOf(card, f2), 0);
        _refuse(f2, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        _exception(card, f2);
        _pay(f2);
        assertEq(vault.exceptionOf(card, f2), 0);
        _refuse(f2, R.Code.INVOICE_PAID, R.INVOICE_PAID.selector);
        assertEq(token.balanceOf(payee), 600 * U);
    }
}
