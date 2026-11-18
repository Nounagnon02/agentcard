// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {TestSupport, Vm} from "./TestSupport.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {SupplierRegistry} from "../src/SupplierRegistry.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {ServiceRegistry} from "../src/ServiceRegistry.sol";
import {ReasonCodes as R} from "../src/ReasonCodes.sol";

abstract contract Base is TestSupport {
    uint256 internal constant U = 1e6;
    uint64 internal constant DELAY = 600;
    // Deterministic fixture keys only, never used by deployment scripts.
    uint256 internal constant SIGNER_KEY = 0xA11CE;
    uint256 internal constant NEXT_KEY = 0xB0B;
    address internal owner = address(0x1001);
    address internal agent = address(0x1002);
    address internal outsider = address(0x1003);
    address internal payee = address(0x1004);
    address internal provider = address(0x1005);
    address internal servicePayee = address(0x1006);
    address internal signer;
    MockUSD8 internal token;
    SupplierRegistry internal suppliers;
    InvoiceRegistry internal invoices;
    ServiceRegistry internal services;
    AgentVault internal vault;
    uint256 internal supplierId;
    uint256 internal serviceId;
    uint256 internal card;
    uint256 internal nonce;

    function setUp() public virtual {
        vm.warp(100 days + 12 hours);
        vm.roll(100);
        signer = vm.addr(SIGNER_KEY);
        _deploy(new MockUSD8());
    }

    function _deploy(MockUSD8 t) internal {
        token = t;
        suppliers = new SupplierRegistry(DELAY);
        invoices = new InvoiceRegistry(address(t), address(suppliers));
        services = new ServiceRegistry(owner, DELAY);
        vault = _newVault();
        vm.prank(signer);
        supplierId = suppliers.registerSupplier(signer, payee, "Supplier");
        vm.prank(provider);
        serviceId = services.registerService(servicePayee, 50_000);
        card = _issue(vault, agent, 500 * U, 1000 * U);
        _allow(vault, card);
        vm.warp(block.timestamp + DELAY + 1);
        token.mint(address(vault), 2000 * U);
    }

    function _newVault() internal returns (AgentVault v) {
        v = new AgentVault(owner, address(token), address(suppliers), address(invoices), address(services), DELAY);
        vm.prank(owner);
        services.addVault(address(v));
    }

    function _issue(AgentVault v, address who, uint256 txCap, uint256 daily) internal returns (uint256 id) {
        vm.prank(owner);
        id = v.issueCard(who, "Agent", txCap, daily, uint64(block.timestamp + 180 days));
    }

    function _allow(AgentVault v, uint256 c) internal {
        vm.startPrank(owner);
        v.allowSupplier(c, supplierId);
        v.allowService(c, serviceId);
        vm.stopPrank();
    }

    function _invoice(uint256 amount) internal returns (InvoiceRegistry.Invoice memory i) {
        i = InvoiceRegistry.Invoice(
            supplierId,
            payee,
            address(token),
            amount,
            address(vault),
            keccak256(abi.encode(++nonce)),
            uint64(block.timestamp),
            uint64(block.timestamp + 30 days),
            keccak256("document")
        );
    }

    // Independent EIP-712 encoding: intentionally does not call computeInvoiceId.
    function _digest(InvoiceRegistry.Invoice memory i, uint256 chain, address registry)
        internal
        pure
        returns (bytes32)
    {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("AgentCard Invoice"),
                keccak256("1"),
                chain,
                registry
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Invoice(uint256 supplierId,address payee,address token,uint256 amount,address payerVault,bytes32 referenceHash,uint64 issuedAt,uint64 dueAt,bytes32 documentHash)"
                ),
                i
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domain, structHash));
    }

    function _signDigest(bytes32 digest, uint256 key) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signature(InvoiceRegistry.Invoice memory i) internal view returns (bytes memory) {
        return _signDigest(_digest(i, block.chainid, address(invoices)), SIGNER_KEY);
    }

    function _register(InvoiceRegistry.Invoice memory i) internal returns (bytes32) {
        return invoices.registerInvoice(i, _signature(i));
    }

    function _bill(uint256 amount) internal returns (bytes32) {
        return _register(_invoice(amount));
    }

    function _pay(bytes32 id) internal {
        vm.prank(agent);
        vault.payInvoice(card, id);
    }

    function _meter(bytes32 req) internal {
        vm.prank(agent);
        vault.payMetered(card, serviceId, req, 50_000);
    }

    function _exception(uint256 c, bytes32 id) internal {
        vm.prank(owner);
        vault.approveException(c, id, uint64(block.timestamp + 1 days));
    }

    // Each refusal asserts BOTH the simulation's first code and the exact revert selector.
    function _invoiceRefusal(address who, uint256 c, bytes32 id, R.Code code, bytes4 selector) internal {
        uint256 before = vault.spentToday(c);
        assertEq(uint256(vault.simulatePayInvoice(who, c, id)), uint256(code));
        vm.expectRevert(selector);
        vm.prank(who);
        vault.payInvoice(c, id);
        assertEq(vault.spentToday(c), before);
    }

    function _refuse(bytes32 id, R.Code code, bytes4 selector) internal {
        _invoiceRefusal(agent, card, id, code, selector);
    }

    function _meterRefusal(address who, uint256 c, uint256 sid, bytes32 req, uint256 max, R.Code code, bytes4 selector)
        internal
    {
        uint256 before = vault.spentToday(c);
        assertEq(uint256(vault.simulatePayMetered(who, c, sid, req, max)), uint256(code));
        vm.expectRevert(selector);
        vm.prank(who);
        vault.payMetered(c, sid, req, max);
        assertEq(vault.spentToday(c), before);
    }
}
