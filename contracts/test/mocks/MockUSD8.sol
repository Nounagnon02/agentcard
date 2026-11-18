// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev TEST ONLY: anyone may mint. Never deploy as a production token.
contract MockUSD8 is ERC20 {
    constructor() ERC20("Mock USD8", "mUSD8") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) public {
        _mint(to, amount);
    }
}

/// @dev Burns 1% from the recipient's share; sender is debited the advertised amount.
contract MockFeeToken is MockUSD8 {
    function _update(address from, address to, uint256 amount) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = amount / 100;
            super._update(from, address(0), fee);
            super._update(from, to, amount - fee);
        } else {
            super._update(from, to, amount);
        }
    }
}

contract MockFalseToken is MockUSD8 {
    function transfer(address, uint256) public pure override returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}

/// @dev Bubbles the callback revert so the outer transfer and all vault effects roll back.
/// Defense in depth only: the intended tUSD8 token has no ERC-777-style hook.
contract MockReentrantToken is MockUSD8 {
    address public target;
    bytes public callback;

    function arm(address target_, bytes calldata callback_) external {
        target = target_;
        callback = callback_;
    }

    function _update(address from, address to, uint256 amount) internal override {
        super._update(from, to, amount);
        if (from != address(0) && target != address(0)) {
            (bool ok, bytes memory result) = target.call(callback);
            if (!ok) {
                assembly ("memory-safe") { revert(add(result, 32), mload(result)) }
            }
        }
    }
}

/// @dev Sender pays an additional fee, exercising the debit-side exactness check too.
contract MockSenderFeeToken is MockUSD8 {
    function _update(address from, address to, uint256 amount) internal override {
        super._update(from, to, amount);
        if (from != address(0) && to != address(0)) super._update(from, address(0), amount / 100);
    }
}
