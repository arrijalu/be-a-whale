import { expect } from "chai";
import {
  buildSetup,
  decryptPlayerState,
  deployGame,
  driveOpening,
  submitActionFor,
  submitAndSealSetup,
} from "./helpers/bandarFixture";

describe("Bandar shared crowd (KOL war)", function () {
  async function opened(playerCount = 2) {
    const deployment = await deployGame();
    const setup = await buildSetup({
      game: deployment.game,
      owner: deployment.owner,
    });
    const players = deployment.players.slice(0, playerCount);
    await submitAndSealSetup(deployment.game, setup, players);
    await driveOpening(deployment.game);
    return { ...deployment, players };
  }

  it("rival tool pressure congests my exit capacity; own pressure does not", async function () {
    // Solo baseline: player 0 sells with no tool, no rival pressure.
    const solo = await opened(1);
    await submitActionFor(solo.game, solo.players[0], 0n, 0n);
    const soloState: any = await decryptPlayerState(
      solo.game, solo.players[0],
    );
    expect(soloState.crowdPenalty).to.equal(0n);

    // Rival fires KOL (tool 1, immediate 4000) first, then player 0 acts.
    const war = await opened(2);
    await submitActionFor(war.game, war.players[1], 1000n, 1n);
    await submitActionFor(war.game, war.players[0], 0n, 0n);
    const warState: any = await decryptPlayerState(
      war.game, war.players[0],
    );
    // penalty = rival pressure 4000 / 2 = 2000 bps
    expect(warState.crowdPenalty).to.equal(2000n);
    expect(warState.retailCapacity).to.be.lessThan(soloState.retailCapacity);

    // Rival's own next action is not congested by their own pressure:
    // only player 0's tool-less action added 0, so penalty stays 0.
    await submitActionFor(war.game, war.players[1], 1000n, 0n);
    const rivalState: any = await decryptPlayerState(
      war.game, war.players[1],
    );
    expect(rivalState.crowdPenalty).to.equal(0n);
  });
});
