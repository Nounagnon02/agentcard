// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReasonCodes as R} from "./ReasonCodes.sol";

/// @notice Metered services and per-vault payment records. Only enrolled vaults can record.
contract ServiceRegistry is Ownable2Step {
    struct Service { address provider; address payee; uint256 pricePerRequest; uint256 pendingPrice; uint64 pendingPriceAt; bool active; }
    struct Payment { uint256 cardId; uint256 amount; uint256 blockNumber; }
    uint64 public immutable priceChangeDelay;
    uint256 public serviceCount;
    mapping(uint256=>Service) private services;
    mapping(uint256=>mapping(address=>mapping(bytes32=>Payment))) private payments;
    mapping(address=>bool) public authorizedVaults;
    event ServiceRegistered(uint256 indexed serviceId,address indexed provider,address indexed payee,uint256 price);
    event PriceProposed(uint256 indexed serviceId,uint256 price,uint64 effectiveAt);
    event PriceChanged(uint256 indexed serviceId,uint256 price);
    event ServiceStatusChanged(uint256 indexed serviceId,bool active);
    event VaultAuthorizationChanged(address indexed vault,bool authorized);
    event PaymentRecorded(uint256 indexed serviceId,address indexed payerVault,bytes32 indexed requestId,uint256 cardId,uint256 amount);

    constructor(address owner_,uint64 delay_) Ownable(owner_) {
        if(delay_==0) revert R.INVALID_ARGUMENT(); priceChangeDelay=delay_;
    }
    /// @notice Create a service whose payee is immutable.
    function registerService(address payee,uint256 price) external returns(uint256 id) {
        if(payee==address(0)||price==0) revert R.INVALID_ARGUMENT();
        id=++serviceCount; services[id]=Service(msg.sender,payee,price,0,0,true);
        emit ServiceRegistered(id,msg.sender,payee,price);
    }
    /// @notice Read stored service data; use currentPrice for its effective rate.
    function getService(uint256 id) external view returns(Service memory) { return services[id]; }
    /// @notice Read the rate effective at the current block.
    function currentPrice(uint256 id) public view returns(uint256) {
        Service storage s=services[id];
        return s.pendingPriceAt!=0&&block.timestamp>=s.pendingPriceAt?s.pendingPrice:s.pricePerRequest;
    }
    /// @notice Whether the service is registered and accepting payments.
    function isActive(uint256 id) external view returns(bool) { return services[id].active; }
    /// @notice Decreases are immediate; every increase waits a fresh full delay.
    function setPrice(uint256 id,uint256 price) external {
        Service storage s=services[id]; if(msg.sender!=s.provider) revert R.UNAUTHORIZED();
        if(price==0) revert R.INVALID_ARGUMENT();
        uint256 current=currentPrice(id); s.pricePerRequest=current; delete s.pendingPrice; delete s.pendingPriceAt;
        if(price<=current) { s.pricePerRequest=price; emit PriceChanged(id,price); }
        else { s.pendingPrice=price; s.pendingPriceAt=uint64(block.timestamp)+priceChangeDelay; emit PriceProposed(id,price,s.pendingPriceAt); }
    }
    /// @notice Stop future payments immediately.
    function suspendService(uint256 id) external { _status(id,false); }
    /// @notice Resume future payments without changing vault permissions.
    function resumeService(uint256 id) external { _status(id,true); }
    /// @notice Enroll an audited vault deployment. This is a documented v1 trust boundary.
    function addVault(address vault) external onlyOwner {
        if(vault.code.length==0) revert R.INVALID_ARGUMENT(); authorizedVaults[vault]=true; emit VaultAuthorizationChanged(vault,true);
    }
    /// @notice Prevent a vault recording any new metered payments.
    function removeVault(address vault) external onlyOwner { authorizedVaults[vault]=false; emit VaultAuthorizationChanged(vault,false); }
    /// @notice Record only for the enrolled calling vault; full payment transaction is atomic.
    function recordPayment(uint256 id,address payerVault,uint256 cardId,bytes32 requestId,uint256 amount) external {
        if(msg.sender!=payerVault || !authorizedVaults[msg.sender]) revert R.VAULT_NOT_AUTHORIZED();
        if(!services[id].active) revert R.SERVICE_INACTIVE();
        if(requestId==bytes32(0)) revert R.INVALID_REQUEST();
        if(payments[id][payerVault][requestId].amount!=0) revert R.REQUEST_ALREADY_PAID();
        if(amount!=currentPrice(id)) revert R.PRICE_CHANGED();
        payments[id][payerVault][requestId]=Payment(cardId,amount,block.number);
        emit PaymentRecorded(id,payerVault,requestId,cardId,amount);
    }
    /// @notice Return payment metadata, or all zeros if unpaid.
    function paymentOf(uint256 id,address vault,bytes32 requestId) external view returns(Payment memory) { return payments[id][vault][requestId]; }
    /// @notice Whether the tuple has already been paid.
    function isPaid(uint256 id,address vault,bytes32 requestId) external view returns(bool) { return payments[id][vault][requestId].amount!=0; }
    /// @notice Preserve the registry's administrative recovery path.
    function renounceOwnership() public override onlyOwner { revert R.RENOUNCE_DISABLED(); }
    function _status(uint256 id,bool active) private {
        if(msg.sender!=services[id].provider) revert R.UNAUTHORIZED(); services[id].active=active; emit ServiceStatusChanged(id,active);
    }
}
