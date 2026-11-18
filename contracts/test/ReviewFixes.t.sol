// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base} from "./Base.t.sol";
import {Vm} from "./TestSupport.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {ReasonCodes as R} from "../src/ReasonCodes.sol";

/// @notice Regression tests for the independent security review (findings F-01, F-02, F-03, F-05, F-06).
contract ReviewFixesTest is Base {
    bytes32 internal constant CONSUMED = keccak256("ExceptionConsumed(uint256,bytes32)");

    function _consumedEmitted(Vm.Log[] memory logs) internal pure returns (bool) {
        for (uint256 k; k < logs.length; ++k) if (logs[k].topics[0] == CONSUMED) return true;
        return false;
    }

    // F-01: an expired (non-zero) exception is cleared on payment but NOT reported as consumed.
    function test_F01_ExpiredExceptionClearedWithoutConsumedEvent() public {
        bytes32 id = _bill(100 * U);
        vm.prank(owner);
        vault.approveException(card, id, uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 hours);
        vm.recordLogs();
        _pay(id);
        assertFalse(_consumedEmitted(vm.getRecordedLogs()));
        assertEq(vault.exceptionOf(card, id), 0);
    }

    // F-01: a still-valid exception on an under-cap invoice is consumed and reported.
    function test_F01_ValidExceptionUnderCapReportedConsumed() public {
        bytes32 id = _bill(100 * U);
        _exception(card, id);
        vm.recordLogs();
        _pay(id);
        assertTrue(_consumedEmitted(vm.getRecordedLogs()));
        assertEq(vault.exceptionOf(card, id), 0);
    }

    // F-02: an exception cannot be approved for an invoice addressed to another vault.
    function test_F02_ExceptionRejectedForForeignInvoice() public {
        AgentVault other = _newVault();
        InvoiceRegistry.Invoice memory i = _invoice(600 * U);
        i.payerVault = address(other);
        bytes32 id = _register(i);
        vm.expectRevert(R.WRONG_VAULT.selector);
        vm.prank(owner);
        vault.approveException(card, id, uint64(block.timestamp + 1 days));
    }

    // F-03 (documented behavior): requestIds are scoped per vault, so a second card of the
    // same vault cannot pay a request already paid; the record keeps the first card.
    function test_F03_SameRequestTwoCardsSameVault() public {
        address agent2 = address(0x2002);
        uint256 card2 = _issue(vault, agent2, 500 * U, 1000 * U);
        vm.prank(owner);
        vault.allowService(card2, serviceId);
        vm.warp(block.timestamp + DELAY + 1);
        bytes32 req = keccak256("req-1");
        _meter(req);
        _meterRefusal(agent2, card2, serviceId, req, 50_000, R.Code.REQUEST_ALREADY_PAID, R.REQUEST_ALREADY_PAID.selector);
        assertEq(services.paymentOf(serviceId, address(vault), req).cardId, card);
    }

    // F-05: a cancelled invoice frees its reference so the supplier can re-issue it.
    function test_F05_CancelFreesReference() public {
        InvoiceRegistry.Invoice memory i = _invoice(100 * U);
        bytes32 id = _register(i);
        vm.prank(signer);
        invoices.cancelInvoice(id);
        assertFalse(invoices.usedReferences(supplierId, i.referenceHash));
        i.dueAt = uint64(block.timestamp + 20 days); // new invoice, same commercial reference
        bytes32 id2 = _register(i);
        assertTrue(id2 != id);
        _pay(id2);
        assertTrue(invoices.isPaid(id2));
        _refuse(id, R.Code.INVOICE_CANCELLED, R.INVOICE_CANCELLED.selector);
    }

    // F-05: a paid invoice keeps its reference locked (no double billing).
    function test_F05_PaidReferenceStaysLocked() public {
        InvoiceRegistry.Invoice memory i = _invoice(100 * U);
        _pay(_register(i));
        i.dueAt = uint64(block.timestamp + 20 days);
        bytes memory sig = _signature(i);
        vm.expectRevert(R.REFERENCE_DUPLICATE.selector);
        invoices.registerInvoice(i, sig);
    }

    // F-06 (documented): issueCard refuses the current owner as agent.
    function test_F06_OwnerCannotBeIssuedAsAgent() public {
        vm.expectRevert(R.INVALID_ARGUMENT.selector);
        vm.prank(owner);
        vault.issueCard(owner, "x", 1, 1, uint64(block.timestamp + 1 days));
    }
}
