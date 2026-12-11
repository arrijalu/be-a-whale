import { AbiCoder, keccak256 } from "ethers";
export const RULES_VERSION = 5;
export const FLOAT = 10_000n;
export const START_CASH = 200_000n;
export const START_MARK = 100n;
export const ROUNDS = 8;
export const TAPE_LENGTH = 9;
export const PRICE_MIN = 25n;
export const PRICE_MAX = 400n;
export const BUY_CAP = 1_000n;
export const SELL_CAP = 1_000n;
export const TRADE_MAX = 2_000n;
export const TRADE_NEUTRAL = 1_000n;
export const TOOL_MAX = 6n;
export const BPS = 10_000n;
export const CASH_SCALE = 1n;
export const SHARE_SCALE = 1n;
export const BASE_CAPACITY = 100n;
export const DRAW_MIN = 0n;
export const DRAW_MAX = 200n;
export const CAPACITY_LIMIT = 700n;
export const BOOST_LIMIT = 20_000n;
export const RESEARCH_LIMIT = 2_000n;
export const RESEARCH_GROWTH = 11_000n;
export const HEAT_LIMIT = 1_000n;
export const HEAT_DECAY = 40n;
export const POSITION_THRESHOLDS = [1_000n, 2_000n, 3_000n] as const;
export const POSITION_HEAT = [0n, 20n, 60n, 120n] as const;
export const HEAT_CAPACITY_PENALTY = 5n;
export const COLLAPSE_THRESHOLD = 9_500n;
export const COLLAPSE_FACTOR = 5_000n;
export const INVENTORY_MARK_FACTOR = 9_500n; // 95% mark / 5% haircut, both modes (rebalance 2026-12-11)
export const SIGNAL_THRESHOLDS = [350n, 700n] as const;
export const SIGNAL_JITTER = 50n;
export const DEFAULT_LONG_ROUNDS = [5, 0] as const;
export const DEFAULT_NORMAL_DURATION = 120n;
export const DEFAULT_LONG_DURATION = 180n;
export const DEFAULT_NORMAL_ACTION_LIMIT = 60;
export const DEFAULT_LONG_ACTION_LIMIT = 60;
export const MAX_ACTIONS_PER_ROUND = 60;
export const MAX_PLAYERS = 128;
export const MANIFEST_SALT_BYTES = 32;
export const HCU_LIMIT = 20_000_000n;
export const DEPTH_LIMIT = 5_000_000n;
export const BYTECODE_LIMIT = 24_576;
export const REWARD_STATUS = "Unfunded \u00b7 no payout";

export enum Phase {
  SETUP, OPENING, SUBMIT, LOCKED, MIRROR, FINALIZED,
}

export type Twelve<T> = readonly [T, T, T, T, T, T, T, T];
export type Thirteen<T> = readonly [T, T, T, T, T, T, T, T, T];

export interface ScheduleInput {
  readonly longRounds: readonly [number, number];
  readonly longRoundCount: number;
  readonly normalDuration: bigint;
  readonly longDuration: bigint;
  readonly normalActionLimit: number;
  readonly longActionLimit: number;
  readonly rulesVersion: number;
}

export const DEFAULT_SCHEDULE: ScheduleInput = Object.freeze({
  longRounds: DEFAULT_LONG_ROUNDS,
  longRoundCount: 1,
  normalDuration: DEFAULT_NORMAL_DURATION,
  longDuration: DEFAULT_LONG_DURATION,
  normalActionLimit: DEFAULT_NORMAL_ACTION_LIMIT,
  longActionLimit: DEFAULT_LONG_ACTION_LIMIT,
  rulesVersion: RULES_VERSION,
});

export interface TapeInput extends ScheduleInput {
  readonly source: string;
  readonly dates: Thirteen<string>;
  readonly multiplier: bigint;
  readonly closes: Thirteen<bigint>;
  readonly draws: Twelve<bigint>;
  readonly jitterMagnitudes: Twelve<bigint>;
  readonly jitterNegative: Twelve<boolean>;
}

export interface ToolRow {
  readonly id: bigint;
  readonly name: string;
  readonly fee: bigint;
  readonly immediate: bigint;
  readonly growth: bigint;
  readonly researchAdd: bigint;
  readonly toolHeat: bigint;
  readonly newDelay1: bigint;
  readonly newDelay2: bigint;
  readonly recordAdd: bigint;
}

export const TOOLS: readonly ToolRow[] = [
  { id: 0n, name: "No tool", fee: 0n, immediate: 0n, growth: BPS, researchAdd: 0n, toolHeat: 0n, newDelay1: 0n, newDelay2: 0n, recordAdd: 0n },
  { id: 1n, name: "KOL hire", fee: 300n, immediate: 4_000n, growth: BPS, researchAdd: 0n, toolHeat: 80n, newDelay1: 0n, newDelay2: 0n, recordAdd: 0n },
  { id: 2n, name: "Paid promotion", fee: 400n, immediate: 6_000n, growth: BPS, researchAdd: 0n, toolHeat: 110n, newDelay1: 0n, newDelay2: 0n, recordAdd: 0n },
  { id: 3n, name: "Buzzer campaign", fee: 200n, immediate: 3_000n, growth: BPS, researchAdd: 0n, toolHeat: 160n, newDelay1: 0n, newDelay2: 0n, recordAdd: 0n },
  { id: 4n, name: "Insider rumor", fee: 300n, immediate: 0n, growth: BPS, researchAdd: 0n, toolHeat: 100n, newDelay1: 5_000n, newDelay2: 5_000n, recordAdd: 0n },
  { id: 5n, name: "Paid research coverage", fee: 200n, immediate: 0n, growth: RESEARCH_GROWTH, researchAdd: 200n, toolHeat: 20n, newDelay1: 0n, newDelay2: 0n, recordAdd: 1n },
  { id: 6n, name: "Corporate-action theatre", fee: 400n, immediate: 2_000n, growth: BPS, researchAdd: 0n, toolHeat: 130n, newDelay1: 3_000n, newDelay2: 0n, recordAdd: 0n },
];

export interface ActionInput {
  readonly trade: bigint;
  readonly tool: bigint;
}

// One player's ordered actions for one round; an empty array is inactivity.
export type RoundInput = readonly ActionInput[];

// The twelve fields below follow the RoundPlain ABI order.
export interface ActionSnapshot {
  readonly inventory: bigint;
  readonly cash: bigint;
  readonly buyFill: bigint;
  readonly sellFill: bigint;
  readonly retailCapacity: bigint;
  readonly heat: bigint;
  readonly research: bigint;
  readonly researchRecords: bigint;
  readonly delayNow: bigint;
  readonly delayLater: bigint;
  readonly lockedTrade: bigint;
  readonly lockedTool: bigint;
  readonly crowdPenalty: bigint;
}

export interface RoundSnapshot extends ActionSnapshot {
  readonly actionCount: number;
}

export interface ActionRecord {
  readonly round: number;
  readonly actionIndex: number;
  readonly input: ActionInput;
  readonly snapshot: ActionSnapshot;
}

export interface PlayerState extends ActionSnapshot {
  readonly playerRound: number;
  readonly activeRound: number;
  readonly actionCount: number;
  readonly roundInitialized: boolean;
  readonly roundCompleted: boolean;
  readonly collapse: boolean;
  readonly maturedBoost: bigint;
  readonly pendingDelay1: bigint;
  readonly pendingDelay2: bigint;
  readonly roundSold: bigint;
  readonly roundBoost: bigint;
  readonly records: readonly RoundSnapshot[];
  readonly actionRecords: readonly ActionRecord[];
}

export interface SeasonState {
  readonly tape: TapeInput;
  readonly phase: Phase;
  readonly round: number;
  readonly revealedCloses: readonly bigint[];
  readonly players: ReadonlyMap<string, PlayerState>;
}

export interface ActionAccounting {
  readonly round: number;
  readonly actionIndex: number;
  readonly executionMark: bigint;
  readonly closeMark: bigint;
  readonly requestedBuy: bigint;
  readonly requestedSell: bigint;
  readonly economicRequestedId: bigint;
  readonly admittedId: bigint;
  readonly admittedFee: bigint;
  readonly collapse: boolean;
  readonly maturedBoost: bigint;
  readonly positionHeat: bigint;
  readonly boost: bigint;
  readonly capacityBeforeHeat: bigint;
  readonly availableFloat: bigint;
  readonly affordable: bigint;
  readonly executionGain: bigint;
  readonly feeGain: bigint;
  readonly marketGain: bigint;
  readonly marketLoss: bigint;
  readonly marketNet: bigint;
  readonly wealthBefore: bigint;
  readonly wealthAfterExecution: bigint;
  readonly wealthAfterClose: bigint;
}

export interface ActionResolution {
  readonly state: PlayerState;
  readonly snapshot: ActionSnapshot;
  readonly accounting: ActionAccounting;
}

export interface RoundResolution {
  readonly initializedState: PlayerState;
  readonly actions: readonly ActionResolution[];
  readonly state: PlayerState;
  readonly snapshot: RoundSnapshot;
}

export interface PlayerSeasonResult {
  readonly rounds: readonly RoundResolution[];
  readonly snapshots: readonly RoundSnapshot[];
  readonly finalState: PlayerState;
}

export interface SeasonRunResult {
  readonly season: SeasonState;
  readonly players: ReadonlyMap<string, PlayerSeasonResult>;
}

export function minBig(...values: bigint[]): bigint {
  if (values.length === 0) throw new Error("empty minimum");
  return values.reduce((a, b) => a < b ? a : b);
}

export function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

export function assertRange(
  value: bigint,
  low: bigint,
  high: bigint,
  name: string,
): void {
  if (value < low || value > high) throw new RangeError(`${name} out of range`);
}

function assertInteger(value: number, low: number, high: number, name: string): void {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new RangeError(`${name} out of range`);
  }
}

export function validateSchedule(schedule: ScheduleInput): void {
  if (schedule.rulesVersion !== RULES_VERSION) throw new Error("unsupported rules version");
  assertInteger(schedule.longRoundCount, 1, 2, "long round count");
  if (schedule.longRounds.length !== 2) throw new Error("invalid long round slots");
  for (let i = 0; i < schedule.longRoundCount; i++) {
    assertInteger(schedule.longRounds[i]!, 1, ROUNDS, "long round");
  }
  if (schedule.longRoundCount === 2 &&
      schedule.longRounds[0] === schedule.longRounds[1]) {
    throw new Error("duplicate long round");
  }
  assertInteger(schedule.longRounds[1], 0, ROUNDS, "second long round slot");
  assertRange(schedule.normalDuration, 1n, (1n << 32n) - 1n, "normal duration");
  assertRange(schedule.longDuration, 1n, (1n << 32n) - 1n, "long duration");
  assertInteger(schedule.normalActionLimit, 1, MAX_ACTIONS_PER_ROUND, "normal action limit");
  assertInteger(schedule.longActionLimit, 1, MAX_ACTIONS_PER_ROUND, "long action limit");
}

export function isLongRound(schedule: ScheduleInput, round: number): boolean {
  assertInteger(round, 1, ROUNDS, "round");
  return schedule.longRounds.slice(0, schedule.longRoundCount).includes(round);
}

export function roundActionLimit(schedule: ScheduleInput, round: number): number {
  return isLongRound(schedule, round)
    ? schedule.longActionLimit : schedule.normalActionLimit;
}

export function roundDuration(schedule: ScheduleInput, round: number): bigint {
  return isLongRound(schedule, round)
    ? schedule.longDuration : schedule.normalDuration;
}

export function validateTape(tape: TapeInput): void {
  validateSchedule(tape);
  if (tape.closes.length !== TAPE_LENGTH || tape.dates.length !== TAPE_LENGTH ||
      tape.draws.length !== ROUNDS || tape.jitterMagnitudes.length !== ROUNDS ||
      tape.jitterNegative.length !== ROUNDS) {
    throw new Error("invalid tape lengths");
  }
  assertRange(tape.multiplier, 1n, (1n << 256n) - 1n, "multiplier");
  tape.closes.forEach(p => assertRange(p, PRICE_MIN, PRICE_MAX, "close"));
  if (tape.closes[0] !== START_MARK) throw new Error("opening must be 100");
  tape.draws.forEach(d => assertRange(d, DRAW_MIN, DRAW_MAX, "draw"));
  tape.jitterMagnitudes.forEach(j => assertRange(j, 0n, SIGNAL_JITTER, "jitter"));
}

export function initialPlayerState(): PlayerState {
  return {
    inventory: 0n, cash: START_CASH, buyFill: 0n, sellFill: 0n,
    retailCapacity: 0n, heat: 0n, research: 0n, researchRecords: 0n,
    delayNow: 0n, delayLater: 0n,
    lockedTrade: TRADE_NEUTRAL, lockedTool: 0n, crowdPenalty: 0n,
    playerRound: 0, activeRound: 0, actionCount: 0,
    roundInitialized: false, roundCompleted: false,
    collapse: false, maturedBoost: 0n,
    pendingDelay1: 0n, pendingDelay2: 0n,
    roundSold: 0n, roundBoost: 0n,
    records: [], actionRecords: [],
  };
}

export function decodeTrade(trade: bigint): { buy: bigint; sell: bigint } {
  assertRange(trade, 0n, (1n << 32n) - 1n, "trade");
  const x = minBig(trade, TRADE_MAX);
  return {
    buy: maxBig(x, TRADE_NEUTRAL) - TRADE_NEUTRAL,
    sell: TRADE_NEUTRAL - minBig(x, TRADE_NEUTRAL),
  };
}

function snapshotOf(state: ActionSnapshot): ActionSnapshot {
  return {
    inventory: state.inventory, cash: state.cash,
    buyFill: state.buyFill, sellFill: state.sellFill,
    retailCapacity: state.retailCapacity, heat: state.heat,
    research: state.research, researchRecords: state.researchRecords,
    delayNow: state.delayNow, delayLater: state.delayLater,
    lockedTrade: state.lockedTrade, lockedTool: state.lockedTool, crowdPenalty: state.crowdPenalty ?? 0n,
  };
}

// Shared crowd (BandarRankedMath._capacity): rivals' accumulated tool
// pressure this round congests exit liquidity. Ranked penalty is half the
// rival pressure (capped at 7000 by construction); liquidation mode uses
// the full rival pressure (capped at 4500). Callers modelling more than
// one player pass the penalty that applied at that action; the default 0
// is the single-player / first-mover case.
export const PRESSURE_LIMIT = 7_000n;
export const LIQUIDATION_PRESSURE_LIMIT = 4_500n;

export function crowdPenaltyFor(
  totalPressure: bigint,
  ownPressure: bigint,
  mode: number = 0,
): bigint {
  const limit = mode === 1 ? LIQUIDATION_PRESSURE_LIMIT : PRESSURE_LIMIT;
  const rival = minBig(totalPressure, limit) - minBig(ownPressure, limit);
  return mode === 1 ? rival : rival / 2n;
}

function capacityQuote(
  tape: TapeInput,
  round: number,
  heat: bigint,
  research: bigint,
  maturedBoost: bigint,
  immediate: bigint,
  crowdPenalty: bigint = 0n,
): { boost: bigint; capacityBeforeHeat: bigint; retailCapacity: bigint } {
  const boostSum = immediate + maturedBoost + research;
  const boost = minBig(20_000n, boostSum);
  const base = 100n + tape.draws[round - 1]!;
  const capacityRaw = base * (10_000n + boost) / 10_000n;
  const capacityBeforeHeat = minBig(700n, capacityRaw);
  const heatPenalty = 5n * heat;
  const heatFactor = 10_000n - heatPenalty - crowdPenalty;
  const retailCapacity = capacityBeforeHeat * heatFactor / 10_000n;

  return { boost, capacityBeforeHeat, retailCapacity };
}

export function initializeRound(
  old: PlayerState,
  tape: TapeInput,
  round: number,
): PlayerState {
  validateTape(tape);
  assertInteger(round, 1, ROUNDS, "round");

  if (
    old.playerRound !== round - 1 ||
    old.records.length !== round - 1 ||
    (old.roundInitialized && !old.roundCompleted)
  ) {
    throw new Error("out-of-order or duplicate initialization");
  }

  assertRange(old.inventory, 0n, FLOAT, "inventory");
  assertRange(old.cash, 0n, (1n << 64n) - 1n, "cash");
  assertRange(old.heat, 0n, HEAT_LIMIT, "heat");
  assertRange(old.research, 0n, RESEARCH_LIMIT, "research");
  assertRange(old.researchRecords, 0n, 65_535n, "research records");
  assertRange(old.delayNow, 0n, BOOST_LIMIT, "delay now");
  assertRange(old.delayLater, 0n, BOOST_LIMIT, "delay later");

  const price = tape.closes[round - 1]!;
  const collapse =
    round > 1 &&
    10_000n * price <= 9_500n * tape.closes[round - 2]!;

  const collapseFactor = collapse ? 5_000n : 10_000n;
  const maturedBoost = old.delayNow * collapseFactor / 10_000n;
  const heat = maxBig(old.heat - HEAT_DECAY, 0n);
  const quote = capacityQuote(
    tape,
    round,
    heat,
    old.research,
    maturedBoost,
    0n,
  );

  return {
    ...old,
    buyFill: 0n,
    sellFill: 0n,
    lockedTrade: TRADE_NEUTRAL,
    lockedTool: 0n, crowdPenalty: 0n,
    heat,
    retailCapacity: quote.retailCapacity,
    activeRound: round,
    actionCount: 0,
    roundInitialized: true,
    roundCompleted: false,
    collapse,
    maturedBoost,
    pendingDelay1: 0n,
    pendingDelay2: 0n,
    roundSold: 0n,
    roundBoost: 0n,
  };
}

// Replay assumes timestamp/phase admission has already been checked by the caller.
export function resolveAction(
  old: PlayerState,
  tape: TapeInput,
  round: number,
  action: ActionInput,
  crowdPenalty: bigint = 0n,
): ActionResolution {
  validateTape(tape);
  assertInteger(round, 1, ROUNDS, "round");
  if (!old.roundInitialized || old.roundCompleted ||
      old.activeRound !== round || old.playerRound !== round - 1) {
    throw new Error("action outside initialized round");
  }
  if (old.actionCount >= roundActionLimit(tape, round)) {
    throw new Error("action limit exceeded");
  }
  assertRange(action.tool, 0n, 255n, "tool");
  const { buy, sell } = decodeTrade(action.trade);
  const economicRequestedId = action.tool <= TOOL_MAX ? action.tool : 0n;
  const requested = TOOLS[Number(economicRequestedId)]!;
  const tool = requested;
  const feeUpfront = minBig(old.cash, tool.fee);
  const c = old.cash - feeUpfront;
  const feeDue = tool.fee - feeUpfront;
  const price = tape.closes[round - 1]!;
  const positionHeat = old.inventory >= POSITION_THRESHOLDS[2] ? POSITION_HEAT[3]
    : old.inventory >= POSITION_THRESHOLDS[1] ? POSITION_HEAT[2]
    : old.inventory >= POSITION_THRESHOLDS[0] ? POSITION_HEAT[1]
    : POSITION_HEAT[0];
  const heat = minBig(HEAT_LIMIT, old.heat + positionHeat + tool.toolHeat);
  const research = minBig(
    RESEARCH_LIMIT,
    old.research * tool.growth / BPS + tool.researchAdd,
  );
  const quote = capacityQuote(
    tape, round, heat, research, old.maturedBoost,
    old.roundBoost + tool.immediate, crowdPenalty,
  );
  const affordable = c / price;
  const buyFill = minBig(buy, BUY_CAP, affordable, FLOAT - old.inventory);
  const remainingCapacity = maxBig(quote.retailCapacity - old.roundSold, 0n);
  const sellFill = minBig(sell, SELL_CAP, old.inventory, remainingCapacity);
  const proceeds = sellFill * (price * 102n / 100n);
  const feeCharged = feeUpfront + minBig(feeDue, proceeds);
  const researchRecords = old.researchRecords + tool.recordAdd;
  assertRange(researchRecords, 0n, 65_535n, "research records");

  // Keep incoming queues intact until completion; fresh effects cannot mature here.
  const snapshot: ActionSnapshot = {
    inventory: old.inventory - sellFill + buyFill,
    cash: c - buyFill * price + proceeds - minBig(feeDue, proceeds),
    buyFill, sellFill, retailCapacity: quote.retailCapacity,
    heat, research, researchRecords,
    delayNow: old.delayNow, delayLater: old.delayLater,
    lockedTrade: action.trade, lockedTool: action.tool, crowdPenalty,
  };
  const actionIndex = old.actionCount;
  const record: ActionRecord = {
    round, actionIndex,
    input: { trade: action.trade, tool: action.tool },
    snapshot,
  };
  const state: PlayerState = {
    ...old, ...snapshot,
    actionCount: old.actionCount + 1,
    roundSold: old.roundSold + sellFill,
    roundBoost: minBig(BOOST_LIMIT, old.roundBoost + tool.immediate),
    pendingDelay1: minBig(BOOST_LIMIT, old.pendingDelay1 + tool.newDelay1),
    pendingDelay2: minBig(BOOST_LIMIT, old.pendingDelay2 + tool.newDelay2),
    actionRecords: [...old.actionRecords, record],
  };

  // These are independent mark-to-market views, not additive per-action returns.
  const close = tape.closes[round]!;
  const marketGain = snapshot.inventory * (maxBig(close, price) - price);
  const marketLoss = snapshot.inventory * (maxBig(close, price) - close);
  const marketNet = marketGain - marketLoss;
  const wealthBefore = old.cash + old.inventory * price;
  const wealthAfterExecution = snapshot.cash + snapshot.inventory * price;
  const wealthAfterClose = snapshot.cash + snapshot.inventory * close;
  const premiumGain = sellFill * (price * 102n / 100n - price);
  if (wealthAfterExecution - wealthBefore !== premiumGain - feeCharged ||
      wealthAfterClose - wealthBefore !== marketNet + premiumGain - feeCharged) {
    throw new Error("wealth identity violated");
  }

  return {
    state, snapshot,
    accounting: {
      round, actionIndex, executionMark: price, closeMark: close,
      requestedBuy: buy, requestedSell: sell, economicRequestedId,
      admittedId: tool.id, admittedFee: tool.fee,
      collapse: old.collapse, maturedBoost: old.maturedBoost,
      positionHeat, boost: quote.boost,
      capacityBeforeHeat: quote.capacityBeforeHeat,
      availableFloat: FLOAT - snapshot.inventory, affordable,
      executionGain: 0n, feeGain: -feeCharged,
      marketGain, marketLoss, marketNet, wealthBefore,
      wealthAfterExecution, wealthAfterClose,
    },
  };
}

export function completeRound(
  old: PlayerState,
  tape: TapeInput,
  round: number,
  crowdPenalty: bigint = 0n,
): { state: PlayerState; snapshot: RoundSnapshot } {
  validateTape(tape);
  assertInteger(round, 1, ROUNDS, "round");
  if (old.playerRound !== round - 1 ||
      (old.activeRound === round && old.roundCompleted)) {
    throw new Error("out-of-order or duplicate completion");
  }
  const initialized = old.roundInitialized && !old.roundCompleted
    ? old : initializeRound(old, tape, round);
  if (initialized.activeRound !== round) throw new Error("wrong active round");

  // Completion shifts queues once without executing a neutral action.
  // An inactive player's capacity is re-quoted at completion (immediate 0,
  // current crowd penalty), matching _completeRound; an active player's
  // snapshot keeps the last action's capacity and penalty.
  const inactiveQuote = initialized.actionCount === 0
    ? capacityQuote(
        tape, round, initialized.heat, initialized.research,
        initialized.maturedBoost, 0n, crowdPenalty,
      )
    : null;
  const snapshot: RoundSnapshot = {
    ...snapshotOf(initialized),
    ...(inactiveQuote
      ? { retailCapacity: inactiveQuote.retailCapacity, crowdPenalty }
      : {}),
    delayNow: minBig(BOOST_LIMIT, initialized.delayLater + initialized.pendingDelay1),
    delayLater: initialized.pendingDelay2,
    actionCount: initialized.actionCount,
  };
  const state: PlayerState = {
    ...initialized, ...snapshot,
    playerRound: round, roundCompleted: true,
    pendingDelay1: 0n, pendingDelay2: 0n,
    records: [...initialized.records, snapshot],
  };
  return { state, snapshot };
}

export interface ResolveRoundOptions {
  // Penalty in force at each action (rivals may act between this
  // player's actions); missing entries default to 0.
  readonly crowdPenalties?: readonly bigint[];
  // Penalty in force at completion; only re-quotes an inactive round.
  readonly completionCrowdPenalty?: bigint;
}

export function resolveRound(
  old: PlayerState,
  tape: TapeInput,
  round: number,
  inputs: RoundInput,
  options: ResolveRoundOptions = {},
): RoundResolution {
  validateTape(tape);
  assertInteger(round, 1, ROUNDS, "round");
  if (inputs.length > roundActionLimit(tape, round)) {
    throw new Error("round script exceeds action limit");
  }

  const initializedState =
    old.roundInitialized && !old.roundCompleted
      ? old
      : initializeRound(old, tape, round);

  if (initializedState.activeRound !== round ||
      !initializedState.roundInitialized ||
      initializedState.roundCompleted) {
    throw new Error("wrong active round");
  }

  let state = initializedState;
  const actions: ActionResolution[] = [];

  inputs.forEach((input, index) => {
    const resolution = resolveAction(
      state, tape, round, input, options.crowdPenalties?.[index] ?? 0n,
    );
    actions.push(resolution);
    state = resolution.state;
  });

  const completed = completeRound(
    state, tape, round, options.completionCrowdPenalty ?? 0n,
  );
  return { initializedState, actions, ...completed };
}

// Terminal scoring and ladder application are separate from execution replay.
export function runSeason(
  tape: TapeInput,
  scripts: ReadonlyMap<string, readonly RoundInput[]>,
): SeasonRunResult {
  validateTape(tape);
  if (scripts.size > MAX_PLAYERS) throw new Error("too many players");
  const players = new Map<string, PlayerSeasonResult>();
  const finalStates = new Map<string, PlayerState>();
  for (const [wallet, script] of scripts) {
    if (script.length > ROUNDS) throw new Error("script exceeds twelve rounds");
    let state = initialPlayerState();
    const rounds: RoundResolution[] = [];
    for (let round = 1; round <= ROUNDS; round++) {
      const resolution = resolveRound(state, tape, round, script[round - 1] ?? []);
      rounds.push(resolution);
      state = resolution.state;
    }
    players.set(wallet, {
      rounds,
      snapshots: rounds.map(result => result.snapshot),
      finalState: state,
    });
    finalStates.set(wallet, state);
  }
  return {
    season: {
      tape, phase: Phase.FINALIZED, round: ROUNDS,
      revealedCloses: [...tape.closes], players: finalStates,
    },
    players,
  };
}
// === ORACLE-B PART: terminal, buckets, encoders ===
export interface TerminalScore {
  readonly finalBalance: bigint;
  readonly profit: bigint;
  readonly seasonPoints: bigint;
  readonly rankBefore: bigint;
  readonly rankAfter: bigint;
}

export function finalBalance(
  state: Pick<PlayerState, "cash" | "inventory">,
  finalClose: bigint,
): bigint {
  assertRange(finalClose, PRICE_MIN, PRICE_MAX, "final close");
  return state.cash + state.inventory * finalClose * INVENTORY_MARK_FACTOR / FLOAT;
}

export function terminalScore(
  state: Pick<PlayerState, "cash" | "inventory">,
  finalClose: bigint,
  rankBefore: bigint = 0n,
): TerminalScore {
  const balance = finalBalance(state, finalClose);
  const profit = balance - START_CASH;
  return {
    finalBalance: balance,
    profit,
    seasonPoints: maxBig(profit, 0n),
    rankBefore,
    rankAfter: rankBefore + profit,
  };
}

export function applyLadderUpdate(
  rankBefore: bigint,
  profit: bigint,
): bigint {
  return rankBefore + profit;
}

export function seasonPoints(profit: bigint): bigint {
  return maxBig(profit, 0n);
}

export interface PublicBucket {
  readonly value: bigint;
  readonly label: string;
}

export function crowdBucket(capacity: bigint): bigint {
  if (capacity < 0n) throw new RangeError("negative capacity");
  if (capacity < 100n) return 0n;
  if (capacity < 200n) return 1n;
  if (capacity < 300n) return 2n;
  if (capacity < 400n) return 3n;
  if (capacity < 500n) return 4n;
  if (capacity < 600n) return 5n;
  if (capacity < 700n) return 6n;
  if (capacity < 800n) return 7n;
  if (capacity < 900n) return 8n;
  return 9n;
}

export function crowdBucketLabel(bucket: bigint): string {
  if (bucket < 0n || bucket > 9n) throw new RangeError("invalid crowd bucket");
  return `${bucket * 100n}-${bucket === 9n ? "999+" : (bucket + 1n) * 100n}`;
}

export function finalSnapshotCapacity(snapshot: RoundSnapshot): bigint {
  return snapshot.retailCapacity;
}

export function publicCrowdBucket(snapshot: RoundSnapshot): PublicBucket {
  const value = crowdBucket(finalSnapshotCapacity(snapshot));
  return { value, label: crowdBucketLabel(value) };
}

export interface ScheduleEncodingInput {
  readonly longRounds: readonly [number, number];
  readonly longRoundCount: number;
  readonly normalDuration: bigint;
  readonly longDuration: bigint;
  readonly normalActionLimit: number;
  readonly longActionLimit: number;
  readonly rulesVersion: number;
}

export function scheduleEncoding(
  schedule: ScheduleEncodingInput,
): Uint8Array {
  validateSchedule(schedule);
  const coder = new AbiCoder();
  return coder.encode(
    ["uint8[2]", "uint8", "uint64", "uint64", "uint8", "uint8", "uint8"],
    [[schedule.longRounds[0], schedule.longRounds[1]],
      schedule.longRoundCount,
      schedule.normalDuration,
      schedule.longDuration,
      schedule.normalActionLimit,
      schedule.longActionLimit,
      schedule.rulesVersion],
  ) as unknown as Uint8Array;
}

export function scheduleDigest(schedule: ScheduleEncodingInput): string {
  return keccak256(scheduleEncoding(schedule));
}

export interface ManifestEncodingInput extends ScheduleEncodingInput {
  readonly source: string;
  readonly dates: Thirteen<string>;
  readonly multiplier: bigint;
  readonly closes: Thirteen<bigint>;
  readonly draws: Twelve<bigint>;
  readonly jitterMagnitudes: Twelve<bigint>;
  readonly jitterNegative: Twelve<boolean>;
}

export function manifestEncoding(
  tape: ManifestEncodingInput,
): Uint8Array {
  const coder = new AbiCoder();
  return coder.encode(
    [
      "string",
      "string[9]",
      "uint256",
      "uint256[9]",
      "uint256[8]",
      "uint256[8]",
      "bool[8]",
      "uint8[2]",
      "uint8",
      "uint64",
      "uint64",
      "uint8",
      "uint8",
      "uint8",
    ],
    [
      tape.source,
      [...tape.dates],
      tape.multiplier,
      [...tape.closes],
      [...tape.draws],
      [...tape.jitterMagnitudes],
      [...tape.jitterNegative],
      [tape.longRounds[0], tape.longRounds[1]],
      tape.longRoundCount,
      tape.normalDuration,
      tape.longDuration,
      tape.normalActionLimit,
      tape.longActionLimit,
      tape.rulesVersion,
    ],
  ) as unknown as Uint8Array;
}
export function manifestDigest(tape: ManifestEncodingInput): string {
  return keccak256(manifestEncoding(tape));
}

export function commitmentEncoding(
  handles: {
    readonly closes: readonly string[];
    readonly draws: readonly string[];
    readonly magnitudes: readonly string[];
    readonly signs: readonly string[];
  },
  input: {
    readonly closeDigests: readonly string[];
    readonly manifestDigest: string;
    readonly multiplierDigest: string;
    readonly salt: string;
  },
  seasonId: bigint | number,
  tapeId: bigint | number,
  chainId: bigint | number,
  verifyingContract: string,
  schedule: ScheduleEncodingInput,
): Uint8Array {
  const coder = new AbiCoder();
  const commitmentEnvelope = coder.encode(
    [
      "bytes32[9]",
      "bytes32[8]",
      "bytes32[8]",
      "bytes32[8]",
      "bytes32[9]",
      "bytes32",
      "bytes32",
      "uint32",
      "uint256",
      "address",
      "bytes",
    ],
    [
      [...handles.closes],
      [...handles.draws],
      [...handles.magnitudes],
      [...handles.signs],
      [...input.closeDigests],
      input.manifestDigest,
      input.multiplierDigest,
      seasonId,
      chainId,
      verifyingContract,
      scheduleEncoding(schedule),
    ],
  );
  return coder.encode(
    ["uint256", "address", "uint8", "uint32", "bytes32", "bytes"],
    [
      chainId,
      verifyingContract,
      0,
      tapeId,
      input.salt,
      commitmentEnvelope,
    ],
  ) as unknown as Uint8Array;
}
export function commitmentDigest(
  handles: {
    readonly closes: readonly string[];
    readonly draws: readonly string[];
    readonly magnitudes: readonly string[];
    readonly signs: readonly string[];
  },
  input: {
    readonly closeDigests: readonly string[];
    readonly manifestDigest: string;
    readonly multiplierDigest: string;
    readonly salt: string;
  },
  seasonId: bigint | number,
  tapeId: bigint | number,
  chainId: bigint | number,
  verifyingContract: string,
  schedule: ScheduleEncodingInput,
): string {
  return keccak256(commitmentEncoding(
    handles,
    input,
    seasonId,
    tapeId,
    chainId,
    verifyingContract,
    schedule,
  ));
}
export function closeDigest(
  seasonId: bigint | number,
  index: bigint | number,
  close: bigint,
  salt: string,
): string {
  const coder = new AbiCoder();
  return keccak256(coder.encode(
    ["uint32", "uint8", "uint32", "bytes32"],
    [seasonId, index, close, salt],
  ));
}
export function drawDigest(
  draws: readonly bigint[],
): string {
  if (draws.length !== ROUNDS) throw new Error("invalid draw tape");
  const coder = new AbiCoder();
  return keccak256(coder.encode(["uint256[8]"], [[...draws]]));
}

export function signalDigest(
  jitterMagnitudes: readonly bigint[],
  jitterNegative: readonly boolean[],
): string {
  if (jitterMagnitudes.length !== ROUNDS ||
      jitterNegative.length !== ROUNDS) {
    throw new Error("invalid signal tape");
  }
  const coder = new AbiCoder();
  return keccak256(coder.encode(
    ["uint256[8]", "bool[8]"],
    [[...jitterMagnitudes], [...jitterNegative]],
  ));
}

export function fixtureSetupPlaintext(): TapeInput {
  return {
    source: "oracle-fixture-v5",
    dates: ["0", "1", "2", "3", "4", "5", "6", "7", "8"],
    multiplier: 1n,
    closes: [100n, 110n, 104n, 120n, 114n, 108n, 130n, 125n, 100n],
    draws: [0n, 25n, 50n, 75n, 100n, 125n, 150n, 175n],
    jitterMagnitudes: [0n, 10n, 20n, 30n, 40n, 50n, 10n, 20n],
    jitterNegative: [false, false, true, false, true, false, true, false],
    longRounds: [5, 0],
    longRoundCount: 1,
    normalDuration: 120n,
    longDuration: 180n,
    normalActionLimit: 60,
    longActionLimit: 60,
    rulesVersion: RULES_VERSION,
  };
}

export function fixtureDigests(): {
  readonly closeDigest: string;
  readonly drawDigest: string;
  readonly signalDigest: string;
  readonly scheduleDigest: string;
  readonly manifestDigest: string;
} {
  const tape = fixtureSetupPlaintext();
  return {
    closeDigest: closeDigest(tape.closes),
    drawDigest: drawDigest(tape.draws),
    signalDigest: signalDigest(
      tape.jitterMagnitudes,
      tape.jitterNegative,
    ),
    scheduleDigest: scheduleDigest(tape),
    manifestDigest: manifestDigest(tape),
  };
}