// Work B's design (design-d1..d5) implements the ranked 12-round season.
// It includes multi-action rounds and the long rounds 4 and 9.
// It also includes the mirror with replay-verified standings.
// The persistent ladder is part of the same deliberate design.
// Two mandate items are absent from the design and the contract ABI.
// This gap is recorded here rather than left silent.
// The ABI was verified against drafts/bandar-abi-v4.json.
// That ABI contains 41 functions.
// First, practice mode is not included in the main contract.
// The design dropped the separate practice deployment/season.
// Second, the mirror has no counterfactual front-run replay.
// It replays the player's own rounds for verification only.

import { expect } from "chai";
import hre from "hardhat";

describe("Bandar v4 documented mandate gaps", () => {
  // GAP: practice mode was dropped as a separate unranked deployment/season.
  it.skip("practice mode is available as a separate unranked season", () => {});

  // GAP: mirror replay verifies the player's rounds but does not simulate counterfactual front-running.
  it.skip("mirror offers counterfactual front-run replay", () => {});

  it("the deployed ABI exposes no practice or counterfactual entry points", async () => {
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