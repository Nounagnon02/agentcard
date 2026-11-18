// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, R} from "./Base.t.sol";
import {MockUSD8, MockFeeToken, MockFalseToken, MockReentrantToken, MockSenderFeeToken} from "./mocks/MockUSD8.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract TokenSafetyTest is Base {
    function _unchanged(bytes32 id, uint256 amount) internal view {
        assertFalse(invoices.isPaid(id));
        assertEq(vault.spentToday(card), 0);
        assertEq(token.balanceOf(address(vault)), 2000 * U);
        assertEq(token.balanceOf(payee), 0);
        assertEq(vault.exceptionOf(card, id), amount);
    }

    function test_TC19_ReentrantInvoiceTransferRollsBack() public {
        MockReentrantToken t = new MockReentrantToken();
        _deploy(t);
        bytes32 id = _bill(600 * U);
        _exception(card, id);
        uint64 until = vault.exceptionOf(card, id);
        t.arm(address(vault), abi.encodeCall(vault.payInvoice, (card, id)));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        _pay(id);
        _unchanged(id, until);
    }

    function test_TC19_ReentrantMeteredTransferRollsBack() public {
        MockReentrantToken t = new MockReentrantToken();
        _deploy(t);
        bytes32 req = keccak256("req");
        t.arm(address(vault), abi.encodeCall(vault.payMetered, (card, serviceId, req, 50_000)));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        _meter(req);
        assertFalse(services.isPaid(serviceId, address(vault), req));
        assertEq(vault.spentToday(card), 0);
        assertEq(token.balanceOf(servicePayee), 0);
        assertEq(vault.balance(), 2000 * U);
    }

    function test_TC69_ReentrantDepositRollsBack() public {
        MockReentrantToken t = new MockReentrantToken();
        _deploy(t);
        t.mint(owner, U);
        vm.prank(owner);
        t.approve(address(vault), U);
        t.arm(address(vault), abi.encodeCall(vault.deposit, (1)));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vm.prank(owner);
        vault.deposit(U);
        assertEq(t.balanceOf(owner), U);
        assertEq(vault.balance(), 2000 * U);
        assertEq(t.allowance(owner, address(vault)), U);
    }

    function test_TC69_ReentrantWithdrawRollsBack() public {
        MockReentrantToken t = new MockReentrantToken();
        _deploy(t);
        // Outer call is owner-only; callback enters deposit so the guard, not ownership, is exercised.
        t.arm(address(vault), abi.encodeCall(vault.deposit, (1)));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vm.prank(owner);
        vault.withdraw(owner, U);
        assertEq(t.balanceOf(owner), 0);
        assertEq(vault.balance(), 2000 * U);
    }

    function test_TC70_FeeTokenInvoiceMustRevert() public {
        _rejectPayments(new MockFeeToken(), false);
    }

    function test_TC70_SenderFeeTokenInvoiceMustRevert() public {
        _rejectPayments(new MockSenderFeeToken(), false);
    }

    function test_TC70_FalseTokenInvoiceMustRevert() public {
        _rejectPayments(new MockFalseToken(), true);
    }

    function _rejectPayments(MockUSD8 t, bool returnsFalse) internal {
        _deploy(t);
        bytes32 id = _bill(600 * U);
        _exception(card, id);
        uint64 until = vault.exceptionOf(card, id);
        if (returnsFalse) {
            vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(t)));
        } else {
            vm.expectRevert(R.EXACT_TRANSFER_REQUIRED.selector);
        }
        _pay(id);
        _unchanged(id, until);
        bytes32 req = keccak256("req");
        if (returnsFalse) {
            vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(t)));
        } else {
            vm.expectRevert(R.EXACT_TRANSFER_REQUIRED.selector);
        }
        _meter(req);
        assertFalse(services.isPaid(serviceId, address(vault), req));
        assertEq(vault.spentToday(card), 0);
        assertEq(t.balanceOf(servicePayee), 0);
        assertEq(vault.balance(), 2000 * U);
    }

    function test_TC70_FeeDepositRollsBack() public {
        _deploy(new MockFeeToken());
        token.mint(owner, U);
        vm.prank(owner);
        token.approve(address(vault), U);
        vm.expectRevert(R.EXACT_TRANSFER_REQUIRED.selector);
        vm.prank(owner);
        vault.deposit(U);
        assertEq(token.balanceOf(owner), U);
        assertEq(vault.balance(), 2000 * U);
    }

    function test_TC70_FalseDepositRollsBack() public {
        _deploy(new MockFalseToken());
        token.mint(owner, U);
        vm.prank(owner);
        token.approve(address(vault), U);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(token)));
        vm.prank(owner);
        vault.deposit(U);
        assertEq(token.balanceOf(owner), U);
        assertEq(vault.balance(), 2000 * U);
    }
}
