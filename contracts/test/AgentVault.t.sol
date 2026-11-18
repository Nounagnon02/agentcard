// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, AgentVault, InvoiceRegistry, R} from "./Base.t.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

contract AgentVaultTest is Base {
    function test_TC01_AgentCannotWithdraw() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agent));
        vm.prank(agent);
        vault.withdraw(agent, 1);
    }

    function test_TC02_AllPolicyMutationsAreOwnerOnly() public {
        bytes[] memory calls = new bytes[](12);
        calls[0] = abi.encodeCall(vault.issueCard, (agent, bytes32(0), 1, 1, uint64(block.timestamp + 1)));
        calls[1] = abi.encodeCall(vault.setCaps, (card, 1, 1));
        calls[2] = abi.encodeCall(vault.allowSupplier, (card, supplierId));
        calls[3] = abi.encodeCall(vault.revokeCard, (card));
        calls[4] = abi.encodeCall(vault.approveException, (card, bytes32(0), uint64(block.timestamp + 1)));
        calls[5] = abi.encodeCall(vault.allowService, (card, serviceId));
        calls[6] = abi.encodeCall(vault.disallowSupplier, (card, supplierId));
        calls[7] = abi.encodeCall(vault.disallowService, (card, serviceId));
        calls[8] = abi.encodeCall(vault.suspendCard, (card));
        calls[9] = abi.encodeCall(vault.resumeCard, (card));
        calls[10] = abi.encodeCall(vault.revokeException, (card, bytes32(0)));
        calls[11] = abi.encodeCall(vault.renounceOwnership, ());
        for (uint256 n; n < calls.length; n++) {
            vm.prank(agent);
            (bool ok, bytes memory data) = address(vault).call(calls[n]);
            assertFalse(ok);
            assertEq(data, abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agent));
        }
    }

    function test_TC03_NoGenericCallOrApprovalSelectors() public {
        string memory artifact = vm.readFile("out/AgentVault.sol/AgentVault.json");
        string[8] memory signatures = [
            "execute(address,bytes)",
            "execute(address,uint256,bytes)",
            "call(address,bytes)",
            "call(address,uint256,bytes)",
            "approve(address,uint256)",
            "delegatecall(address,bytes)",
            "delegateCall(address,bytes)",
            "transfer(address,uint256)"
        ];
        // Inspect every ABI entry as well as probing representative forbidden selectors.
        for (uint256 n;; n++) {
            string memory path = string.concat(".abi[", _decimal(n), "].type");
            if (!vm.keyExistsJson(artifact, path)) break;
            string memory kind = vm.parseJsonString(artifact, path);
            assertTrue(keccak256(bytes(kind)) != keccak256("fallback"));
            assertTrue(keccak256(bytes(kind)) != keccak256("receive"));
            if (keccak256(bytes(kind)) != keccak256("function")) continue;
            string memory name = vm.parseJsonString(artifact, string.concat(".abi[", _decimal(n), "].name"));
            string[6] memory forbiddenNames = ["execute", "call", "approve", "delegatecall", "delegateCall", "transfer"];
            for (uint256 f; f < forbiddenNames.length; f++) {
                assertTrue(keccak256(bytes(name)) != keccak256(bytes(forbiddenNames[f])));
            }
        }
        for (uint256 s; s < signatures.length; s++) {
            bytes4 forbidden = bytes4(keccak256(bytes(signatures[s])));
            vm.prank(agent);
            (bool ok, bytes memory result) = address(vault).call(abi.encodePacked(forbidden, new bytes(160)));
            assertFalse(ok); // no fallback or exposed selector
            assertEq(result, bytes(""));
        }
    }

    function _decimal(uint256 n) internal pure returns (string memory) {
        if (n == 0) return "0";
        uint256 value = n;
        uint256 digits;
        while (value != 0) {
            digits++;
            value /= 10;
        }
        bytes memory result = new bytes(digits);
        while (n != 0) {
            result[--digits] = bytes1(uint8(48 + n % 10));
            n /= 10;
        }
        return string(result);
    }

    function test_TC04_WrongAgent() public {
        _invoiceRefusal(outsider, card, _bill(U), R.Code.NOT_CARD_AGENT, R.NOT_CARD_AGENT.selector);
    }

    function test_TC05_ExpiredCard() public {
        bytes32 id = _bill(U);
        vm.warp(vault.getCard(card).expiresAt);
        _refuse(id, R.Code.CARD_EXPIRED, R.CARD_EXPIRED.selector);
    }

    function test_TC06_SuspendAndResume() public {
        bytes32 id = _bill(U);
        vm.prank(owner);
        vault.suspendCard(card);
        _refuse(id, R.Code.CARD_SUSPENDED, R.CARD_SUSPENDED.selector);
        vm.prank(owner);
        vault.resumeCard(card);
        _pay(id);
        assertTrue(invoices.isPaid(id));
    }

    function test_TC07_RevocationIsTerminal() public {
        bytes32 id = _bill(U);
        vm.prank(owner);
        vault.revokeCard(card);
        _refuse(id, R.Code.CARD_REVOKED, R.CARD_REVOKED.selector);
        vm.startPrank(owner);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.resumeCard(card);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.setCaps(card, U, U);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.suspendCard(card);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.revokeCard(card);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.allowSupplier(card, supplierId);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.allowService(card, serviceId);
        vm.expectRevert(R.CARD_REVOKED.selector);
        vault.approveException(card, id, uint64(block.timestamp + 1));
        vault.disallowSupplier(card, supplierId);
        vault.disallowService(card, serviceId);
        vault.revokeException(card, id);
        vm.stopPrank();
        assertEq(uint256(vault.getCard(card).status), uint256(AgentVault.CardStatus.Revoked));
    }

    function test_TC08_AllowlistDelayAndIdempotence() public {
        uint256 c = _issue(vault, agent, 500 * U, 1000 * U);
        _allow(vault, c);
        uint64 at = vault.supplierAllowedSince(c, supplierId);
        bytes32 id = _bill(U);
        vm.warp(at - 1);
        _invoiceRefusal(agent, c, id, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector);
        vm.prank(owner);
        vault.allowSupplier(c, supplierId);
        assertEq(vault.supplierAllowedSince(c, supplierId), at);
        vm.warp(at);
        vm.prank(agent);
        vault.payInvoice(c, id);
        assertTrue(invoices.isPaid(id));
    }

    function test_TC09_DisallowImmediatelyAndReallowRestartsDelay() public {
        bytes32 id = _bill(U);
        vm.prank(owner);
        vault.disallowSupplier(card, supplierId);
        assertFalse(vault.isAllowedSupplier(card, supplierId));
        _refuse(id, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector);
        vm.prank(owner);
        vault.allowSupplier(card, supplierId);
        _refuse(id, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector);
        vm.warp(block.timestamp + DELAY);
        _pay(id);
    }

    function test_TC10_ExceptionConsumed() public {
        bytes32 id = _bill(600 * U);
        _refuse(id, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        _exception(card, id);
        _pay(id);
        assertEq(vault.exceptionOf(card, id), 0);
        assertEq(vault.spentToday(card), 600 * U);
    }

    function test_TC11_ExceptionCannotBeReused() public {
        bytes32 first = _bill(600 * U);
        bytes32 second = _bill(600 * U);
        _exception(card, first);
        _refuse(second, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        _pay(first);
        _refuse(first, R.Code.INVOICE_PAID, R.INVOICE_PAID.selector);
        _refuse(second, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
    }

    function test_TC12_ExceptionDoesNotLiftDailyCap() public {
        _pay(_bill(450 * U));
        _pay(_bill(450 * U));
        bytes32 id = _bill(600 * U);
        _exception(card, id);
        uint64 until = vault.exceptionOf(card, id);
        _refuse(id, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector);
        assertEq(vault.exceptionOf(card, id), until);
        assertFalse(invoices.isPaid(id));
    }

    function test_TC13_MidnightResetsDailySpend() public {
        _midnight(200);
    }

    function _midnight(uint256 day) internal {
        vm.warp(day * 1 days - 1);
        vm.prank(owner);
        vault.setCaps(card, 1000 * U, 1000 * U);
        _pay(_bill(1000 * U));
        bytes32 id = _bill(1);
        _refuse(id, R.Code.OVER_DAILY_CAP, R.OVER_DAILY_CAP.selector);
        uint256 previous = vault.currentDay();
        vm.warp(day * 1 days);
        assertEq(vault.currentDay(), previous + 1);
        assertEq(vault.spentToday(card), 0);
        _pay(id);
        assertEq(vault.spentToday(card), 1);
        assertEq(vault.spentOn(card, previous), 1000 * U);
    }

    function test_TC14_CardsHaveIndependentBudgets() public {
        uint256 c = _issue(vault, agent, 500 * U, 1000 * U);
        _allow(vault, c);
        vm.warp(block.timestamp + DELAY);
        _pay(_bill(500 * U));
        bytes32 id = _bill(320 * U);
        vm.prank(agent);
        vault.payInvoice(c, id);
        assertEq(vault.spentToday(card), 500 * U);
        assertEq(vault.spentToday(c), 320 * U);
    }

    function test_TC15_WrongVault() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        i.payerVault = address(_newVault());
        _refuse(_register(i), R.Code.WRONG_VAULT, R.WRONG_VAULT.selector);
    }

    function test_TC16_InvoiceExpired() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        bytes32 id = _register(i);
        vm.warp(i.dueAt);
        _refuse(id, R.Code.INVOICE_EXPIRED, R.INVOICE_EXPIRED.selector);
    }

    function test_TC17_AlreadyPaid() public {
        bytes32 id = _bill(U);
        _pay(id);
        _refuse(id, R.Code.INVOICE_PAID, R.INVOICE_PAID.selector);
        assertEq(token.balanceOf(payee), U);
    }

    function test_TC18_SupplierSuspendedThenResumed() public {
        bytes32 id = _bill(U);
        vm.prank(signer);
        suppliers.suspendSupplier(supplierId);
        _refuse(id, R.Code.SUPPLIER_INACTIVE, R.SUPPLIER_INACTIVE.selector);
        vm.prank(signer);
        suppliers.resumeSupplier(supplierId);
        _pay(id);
    }

    function test_TC20_InsufficientBalanceRollsBack() public {
        vm.prank(owner);
        vault.withdraw(owner, 2000 * U);
        bytes32 id = _bill(U);
        _refuse(id, R.Code.INSUFFICIENT_BALANCE, R.INSUFFICIENT_BALANCE.selector);
        assertFalse(invoices.isPaid(id));
        assertEq(token.balanceOf(payee), 0);
    }

    function test_TC21_FirstFailurePriorityInvoice() public {
        bytes32 id = _bill(600 * U);
        vm.prank(owner);
        vault.disallowSupplier(card, supplierId);
        vm.prank(signer);
        suppliers.suspendSupplier(supplierId);
        vm.prank(owner);
        vault.suspendCard(card);
        _invoiceRefusal(outsider, card, id, R.Code.NOT_CARD_AGENT, R.NOT_CARD_AGENT.selector);
        _refuse(id, R.Code.CARD_SUSPENDED, R.CARD_SUSPENDED.selector);
        vm.prank(owner);
        vault.resumeCard(card);
        _refuse(id, R.Code.SUPPLIER_INACTIVE, R.SUPPLIER_INACTIVE.selector);
        vm.prank(signer);
        suppliers.resumeSupplier(supplierId);
        _refuse(id, R.Code.BENEFICIARY_NOT_ALLOWED, R.BENEFICIARY_NOT_ALLOWED.selector);
        vm.prank(owner);
        vault.allowSupplier(card, supplierId);
        vm.warp(block.timestamp + DELAY);
        _refuse(id, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        _exception(card, id);
        assertEq(uint256(vault.simulatePayInvoice(agent, card, id)), uint256(R.Code.OK));
        _pay(id);
    }

    function test_TC21_UnknownCancelledAndDefensiveTokenCode() public {
        _invoiceRefusal(agent, 999, bytes32(0), R.Code.NOT_CARD_AGENT, R.NOT_CARD_AGENT.selector);
        _refuse(bytes32(0), R.Code.INVOICE_UNKNOWN, R.INVOICE_UNKNOWN.selector);
        bytes32 id = _bill(U);
        vm.prank(signer);
        invoices.cancelInvoice(id);
        _refuse(id, R.Code.INVOICE_CANCELLED, R.INVOICE_CANCELLED.selector);
        // Unreachable through the real immutable registry; validate this defensive branch explicitly.
        InvoiceRegistry.Record memory r = invoices.getInvoice(id);
        r.status = InvoiceRegistry.Status.Registered;
        r.invoice.token = outsider;
        vm.mockCall(address(invoices), abi.encodeCall(invoices.getInvoice, (id)), abi.encode(r));
        _refuse(id, R.Code.TOKEN_NOT_ALLOWED, R.TOKEN_NOT_ALLOWED.selector);
        vm.clearMockedCalls();
    }

    function test_TC22_RequestReplay() public {
        _meter(bytes32(uint256(1)));
        _meterRefusal(
            agent,
            card,
            serviceId,
            bytes32(uint256(1)),
            50_000,
            R.Code.REQUEST_ALREADY_PAID,
            R.REQUEST_ALREADY_PAID.selector
        );
    }

    function test_TC23_SameRequestDifferentServices() public {
        vm.prank(provider);
        uint256 second = services.registerService(servicePayee, 50_000);
        vm.prank(owner);
        vault.allowService(card, second);
        vm.warp(block.timestamp + DELAY);
        bytes32 req = bytes32(uint256(1));
        _meter(req);
        vm.prank(agent);
        vault.payMetered(card, second, req, 50_000);
        assertTrue(services.isPaid(serviceId, address(vault), req));
        assertTrue(services.isPaid(second, address(vault), req));
        assertEq(vault.spentToday(card), 100_000);
    }

    function test_TC24_ServiceSuspendedThenResumed() public {
        vm.prank(provider);
        services.suspendService(serviceId);
        _meterRefusal(
            agent, card, serviceId, bytes32(uint256(1)), 50_000, R.Code.SERVICE_INACTIVE, R.SERVICE_INACTIVE.selector
        );
        vm.prank(provider);
        services.resumeService(serviceId);
        _meter(bytes32(uint256(1)));
    }

    function test_TC60_AgentCannotTransferVaultTokens() public {
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, agent, 0, 1));
        vm.prank(agent);
        token.transfer(outsider, 1);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, agent, 0, 1));
        vm.prank(agent);
        token.transferFrom(address(vault), agent, 1);
        assertEq(vault.balance(), 2000 * U);
        assertEq(token.allowance(address(vault), agent), 0);
    }

    function test_TC61_OwnershipProtectionAndTwoStepTransfer() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agent));
        vm.prank(agent);
        vault.transferOwnership(agent);
        vm.expectRevert(R.RENOUNCE_DISABLED.selector);
        vm.prank(owner);
        vault.renounceOwnership();
        vm.prank(owner);
        vault.transferOwnership(outsider);
        assertEq(vault.owner(), owner);
        vm.prank(outsider);
        vault.acceptOwnership();
        assertEq(vault.owner(), outsider);
    }

    function test_TC65_ExceptionIsCardSpecific() public {
        uint256 c = _issue(vault, agent, 500 * U, 1000 * U);
        bytes32 id = _bill(600 * U);
        _exception(c, id);
        _refuse(id, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
        assertTrue(vault.exceptionOf(c, id) > 0);
    }

    function test_TC66_ExceptionConsumedBelowCapAndExpiryExclusive() public {
        bytes32 id = _bill(U);
        _exception(card, id);
        _pay(id);
        assertEq(vault.exceptionOf(card, id), 0);
        bytes32 over = _bill(600 * U);
        _exception(card, over);
        vm.warp(vault.exceptionOf(card, over));
        _refuse(over, R.Code.OVER_TX_CAP, R.OVER_TX_CAP.selector);
    }

    function test_TC67_InvoiceDeadlineExclusive() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        i.dueAt = uint64(block.timestamp + 100);
        bytes32 a = _register(i);
        i.referenceHash = keccak256("second");
        bytes32 b = _register(i);
        vm.warp(i.dueAt - 1);
        _pay(a);
        vm.warp(i.dueAt);
        _refuse(b, R.Code.INVOICE_EXPIRED, R.INVOICE_EXPIRED.selector);
    }

    function test_TC67_CardDeadlineExclusive() public {
        uint64 at = uint64(block.timestamp + DELAY + 10);
        vm.prank(owner);
        uint256 c = vault.issueCard(agent, "short", U, 10 * U, at);
        _allow(vault, c);
        bytes32 a = _bill(U);
        bytes32 b = _bill(U);
        vm.warp(at - 1);
        vm.prank(agent);
        vault.payInvoice(c, a);
        vm.warp(at);
        _invoiceRefusal(agent, c, b, R.Code.CARD_EXPIRED, R.CARD_EXPIRED.selector);
    }

    function testFuzz_TC68_UTCMidnight(uint32 daySeed) public {
        _midnight(bound(daySeed, 102, 270));
    }

    function test_TC72_PriceChangeDelayAndMaxAmount() public {
        bytes32 req = bytes32(uint256(1));
        _meterRefusal(agent, card, serviceId, req, 49_999, R.Code.PRICE_CHANGED, R.PRICE_CHANGED.selector);
        vm.prank(provider);
        services.setPrice(serviceId, 70_000);
        uint64 at = services.getService(serviceId).pendingPriceAt;
        vm.warp(at - 1);
        _meter(req);
        assertEq(token.balanceOf(servicePayee), 50_000);
        vm.warp(at);
        _meterRefusal(
            agent, card, serviceId, bytes32(uint256(2)), 50_000, R.Code.PRICE_CHANGED, R.PRICE_CHANGED.selector
        );
        vm.prank(agent);
        vault.payMetered(card, serviceId, bytes32(uint256(2)), 70_000);
        assertEq(token.balanceOf(servicePayee), 120_000);
    }

    function test_TC74_SameRequestTwoVaults() public {
        AgentVault other = _newVault();
        uint256 c = _issue(other, agent, U, U);
        _allow(other, c);
        token.mint(address(other), U);
        vm.warp(block.timestamp + DELAY);
        bytes32 req = keccak256("shared");
        _meter(req);
        vm.prank(agent);
        other.payMetered(c, serviceId, req, 50_000);
        assertTrue(services.isPaid(serviceId, address(vault), req));
        assertTrue(services.isPaid(serviceId, address(other), req));
        assertEq(token.balanceOf(servicePayee), 100_000);
    }
}
