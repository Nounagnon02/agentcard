// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {TestSupport} from "../TestSupport.sol";
import {SupplierRegistry} from "../../src/SupplierRegistry.sol";
import {InvoiceRegistry} from "../../src/InvoiceRegistry.sol";
import {ServiceRegistry} from "../../src/ServiceRegistry.sol";
import {AgentVault} from "../../src/AgentVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Explicit opt-in; see test/fork/README.md. Uses real token storage and transfers, no deal/etch/mockCall.
contract Tusd8ForkTest is TestSupport {
    IERC20 internal token;
    SupplierRegistry internal suppliers;
    InvoiceRegistry internal invoices;
    ServiceRegistry internal services;
    AgentVault internal vault;
    TokenHookProbe internal payee;
    uint256 internal sid;
    uint256 internal card;
    address internal agent = address(0xA6E17);
    uint256 internal constant KEY = 0xA11CE;

    function test_TC71_RealTusd8TransferAndPayment() public {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 pinned = vm.envOr("FORK_BLOCK", uint256(0));
        if (pinned == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, pinned);
        assertEq(block.chainid, 44005);
        address tokenAddress = vm.envAddress("TUSD8_ADDRESS");
        require(tokenAddress == 0x456569838f1d43009A91ebA4263147Afd7233483, "not documented tUSD8");
        address holder = vm.envAddress("TUSD8_HOLDER");
        token = IERC20(tokenAddress);
        assertTrue(tokenAddress.code.length > 0);
        // EIP-1967 implementation and beacon slots; also reject EIP-1167's 45-byte runtime.
        assertEq(vm.load(tokenAddress, bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)), bytes32(0));
        assertEq(vm.load(tokenAddress, bytes32(uint256(keccak256("eip1967.proxy.beacon")) - 1)), bytes32(0));
        assertTrue(tokenAddress.code.length != 45);
        (bool ok, bytes memory data) = tokenAddress.staticcall(abi.encodeWithSignature("decimals()"));
        assertTrue(ok);
        assertEq(abi.decode(data, (uint8)), 6);
        suppliers = new SupplierRegistry(600);
        invoices = new InvoiceRegistry(tokenAddress, address(suppliers));
        services = new ServiceRegistry(address(this), 600);
        vault = new AgentVault({
            owner_: address(this),
            token_: tokenAddress,
            suppliers_: address(suppliers),
            invoices_: address(invoices),
            services_: address(services),
            allowlistDelay_: 600
        });
        services.addVault(address(vault));
        address signer = vm.addr(KEY);
        payee = new TokenHookProbe();
        vm.prank(signer);
        sid = suppliers.registerSupplier(signer, address(payee), "fork");
        card = vault.issueCard(agent, "fork", 1e6, 1e6, uint64(block.timestamp + 2 days));
        vault.allowSupplier(card, sid);
        vm.warp(block.timestamp + 600);
        require(token.balanceOf(holder) >= 1e6, "TUSD8_HOLDER needs >= 1 tUSD8");
        uint256 before = token.balanceOf(holder);
        vm.prank(holder);
        assertTrue(token.transfer(address(vault), 1e6));
        assertEq(before - token.balanceOf(holder), 1e6);
        assertEq(token.balanceOf(address(vault)), 1e6);
        _payInvoice(tokenAddress);
    }

    function _payInvoice(address tokenAddress) internal {
        InvoiceRegistry.Invoice memory i = InvoiceRegistry.Invoice(
            sid,
            address(payee),
            tokenAddress,
            1e6,
            address(vault),
            keccak256("fork-reference"),
            uint64(block.timestamp),
            uint64(block.timestamp + 1 days),
            keccak256("fork-document")
        );
        bytes32 id = invoices.computeInvoiceId(i);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, id);
        invoices.registerInvoice(i, abi.encodePacked(r, s, v));
        uint256 received = token.balanceOf(address(payee));
        vm.prank(agent);
        vault.payInvoice(card, id);
        assertEq(token.balanceOf(address(payee)) - received, 1e6);
        assertEq(token.balanceOf(address(vault)), 0);
        assertTrue(invoices.isPaid(id));
        assertEq(vault.spentToday(card), 1e6);
        assertEq(payee.callbacks(), 0);
    }
}

/// @dev Detects direct receiver callbacks on the exercised transfer. This is not a proof about all token code paths.
contract TokenHookProbe {
    uint256 public callbacks;

    fallback() external {
        callbacks++;
    }
}
