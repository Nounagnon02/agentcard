// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {ReasonCodes as R} from "./ReasonCodes.sol";

/// @notice Self-declared suppliers; each vault separately grants spending trust.
contract SupplierRegistry {
    struct Supplier {
        address signer; address payee; address pendingPayee; uint64 pendingPayeeAt;
        address pendingSigner; uint64 pendingSignerAt; bytes32 label; bool active;
    }
    uint64 public immutable changeDelay;
    uint256 public supplierCount;
    mapping(uint256 => Supplier) private suppliers;
    event SupplierRegistered(uint256 indexed supplierId, address indexed signer, address indexed payee, bytes32 label);
    event PayeeProposed(uint256 indexed supplierId, address payee, uint64 effectiveAt);
    event SignerProposed(uint256 indexed supplierId, address signer, uint64 effectiveAt);
    event PayeeChanged(uint256 indexed supplierId, address payee);
    event SignerChanged(uint256 indexed supplierId, address signer);
    event PendingPayeeCancelled(uint256 indexed supplierId);
    event PendingSignerCancelled(uint256 indexed supplierId);
    event SupplierStatusChanged(uint256 indexed supplierId, bool active);

    constructor(uint64 changeDelay_) { if (changeDelay_ == 0) revert R.INVALID_ARGUMENT(); changeDelay = changeDelay_; }

    /// @notice Register a supplier. Only the named signer may create its record.
    function registerSupplier(address signer, address payee, bytes32 label) external returns (uint256 id) {
        if (signer != msg.sender || payee == address(0)) revert R.INVALID_ARGUMENT();
        id = ++supplierCount;
        suppliers[id] = Supplier(signer, payee, address(0), 0, address(0), 0, label, true);
        emit SupplierRegistered(id, signer, payee, label);
    }
    /// @notice Read stored fields; effective getters include matured proposals.
    function getSupplier(uint256 id) external view returns (Supplier memory) { return suppliers[id]; }
    /// @notice Effective payment address, including a matured proposal.
    function currentPayee(uint256 id) public view returns (address) {
        Supplier storage s = suppliers[id];
        return s.pendingPayeeAt != 0 && block.timestamp >= s.pendingPayeeAt ? s.pendingPayee : s.payee;
    }
    /// @notice Effective signing/admin key, including a matured rotation.
    function signerOf(uint256 id) public view returns (address) {
        Supplier storage s = suppliers[id];
        return s.pendingSignerAt != 0 && block.timestamp >= s.pendingSignerAt ? s.pendingSigner : s.signer;
    }
    /// @notice Whether a supplier exists and is active.
    function isActive(uint256 id) external view returns (bool) { return suppliers[id].active; }
    /// @notice Pending change information for operator alerts.
    function pendingChanges(uint256 id) external view returns (address payee, uint64 payeeAt, address signer, uint64 signerAt) {
        Supplier storage s = suppliers[id]; return (s.pendingPayee,s.pendingPayeeAt,s.pendingSigner,s.pendingSignerAt);
    }
    /// @notice Propose replacement of the payee with a fresh full delay.
    function proposePayee(uint256 id, address next) external {
        _authorize(id); _settle(id);
        if (next == address(0)) revert R.INVALID_ARGUMENT();
        Supplier storage s = suppliers[id]; s.pendingPayee = next; s.pendingPayeeAt = uint64(block.timestamp) + changeDelay;
        emit PayeeProposed(id,next,s.pendingPayeeAt);
    }
    /// @notice Cancel an unexpired proposal; an effective change cannot be undone.
    function cancelPendingPayee(uint256 id) external {
        _authorize(id); Supplier storage s = suppliers[id];
        if (s.pendingPayeeAt == 0 || block.timestamp >= s.pendingPayeeAt) revert R.NO_PENDING_CHANGE();
        delete s.pendingPayee; delete s.pendingPayeeAt; emit PendingPayeeCancelled(id);
    }
    /// @notice Propose a delayed signing-key rotation.
    function proposeSigner(uint256 id, address next) external {
        _authorize(id); _settle(id);
        if (next == address(0)) revert R.INVALID_ARGUMENT();
        Supplier storage s = suppliers[id]; s.pendingSigner=next; s.pendingSignerAt=uint64(block.timestamp)+changeDelay;
        emit SignerProposed(id,next,s.pendingSignerAt);
    }
    /// @notice Cancel a signing-key rotation only before it becomes effective.
    function cancelPendingSigner(uint256 id) external {
        _authorize(id); Supplier storage s=suppliers[id];
        if (s.pendingSignerAt==0 || block.timestamp>=s.pendingSignerAt) revert R.NO_PENDING_CHANGE();
        delete s.pendingSigner; delete s.pendingSignerAt; emit PendingSignerCancelled(id);
    }
    /// @notice Materialize an already-effective payee; anyone may finalize.
    function finalizePayee(uint256 id) external {
        Supplier storage s=suppliers[id];
        if(s.pendingPayeeAt==0) revert R.NO_PENDING_CHANGE();
        if(block.timestamp<s.pendingPayeeAt) revert R.CHANGE_NOT_READY();
        _settlePayee(id);
    }
    /// @notice Materialize an already-effective signer; anyone may finalize.
    function finalizeSigner(uint256 id) external {
        Supplier storage s=suppliers[id];
        if(s.pendingSignerAt==0) revert R.NO_PENDING_CHANGE();
        if(block.timestamp<s.pendingSignerAt) revert R.CHANGE_NOT_READY();
        _settleSigner(id);
    }
    /// @notice Suspend new invoice use immediately.
    function suspendSupplier(uint256 id) external { _authorize(id); suppliers[id].active=false; emit SupplierStatusChanged(id,false); }
    /// @notice Resume a supplier; vault allowlists are unchanged.
    function resumeSupplier(uint256 id) external { _authorize(id); suppliers[id].active=true; emit SupplierStatusChanged(id,true); }
    function _authorize(uint256 id) private view { if(msg.sender!=signerOf(id)) revert R.UNAUTHORIZED(); }
    function _settle(uint256 id) private {
        Supplier storage s=suppliers[id];
        if(s.pendingPayeeAt!=0 && block.timestamp>=s.pendingPayeeAt) _settlePayee(id);
        if(s.pendingSignerAt!=0 && block.timestamp>=s.pendingSignerAt) _settleSigner(id);
    }
    function _settlePayee(uint256 id) private {
        Supplier storage s=suppliers[id]; s.payee=s.pendingPayee; delete s.pendingPayee; delete s.pendingPayeeAt;
        emit PayeeChanged(id,s.payee);
    }
    function _settleSigner(uint256 id) private {
        Supplier storage s=suppliers[id]; s.signer=s.pendingSigner; delete s.pendingSigner; delete s.pendingSignerAt;
        emit SignerChanged(id,s.signer);
    }
}
