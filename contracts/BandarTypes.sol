pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, euint64, externalEuint8, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";

// Rules-version defaults. Setup must validate and commitment-bind the schedule.
// Every round permits repeated actions; long rounds differ only in duration.
// With 60 actions in each of 8 rounds, the maximum is 480 season actions.
uint8 constant ROUND_COUNT = 8;
uint8 constant ROUND_KIND_NORMAL = 0;
uint8 constant ROUND_KIND_LONG = 1;
uint8 constant DEFAULT_LONG_ROUND_1 = 5;
uint8 constant DEFAULT_LONG_ROUND_2 = 0;
uint32 constant NORMAL_ROUND_DURATION = 120;
uint32 constant LONG_ROUND_DURATION = 180;
uint16 constant NORMAL_ROUND_ACTION_LIMIT = 60;
uint16 constant LONG_ROUND_ACTION_LIMIT = 60;
uint16 constant MAX_SEASON_ACTIONS = 480;
uint32 constant RULES_VERSION = 5;
uint64 constant STARTING_BANKROLL = 200_000;
uint8 constant MODE_RANKED = 0;
uint8 constant MODE_LIQUIDATION = 1;
// Practice: 30s rounds, pool-drawn tape, no ranked lock, no ladder move.
uint8 constant MODE_PRACTICE = 2;
// Tape-pool fairness: 8 committed candidates, contract draws the index
// with FHE.randEuint8(8) (power-of-two bound = uniform). See
// FAIRNESS-PRACTICE.md.
uint8 constant POOL_SIZE = 8;
// Liquidation mode: marked value (cash + inventory at the liquidation
// mark) below half the starting bankroll at round completion eliminates
// the bandar.
uint64 constant LIQUIDATION_THRESHOLD = 100_000;
// Inventory mark at settlement / liquidation checks: 90% of close
// (10% haircut), both modes, economy rebalance 2026-12-11 (25%
// haircut made break-even unreachable: BEP close 141 on a 90-120
// tape). Live S9/S10 deployments stay at their deployed 75% mark;
// the next season deploys this 90% config. The haircut is anti-hoarding: buy capacity (1000/action)
// far exceeds sell capacity, so unsold inventory must not score like
// cash or warehousing + last-round directional buys replace actual
// distribution. It forces the bandar to exit into retail.
uint32 constant RANKED_MARK_BPS = 9_500;
uint32 constant LIQUIDATION_MARK_BPS = 9_500;
uint32 constant TERMINAL_INVENTORY_BPS = 9_500;
uint32 constant BPS_DENOMINATOR = 10_000;

struct Config {
    uint32 seasonId;
    uint32 tapeId;
    uint8 mode;
    address mirrorPublisher;
    address practiceWallet;
    // Exactly one or two distinct indices in 1..8.
    // When longRoundCount is one, longRounds[1] must be zero.
    uint8[2] longRounds;
    uint8 longRoundCount;
    uint32 normalDuration;
    uint32 longDuration;
    uint16 normalActionLimit;
    uint16 longActionLimit;
    uint32 rulesVersion;
}

struct SetupInput {
    bytes32[9] closes;
    bytes32[8] draws;
    bytes32[8] jitterMagnitudes;
    bytes32[8] jitterSigns;
    bytes inputProof;
    bytes32[9] closeDigests;
    bytes32 manifestDigest;
    bytes32 multiplierDigest;
    bytes32 salt;
    string sealedURI;
}

// One committed pool candidate: 9 encrypted closes + the digest binding
// its sealed manifest (source/dates/multiplier/closes/schedule).
struct PoolTapeInput {
    bytes32[9] closes;
    bytes inputProof;
    bytes32 manifestDigest;
}

struct PoolInfo {
    bool poolMode;
    uint8 submitted;
    bool drawn;
    bytes32 poolRoot;
    bool indexRevealed;
    uint8 index;
    bool selectedVerified;
}

struct SeasonInfo {
    uint32 seasonId;
    uint32 tapeId;
    uint8 mode;
    uint8 phase;
    uint8 round;
    uint16 entrants;
    uint16 resolved;
    uint64 deadline;
    uint8 roundKind;
    uint64 openedAt;
    // Counts are for the wallet whose status is being queried.
    uint16 actionCount;
    uint16 actionLimit;
}

struct PlayerHandles {
    bytes32 inventory;
    bytes32 cash;
    bytes32 buyFill;
    bytes32 sellFill;
    bytes32 retailCapacity;
    bytes32 heat;
    bytes32 research;
    bytes32 researchRecords;
    bytes32 delayNow;
    bytes32 delayLater;
    bytes32 lockedTrade;
    bytes32 lockedTool;
    bytes32 crowdPenalty;
}

struct RoundPlain {
    uint32 inventory;
    uint64 cash;
    uint32 buyFill;
    uint32 sellFill;
    uint32 retailCapacity;
    uint32 heat;
    uint32 research;
    uint16 researchRecords;
    uint32 delayNow;
    uint32 delayLater;
    uint32 lockedTrade;
    uint8 lockedTool;
    uint32 crowdPenalty;
}

struct Standing {
    bool finalized;
    // Final balance, including the terminal inventory haircut.
    uint64 value;
    int256 profit;
    // max(profit, 0); no starting offset and no per-round points.
    uint64 points;
    int256 rankBefore;
    int256 rankAfter;
    string rewardStatus;
}

struct LiquidationStatus {
    bool eliminated;
    uint8 eliminatedRound;
    uint16 aliveCount;
    uint64 threshold;
}

struct Provenance {
    bytes32 commitment;
    bytes32 sealedManifestHash;
    bytes32 revealedManifestHash;
    string sealedURI;
    string revealedURI;
    bool manifestVerified;
    bool tapeVerified;
}

struct State {
    euint32 inventory;
    euint64 cash;
    euint32 buyFill;
    euint32 sellFill;
    euint32 retailCapacity;
    euint32 heat;
    euint32 research;
    euint16 researchRecords;
    euint32 delayNow;
    euint32 delayLater;
    euint32 lockedTrade;
    euint8 lockedTool;
    euint32 crowdPenalty;
}

// Immutable after atomic settlement. Mapping keys bind wallet, round and index.
// Action indices are one-based and contiguous; inactivity creates no record.
// Inputs and the resulting state remain encrypted under the player's ACL.
struct ActionRecord {
    uint16 actionIndex;
    uint64 submittedAt;
    euint32 requestedBuy;
    euint32 requestedSell;
    euint8 requestedTool;
    State state;
}

// Immutable after completion. The state includes completion-time queue shifting;
// retailCapacity is the terminal quote used for the round bucket.
// An inactive round has actionCount zero and a neutral capacity quote.
struct RoundSnapshot {
    uint16 actionCount;
    uint64 completedAt;
    State state;
}

struct Tool {
    uint64 fee;
    uint32 immediate;
    uint32 growth;
    uint32 researchAdd;
    uint32 toolHeat;
    uint32 newDelay1;
    uint32 newDelay2;
    uint16 recordAdd;
}

struct EncryptedTool {
    euint64 fee;
    euint32 immediate;
    euint32 growth;
    euint32 researchAdd;
    euint32 toolHeat;
    euint32 newDelay1;
    euint32 newDelay2;
    euint16 recordAdd;
}

struct Request {
    uint8 kind;
    address wallet;
    uint8 index;
    bytes32[] handles;
    // Zero for a boundary/non-action request; otherwise one-based.
    uint16 actionIndex;
    uint32 rulesVersion;
}

struct Manifest {
    string source;
    string[9] dates;
    uint256 multiplier;
    uint32[9] closes;
    uint32[8] draws;
    uint32[8] jitterMagnitudes;
    bool[8] jitterNegative;
    uint8[2] longRounds;
    uint8 longRoundCount;
    uint32 normalDuration;
    uint32 longDuration;
    uint16 normalActionLimit;
    uint16 longActionLimit;
    uint32 rulesVersion;
}

struct Work {
    euint32 buy;
    euint32 sell;
    euint64 cash;
    euint32 price;
    euint32 heat;
    euint32 research;
    euint32 capacity;
    euint32 available;
    euint32 b;
    euint32 s;
    euint32 mature;
}

struct GameStorage {
    address owner;
    address mirrorPublisher;
    uint32 seasonId;
    uint32 tapeId;
    uint8 phase;
    uint8 round;
    uint16 resolved;
    uint16 standingsCount;
    uint16 replayCount;
    uint8 tapeVerifiedCount;
    // Runtime deadlines, not setup inputs. Array index is round minus one.
    // Each entry is assigned only when that round actually opens.
    uint64[8] lockAt;
    address[] roster;
    address[] leaderboard;
    mapping(address => bool) registered;
    mapping(address => uint8) playerRound;
    mapping(address => bool) finalized;
    mapping(address => State) players;
    mapping(address => mapping(uint8 => RoundSnapshot)) roundHistory;
    mapping(address => mapping(uint8 => euint8)) buckets;
    mapping(address => mapping(uint8 => uint8)) publicBuckets;
    mapping(address => mapping(uint8 => bool)) bucketPublished;
    mapping(address => uint8) replayRound;
    mapping(address => RoundPlain) replayState;
    mapping(address => Standing) standings;
    mapping(address => uint64) publishedPoints;
    euint32[9] tape;
    euint32[8] draws;
    euint32[8] jitterMagnitudes;
    ebool[8] jitterSigns;
    bytes32[9] closeDigests;
    uint32[9] revealedClose;
    bool[9] closeVerified;
    mapping(uint8 => mapping(uint8 => bool)) tapeItemVerified;
    bytes32 commitment;
    bytes32 sealedManifestHash;
    bytes32 revealedManifestHash;
    bytes32 multiplierDigest;
    bytes32 commitmentSalt;
    bytes commitmentEnvelope;
    string sealedManifestURI;
    string revealedManifestURI;
    bool setupImported;
    bool manifestVerified;
    bool tapeVerified;
    ebool setupValid;
    Manifest manifest;
    uint256 requestNonce;
    mapping(bytes32 => Request) requests;
    mapping(bytes32 => bool) consumed;
    mapping(bytes32 => bool) requestExists;
    mapping(bytes32 => bytes32) requestFor;

    // Frozen before enrollment consent and included in the commitment.
    uint8[2] longRounds;
    uint8 longRoundCount;
    uint32 normalDuration;
    uint32 longDuration;
    uint16 normalActionLimit;
    uint16 longActionLimit;
    uint32 rulesVersion;

    // Global round lifecycle. Next-round opening follows verified close
    // finalization, never a preassigned absolute season timetable.
    uint64[8] openedAt;
    uint64[8] closeFinalizedAt;
    bool[8] roundOpened;
    bool[8] roundClosed;

    // Player lifecycle; actions never implicitly complete a round.
    mapping(address => mapping(uint8 => uint16)) actionCounts;
    mapping(address => mapping(uint8 => bool)) roundInitialized;
    mapping(address => mapping(uint8 => bool)) roundCompleted;
    mapping(address => mapping(uint8 => mapping(uint16 => ActionRecord))) actionRecords;

    // Initialization freezes the matured effect for the entire round.
    // Newly admitted delayed effects accumulate separately, capped per queue;
    // completion merges/shifts them exactly once into State's future queues.
    mapping(address => mapping(uint8 => euint32)) roundMature;
    // Shared crowd: aggregate tool pressure per round (capped), and each
    // player's own contribution so congestion only counts rivals.
    euint32[8] crowdPressure;
    mapping(address => mapping(uint8 => euint32)) ownPressure;
    mapping(address => mapping(uint8 => euint32)) roundNewDelay1;
    mapping(address => mapping(uint8 => euint32)) roundNewDelay2;
    mapping(address => mapping(uint8 => State)) roundInitialState;

    // Ordered replay: initialize once, verify one contiguous action per step,
    // then verify completion and the immutable final snapshot.
    mapping(address => mapping(uint8 => bool)) replayInitialized;
    mapping(address => mapping(uint8 => uint16)) replayActionCount;
    mapping(address => mapping(uint8 => bool)) replayCompleted;
    mapping(address => uint32) replayMature;
    mapping(address => uint32) replayNewDelay1;
    mapping(address => uint32) replayNewDelay2;

    // Persistent signed coordinates start at zero and survive season rollover.
    mapping(address => int256) ladderRank;
    mapping(uint32 => mapping(address => int256)) baselineRanks;
    mapping(uint32 => mapping(address => bool)) baselineRankFrozen;
    mapping(uint32 => mapping(address => bool)) rankUpdated;

    // Ranked enrollment is serialized until the prior verified result has
    // updated the persistent coordinate. The boolean avoids a season-ID sentinel.
    mapping(address => uint32) activeRankedSeason;
    mapping(address => bool) rankedSeasonActive;

    // Liquidation mode (mode 1). Ranked seasons leave these untouched.
    // Per-round cumulative sell capacity (bugfix 2026-12-11): capacity is
    // a per-ROUND budget, not per-ACT. roundSold tracks units already
    // distributed this round; roundBoost accumulates tool immediate boost
    // so stacked tools raise the round budget. Remaining capacity for an
    // action = capacity(cumulative boost) - roundSold (floored at 0).
    mapping(address => mapping(uint8 => euint32)) roundSold;
    mapping(address => mapping(uint8 => euint32)) roundBoost;
    mapping(address => uint32) replaySold;
    mapping(address => uint32) replayBoost;
    uint8 mode;
    mapping(address => mapping(uint8 => ebool)) liquidationFlag;
    mapping(address => mapping(uint8 => bool)) liquidationChecked;
    // Zero while alive; otherwise the round whose completion check
    // eliminated the wallet. Immutable once set.
    mapping(address => uint8) eliminatedRound;

    // Tape-pool fairness (BandarTapePool). Appended last: legacy seasons
    // leave poolMode false and every pool path is inert.
    bool poolMode;
    uint8 poolSubmitted;
    bool[8] poolTapeSubmitted;
    euint32[9][8] poolTapes;
    bytes32[8] poolManifestDigests;
    bool poolDrawn;
    euint8 poolIndex;
    bool poolIndexRevealed;
    uint8 poolIndexPlain;
    bool[8] poolTapeVerified;
}