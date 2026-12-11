import { expect } from "chai";
import { ethers } from "hardhat";
import {
  deployGame,
  buildSetup,
  submitAndSealSetup,
  driveOpening,
  submitActionFor,
  increaseTo,
  deadlineOf,
  completeRoundFor,
  lockAndRevealClose,
  publishMirrorFor,
  openAllTape,
  replayPlayer,
  publishBucketFor,
  requestAndSubmitStanding,
} from "./helpers/bandarFixture";

describe("Mirror lifecycle guards", function () {
  async function prepared() {
    const { game, owner, players } = await deployGame();
    const setup = await buildSetup({ game, owner });
    const [alice, bob] = players;

    await submitAndSealSetup(game, setup, players);
    await driveOpening(game);

    for (let r = 0; r < 8; r++) {
      await submitActionFor(game, alice, 1500n, 1n);
      await increaseTo((await deadlineOf(game)) + 1n);

      for (const player of players) {
        await completeRoundFor(game, player);
      }

      await lockAndRevealClose(game, r);
    }

    return { game, owner, players, setup, alice, bob };
  }

  it("rejects opening the tape before publishing Mirror", async function () {
    const { game } = await prepared();

    await expect(openAllTape(game)).to.be.reverted;
  });

  it("publishes Alice's crowd bucket for every round after opening the tape", async function () {
    const { game, setup, alice } = await prepared();

    await publishMirrorFor(game, setup);
    await openAllTape(game);

    for (let r = 0; r < 8; r++) {
      const receipt = await publishBucketFor(game, alice.address, r + 1);

      expect(receipt).to.exist;
      expect(receipt.status).to.equal(1);
    }
  });

  it("rejects standing submission before any replay", async function () {
    const { game, setup, alice } = await prepared();

    await publishMirrorFor(game, setup);
    await openAllTape(game);

    await expect(requestAndSubmitStanding(game, alice.address)).to.be.reverted;
  });

  it("accepts Alice's standing once after replay and rejects a duplicate", async function () {
    const { game, setup, alice } = await prepared();

    await publishMirrorFor(game, setup);
    await openAllTape(game);
    await replayPlayer(game, alice.address);

    await requestAndSubmitStanding(game, alice.address);

    await expect(requestAndSubmitStanding(game, alice.address)).to.be.reverted;
  });

  it("rejects publishing Mirror with a manifest hash that differs from the sealed manifest digest", async function () {
    const { game, setup } = await prepared();
    const {
      source,
      dates,
      multiplier,
      closes,
      draws,
      jitterMagnitudes,
      jitterNegative,
      longRounds,
      longRoundCount,
      normalDuration,
      longDuration,
      normalActionLimit,
      longActionLimit,
      rulesVersion,
    } = setup.plaintext;

    const manifest = {
      source,
      dates,
      multiplier,
      closes,
      draws,
      jitterMagnitudes,
      jitterNegative,
      longRounds,
      longRoundCount,
      normalDuration,
      longDuration,
      normalActionLimit,
      longActionLimit,
      rulesVersion,
    };

    await expect(
      game.publishMirror(ethers.ZeroHash, setup.setup.sealedURI, manifest)
    ).to.be.reverted;
  });
});