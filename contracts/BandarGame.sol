pragma solidity ^0.8.24;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint32,
    euint64,
    externalEuint8,
    externalEuint32
} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {
    Config,
    SetupInput,
    PoolTapeInput,
    PoolInfo,
    SeasonInfo,
    PlayerHandles,
    RoundPlain,
    Standing,
    LiquidationStatus,
    MODE_LIQUIDATION,
    LIQUIDATION_THRESHOLD,
    Provenance,
    State,
    Request,
    Manifest,
    ActionRecord,
    RoundSnapshot,
    GameStorage,
    ROUND_COUNT,
    ROUND_KIND_LONG
} from "./BandarTypes.sol";
import {BandarRankedMath} from "./BandarRankedMath.sol";
import {BandarSeason} from "./BandarSeason.sol";
import {BandarSchedule} from "./BandarSchedule.sol";
import {BandarTapePool} from "./BandarTapePool.sol";

contract BandarGame is ZamaEthereumConfig {
    uint8 private constant TAPE_LENGTH = 9;
    uint8 private constant MIRROR = 4;
    uint8 private constant MIRROR_INITIALIZATION = 7;
    uint8 private constant MIRROR_ACTION = 8;
    uint8 private constant MIRROR_COMPLETION = 9;
    string private constant REWARD_STATUS = unicode"Unfunded · no payout";

    GameStorage private gs;

    event Entered(address indexed wallet, bool mirrorConsent);
    event SetupSubmitted(bytes32 commitment, bytes32 validationHandle);
    event DisclosureRequested(
        bytes32 indexed requestId,
        uint8 kind,
        address indexed wallet,
        uint8 index
    );
    event SetupSealed(bytes32 commitment);
    event PhaseChanged(uint8 phase, uint8 round);
    event RoundOpened(
        uint8 indexed round,
        uint8 kind,
        uint64 openedAt,
        uint64 deadline,
        uint16 actionLimit
    );
    event ActionResolved(
        address indexed wallet,
        uint8 indexed round,
        uint16 indexed actionIndex
    );
    event RoundCompleted(
        address indexed wallet,
        uint8 indexed round,
        uint16 actionCount
    );
    event CloseVerified(uint8 indexed index, uint32 close);
    event BucketPublished(
        address indexed wallet,
        uint8 indexed round,
        uint8 bucket
    );
    event MirrorPublished(bytes32 manifestHash, string uri);
    event TapeOpeningVerified(uint8 kind, uint8 index);
    event PlayerRoundVerified(address indexed wallet, uint8 indexed round);
    event StandingVerified(
        address indexed wallet,
        uint64 value,
        int256 profit,
        uint64 points,
        int256 rankBefore,
        int256 rankAfter
    );
    event FinalBalanceVerified(
        address indexed wallet,
        uint32 indexed seasonId,
        uint64 value,
        int256 profit,
        uint64 points
    );
    event LadderMoved(
        address indexed wallet,
        uint32 indexed seasonId,
        int256 rankBefore,
        int256 rankAfter
    );
    event SeasonFinalized(uint32 indexed seasonId);
    event LiquidationChecked(
        address indexed wallet,
        uint8 indexed round,
        bool insolvent
    );
    event Liquidated(address indexed wallet, uint8 indexed round);
    event PoolTapeCommitted(uint8 indexed index, bytes32 manifestDigest);
    event TapeDrawn(bytes32 commitment, bytes32 indexHandle);
    event PoolIndexRevealed(uint8 index);
    event PoolTapeVerified(uint8 indexed index);

    constructor(Config memory config) {
        require(
            config.mode <= 2 && config.mirrorPublisher != address(0),
            "config"
        );
        require(config.practiceWallet == address(0), "ranked only");

        gs.owner = msg.sender;
        gs.mirrorPublisher = config.mirrorPublisher;
        gs.seasonId = config.seasonId;
        gs.tapeId = config.tapeId;
        gs.longRounds = config.longRounds;
        gs.longRoundCount = config.longRoundCount;
        gs.normalDuration = config.normalDuration;
        gs.longDuration = config.longDuration;
        gs.normalActionLimit = config.normalActionLimit;
        gs.longActionLimit = config.longActionLimit;
        gs.rulesVersion = config.rulesVersion;
        gs.mode = config.mode;

        BandarSchedule._validateSchedule(gs);
    }

    // Tape-pool fairness (BandarTapePool / FAIRNESS-PRACTICE.md):
    // commit 8 candidates, contract draws the index encrypted.
    function submitPoolTape(uint8 index, PoolTapeInput calldata input)
        external
    {
        BandarTapePool.submitPoolTape(gs, index, input);
    }

    function drawTape(bytes32 salt, string calldata sealedURI) external {
        BandarTapePool.drawTape(gs, salt, sealedURI);
    }

    function requestPoolReveal() external returns (bytes32 requestId) {
        return BandarTapePool.requestPoolReveal(gs);
    }

    function verifyPoolReveal(
        bytes32 requestId,
        uint8 index,
        bytes calldata proof
    ) external {
        BandarTapePool.verifyPoolReveal(gs, requestId, index, proof);
    }

    function requestPoolTape(uint8 index)
        external
        returns (bytes32 requestId)
    {
        return BandarTapePool.requestPoolTape(gs, index);
    }

    function verifyPoolTape(
        bytes32 requestId,
        uint8 index,
        uint32[9] calldata closes,
        bytes calldata proof
    ) external {
        BandarTapePool.verifyPoolTape(gs, requestId, index, closes, proof);
    }

    function poolInfo() external view returns (PoolInfo memory) {
        return BandarTapePool.poolInfo(gs);
    }

    function poolManifestDigest(uint8 index)
        external
        view
        returns (bytes32)
    {
        return BandarTapePool.poolManifestDigest(gs, index);
    }

    function enter(bool mirrorConsent) external {
        BandarSeason.enter(gs, mirrorConsent);
    }

    function submitSetup(SetupInput calldata input) external {
        BandarSeason.submitSetup(gs, input);
    }

    function requestSetupValidation() external returns (bytes32 requestId) {
        return BandarSeason.requestSetupValidation(gs);
    }

    function sealSetup(
        bytes32 requestId,
        bool valid,
        bytes calldata proof
    ) external {
        BandarSeason.sealSetup(gs, requestId, valid, proof);
    }

    function requestOpening() external returns (bytes32 requestId) {
        return BandarSeason.requestOpening(gs);
    }

    function finalizeOpening(
        bytes32 requestId,
        uint32 close,
        bytes32 salt,
        bytes calldata proof
    ) external {
        BandarSeason.finalizeOpening(gs, requestId, close, salt, proof);
    }

    function submitAction(
        externalEuint32 trade,
        externalEuint8 tool,
        bytes calldata inputProof
    ) external {
        BandarRankedMath.submitAction(gs, trade, tool, inputProof);
    }

    function completeRound(address wallet) external {
        BandarSeason.completePlayerRound(gs, wallet);
    }

    function lockRound() external {
        BandarSeason.lockRound(gs);
    }

    function requestClose() external returns (bytes32 requestId) {
        return BandarSeason.requestClose(gs);
    }

    function finalizeClose(
        bytes32 requestId,
        uint32 close,
        bytes32 salt,
        bytes calldata proof
    ) external {
        // Liquidation mode: every bandar's solvency check for the closing
        // round must be published (proof-verified) before the next round
        // opens, so an eliminated wallet can never trade again and the
        // steward cannot skip a check. A failed gate reverts the whole
        // finalize, including close-request consumption.
        if (gs.mode == MODE_LIQUIDATION) {
            for (uint256 i; i < gs.roster.length; ++i) {
                require(
                    gs.liquidationChecked[gs.roster[i]][gs.round],
                    "liquidation check"
                );
            }
        }
        BandarSeason.finalizeClose(gs, requestId, close, salt, proof);
    }

    function requestBucket(
        address wallet,
        uint8 round
    ) external returns (bytes32 requestId) {
        return BandarSeason.requestBucket(gs, wallet, round);
    }

    function publishBucket(
    bytes32 requestId,
    uint32 capacity,
    bytes calldata proof
) external {
    BandarSeason.publishBucket(gs, requestId, capacity, proof);
}

    function requestLiquidation(address wallet, uint8 round)
        external
        returns (bytes32)
    {
        require(gs.mode == MODE_LIQUIDATION, "mode");
        require(gs.phase == 2 || gs.phase == 3, "phase");
        require(gs.registered[wallet], "wallet");
        require(round >= 1 && round <= 8, "round");
        require(gs.roundCompleted[wallet][round], "round incomplete");
        require(!gs.liquidationChecked[wallet][round], "already checked");

        ebool flag = gs.liquidationFlag[wallet][round];
        FHE.makePubliclyDecryptable(flag);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(flag);
        return BandarSeason._request(gs, 4, wallet, round, handles);
    }

    function publishLiquidation(
        bytes32 requestId,
        bool insolvent,
        bytes calldata proof
    ) external {
        Request storage q = gs.requests[requestId];
        require(q.kind == 4, "kind");
        require(gs.registered[q.wallet], "wallet");
        require(q.index >= 1 && q.index <= 8, "round");
        require(!gs.liquidationChecked[q.wallet][q.index], "already checked");

        BandarSeason._verify(
            gs,
            requestId,
            4,
            abi.encode(insolvent),
            proof
        );
        gs.liquidationChecked[q.wallet][q.index] = true;
        emit LiquidationChecked(q.wallet, q.index, insolvent);

        if (insolvent && gs.eliminatedRound[q.wallet] == 0) {
            gs.eliminatedRound[q.wallet] = q.index;
            emit Liquidated(q.wallet, q.index);
        }
    }

    function liquidationStatus(address wallet)
        external
        view
        returns (LiquidationStatus memory status)
    {
        status.eliminatedRound = gs.eliminatedRound[wallet];
        status.eliminated = status.eliminatedRound != 0;
        status.threshold = LIQUIDATION_THRESHOLD;

        for (uint256 i; i < gs.roster.length; ++i) {
            if (gs.eliminatedRound[gs.roster[i]] == 0) {
                ++status.aliveCount;
            }
        }
    }

    function liquidationPoints(address wallet) public view returns (uint64 points) {
        uint8 eliminatedAt = gs.eliminatedRound[wallet];
        uint64 survivalRounds = eliminatedAt == 0 ? 8 : uint64(eliminatedAt - 1);
        points = survivalRounds * 100;

        if (eliminatedAt == 0) {
            points += 500;
        }

        Standing storage standing = gs.standings[wallet];
        if (standing.finalized && standing.profit > 0) {
            uint64 profitPoints = uint64(uint256(standing.profit)) / 100;
            points += profitPoints > 500 ? 500 : profitPoints;
        }
    }

    function liquidationLeader()
        external
        view
        returns (address leader, uint64 points, uint16 alive)
    {
        for (uint256 i; i < gs.roster.length; ++i) {
            address wallet = gs.roster[i];
            if (gs.eliminatedRound[wallet] == 0) {
                ++alive;
            }

            uint64 walletPoints = liquidationPoints(wallet);
            if (i == 0 || walletPoints > points) {
                leader = wallet;
                points = walletPoints;
            }
        }
    }

    function publishMirror(
        bytes32 manifestHash,
        string calldata uri,
        Manifest calldata manifest
    ) external {
        BandarSeason.publishMirror(gs, manifestHash, uri, manifest);
    }

    function requestTapeOpening(
        uint8 kind,
        uint8 index
    ) external returns (bytes32 requestId) {
        return BandarSeason.requestTapeOpening(gs, kind, index);
    }

    function verifyTapeOpening(
        bytes32 requestId,
        uint8 kind,
        uint8 index,
        uint32 value,
        bytes calldata proof
    ) external {
        BandarSeason.verifyTapeOpening(
            gs, requestId, kind, index, value, proof
        );
    }

    // The supplied season library exposes separate replay steps. This adapter
    // requests exactly the next step, retaining bounded, ordered disclosures.
    // Rounds and action indices are one-based; boundary action indices are zero.
    function requestPlayerMirror(
        address wallet,
        uint8 round
    ) external returns (bytes32 requestId) {
        require(gs.phase == MIRROR, "phase");
        require(gs.registered[wallet], "player");
        require(gs.manifestVerified && gs.tapeVerified, "tape");
        require(round >= 1 && round <= ROUND_COUNT, "round");
        require(gs.roundCompleted[wallet][round], "not completed");
        require(gs.replayRound[wallet] == round - 1, "replay order");
        require(!gs.replayCompleted[wallet][round], "replayed");

        uint8 kind;
        uint16 actionIndex;
        bytes32[] memory handles;

        if (!gs.replayInitialized[wallet][round]) {
            require(gs.roundInitialized[wallet][round], "initialization");
            kind = MIRROR_INITIALIZATION;
            handles = _discloseState(gs.roundInitialState[wallet][round]);
        } else if (
            gs.replayActionCount[wallet][round] <
            gs.actionCounts[wallet][round]
        ) {
            kind = MIRROR_ACTION;
            actionIndex = gs.replayActionCount[wallet][round] + 1;
            ActionRecord storage record =
                gs.actionRecords[wallet][round][actionIndex];
            require(record.actionIndex == actionIndex, "record index");

            bytes32[] memory stateHandles = _discloseState(record.state);
            handles = new bytes32[](16);
            for (uint256 i; i < 13; ++i) {
                handles[i] = stateHandles[i];
            }

            FHE.makePubliclyDecryptable(record.requestedBuy);
            FHE.makePubliclyDecryptable(record.requestedSell);
            FHE.makePubliclyDecryptable(record.requestedTool);
            handles[13] = euint32.unwrap(record.requestedBuy);
            handles[14] = euint32.unwrap(record.requestedSell);
            handles[15] = euint8.unwrap(record.requestedTool);
        } else {
            kind = MIRROR_COMPLETION;
            handles = _discloseState(gs.roundHistory[wallet][round - 1].state);
        }

        return BandarSeason._request(
            gs, kind, wallet, round, actionIndex, handles
        );
    }

    function openPlayerMirror(
        bytes32 requestId,
        RoundPlain calldata record,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR, "phase");
        require(gs.requestExists[requestId], "request");
        require(!gs.consumed[requestId], "consumed");

        Request storage q = gs.requests[requestId];
        require(q.wallet == msg.sender, "wallet");
        require(q.rulesVersion == gs.rulesVersion, "rules version");
        require(q.index >= 1 && q.index <= ROUND_COUNT, "round");

        // Each delegated replay step authenticates the exact immutable record
        // selected by the request. A failed proof also rolls back consumption.
        gs.consumed[requestId] = true;
        if (q.kind == MIRROR_INITIALIZATION) {
            require(q.actionIndex == 0, "boundary");
            BandarSeason.replayInitialize(gs, q.index, record, proof);
        } else if (q.kind == MIRROR_ACTION) {
            require(q.actionIndex != 0, "action");
            BandarSeason.replayAction(
                gs, q.index, q.actionIndex, record, proof
            );
        } else {
            require(q.kind == MIRROR_COMPLETION, "kind");
            require(q.actionIndex == 0, "boundary");
            BandarSeason.replayComplete(gs, q.index, record, proof);
        }
    }

    function requestStanding(
        address wallet
    ) external returns (bytes32 requestId) {
        return BandarSeason.requestStanding(gs, wallet);
    }

    function submitStanding(
        bytes32 requestId,
        Standing calldata expected
    ) external {
        BandarSeason.submitStanding(gs, requestId, expected);
        Standing storage result = gs.standings[msg.sender];
        result.rewardStatus = REWARD_STATUS;

        emit FinalBalanceVerified(
            msg.sender,
            gs.seasonId,
            result.value,
            result.profit,
            result.points
        );
        emit LadderMoved(
            msg.sender,
            gs.seasonId,
            result.rankBefore,
            result.rankAfter
        );
    }

    function finalizeSeason() external {
        BandarSeason.finalizeSeason(gs);
    }

    function seasonInfo() external view returns (SeasonInfo memory) {
        return _seasonInfo(msg.sender);
    }

    function seasonInfo(
        address wallet
    ) external view returns (SeasonInfo memory) {
        return _seasonInfo(wallet);
    }

    function _seasonInfo(
        address wallet
    ) private view returns (SeasonInfo memory info) {
        info.seasonId = gs.seasonId;
        info.tapeId = gs.tapeId;
        info.mode = gs.mode;
        info.phase = gs.phase;
        info.round = gs.round;
        info.entrants = uint16(gs.roster.length);
        info.resolved = gs.resolved;

        uint8 round = gs.round;
        if (round >= 1 && round <= ROUND_COUNT) {
            info.roundKind = BandarSeason._roundKind(gs, round);
            info.openedAt = gs.openedAt[round - 1];
            info.deadline = gs.lockAt[round - 1];
            info.actionCount = gs.actionCounts[wallet][round];
            info.actionLimit = info.roundKind == ROUND_KIND_LONG
                ? gs.longActionLimit
                : gs.normalActionLimit;
        }
    }

    function configuration() external view returns (Config memory config) {
        config.seasonId = gs.seasonId;
        config.tapeId = gs.tapeId;
        config.mode = gs.mode;
        config.mirrorPublisher = gs.mirrorPublisher;
        config.practiceWallet = address(0);
        config.longRounds = gs.longRounds;
        config.longRoundCount = gs.longRoundCount;
        config.normalDuration = gs.normalDuration;
        config.longDuration = gs.longDuration;
        config.normalActionLimit = gs.normalActionLimit;
        config.longActionLimit = gs.longActionLimit;
        config.rulesVersion = gs.rulesVersion;
    }

    function owner() external view returns (address) {
        return gs.owner;
    }

    function playerHandles(
        address wallet
    ) external view returns (PlayerHandles memory) {
        return _playerHandles(gs.players[wallet]);
    }

    function _playerHandles(
        State storage s
    ) private view returns (PlayerHandles memory handles) {
        handles.inventory = euint32.unwrap(s.inventory);
        handles.cash = euint64.unwrap(s.cash);
        handles.buyFill = euint32.unwrap(s.buyFill);
        handles.sellFill = euint32.unwrap(s.sellFill);
        handles.retailCapacity = euint32.unwrap(s.retailCapacity);
        handles.heat = euint32.unwrap(s.heat);
        handles.research = euint32.unwrap(s.research);
        handles.researchRecords = euint16.unwrap(s.researchRecords);
        handles.delayNow = euint32.unwrap(s.delayNow);
        handles.delayLater = euint32.unwrap(s.delayLater);
        handles.lockedTrade = euint32.unwrap(s.lockedTrade);
        handles.lockedTool = euint8.unwrap(s.lockedTool);
        handles.crowdPenalty = euint32.unwrap(s.crowdPenalty);
    }

    function _stateHandles(
        State storage s
    ) private view returns (bytes32[13] memory handles) {
        handles[0] = euint32.unwrap(s.inventory);
        handles[1] = euint64.unwrap(s.cash);
        handles[2] = euint32.unwrap(s.buyFill);
        handles[3] = euint32.unwrap(s.sellFill);
        handles[4] = euint32.unwrap(s.retailCapacity);
        handles[5] = euint32.unwrap(s.heat);
        handles[6] = euint32.unwrap(s.research);
        handles[7] = euint16.unwrap(s.researchRecords);
        handles[8] = euint32.unwrap(s.delayNow);
        handles[9] = euint32.unwrap(s.delayLater);
        handles[10] = euint32.unwrap(s.lockedTrade);
        handles[11] = euint8.unwrap(s.lockedTool);
        handles[12] = euint32.unwrap(s.crowdPenalty);
    }

    function _discloseState(
        State storage s
    ) private returns (bytes32[] memory handles) {
        FHE.makePubliclyDecryptable(s.inventory);
        FHE.makePubliclyDecryptable(s.cash);
        FHE.makePubliclyDecryptable(s.buyFill);
        FHE.makePubliclyDecryptable(s.sellFill);
        FHE.makePubliclyDecryptable(s.retailCapacity);
        FHE.makePubliclyDecryptable(s.heat);
        FHE.makePubliclyDecryptable(s.research);
        FHE.makePubliclyDecryptable(s.researchRecords);
        FHE.makePubliclyDecryptable(s.delayNow);
        FHE.makePubliclyDecryptable(s.delayLater);
        FHE.makePubliclyDecryptable(s.lockedTrade);
        FHE.makePubliclyDecryptable(s.lockedTool);
        FHE.makePubliclyDecryptable(s.crowdPenalty);

        bytes32[13] memory fixedHandles = _stateHandles(s);
        handles = new bytes32[](13);
        for (uint256 i; i < 13; ++i) {
            handles[i] = fixedHandles[i];
        }
    }

    // Round snapshot indices retain the zero-based v3 convention.
    // Only completed snapshots are exposed as final round records.
    function roundRecord(
        address wallet,
        uint8 roundIndex
    )
        external
        view
        returns (
            bytes32[13] memory handles,
            uint16 actionCount,
            uint64 completedAt
        )
    {
        require(roundIndex < ROUND_COUNT, "index");
        require(gs.registered[wallet], "player");
        require(gs.roundCompleted[wallet][roundIndex + 1], "not completed");

        RoundSnapshot storage snapshot = gs.roundHistory[wallet][roundIndex];
        return (
            _stateHandles(snapshot.state),
            snapshot.actionCount,
            snapshot.completedAt
        );
    }

    // Action records use one-based rounds and one-based contiguous indices.
    function actionRecord(
        address wallet,
        uint8 round,
        uint16 actionIndex
    )
        external
        view
        returns (
            uint64 submittedAt,
            bytes32 requestedBuy,
            bytes32 requestedSell,
            bytes32 requestedTool,
            bytes32[13] memory handles
        )
    {
        require(gs.registered[wallet], "player");
        require(round >= 1 && round <= ROUND_COUNT, "round");
        require(
            actionIndex != 0 &&
                actionIndex <= gs.actionCounts[wallet][round],
            "action index"
        );

        ActionRecord storage record =
            gs.actionRecords[wallet][round][actionIndex];
        require(record.actionIndex == actionIndex, "record index");
        return (
            record.submittedAt,
            euint32.unwrap(record.requestedBuy),
            euint32.unwrap(record.requestedSell),
            euint8.unwrap(record.requestedTool),
            _stateHandles(record.state)
        );
    }

    function roundInitialHandles(
        address wallet,
        uint8 round
    ) external view returns (bytes32[13] memory handles) {
        require(gs.registered[wallet], "player");
        require(round >= 1 && round <= ROUND_COUNT, "round");
        require(gs.roundInitialized[wallet][round], "initialization");
        return _stateHandles(gs.roundInitialState[wallet][round]);
    }

function playerRoundStatus(
    address wallet,
    uint8 round
)
    external
    view
    returns (
        uint16 actionCount,
        uint16 actionLimit,
        bool initialized,
        bool completed,
        bool replayInitialized,
        uint16 replayActionCount,
        bool replayCompleted
    )
{
    require(round >= 1 && round <= ROUND_COUNT, "round");

    actionCount = gs.actionCounts[wallet][round];
    actionLimit = BandarRankedMath._actionLimit(gs, round);
    initialized = gs.roundInitialized[wallet][round];
    completed = gs.roundCompleted[wallet][round];
    replayInitialized = gs.replayInitialized[wallet][round];
    replayActionCount = gs.replayActionCount[wallet][round];
    replayCompleted = gs.replayCompleted[wallet][round];
}

    // Points and ladder movement are derived from verified replay, not
    // independent encrypted accumulators. These are the terminal state inputs.
    function standingHandles(
        address wallet
    ) external view returns (bytes32[2] memory handles) {
        require(gs.registered[wallet], "player");
        require(gs.roundCompleted[wallet][ROUND_COUNT], "not completed");
        State storage s = gs.roundHistory[wallet][ROUND_COUNT - 1].state;
        handles[0] = euint32.unwrap(s.inventory);
        handles[1] = euint64.unwrap(s.cash);
    }

    function standingOf(
        address wallet
    ) external view returns (Standing memory result) {
        result = BandarSeason.standingOf(gs, wallet);
        if (!result.finalized && gs.baselineRankFrozen[gs.seasonId][wallet]) {
            result.rankBefore = gs.baselineRanks[gs.seasonId][wallet];
            result.rankAfter = result.rankBefore;
        }
        result.rewardStatus = REWARD_STATUS;
    }

    function ladderRankOf(address wallet) external view returns (int256) {
        return gs.ladderRank[wallet];
    }

    function mirrorInfo() external view returns (Provenance memory info) {
        info.commitment = gs.commitment;
        info.sealedManifestHash = gs.sealedManifestHash;
        info.revealedManifestHash = gs.revealedManifestHash;
        info.sealedURI = gs.sealedManifestURI;
        info.revealedURI = gs.revealedManifestURI;
        info.manifestVerified = gs.manifestVerified;
        info.tapeVerified = gs.tapeVerified;
    }

    function disclosureRequest(
        bytes32 requestId
    ) external view returns (Request memory request, bool consumed) {
        require(gs.requestExists[requestId], "request");
        return (gs.requests[requestId], gs.consumed[requestId]);
    }

    function tapeHandle(uint8 index) external view returns (bytes32 handle) {
        require(index < TAPE_LENGTH, "index");
        return euint32.unwrap(gs.tape[index]);
    }

    function capacityHandle(
        uint8 roundIndex
    ) external view returns (bytes32 handle) {
        require(roundIndex < ROUND_COUNT, "index");
        return euint32.unwrap(gs.draws[roundIndex]);
    }

    function closeDigest(uint8 index) external view returns (bytes32 digest) {
        require(index < TAPE_LENGTH, "index");
        return gs.closeDigests[index];
    }

    function entrants() external view returns (address[] memory wallets) {
        return gs.roster;
    }

    function isEntered(address wallet) external view returns (bool entered) {
        return gs.registered[wallet];
    }

}