import { expect } from "chai";
import {
  deployGame,
  buildSetup,
  submitAndSealSetup,
  driveOpening,
  submitActionFor,
  completeRoundFor,
  lockAndRevealClose,
  decryptPlayerState,
  ladderRankOf,
  requestAndSubmitStanding,
  openAllTape,
  publishMirrorFor,
  replayPlayer,
  increaseTo,
  deadlineOf,
} from "./helpers/bandarFixture";
import {
  initialPlayerState,
  resolveRound,
  completeRound,
  finalBalance,
  terminalScore,
  seasonPoints,
  applyLadderUpdate,
  fixtureSetupPlaintext,
  START_CASH,
} from "./oracle/bandarOracle";

describe("Bandar scripted season", function () {
  this.timeout(600_000);

  async function prepared() {
    const deployment = await deployGame();
    const setup = await buildSetup({
      game: deployment.game,
      owner: deployment.owner,
    });
    const players = deployment.players.slice(0, 2);
    await submitAndSealSetup(deployment.game, setup, players);
    await driveOpening(deployment.game);
    return {
      game: deployment.game,
      setup,
      players,
    };
  }

  const script = [
    { alice: [2000, 0], bob: [2000, 5] },
    { alice: [2000, 4], bob: [1500, 5] },
    { alice: [0, 1], bob: [0, 2] },
    { alice: [0, 2], bob: [2000, 0] },
    { alice: [2000, 5], bob: [0, 4] },
    { alice: [0, 3], bob: [0, 6] },
    { alice: [0, 6], bob: [2000, 3] },
    { alice: [2000, 5], bob: [0, 1] },
    { alice: [0, 4], bob: [1000, 5] },
    { alice: [1000, 0], bob: null },
    { alice: [2000, 255], bob: [0, 2] },
    { alice: [0, 5], bob: [2000, 6] },
  ] as const;

  function expectState(
    actual: unknown,
    expected: unknown,
    context: string,
  ) {
    const recordFields = [
      "inventory",
      "cash",
      "buyFill",
      "sellFill",
      "retailCapacity",
      "heat",
      "research",
      "researchRecords",
      "delayNow",
      "delayLater",
      "lockedTrade",
      "lockedTool",
    ];
  
    expect(actual, context).to.be.an("object");
    for (const field of recordFields) {
      if (Object.prototype.hasOwnProperty.call(expected, field)) {
        expect(
          (actual as Record<string, unknown>)[field],
          `${context}: ${field}`,
        ).to.deep.equal((expected as Record<string, unknown>)[field]);
      }
    }
  }

  it("resolves all twelve rounds and applies each terminal standing once", async function () {
    const { game, setup, players: enrolledPlayers } = await prepared();
    const tape = fixtureSetupPlaintext();
    const players = [
      { name: "Alice", player: enrolledPlayers[0], key: "alice" as const },
      { name: "Bob", player: enrolledPlayers[1], key: "bob" as const },
    ];

    const expected = {
      alice: initialPlayerState(),
      bob: initialPlayerState(),
    };

    const rankBefore = {
      alice: await ladderRankOf(game, players[0].player.address),
      bob: await ladderRankOf(game, players[1].player.address),
    };

    for (let round = 0; round < script.length; round++) {
      for (const { player, key } of players) {
        const action = script[round][key];
        if (action !== null) {
          await submitActionFor(game, player, action[0], action[1]);
        }
      }

      await increaseTo((await deadlineOf(game)) + 1n);

      for (const { player, key } of players) {
        const action = script[round][key];

        // Missing submissions are completed with an empty action list.
        await completeRoundFor(game, player);
        expected[key] =
          action === null
            ? completeRound(expected[key], tape, round + 1).state
            : resolveRound(expected[key], tape, round + 1, [
                { trade: BigInt(action[0]), tool: BigInt(action[1]) },
              ]).state;
      }

      await lockAndRevealClose(game, round);

      for (const { name, player, key } of players) {
        const actual = await decryptPlayerState(game, player, round);
        expectState(actual, expected[key], `${name}, round ${round + 1}`);
        expectState(
          actual.record,
          expected[key],
          `${name}, round ${round + 1}, snapshot`,
        );
        expect(
          actual.record.actionCount,
          `${name}, round ${round + 1}, action count`,
        ).to.equal(script[round][key] === null ? 0n : 1n);
        expect(
          BigInt(actual.record.completedAt),
          `${name}, round ${round + 1}, completion timestamp`,
        ).to.be.greaterThan(0n);
      }
    }

    const terminal = {
      alice: await decryptPlayerState(game, players[0].player, 11),
      bob: await decryptPlayerState(game, players[1].player, 11),
    };

    for (const { name, key } of players) {
      expectState(terminal[key], expected[key], `${name}, terminal state`);
      const balance = finalBalance(terminal[key], tape.closes[8]);
      const profit = terminalScore(terminal[key], tape.closes[8]).profit;

      expect(balance, `${name}, final balance`).to.equal(
        finalBalance(expected[key], tape.closes[8]),
      );
      expect(profit, `${name}, signed terminal profit`).to.equal(
        balance - START_CASH,
      );
      expect(profit, `${name}, oracle terminal score`).to.equal(
        terminalScore(expected[key], tape.closes[8]).profit,
      );
      expect(seasonPoints(profit), `${name}, nonnegative season points`).to.equal(
        profit > 0n ? profit : 0n,
      );
    }

    expect(
      terminalScore(terminal.alice, tape.closes[8]).profit,
      "Alice and Bob must have different terminal outcomes",
    ).not.to.equal(terminalScore(terminal.bob, tape.closes[8]).profit);

    await publishMirrorFor(game, setup);
    await openAllTape(game);
    for (const { player } of players) {
      await replayPlayer(game, player.address);
    }

    for (const { name, player, key } of players) {
      expect(
        await ladderRankOf(game, player.address),
        `${name}, replay alone must not apply a standing`,
      ).to.equal(rankBefore[key]);

      await requestAndSubmitStanding(game, player.address);

      expect(
        await ladderRankOf(game, player.address),
        `${name}, verified standing applies signed profit`,
      ).to.equal(
        applyLadderUpdate(
          rankBefore[key],
          terminalScore(expected[key], tape.closes[8]).profit,
        ),
      );
    }

    // Submitting Bob's standing must not apply Alice's profit a second time.
    for (const { name, player, key } of players) {
      expect(
        await ladderRankOf(game, player.address),
        `${name}, final ladder rank`,
      ).to.equal(
        applyLadderUpdate(
          rankBefore[key],
          terminalScore(expected[key], tape.closes[8]).profit,
        ),
      );
    }
  });

  it.skip("GAP: assert the public season-ended flag; the supplied fixture API exposes no season-status reader", function () {});

  it.skip("GAP: assert published final balance and season points for both verified standings; the supplied fixture API exposes no standing reader or documented standing return value", function () {});

  it.skip("GAP: resubmit the identical verified standing and prove idempotency; requestAndSubmitStanding does not expose a reusable proof or document repeat-submission behavior", function () {});
});