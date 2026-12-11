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

  // Round 1 executes at closes[0] = 100, with draws[0] = 0, so the
  // capacity base is BASE_CAPACITY + draw = 100. Current economy
  // (rebalance 2026-12-11): tool fees 300/400/200/300/200/400, sells
  // execute at 102% of the close, capacity capped at 700, heat penalty
  // 5 bps per heat point. Immediate boost accumulates across the round
  // (roundBoost), so later actions keep earlier tools' boost.
  // Action 0: buy 500, tool 1 (fee 300, immediate 4000, heat 80).
  // buyFill = min(500, 1000, floor(199700 / 100)) = 500.
  // inventory = 500; cash = 200000 - 300 - 500 * 100 = 149700.
  // K = min(700, floor(100 * 14000 / 10000)) = 140.
  // K' = floor(140 * (10000 - 5 * 80) / 10000) = 134.
  expect(result.actions[0].snapshot).to.include({
    inventory: 500n,
    cash: 149700n,
    heat: 80n,
    research: 0n,
    retailCapacity: 134n,
  });

  // Action 1: sell 500, tool 0; fee = 0. Round boost still carries
  // tool 1's 4000, so capacity is unchanged at 134.
  // Pre-action inventory 500 is below the 1000 position-heat threshold.
  // sellFill = min(500, 1000, 500, 134) = 134.
  // inventory = 500 - 134 = 366.
  // Proceeds at 102% of 100: cash = 149700 + 134 * 102 = 163368.
  expect(result.actions[1].snapshot).to.include({
    inventory: 366n,
    cash: 163368n,
    heat: 80n,
    research: 0n,
    retailCapacity: 134n,
  });

  // Action 2: neutral trade, tool 1 again; no fills.
  // Fee = 300; cash = 163368 - 300 = 163068; heat = 80 + 80 = 160.
  // Round boost = 4000 + 4000 = 8000.
  // K = min(700, floor(100 * 18000 / 10000)) = 180.
  // K' = floor(180 * (10000 - 5 * 160) / 10000) = 165.
  expect(result.actions[2].snapshot).to.include({
    inventory: 366n,
    cash: 163068n,
    heat: 160n,
    research: 0n,
    retailCapacity: 165n,
  });

  // Action 3: neutral trade, tool 4 (fee 300, heat 100); no fills.
  // cash = 163068 - 300 = 162768; heat = 160 + 100 = 260.
  // Tool 4 adds no immediate boost; round boost stays 8000, so K = 180.
  // K' = floor(180 * (10000 - 5 * 260) / 10000) = 156.
  const finalSnapshot = result.actions[3].snapshot;
  expect(finalSnapshot).to.include({
    inventory: 366n,
    cash: 162768n,
    heat: 260n,
    research: 0n,
    retailCapacity: 156n,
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

  // Rumor: fee = 300, newDelay1 = 5000, newDelay2 = 5000,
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

  // Second activation: research = floor(200 * 11000 / 10000) + 200 = 420.
  // Heat = 20 + 20 = 40. Capacity base = 100 + draws[0] = 100;
  // boost = research 420, so K = floor(100 * 10420 / 10000) = 104 and
  // K' = floor(104 * (10000 - 5 * 40) / 10000) = 101.
  expect(result.actions[1]!.snapshot).to.deep.include({
    research: 420n,
    researchRecords: 2n,
    heat: 40n,
    retailCapacity: 101n,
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
      // Sells execute at 102% of the execution mark (quote floored), so
      // execution itself gains sellFill * (floor(mark * 102 / 100) - mark)
      // on top of the fee. Round 1 mark is 100, i.e. +2 per unit sold.
      const premium =
        action.snapshot.sellFill *
        ((a.executionMark * 102n) / 100n - a.executionMark);
      // Execution identity: wealthAfterExecution - wealthBefore
      // = premium - fee.
      expect(a.wealthAfterExecution - a.wealthBefore).to.equal(
        premium - a.admittedFee,
      );
      // Close identity: wealthAfterClose - wealthBefore
      // = marketNet + premium - fee.
      expect(a.wealthAfterClose - a.wealthBefore).to.equal(
        a.marketNet + premium - a.admittedFee,
      );
    }
  });

  it("applies the terminal haircut, signed profit, points, and ladder movement", () => {
    // Positive: 200000 + floor(100*100*9500/10000)
    // = 200000 + 9500 = 209500; profit=9500. (95% mark, 5% haircut)
    const profit = terminalScore({ cash: 200000n, inventory: 100n }, 100n, 10n);
    expect(profit).to.deep.equal({
      finalBalance: 209500n, profit: 9500n, seasonPoints: 9500n,
      rankBefore: 10n, rankAfter: 9510n,
    });

    // Loss case uses no inventory:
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
      // 200000 + floor(1*25*9500/10000) = 200000 + 23.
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

  it("runs all eight rounds with empty scripts and records one snapshot per round", () => {
    const result = runSeason(tape, new Map([["alice", []]]));
    const player = result.players.get("alice")!;
    expect(player.rounds).to.have.length(8);
    expect(player.snapshots).to.have.length(8);
    expect(player.finalState.playerRound).to.equal(8);
    expect(player.finalState.records).to.have.length(8);
    expect(player.finalState.actionRecords).to.have.length(0);
  });
});