// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Points the frontend Practice card at the currently joinable on-chain
// practice season. The practice steward deploys a fresh pool-drawn 30s
// season whenever the previous one leaves SETUP/finishes, then rotates
// this pointer — so practice can start any time without a frontend
// redeploy. Owner is the steward/deployer account.
contract BandarPracticeRegistry {
    address public owner;
    address public currentPractice;
    uint32 public currentSeasonId;
    uint64 public updatedAt;

    event PracticeRotated(address indexed game, uint32 indexed seasonId);

    constructor() {
        owner = msg.sender;
    }

    function setPractice(address game, uint32 seasonId) external {
        require(msg.sender == owner, "owner");
        require(game != address(0), "game");
        currentPractice = game;
        currentSeasonId = seasonId;
        updatedAt = uint64(block.timestamp);
        emit PracticeRotated(game, seasonId);
    }
}
