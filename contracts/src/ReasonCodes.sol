// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Shared errors and first-failure codes used by execution and simulation.
library ReasonCodes {
    enum Code { OK, NOT_CARD_AGENT, CARD_REVOKED, CARD_SUSPENDED, CARD_EXPIRED,
        BENEFICIARY_NOT_ALLOWED, OVER_TX_CAP, OVER_DAILY_CAP, INVOICE_UNKNOWN,
        INVOICE_PAID, INVOICE_CANCELLED, INVOICE_EXPIRED, WRONG_VAULT,
        TOKEN_NOT_ALLOWED, SUPPLIER_INACTIVE, SIGNER_ROTATED, PAYEE_MISMATCH,
        SERVICE_INACTIVE, REQUEST_ALREADY_PAID, PRICE_CHANGED, INSUFFICIENT_BALANCE,
        VAULT_NOT_AUTHORIZED, INVALID_REQUEST }
    error NOT_CARD_AGENT(); error CARD_REVOKED(); error CARD_SUSPENDED(); error CARD_EXPIRED();
    error BENEFICIARY_NOT_ALLOWED(); error OVER_TX_CAP(); error OVER_DAILY_CAP(); error INVOICE_UNKNOWN();
    error INVOICE_PAID(); error INVOICE_CANCELLED(); error INVOICE_EXPIRED(); error WRONG_VAULT();
    error TOKEN_NOT_ALLOWED(); error SUPPLIER_INACTIVE(); error SIGNER_ROTATED(); error PAYEE_MISMATCH();
    error SERVICE_INACTIVE(); error REQUEST_ALREADY_PAID(); error PRICE_CHANGED(); error INSUFFICIENT_BALANCE();
    error VAULT_NOT_AUTHORIZED(); error INVALID_REQUEST(); error INVALID_ARGUMENT(); error CARD_UNKNOWN();
    error REFERENCE_DUPLICATE(); error INVALID_SIGNATURE(); error UNAUTHORIZED(); error NO_PENDING_CHANGE();
    error CHANGE_NOT_READY(); error EXACT_TRANSFER_REQUIRED(); error RENOUNCE_DISABLED();

    function name(Code code) internal pure returns (string memory) {
        string[23] memory names = ["OK", "NOT_CARD_AGENT", "CARD_REVOKED", "CARD_SUSPENDED", "CARD_EXPIRED",
            "BENEFICIARY_NOT_ALLOWED", "OVER_TX_CAP", "OVER_DAILY_CAP", "INVOICE_UNKNOWN", "INVOICE_PAID",
            "INVOICE_CANCELLED", "INVOICE_EXPIRED", "WRONG_VAULT", "TOKEN_NOT_ALLOWED", "SUPPLIER_INACTIVE",
            "SIGNER_ROTATED", "PAYEE_MISMATCH", "SERVICE_INACTIVE", "REQUEST_ALREADY_PAID", "PRICE_CHANGED",
            "INSUFFICIENT_BALANCE", "VAULT_NOT_AUTHORIZED", "INVALID_REQUEST"];
        return names[uint256(code)];
    }

    function enforce(Code code) internal pure {
        if (code == Code.OK) return;
        bytes4 selector = bytes4(keccak256(bytes(string.concat(name(code), "()"))));
        assembly ("memory-safe") { mstore(0, selector) revert(0, 4) }
    }
}
