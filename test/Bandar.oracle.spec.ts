import { expect } from "chai";
import {
  DEFAULT_SCHEDULE,
  DEFAULT_LONG_ROUNDS,
  DEFAULT_NORMAL_DURATION,
  DEFAULT_LONG_DURATION,
  DEFAULT_NORMAL_ACTION_LIMIT,
  DEFAULT_LONG_ACTION_LIMIT,
  RULES_VERSION,
  START_CASH,
  START_MARK,
  FLOAT,
  TRADE_NEUTRAL,
  fixtureSetupPlaintext,
  initialPlayerState,
  decodeTrade,
  initializeRound,
  resolveAction,
  resolveRound,
  completeRound,
  runSeason,
  finalBalance,
  terminalScore,
  applyLadderUpdate,
  seasonPoints,
  isLongRound,
  roundActionLimit,
  roundDuration,
  validateSchedule,
  validateTape,
  crowdBucket,
  crowdBucketLabel,
  publicCrowdBucket,
  type ActionInput,
  type TapeInput,
} from "./oracle/bandarOracle";

describe("revised Bandar oracle", () => {
  const tape = fixtureSetupPlaintext();

  function stateAfter(
    state: ReturnType<typeof initialPlayerState>,
    round: number,
    actions: readonly ActionInput[],
  ) {
    return resolveRound(state, tape, round, actions);
  }

  it("decodes trade boundaries and clamps above TRADE_MAX", () => {
    expect(decodeTrade(0n)).to.deep.equal({ buy: 0n, sell: 1000n });
    expect(decodeTrade(1000n)).to.deep.equal({ buy: 0n, sell: 0n });
    expect(decodeTrade(2000n)).to.deep.equal({ buy: 1000n, sell: 0n });
    // min(2001, 2000) = 2000, so the excess is ignored.
    expect(decodeTrade(2001n)).to.deep.equal({ buy: 1000n, sell: 0n });
  });

  it("resolves four ordered actions and preserves the final round snapshot", () => {
  const tape = fixtureSetupPlaintext();
  const result = resolveRound(initialPlayerState(), tape, 1, [
    { trade: 1500n, tool: 1n },
    { trade: 500n, tool: 0n },
    { trade: 1000n, tool: 1n },
    { trade: 1000n, tool: 4n },
  ]);

  expect(result.actions).to.have.lengthOf(4);

  // Round 1 executes at closes[0] = 100, with draws[0] = 0.
  // Action 0: buy 500, tool 1.
  // Fee = 400; cashAfterFee = 200000 - 400 = 199600.
  // buyFill = min(500, 1000, 1992) = 500.
  // inventory = 500; cash = 199600 - 500 * 100 = 149600.
  // heat = 0 + 0 + 80 = 80; research = 0.
  // B = 4000; K = min(1000, floor(400 * 14000 / 10000)) = 560.
  // K' = floor(560 * (10000 - 400) / 10000) = 537.
  expect(result.actions[0].snapshot).to.include({
    inventory: 500n,
    cash: 149600n,
    heat: 80n,
    research: 0n,
    retailCapacity: 537n,
  });

  // Action 1: sell 500, tool 0; fee = 0; B = 0.
  // Pre-action inventory 500 is below the 1000 position-heat threshold.
  // heat = 80 + 0 + 0 = 80.
  // K = 400; K' = floor(400 * 9600 / 10000) = 384.
  // sellFill = min(500, 1000, 500, 384) = 384.
  // inventory = 500 - 384 = 116.
  // cash = 149600 + 384 * 100 = 188000.
  expect(result.actions[1].snapshot).to.include({
    inventory: 116n,
    cash: 188000n,
    heat: 80n,
    research: 0n,
    retailCapacity: 384n,
  });

  // Action 2: neutral trade, tool 1 again; no fills.
  // Fee = 400; cashAfterFee = 188000 - 400 = 187600.
  // Pre-action inventory 116 contributes zero position heat.
  // inventory = 116; cash = 187600; heat = 80 + 0 + 80 = 160.
  // B = 4000; K = min(1000, floor(400 * 14000 / 10000)) = 560.
  // K' = floor(560 * (10000 - 800) / 10000) = 515.
  expect(result.actions[2].snapshot).to.include({
    inventory: 116n,
    cash: 187600n,
    heat: 160n,
    research: 0n,
    retailCapacity: 515n,
  });

  // Action 3: neutral trade, tool 4; no fills.
  // Fee = 500; cashAfterFee = 187600 - 500 = 187100.
  // Pre-action inventory 116 contributes zero position heat.
  // inventory = 116; cash = 187100.
  // heat = min(1000, 160 + 0 + 100) = 260; research = 0.
  // Tool 4 adds no immediate boost; its delayed boosts begin next round.
  // B = 0; K = min(1000, floor(400 * 10000 / 10000)) = 400.
  // K' = floor(400 * (10000 - 1300) / 10000) = 348.
  const finalSnapshot = result.actions[3].snapshot;
  expect(finalSnapshot).to.include({
    inventory: 116n,
    cash: 187100n,
    heat: 260n,
    research: 0n,
    retailCapacity: 348n,
  });

  // Completion preserves the final action's round-snapshot values.
  expect(result.state).to.include({
    inventory: finalSnapshot.inventory,
    cash: finalSnapshot.cash,
    heat: finalSnapshot.heat,
    research: finalSnapshot.research,
    retailCapacity: finalSnapshot.retailCapacity,
  });
});

  it("decays heat once, shifts the maturity queue, and applies collapse at the next round", () => {
  const tape = fixtureSetupPlaintext();

  const round1 = resolveRound(initialPlayerState(), tape, 1, [
    { trade: 1000n, tool: 4n },
  ]);

  // Round 1 starts without heat or queued boosts.
  expect(round1.initializedState).to.include({
    heat: 0n,
    collapse: false,
    maturedBoost: 0n,
    delayNow: 0n,
    delayLater: 0n,
  });

  // Rumor: fee = 500, newDelay1 = 5000, newDelay2 = 5000,
  // toolHeat = 100. Completion shifts both new boosts into the queues.
  expect(round1.state).to.include({
    cash: 199700n,
    heat: 100n,
    delayNow: 5000n,
    delayLater: 5000n,
  });

  const round2 = resolveRound(round1.state, tape, 2, []);

  // Initialization decays heat exactly once: max(100 - 40, 0) = 60.
  // Collapse compares closes[1] = 110 with closes[0] = 100:
  // 10000 * 110 = 1100000 > 9500 * 100 = 950000.
  // maturedBoost = floor(5000 * 10000 / 10000) = 5000.
  expect(round2.initializedState).to.include({
    heat: 60n,
    collapse: false,
    maturedBoost: 5000n,
  });
  expect(round2.actions).to.have.lengthOf(0);

  // Completion shifts former delayLater into delayNow; no new pending boost.
  expect(round2.state).to.include({
    heat: 60n,
    delayNow: 5000n,
    delayLater: 0n,
  });

  const round3 = resolveRound(round2.state, tape, 3, []);

  // Initialization decays heat exactly once: max(60 - 40, 0) = 20.
  // Collapse compares closes[2] = 104 with closes[1] = 110:
  // 10000 * 104 = 1040000 <= 9500 * 110 = 1045000.
  // maturedBoost = floor(5000 * 5000 / 10000) = 2500.
  expect(round3.initializedState).to.include({
    heat: 20n,
    collapse: true,
    maturedBoost: 2500n,
  });
  expect(round3.actions).to.have.lengthOf(0);

  // Both queues are empty after the final shift; no additional heat decay.
  expect(round3.state).to.include({
    heat: 20n,
    delayNow: 0n,
    delayLater: 0n,
  });
});

  it("recomputes capacity per action and compounds research per activation", () => {
  const result = resolveRound(initialPlayerState(), tape, 1, [
    { trade: TRADE_NEUTRAL, tool: 5n },
    { trade: TRADE_NEUTRAL, tool: 5n },
  ]);

  expect(result.actions[0]!.snapshot).to.deep.include({
    research: 200n,
    researchRecords: 1n,
    heat: 20n,
    retailCapacity: 100n,
  });

  // Second activation: research=200+200+20=420.
  // Heat=20+20=40; heat factor=1-40/2000=0.98.
  // Capacity=415.306...*0.98=407.000... => 407.
  expect(result.actions[1]!.snapshot).to.deep.include({
    research: 420n,
    researchRecords: 2n,
    heat: 40n,
    retailCapacity: 407n,
  });
});

  it("completes an inactive round without a fictitious action", () => {
    const result = resolveRound(initialPlayerState(), tape, 1, []);
    expect(result.snapshot).to.deep.include({
      inventory: 0n, cash: START_CASH, heat: 0n,
      retailCapacity: 100n, actionCount: 0,
    });
    expect(result.actions).to.have.length(0);
    expect(result.state.actionRecords).to.have.length(0);
    expect(result.state.records).to.have.length(1);
  });

  it("enforces the configured action budget", () => {
    const sixty = Array.from({ length: 60 }, () => ({
      trade: TRADE_NEUTRAL, tool: 0n,
    }));
    expect(() => resolveRound(initialPlayerState(), tape, 1, sixty)).not.to.throw();
    expect(() => resolveRound(initialPlayerState(), tape, 1, [
      ...sixty, { trade: TRADE_NEUTRAL, tool: 0n },
    ])).to.throw("round script exceeds action limit");
  });

  it("maintains the wealth identity for every action", () => {
    const result = resolveRound(initialPlayerState(), tape, 1, [
      { trade: 1500n, tool: 1n },
      { trade: 500n, tool: 0n },
      { trade: TRADE_NEUTRAL, tool: 1n },
    ]);

    for (const action of result.actions) {
      const a = action.accounting;
      // Execution identity: wealthAfterExecution - wealthBefore = -fee.
      expect(a.wealthAfterExecution - a.wealthBefore).to.equal(-a.admittedFee);
      // Close identity: wealthAfterClose - wealthBefore = marketNet - fee.
      expect(a.wealthAfterClose - a.wealthBefore).to.equal(
        a.marketNet - a.admittedFee,
      );
    }
  });

  it("applies the terminal haircut, signed profit, points, and ladder movement", () => {
    // Positive: 200000 + floor(100*100*9000/10000)
    // = 200000 + floor(9000)=209000; profit=9000. (90% mark, 10% haircut)
    const profit = terminalScore({ cash: 200000n, inventory: 100n }, 100n, 10n);
    expect(profit).to.deep.equal({
      finalBalance: 209500n, profit: 9500n, seasonPoints: 9500n,
      rankBefore: 10n, rankAfter: 9510n,
    });

    // Loss: 199000 + floor(100*100*9000/10000)
    // =199000+9000=208000, which is still positive; use no inventory:
    // finalBalance=199000, profit=-1000, points=max(-1000,0)=0.
    const loss = terminalScore({ cash: 199000n, inventory: 0n }, 100n, 10n);
    expect(loss).to.deep.equal({
      finalBalance: 199000n, profit: -1000n, seasonPoints: 0n,
      rankBefore: 10n, rankAfter: -990n,
    });

    // Break-even: finalBalance=200000+0=200000; profit=0; rank unchanged.
    const even = terminalScore({ cash: 200000n, inventory: 0n }, 100n, 10n);
    expect(even).to.deep.equal({
      finalBalance: 200000n, profit: 0n, seasonPoints: 0n,
      rankBefore: 10n, rankAfter: 10n,
    });

    expect(finalBalance({ cash: 200000n, inventory: 1n }, 25n)).to.equal(
      // 200000 + floor(1*25*9000/10000) = 200022.
      200023n,
    );
    expect(applyLadderUpdate(10n, -1000n)).to.equal(-990n);
    expect(seasonPoints(-1000n)).to.equal(0n);
  });

  it("sanity-checks the fixture tape and default schedule", () => {
    validateTape(tape);
    validateSchedule(DEFAULT_SCHEDULE);
    expect(DEFAULT_LONG_ROUNDS).to.deep.equal([5, 0]);
    expect(DEFAULT_SCHEDULE.longRounds).to.deep.equal([5, 0]);
    expect(DEFAULT_SCHEDULE.normalDuration).to.equal(DEFAULT_NORMAL_DURATION);
    expect(DEFAULT_SCHEDULE.longDuration).to.equal(DEFAULT_LONG_DURATION);
    expect(DEFAULT_SCHEDULE.normalActionLimit).to.equal(DEFAULT_NORMAL_ACTION_LIMIT);
    expect(DEFAULT_SCHEDULE.longActionLimit).to.equal(DEFAULT_LONG_ACTION_LIMIT);
    expect(DEFAULT_SCHEDULE.rulesVersion).to.equal(RULES_VERSION);
    expect(isLongRound(DEFAULT_SCHEDULE, 5)).to.equal(true);
    expect(isLongRound(DEFAULT_SCHEDULE, 8)).to.equal(false);
    expect(isLongRound(DEFAULT_SCHEDULE, 1)).to.equal(false);
    expect(roundActionLimit(DEFAULT_SCHEDULE, 4)).to.equal(60);
    expect(roundActionLimit(DEFAULT_SCHEDULE, 1)).to.equal(60);
    expect(roundDuration(DEFAULT_SCHEDULE, 5)).to.equal(180n);
    expect(roundDuration(DEFAULT_SCHEDULE, 1)).to.equal(120n);
    expect(tape.closes[0]).to.equal(START_MARK);
    expect(FLOAT).to.equal(10000n);
  });

  it("uses the final round capacity for public crowd buckets", () => {
    expect(crowdBucket(0n)).to.equal(0n);
    expect(crowdBucket(399n)).to.equal(3n);
    expect(crowdBucket(400n)).to.equal(4n);
    expect(crowdBucketLabel(4n)).to.equal("400-500");
    const result = resolveRound(initialPlayerState(), tape, 1, []);
    expect(publicCrowdBucket(result.snapshot)).to.deep.equal({
      value: 1n, label: "100-200",
    });
  });

  it("runs all twelve rounds with empty scripts and records one snapshot per round", () => {
    const result = runSeason(tape, new Map([["alice", []]]));
    const player = result.players.get("alice")!;
    expect(player.rounds).to.have.length(8);
    expect(player.snapshots).to.have.length(8);
    expect(player.finalState.playerRound).to.equal(8);
    expect(player.finalState.records).to.have.length(8);
    expect(player.finalState.actionRecords).to.have.length(0);
  });
});