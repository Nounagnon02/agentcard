// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Base, AgentVault, InvoiceRegistry, ServiceRegistry, R} from "./Base.t.sol";

import {InvoiceVector} from "./fixtures/InvoiceVector.sol";

contract FakeVault {
    function owner() external view returns (address) {
        return msg.sender;
    }

    function pay(ServiceRegistry s, uint256 sid, bytes32 req) external {
        s.recordPayment(sid, address(this), 1, req, 50_000);
    }
}

contract RegistriesTest is Base {
    function test_TC40_SharedViemVector() public {
        address registry = 0x1111111111111111111111111111111111111111;
        vm.chainId(44005);
        // Clone only for a pure hashing query; no registry state/signature validation is mocked.
        vm.etch(registry, address(invoices).code);
        InvoiceRegistry.Invoice memory i = InvoiceRegistry.Invoice(
            7,
            0x2222222222222222222222222222222222222222,
            0x456569838f1d43009A91ebA4263147Afd7233483,
            320000000,
            0x3333333333333333333333333333333333333333,
            bytes32(uint256(0x4444444444444444444444444444444444444444444444444444444444444444)),
            1794312000,
            1794398400,
            bytes32(uint256(0x5555555555555555555555555555555555555555555555555555555555555555))
        );
        assertEq(InvoiceRegistry(registry).computeInvoiceId(i), InvoiceVector.DIGEST);
        assertEq(_digest(i, 44005, registry), InvoiceVector.DIGEST);
        assertEq(_signDigest(InvoiceVector.DIGEST, SIGNER_KEY), InvoiceVector.SIGNATURE);
    }

    function test_TC30_PayeeProposalUnauthorized() public {
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(outsider);
        suppliers.proposePayee(supplierId, outsider);
    }

    function test_TC31_PayeeFinalizationBoundary() public {
        vm.prank(signer);
        suppliers.proposePayee(supplierId, outsider);
        uint64 at = suppliers.getSupplier(supplierId).pendingPayeeAt;
        vm.warp(at - 1);
        assertEq(suppliers.currentPayee(supplierId), payee);
        vm.expectRevert(R.CHANGE_NOT_READY.selector);
        suppliers.finalizePayee(supplierId);
        vm.warp(at);
        assertEq(suppliers.currentPayee(supplierId), outsider);
        suppliers.finalizePayee(supplierId);
        assertEq(suppliers.getSupplier(supplierId).payee, outsider);
        assertEq(suppliers.getSupplier(supplierId).pendingPayeeAt, 0);
    }

    function test_TC32_CancelPayeeAndOperatorDisallows() public {
        vm.prank(signer);
        suppliers.proposePayee(supplierId, outsider);
        // Architecture 2.2: only the supplier signer cancels; vault owner can disallow.
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(owner);
        suppliers.cancelPendingPayee(supplierId);
        vm.prank(owner);
        vault.disallowSupplier(card, supplierId);
        assertFalse(vault.isAllowedSupplier(card, supplierId));
        vm.prank(signer);
        suppliers.cancelPendingPayee(supplierId);
        vm.expectRevert(R.NO_PENDING_CHANGE.selector);
        suppliers.finalizePayee(supplierId);
        assertEq(suppliers.currentPayee(supplierId), payee);
    }

    function test_TC33_SignerRotationInvalidatesOldSignatures() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        bytes memory signature = _signature(i);
        vm.prank(signer);
        suppliers.proposeSigner(supplierId, vm.addr(NEXT_KEY));
        uint64 at = suppliers.getSupplier(supplierId).pendingSignerAt;
        vm.warp(at - 1);
        assertEq(suppliers.signerOf(supplierId), signer);
        vm.expectRevert(R.CHANGE_NOT_READY.selector);
        suppliers.finalizeSigner(supplierId);
        vm.warp(at);
        assertEq(suppliers.signerOf(supplierId), vm.addr(NEXT_KEY));
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, signature);
        suppliers.finalizeSigner(supplierId);
        bytes32 id = invoices.registerInvoice(i, _signDigest(_digest(i, block.chainid, address(invoices)), NEXT_KEY));
        assertEq(invoices.getInvoice(id).signerAtRegistration, vm.addr(NEXT_KEY));
    }

    function test_TC34_SuspensionUnauthorized() public {
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(outsider);
        suppliers.suspendSupplier(supplierId);
    }

    function test_TC40_ValidSignatureAndIndependentDigest() public {
        InvoiceRegistry.Invoice memory i = _invoice(320 * U);
        bytes32 expected = _digest(i, block.chainid, address(invoices));
        assertEq(invoices.computeInvoiceId(i), expected);
        assertEq(_register(i), expected);
        InvoiceRegistry.Record memory r = invoices.getInvoice(expected);
        assertEq(uint256(r.status), uint256(InvoiceRegistry.Status.Registered));
        assertEq(r.signerAtRegistration, signer);
        assertEq(abi.encode(r.invoice), abi.encode(i));
    }

    function test_TC41_WrongSignerAndMalformedSignature() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        bytes memory sig = _signDigest(_digest(i, block.chainid, address(invoices)), NEXT_KEY);
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, sig);
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, hex"1234");
    }

    function test_TC42_WrongChainOrRegistryDomain() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        bytes memory sig = _signDigest(_digest(i, block.chainid + 1, address(invoices)), SIGNER_KEY);
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, sig);
        sig = _signDigest(_digest(i, block.chainid, outsider), SIGNER_KEY);
        vm.expectRevert(R.INVALID_SIGNATURE.selector);
        invoices.registerInvoice(i, sig);
    }

    function test_TC43_DuplicateRegistration() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        _register(i);
        bytes memory sig = _signature(i);
        vm.expectRevert(R.REFERENCE_DUPLICATE.selector);
        invoices.registerInvoice(i, sig);
    }

    function test_TC44_MarkPaidOnlyBoundVault() public {
        bytes32 id = _bill(U);
        vm.expectRevert(R.WRONG_VAULT.selector);
        vm.prank(outsider);
        invoices.markPaid(id, card);
        assertFalse(invoices.isPaid(id));
    }

    function test_TC45_InvalidInvoiceArguments() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        i.token = outsider;
        _badInvoice(i, R.TOKEN_NOT_ALLOWED.selector);
        i.token = address(token);
        i.amount = 0;
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.amount = U;
        i.dueAt = uint64(block.timestamp);
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.dueAt = uint64(block.timestamp - 1);
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.dueAt = uint64(block.timestamp + 365 days + 1);
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.dueAt = uint64(block.timestamp + 1 days);
        i.issuedAt = uint64(block.timestamp + 1);
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.issuedAt = uint64(block.timestamp);
        i.referenceHash = 0;
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.referenceHash = keccak256("ref");
        i.payerVault = outsider;
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.payerVault = address(vault);
        i.payee = address(0);
        _badInvoice(i, R.INVALID_ARGUMENT.selector);
        i.payee = outsider;
        _badInvoice(i, R.PAYEE_MISMATCH.selector);
        i.payee = payee;
        i.supplierId = 999;
        _badInvoice(i, R.SUPPLIER_INACTIVE.selector);
    }

    function _badInvoice(InvoiceRegistry.Invoice memory i, bytes4 selector) internal {
        bytes memory sig = _signature(i);
        vm.expectRevert(selector);
        invoices.registerInvoice(i, sig);
    }

    function test_TC50_UnenrolledCannotRecord() public {
        vm.expectRevert(R.VAULT_NOT_AUTHORIZED.selector);
        vm.prank(outsider);
        services.recordPayment(serviceId, outsider, card, keccak256("req"), 50_000);
    }

    function test_TC51_PriceChangeUnauthorized() public {
        vm.expectRevert(R.UNAUTHORIZED.selector);
        vm.prank(outsider);
        services.setPrice(serviceId, 1);
    }

    function test_TC52_PaymentMetadata() public {
        bytes32 req = keccak256("req");
        _meter(req);
        ServiceRegistry.Payment memory p = services.paymentOf(serviceId, address(vault), req);
        assertEq(p.cardId, card);
        assertEq(p.amount, 50_000);
        assertEq(p.blockNumber, block.number);
        assertEq(services.paymentOf(serviceId, outsider, req).amount, 0);
        assertEq(services.paymentOf(serviceId, address(vault), bytes32(0)).amount, 0);
    }

    function testFuzz_TC62_AllNineSignedFieldsAreBound(uint256 seed) public {
        InvoiceRegistry.Invoice memory original = _invoice(bound(seed, 1, 1e24));
        bytes memory sig = _signature(original);
        bytes32 digest = _digest(original, block.chainid, address(invoices));
        uint256 delta = bound(seed, 1, 10_000);
        for (uint256 field; field < 9; field++) {
            // ABI roundtrip makes a deep copy; assignment alone aliases memory structs.
            InvoiceRegistry.Invoice memory changed = abi.decode(abi.encode(original), (InvoiceRegistry.Invoice));
            bytes4 expected = R.INVALID_SIGNATURE.selector;
            if (field == 0) {
                vm.prank(signer);
                changed.supplierId = suppliers.registerSupplier(signer, payee, "Other");
            }
            if (field == 1) {
                changed.payee = address(uint160(0x2000 + delta));
                vm.prank(signer);
                suppliers.proposePayee(supplierId, changed.payee);
                vm.warp(block.timestamp + DELAY);
            }
            if (field == 2) {
                changed.token = address(uint160(0x3000 + delta));
                expected = R.TOKEN_NOT_ALLOWED.selector;
            }
            if (field == 3) changed.amount += delta;
            if (field == 4) changed.payerVault = address(invoices); // code-bearing alternative, so validation reaches signature
            if (field == 5) changed.referenceHash = bytes32(uint256(original.referenceHash) ^ delta);
            if (field == 6) changed.issuedAt -= uint64(delta);
            if (field == 7) changed.dueAt += uint64(delta);
            if (field == 8) changed.documentHash = bytes32(uint256(original.documentHash) ^ delta);
            assertTrue(_digest(changed, block.chainid, address(invoices)) != digest);
            vm.expectRevert(expected);
            invoices.registerInvoice(changed, sig);
            if (field == 1) {
                vm.prank(signer);
                suppliers.proposePayee(supplierId, payee);
                vm.warp(block.timestamp + DELAY);
            }
        }
    }

    function test_TC63_ReferenceCannotBeReissuedWithNewDueDate() public {
        InvoiceRegistry.Invoice memory i = _invoice(U);
        _register(i);
        i.dueAt += 1;
        _badInvoice(i, R.REFERENCE_DUPLICATE.selector);
    }

    function test_TC64_RotationInvalidatesUnpaidButPreservesPaidInvoice() public {
        bytes32 paid = _bill(U);
        bytes32 unpaid = _bill(U);
        _pay(paid);
        vm.prank(signer);
        suppliers.proposeSigner(supplierId, vm.addr(NEXT_KEY));
        vm.warp(block.timestamp + DELAY);
        _refuse(unpaid, R.Code.SIGNER_ROTATED, R.SIGNER_ROTATED.selector);
        _refuse(paid, R.Code.INVOICE_PAID, R.INVOICE_PAID.selector);
        assertTrue(invoices.isPaid(paid));
    }

    function test_TC73_FakeVaultInterfaceIsInsufficient() public {
        FakeVault fake = new FakeVault();
        bytes32 req = keccak256("req");
        vm.expectRevert(R.VAULT_NOT_AUTHORIZED.selector);
        fake.pay(services, serviceId, req);
        assertFalse(services.isPaid(serviceId, address(fake), req));
    }
}
