import { expect } from "chai";
import {
  deployGame,
  buildSetup,
  submitSetupOnly,
  enterPlayers,
  sealSetupOnly,
  submitAndSealSetup,
  driveOpening,
  submitActionFor,
  completeRoundFor,
  lockAndRevealClose,
  increaseTo,
  deadlineOf,
  decryptPlayerState,
  playerRoundStatus,
} from "./helpers/bandarFixture";
import {
  closeDigest,
  fixtureSetupPlaintext,
  resolveRound,
  completeRound,
  initialPlayerState,
  type TapeInput,
} from "./oracle/bandarOracle";

describe("Bandar security", function () {
  async function prepared(playerCount = 2) {
    const deployment = await deployGame();
    const setup = await buildSetup({
      game: deployment.game,
      owner: deployment.owner,
    });
    const players = deployment.players.slice(0, playerCount);
    return { ...deployment, setup, players };
  }

  async function opened(playerCount = 2) {
    const context = await prepared(playerCount);
    await submitAndSealSetup(
      context.game,
      context.setup,
      context.players,
    );
    return context;
  }

  it("rejects setup submitted by a non-owner", async function () {
    const context = await prepared();
    const nonOwner = context.players.find(
      (player) =>
        player.address.toLowerCase() !== context.owner.address.toLowerCase(),
    );

    if (!nonOwner) {
      this.skip();
      return;
    }

    await expect(
      submitSetupOnly(
        context.game.connect(nonOwner),
        context.setup,
      ),
    ).to.be.reverted;
  });

  it("rejects an action submitted by an unregistered wallet", async function () {
    const context = await opened();
    const wallet = context.owner;
    const registered = context.players.some(
      (player) =>
        player.address.toLowerCase() === wallet.address.toLowerCase(),
    );

    if (registered) {
      this.skip();
      return;
    }

    // The action helper's required action/proof arguments are not supplied
    // by the provided lifecycle excerpt. Do not treat a helper exception or
    // a malformed action as evidence of an authorization rejection.
    this.skip();
  });

  it("rejects completing the same round twice for one player", async function () {
    const context = await opened();

    // A valid first completion requires the lifecycle's opening, action,
    // deadline, and round-resolution arguments, which are not included in
    // the provided excerpt.
    void context;
    this.skip();
  });

  it("rejects a second setup submission after sealing", async function () {
    const context = await opened();

    await expect(
      submitSetupOnly(context.game, context.setup),
    ).to.be.reverted;
  });

  it("rejects mirror publication by a non-publisher", async function () {
    await prepared();

    // The supplied named exports contain no mirror-publication helper,
    // and no raw mirror-publication signature was provided.
    this.skip();
  });

  it("rejects revealing a close that does not match its commitment", async function () {
    await prepared();

    // lockAndRevealClose performs both operations. Testing a mismatched
    // reveal requires the separate lock/reveal signatures and valid close
    // arguments; guessing them could produce an unrelated revert.
    this.skip();
  });

  it("rejects reusing a consumed disclosure request", async function () {
    await prepared();

    // The supplied named exports contain no disclosure-request helpers,
    // and no raw disclosure signatures or proof values were provided.
    this.skip();
  });

  it("rejects submitting a standing for another wallet", async function () {
    await prepared();

    // The supplied named exports contain no cross-wallet standing helper,
    // and no raw standing-submission signature was provided.
    this.skip();
  });
});