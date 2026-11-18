// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {SupplierRegistry} from "../src/SupplierRegistry.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {ServiceRegistry} from "../src/ServiceRegistry.sol";
import {AgentVault} from "../src/AgentVault.sol";

interface DeployVm {
    function envUint(string calldata) external returns (uint256);
    function envAddress(string calldata) external returns (address);
    function addr(uint256) external pure returns (address);
    function startBroadcast(uint256) external;
    function stopBroadcast() external;
    function serializeAddress(string calldata, string calldata, address) external returns (string memory);
    function serializeUint(string calldata, string calldata, uint256) external returns (string memory);
    function toString(uint256) external pure returns (string memory);
    function createDir(string calldata, bool) external;
    function writeJson(string calldata, string calldata) external;
}

/// @notice Uses the real tUSD8 address from the environment. No fixture keys or mock tokens.
/// @dev See script/README.md for the required deployments/ write permission and dry run.
contract Deploy {
    DeployVm internal constant vm = DeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    error InvalidDelay(string name);

    function _delay(string memory name) private returns (uint64) {
        uint256 value = vm.envUint(name);
        if (value == 0 || value > type(uint64).max) revert InvalidDelay(name);
        return uint64(value);
    }

    function run()
        external
        returns (SupplierRegistry suppliers, InvoiceRegistry invoices, ServiceRegistry services, AgentVault vault)
    {
        address token = vm.envAddress("TUSD8_ADDRESS");
        uint64 allowDelay = _delay("ALLOWLIST_DELAY");
        uint64 payeeDelay = _delay("PAYEE_CHANGE_DELAY");
        uint64 priceDelay = _delay("PRICE_CHANGE_DELAY");
        uint256 key = vm.envUint("OPERATOR_PRIVATE_KEY");
        address owner = vm.addr(key);
        vm.startBroadcast(key);
        suppliers = new SupplierRegistry(payeeDelay);
        invoices = new InvoiceRegistry(token, address(suppliers));
        services = new ServiceRegistry(owner, priceDelay);
        vault = new AgentVault(owner, token, address(suppliers), address(invoices), address(services), allowDelay);
        services.addVault(address(vault));
        vm.stopBroadcast();
        string memory object = "agentcard-deployment";
        vm.serializeUint(object, "chainId", block.chainid);
        vm.serializeAddress(object, "owner", owner);
        vm.serializeAddress(object, "tUSD8", token);
        vm.serializeAddress(object, "SupplierRegistry", address(suppliers));
        vm.serializeAddress(object, "InvoiceRegistry", address(invoices));
        vm.serializeAddress(object, "ServiceRegistry", address(services));
        string memory json = vm.serializeAddress(object, "AgentVault", address(vault));
        vm.createDir("deployments", true);
        vm.writeJson(json, string.concat("deployments/", vm.toString(block.chainid), ".json"));
    }
}
