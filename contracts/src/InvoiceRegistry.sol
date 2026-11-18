// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SupplierRegistry} from "./SupplierRegistry.sol";
import {ReasonCodes as R} from "./ReasonCodes.sol";

/// @notice Authenticated, single-payment invoices bound to chain, registry and payer vault.
contract InvoiceRegistry is EIP712 {
    struct Invoice {
        uint256 supplierId; address payee; address token; uint256 amount; address payerVault;
        bytes32 referenceHash; uint64 issuedAt; uint64 dueAt; bytes32 documentHash;
    }
    enum Status { Unknown, Registered, Paid, Cancelled }
    struct Record { Invoice invoice; Status status; address signerAtRegistration; uint64 paidAt; address paidByVault; uint256 paidByCard; }
    address public immutable token;
    SupplierRegistry public immutable suppliers;
    bytes32 public constant INVOICE_TYPEHASH = keccak256("Invoice(uint256 supplierId,address payee,address token,uint256 amount,address payerVault,bytes32 referenceHash,uint64 issuedAt,uint64 dueAt,bytes32 documentHash)");
    mapping(bytes32 => Record) private records;
    mapping(uint256 => mapping(bytes32 => bool)) public usedReferences;
    event InvoiceRegistered(bytes32 indexed invoiceId,uint256 indexed supplierId,address indexed payerVault,uint256 amount);
    event InvoiceCancelled(bytes32 indexed invoiceId);
    event InvoiceMarkedPaid(bytes32 indexed invoiceId,address indexed vault,uint256 indexed cardId);

    constructor(address token_, address suppliers_) EIP712("AgentCard Invoice","1") {
        if(token_.code.length==0 || suppliers_.code.length==0) revert R.INVALID_ARGUMENT();
        token=token_; suppliers=SupplierRegistry(suppliers_);
    }
    /// @notice Canonical EIP-712 digest; documentHash hashes the source bytes, not this envelope.
    function computeInvoiceId(Invoice memory invoice) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(INVOICE_TYPEHASH,invoice.supplierId,invoice.payee,
            invoice.token,invoice.amount,invoice.payerVault,invoice.referenceHash,invoice.issuedAt,invoice.dueAt,invoice.documentHash)));
    }
    /// @notice Register a signed invoice; relayers need no spending privilege.
    function registerInvoice(Invoice calldata invoice,bytes calldata signature) external returns(bytes32 id) {
        if(!suppliers.isActive(invoice.supplierId)) revert R.SUPPLIER_INACTIVE();
        if(invoice.token!=token) revert R.TOKEN_NOT_ALLOWED();
        if(invoice.amount==0 || invoice.payerVault.code.length==0 || invoice.payee==address(0) || invoice.referenceHash==bytes32(0)
            || invoice.issuedAt>block.timestamp || invoice.dueAt<=block.timestamp || invoice.dueAt>block.timestamp+365 days)
            revert R.INVALID_ARGUMENT();
        if(invoice.payee!=suppliers.currentPayee(invoice.supplierId)) revert R.PAYEE_MISMATCH();
        id=computeInvoiceId(invoice);
        (address recovered,ECDSA.RecoverError error,)=ECDSA.tryRecover(id,signature);
        address signer=suppliers.signerOf(invoice.supplierId);
        if(error!=ECDSA.RecoverError.NoError || recovered!=signer) revert R.INVALID_SIGNATURE();
        if(usedReferences[invoice.supplierId][invoice.referenceHash]) revert R.REFERENCE_DUPLICATE();
        usedReferences[invoice.supplierId][invoice.referenceHash]=true;
        records[id]=Record(invoice,Status.Registered,signer,0,address(0),0);
        emit InvoiceRegistered(id,invoice.supplierId,invoice.payerVault,invoice.amount);
    }
    /// @notice Cancel a registered invoice using the current supplier key; frees its reference for re-issue.
    function cancelInvoice(bytes32 id) external {
        Record storage r=records[id]; _registered(r.status);
        if(msg.sender!=suppliers.signerOf(r.invoice.supplierId)) revert R.UNAUTHORIZED();
        r.status=Status.Cancelled; delete usedReferences[r.invoice.supplierId][r.invoice.referenceHash]; emit InvoiceCancelled(id);
    }
    /// @notice Vault-only settlement marker; the vault's transaction atomically transfers funds.
    function markPaid(bytes32 id,uint256 cardId) external {
        Record storage r=records[id]; _registered(r.status);
        if(msg.sender!=r.invoice.payerVault) revert R.WRONG_VAULT();
        if(block.timestamp>=r.invoice.dueAt) revert R.INVOICE_EXPIRED();
        r.status=Status.Paid; r.paidAt=uint64(block.timestamp); r.paidByVault=msg.sender; r.paidByCard=cardId;
        emit InvoiceMarkedPaid(id,msg.sender,cardId);
    }
    /// @notice Full authenticated invoice and settlement metadata.
    function getInvoice(bytes32 id) external view returns(Record memory) { return records[id]; }
    /// @notice Whether the bound payer marked this invoice paid.
    function isPaid(bytes32 id) external view returns(bool) { return records[id].status==Status.Paid; }
    function _registered(Status status) private pure {
        if(status==Status.Unknown) revert R.INVOICE_UNKNOWN();
        if(status==Status.Paid) revert R.INVOICE_PAID();
        if(status==Status.Cancelled) revert R.INVOICE_CANCELLED();
    }
}
