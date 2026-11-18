// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {Deploy} from "../script/Deploy.s.sol";
import {SupplierRegistry} from "../src/SupplierRegistry.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {ServiceRegistry} from "../src/ServiceRegistry.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";

interface SmokeVm {
    function setEnv(string calldata, string calldata) external;
    function toString(address) external pure returns (string memory);
    function envUint(string calldata) external returns (uint256);
    function addr(uint256) external pure returns (address);
}

/// @dev Local deployment smoke test, invoked by test/run-deploy-smoke.py; never broadcast.
contract DeploySmoke {
    SmokeVm internal constant vm = SmokeVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external {
        MockUSD8 token = new MockUSD8();
        vm.setEnv("TUSD8_ADDRESS", vm.toString(address(token)));
        (SupplierRegistry suppliers, InvoiceRegistry invoices, ServiceRegistry services, AgentVault vault) =
            (new Deploy()).run();
        address owner = vm.addr(vm.envUint("OPERATOR_PRIVATE_KEY"));
        require(vault.owner() == owner && services.owner() == owner, "ownership");
        require(address(vault.token()) == address(token) && invoices.token() == address(token), "token");
        require(
            address(vault.suppliers()) == address(suppliers) && address(invoices.suppliers()) == address(suppliers),
            "supplier wiring"
        );
        require(
            address(vault.invoices()) == address(invoices) && address(vault.services()) == address(services),
            "registry wiring"
        );
        require(services.authorizedVaults(address(vault)), "vault enrollment");
        require(vault.allowlistDelay() == vm.envUint("ALLOWLIST_DELAY"), "allowlist delay");
        require(suppliers.changeDelay() == vm.envUint("PAYEE_CHANGE_DELAY"), "payee delay");
        require(services.priceChangeDelay() == vm.envUint("PRICE_CHANGE_DELAY"), "price delay");
    }
}
