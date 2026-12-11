// Scope record, updated 2026-12-11: practice mode SHIPPED as a separate
// unranked season (mode 2, 30s rounds, pool-drawn tape) fronted by
// BandarPracticeRegistry, which the frontend resolves live as practice
// seasons rotate. It is a deployment mode of BandarGame, not a
// practice-specific entry point in the ABI. The one remaining mandate
// gap is counterfactual front-run replay: the mirror replays the
// player's own rounds for verification only; simulating what a
// front-runner would have done is designed, not built. That single
// skip below is the suite's only pending test.

import { expect } from "chai";
import hre, { ethers } from "hardhat";
import { deployGame } from "./helpers/bandarFixture";

describe("Bandar scope: practice shipped, one documented gap", () => {
  it("practice mode is available as a separate unranked season via the registry", async () => {
    const { game, owner, players } = await deployGame(2, {
      seasonId: 9002,
      normalDuration: 30n,
      longDuration: 30n,
    });
    const config = await game.configuration();
    expect(config.mode).to.equal(2n);
    expect(config.seasonId).to.equal(9002n);
    expect(config.normalDuration).to.equal(30n);
    expect(config.longDuration).to.equal(30n);

    const registry = await (
      await ethers.getContractFactory("BandarPracticeRegistry")
    ).deploy();
    await registry.waitForDeployment();
    await (await registry.setPractice(await game.getAddress(), 9002)).wait();
    expect(await registry.currentPractice()).to.equal(await game.getAddress());
    expect(await registry.currentSeasonId()).to.equal(9002n);
    // Only the steward/owner may rotate the pointer.
    await expect(
      registry.connect(players[0]).setPractice(await game.getAddress(), 9003),
    ).to.be.revertedWith("owner");
    expect(owner.address).to.not.equal(players[0].address);
  });

  // GAP (the suite's only pending test): mirror replay verifies the
  // player's rounds but does not simulate counterfactual front-running.
  // Designed, not built; recorded here rather than left silent.
  it.skip("mirror offers counterfactual front-run replay (designed, not built)", () => {});

  it("practice is a deployment mode, not a separate ABI entry point; no counterfactual entry point", async () => {
    const artifact = await hre.artifacts.readArtifact("BandarGame");
    const functionNames = artifact.abi
      .filter((item) => item.type === "function")
      .map((item) => item.name);

    expect(
      functionNames.some((name) => /practice|counterfactual/i.test(name)),
    ).to.equal(false);
    expect(functionNames).to.include("submitAction");
    expect(functionNames).to.include("completeRound");
    expect(functionNames).to.include("publishMirror");
    expect(functionNames).to.include("submitStanding");
  });
});