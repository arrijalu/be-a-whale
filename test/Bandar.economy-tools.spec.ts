import { expect } from "chai";
import {
  buildSetup,
  completeRoundFor,
  decryptPlayerState,
  deadlineOf,
  deployGame,
  driveOpening,
  increaseTo,
  lockAndRevealClose,
  submitActionFor,
  submitAndSealSetup,
} from "./helpers/bandarFixture";
import {
  fixtureSetupPlaintext,
  initialPlayerState,
  resolveRound,
} from "./oracle/bandarOracle";

describe("Bandar economy tools", function () {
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
    await driveOpening(context.game);
    return context;
  }

  async function closeRound(
    game: any,
    players: any[],
    round: number,
  ): Promise<void> {
    await increaseTo((await deadlineOf(game)) + 1n);
    for (const player of players) {
      await completeRoundFor(game, player);
    }
    await lockAndRevealClose(game, round);
  }

  it("deducts each tool fee exactly", async function () {
    for (const tool of [1n, 2n, 3n, 4n, 5n, 6n]) {
      const { game, players } = await opened();
      const state = initialPlayerState();
      const tape = fixtureSetupPlaintext();
      const actions = [{ trade: 1000n, tool }];
      const e = resolveRound(state, tape, 1, actions).state;

      await submitActionFor(game, players[0]!, 1000n, tool);
      await closeRound(game, players, 0);

      const record = await decryptPlayerState(game, players[0]!, 0);
      expect(record).to.deep.include({
        inventory: e.inventory,
        cash: e.cash,
      });
      expect(record.record.actionCount).to.equal(1n);
    }
  });

  it("invalid tool 255 is preserved in the record but resolves as row zero", async function () {
    const { game, players } = await opened();
    const state = initialPlayerState();
    const tape = fixtureSetupPlaintext();
    const actions = [{ trade: 2000n, tool: 0n }];
    const e = resolveRound(state, tape, 1, actions).state;

    await submitActionFor(game, players[0]!, 2000n, 255n);
    await closeRound(game, players, 0);

    const record = await decryptPlayerState(game, players[0]!, 0);
    expect(record.record.lockedTool).to.equal(255n);
    expect(record).to.deep.include({
      inventory: e.inventory,
      cash: e.cash,
    });
  });

  it("three actions in one round accumulate sequentially", async function () {
    const { game, players } = await opened(2);
    const state = initialPlayerState();
    const tape = fixtureSetupPlaintext();
    const actions = [
      { trade: 2000n, tool: 1n },
      { trade: 2000n, tool: 1n },
      { trade: 0n, tool: 0n },
    ];
    const e = resolveRound(state, tape, 1, actions).state;

    for (const action of actions) {
      await submitActionFor(game, players[0]!, action.trade, action.tool);
    }

    await closeRound(game, players, 0);

    const record = await decryptPlayerState(game, players[0]!, 0);
    expect(record).to.deep.include({
      inventory: e.inventory,
      cash: e.cash,
    });
    expect(record.record.actionCount).to.equal(3n);
  });

  it("extreme encodings clamp to the per-action cap", async function () {
    const { game, players } = await opened();
    const tape = fixtureSetupPlaintext();
    let state = initialPlayerState();
    const rounds = [
      [{ trade: 2000n, tool: 0n }],
      [{ trade: 0n, tool: 0n }],
    ];

    for (const [index, actions] of rounds.entries()) {
      const round = index + 1;
      const e = resolveRound(state, tape, round, actions).state;

      for (const action of actions) {
        await submitActionFor(game, players[0]!, action.trade, action.tool);
      }

      await closeRound(game, players, index);

      const record = await decryptPlayerState(game, players[0]!, 0);
      expect(record).to.deep.include({
        inventory: e.inventory,
        cash: e.cash,
      });

      state = e;
    }
  });

  it("research persists across rounds", async function () {
    const { game, players } = await opened();
    const tape = fixtureSetupPlaintext();
    let state = initialPlayerState();
    const rounds = [
      [{ trade: 1000n, tool: 5n }],
      [{ trade: 2000n, tool: 0n }],
    ];

    for (const [index, actions] of rounds.entries()) {
      const round = index + 1;
      const e = resolveRound(state, tape, round, actions).state;

      for (const action of actions) {
        await submitActionFor(game, players[0]!, action.trade, action.tool);
      }

      await closeRound(game, players, index);

      const record = await decryptPlayerState(game, players[0]!, 0);
      expect(record).to.deep.include({
        inventory: e.inventory,
        cash: e.cash,
      });

      state = e;
    }
  });

  it("sell capacity is a per-round budget, not per-ACT; fee can come from proceeds", async function () {
    const { game, players } = await opened();
    const tape = fixtureSetupPlaintext();
    let state = initialPlayerState();
    const rounds = [
      // All-in: 2x buy 1000 @100 spends the whole 200,000 bankroll.
      [{ trade: 2000n, tool: 0n }, { trade: 2000n, tool: 0n }],
      // Cash 0: KOL tool must still be admitted, fee from sell proceeds.
      // Repeated full sells must NOT dump everything: capacity is the
      // round budget, consumed cumulatively.
      [
        { trade: 0n, tool: 1n },
        { trade: 0n, tool: 0n },
        { trade: 0n, tool: 0n },
        { trade: 0n, tool: 0n },
      ],
    ];
    for (const [index, actions] of rounds.entries()) {
      const e = resolveRound(state, tape, index + 1, actions).state;
      for (const action of actions) {
        await submitActionFor(game, players[0]!, action.trade, action.tool);
      }
      await closeRound(game, players, index);
      const record = await decryptPlayerState(game, players[0]!, 0);
      expect(record).to.deep.include({
        inventory: e.inventory,
        cash: e.cash,
      });
      state = e;
    }
    // 2000 units held, one round of capacity cannot distribute all.
    expect(state.inventory).to.be.greaterThan(1000n);
    // Fee came out of proceeds: cash = proceeds - 300 KOL fee.
    expect(state.cash).to.be.greaterThan(0n);
  });
});
