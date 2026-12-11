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
  finalBalance,
  terminalScore,
  seasonPoints,
  applyLadderUpdate,
  fixtureSetupPlaintext,
  crowdPenaltyFor,
  TOOLS,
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

  // One action per player per round, 8 rounds (the current game length;
  // this script previously carried 12 rounds from the pre-rebalance
  // design and could never finish against the 8-round contract).
  const script = [
    { alice: [2000, 0], bob: [2000, 5] },
    { alice: [2000, 4], bob: [1500, 5] },
    { alice: [0, 1], bob: [0, 2] },
    { alice: [0, 2], bob: [2000, 0] },
    { alice: [2000, 5], bob: [0, 4] },
    { alice: [0, 3], bob: [0, 6] },
    { alice: [0, 6], bob: [2000, 3] },
    { alice: [2000, 5], bob: [0, 1] },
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
      "crowdPenalty",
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

  it("resolves all eight rounds and applies each terminal standing once", async function () {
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
      // Shared crowd: each action's tool immediate joins the round's
      // pressure pool (capped at 7000); a later player's capacity is
      // congested by half the rivals' pressure in force at submission.
      // Alice submits first each round, so Bob faces her pressure.
      let totalPressure = 0n;
      const ownPressure = { alice: 0n, bob: 0n };
      const penaltyAtAction = { alice: 0n, bob: 0n };
      for (const { player, key } of players) {
        const action = script[round][key];
        penaltyAtAction[key] = crowdPenaltyFor(
          totalPressure, ownPressure[key],
        );
        await submitActionFor(game, player, action[0], action[1]);
        const immediate = TOOLS[action[1]]?.immediate ?? 0n;
        totalPressure =
          totalPressure + immediate > 7000n
            ? 7000n
            : totalPressure + immediate;
        ownPressure[key] =
          ownPressure[key] + immediate > 7000n
            ? 7000n
            : ownPressure[key] + immediate;
      }

      await increaseTo((await deadlineOf(game)) + 1n);

      for (const { player, key } of players) {
        const action = script[round][key];

        await completeRoundFor(game, player);
        expected[key] = resolveRound(expected[key], tape, round + 1, [
          { trade: BigInt(action[0]), tool: BigInt(action[1]) },
        ], { crowdPenalties: [penaltyAtAction[key]] }).state;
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
        ).to.equal(1n);
        expect(
          BigInt(actual.record.completedAt),
          `${name}, round ${round + 1}, completion timestamp`,
        ).to.be.greaterThan(0n);
      }
    }

    const terminal = {
      alice: await decryptPlayerState(game, players[0].player, 7),
      bob: await decryptPlayerState(game, players[1].player, 7),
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

    // Published standings are readable and match the oracle exactly.
    for (const { name, player, key } of players) {
      const standing = await game.standingOf(player.address);
      const profit = terminalScore(expected[key], tape.closes[8]).profit;
      expect(standing.finalized, `${name}, standing finalized`).to.equal(true);
      expect(standing.value, `${name}, published final balance`).to.equal(
        finalBalance(expected[key], tape.closes[8]),
      );
      expect(standing.profit, `${name}, published profit`).to.equal(profit);
      expect(standing.points, `${name}, published season points`).to.equal(
        seasonPoints(profit),
      );
    }

    // A verified standing cannot be applied twice: resubmission reverts
    // and the ladder does not move.
    const aliceRank = await ladderRankOf(game, players[0].player.address);
    await expect(
      requestAndSubmitStanding(game, players[0].player.address),
    ).to.be.reverted;
    expect(await ladderRankOf(game, players[0].player.address)).to.equal(
      aliceRank,
    );

    // Season-ended flag: finalizeSeason moves phase MIRROR(4) -> FINALIZED(5).
    expect((await game.getFunction("seasonInfo()")()).phase).to.equal(4n);
    await (await game.finalizeSeason()).wait();
    expect((await game.getFunction("seasonInfo()")()).phase).to.equal(5n);
  });
});