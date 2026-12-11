pragma solidity ^0.8.24;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint32,
    euint64,
    externalEuint8,
    externalEuint32,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {
    Config,
    GameStorage,
    SetupInput,
    State,
    Request,
    Manifest,
    ActionRecord,
    RoundSnapshot,
    RoundPlain,
    Standing,
    RULES_VERSION,
    NORMAL_ROUND_ACTION_LIMIT,
    LONG_ROUND_ACTION_LIMIT,
    ROUND_KIND_NORMAL,
    ROUND_KIND_LONG,
    MODE_PRACTICE
} from "./BandarTypes.sol";
import {BandarRankedMath} from "./BandarRankedMath.sol";
import {BandarSchedule} from "./BandarSchedule.sol";
import {BandarReplay} from "./BandarReplay.sol";
import {BandarScoring} from "./BandarScoring.sol";

library BandarSeason {
    uint64 private constant START_CASH = 200000;
    uint32 private constant START_MARK = 100;
    uint8 private constant ROUNDS = 8;
    uint8 private constant TAPE_LENGTH = 9;
    uint32 private constant PRICE_MIN = 25;
    uint32 private constant PRICE_MAX = 400;
    uint32 private constant BPS = 10000;
    uint32 private constant DRAW_MAX = 200;
    uint32 private constant COLLAPSE_THRESHOLD = 9500;
    uint32 private constant COLLAPSE_FACTOR = 5000;
    uint32 private constant INVENTORY_MARK_FACTOR = 9500; // next-season mark (95%); live S9/S10 deployments stay 7500
    uint16 private constant MAX_PLAYERS = 128;
    uint32 private constant SIGNAL_THIN = 350;
    uint32 private constant SIGNAL_THICK = 700;
    string private constant REWARD_STATUS = unicode"Unfunded · no payout";

    uint8 private constant SETUP = 0;
    uint8 private constant OPENING = 1;
    uint8 private constant SUBMIT = 2;
    uint8 private constant LOCKED = 3;
    uint8 private constant MIRROR = 4;
    uint8 private constant FINALIZED = 5;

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
    event CloseVerified(uint8 indexed index, uint32 close);
    event BucketPublished(address indexed wallet, uint8 indexed round, uint8 bucket);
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
    event SeasonFinalized(uint32 indexed seasonId);

    function _owner(GameStorage storage gs) internal view {
        require(msg.sender == gs.owner, "owner");
    }

    function _phase(GameStorage storage gs, uint8 p) internal view {
        require(gs.phase == p, "phase");
    }

    function _transition(GameStorage storage gs, uint8 p) internal {
        gs.phase = p;
        emit PhaseChanged(p, gs.round);
    }

    function _request(
        GameStorage storage gs,
        uint8 kind,
        address wallet,
        uint8 index,
        bytes32[] memory handles
    ) internal returns (bytes32) {
        return _request(gs, kind, wallet, index, 0, handles);
    }

    function _request(
        GameStorage storage gs,
        uint8 kind,
        address wallet,
        uint8 index,
        uint16 actionIndex,
        bytes32[] memory handles
    ) internal returns (bytes32 id) {
        bytes32 key = keccak256(abi.encode(
            address(this),
            block.chainid,
            gs.seasonId,
            gs.commitment,
            gs.rulesVersion,
            kind,
            wallet,
            index,
            actionIndex,
            handles
        ));
        require(gs.requestFor[key] == bytes32(0), "requested");
        id = keccak256(abi.encode(key, ++gs.requestNonce));

        Request storage q = gs.requests[id];
        q.kind = kind;
        q.wallet = wallet;
        q.index = index;
        q.handles = handles;
        q.actionIndex = actionIndex;
        q.rulesVersion = gs.rulesVersion;

        gs.requestExists[id] = true;
        gs.requestFor[key] = id;
        emit DisclosureRequested(id, kind, wallet, index);
    }

    function _verify(
    GameStorage storage gs,
    bytes32 id,
    uint8 kind,
    bytes memory cleartext,
    bytes memory proof
) internal {
    require(
        gs.requestExists[id] &&
            !gs.consumed[id] &&
            gs.requests[id].kind == kind &&
            gs.requests[id].rulesVersion == gs.rulesVersion,
        "request"
    );

    // Standing results are recomputed and verified entirely on-chain by
    // BandarScoring.finalizeStanding and submitStanding.
    if (kind != 6) {
        FHE.checkSignatures(gs.requests[id].handles, cleartext, proof);
    }

    gs.consumed[id] = true;
}

    // Config is copied into GameStorage by the host before setup import.
    // Its defaults are supplied by Config construction, not by deadlines.
    

    

    struct SetupImportHandles {
        bytes32[9] closes;
        bytes32[8] draws;
        bytes32[8] magnitudes;
        bytes32[8] signs;
    }

    function _submitSetupCloses(
        GameStorage storage gs,
        SetupInput calldata input,
        SetupImportHandles memory handles
    ) internal returns (ebool valid) {
        valid = FHE.asEbool(true);

        for (uint8 i; i < TAPE_LENGTH; ++i) {
            euint32 p = FHE.fromExternal(
                externalEuint32.wrap(input.closes[i]),
                input.inputProof
            );
            gs.tape[i] = p;
            FHE.allowThis(p);
            handles.closes[i] = input.closes[i];

            valid = FHE.and(
                valid,
                FHE.and(FHE.ge(p, PRICE_MIN), FHE.le(p, PRICE_MAX))
            );
            if (i == 0) {
                valid = FHE.and(valid, FHE.eq(p, START_MARK));
            }
            gs.closeDigests[i] = input.closeDigests[i];
        }
    }

    function _submitSetupDraws(
        GameStorage storage gs,
        SetupInput calldata input,
        SetupImportHandles memory handles,
        ebool valid
    ) internal returns (ebool) {
        for (uint8 i; i < ROUNDS; ++i) {
            euint32 d = FHE.fromExternal(
                externalEuint32.wrap(input.draws[i]),
                input.inputProof
            );
            gs.draws[i] = d;
            FHE.allowThis(d);
            handles.draws[i] = input.draws[i];
            valid = FHE.and(valid, FHE.le(d, DRAW_MAX));
        }

        return valid;
    }

    function _submitSetupJitter(
        GameStorage storage gs,
        SetupInput calldata input,
        SetupImportHandles memory handles,
        ebool valid
    ) internal returns (ebool) {
        for (uint8 i; i < ROUNDS; ++i) {
            euint32 magnitude = FHE.fromExternal(
                externalEuint32.wrap(input.jitterMagnitudes[i]),
                input.inputProof
            );
            euint8 sign = FHE.fromExternal(
                externalEuint8.wrap(input.jitterSigns[i]),
                input.inputProof
            );
            ebool negative = FHE.eq(sign, 1);

            gs.jitterMagnitudes[i] = magnitude;
            gs.jitterSigns[i] = negative;
            FHE.allowThis(magnitude);
            FHE.allowThis(negative);
            handles.magnitudes[i] = input.jitterMagnitudes[i];
            handles.signs[i] = input.jitterSigns[i];

            valid = FHE.and(
                valid,
                FHE.and(FHE.le(magnitude, 50), FHE.le(sign, 1))
            );
        }

        return valid;
    }

    function _submitSetupManifest(
        GameStorage storage gs,
        SetupInput calldata input
    ) internal {
        // Publication verifies these fields against the sealed manifest.
        gs.manifest.longRounds = gs.longRounds;
        gs.manifest.longRoundCount = gs.longRoundCount;
        gs.manifest.normalDuration = gs.normalDuration;
        gs.manifest.longDuration = gs.longDuration;
        gs.manifest.normalActionLimit = gs.normalActionLimit;
        gs.manifest.longActionLimit = gs.longActionLimit;
        gs.manifest.rulesVersion = gs.rulesVersion;

        gs.sealedManifestHash = input.manifestDigest;
        gs.multiplierDigest = input.multiplierDigest;
        gs.commitmentSalt = input.salt;
        gs.sealedManifestURI = input.sealedURI;
    }

    function _submitSetupEnvelope(
        GameStorage storage gs,
        SetupInput calldata input,
        SetupImportHandles memory handles
    ) internal {
        gs.commitmentEnvelope = abi.encode(
            handles.closes,
            handles.draws,
            handles.magnitudes,
            handles.signs,
            input.closeDigests,
            input.manifestDigest,
            input.multiplierDigest,
            gs.seasonId,
            block.chainid,
            address(this),
            BandarSchedule._scheduleEncoding(gs)
        );
    }

    function _submitSetupCommitment(
        GameStorage storage gs,
        SetupInput calldata input
    ) internal {
        gs.commitment = keccak256(abi.encode(
            block.chainid,
            address(this),
            uint8(0),
            gs.tapeId,
            input.salt,
            gs.commitmentEnvelope
        ));
        gs.setupImported = true;
    }

    function submitSetup(
        GameStorage storage gs,
        SetupInput calldata input
    ) external {
        _owner(gs);
        _phase(gs, SETUP);
        require(!gs.poolMode, "pool season");
        require(!gs.setupImported, "imported");
        require(gs.roster.length == 0, "enrollment started");
        require(gs.round == 0, "started");
        BandarSchedule._validateSchedule(gs);

        SetupImportHandles memory handles;
        ebool valid = _submitSetupCloses(gs, input, handles);
        valid = _submitSetupDraws(gs, input, handles, valid);
        valid = _submitSetupJitter(gs, input, handles, valid);

        gs.setupValid = valid;
        FHE.allowThis(valid);

        _submitSetupManifest(gs, input);
        _submitSetupEnvelope(gs, input, handles);
        _submitSetupCommitment(gs, input);

        emit SetupSubmitted(gs.commitment, ebool.unwrap(valid));
    }

    

    function requestSetupValidation(
        GameStorage storage gs
    ) external returns (bytes32 requestId) {
        _phase(gs, SETUP);
        require(gs.setupImported, "setup");
        BandarSchedule._requireFrozenSchedule(gs);

        FHE.makePubliclyDecryptable(gs.setupValid);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(gs.setupValid);
        return _request(gs, 0, address(0), 0, handles);
    }

    function sealSetup(
        GameStorage storage gs,
        bytes32 requestId,
        bool valid,
        bytes calldata proof
    ) external {
        _owner(gs);
        _phase(gs, SETUP);
        require(
            gs.setupImported && gs.roster.length != 0 && valid,
            "setup"
        );
        BandarSchedule._requireFrozenSchedule(gs);
        require(
            gs.requests[requestId].wallet == address(0) &&
                gs.requests[requestId].index == 0 &&
                gs.requests[requestId].actionIndex == 0,
            "boundary"
        );

        _verify(gs, requestId, 0, abi.encode(valid), proof);
        BandarRankedMath.initializePlayers(gs);

        emit SetupSealed(gs.commitment);
        _transition(gs, OPENING);
    }

    function enter(GameStorage storage gs, bool mirrorConsent) external {
        _phase(gs, SETUP);
        require(gs.setupImported, "setup");
        BandarSchedule._requireFrozenSchedule(gs);
        require(
            !gs.registered[msg.sender] && gs.roster.length < MAX_PLAYERS,
            "entry"
        );
        require(mirrorConsent, "consent");
        // Pool seasons: operator knows the candidate set, so owner and
        // mirror publisher may not hold a seat (FAIRNESS-PRACTICE.md).
        require(
            !gs.poolMode ||
                (msg.sender != gs.owner &&
                    msg.sender != gs.mirrorPublisher),
            "operator seat"
        );
        // Practice never takes (or is blocked by) the ranked lock.
        require(
            gs.mode == MODE_PRACTICE ||
                !gs.rankedSeasonActive[msg.sender],
            "ranked season"
        );
        require(
            !gs.baselineRankFrozen[gs.seasonId][msg.sender] &&
                !gs.rankUpdated[gs.seasonId][msg.sender],
            "season enrollment"
        );

        gs.baselineRanks[gs.seasonId][msg.sender] = gs.ladderRank[msg.sender];
        gs.baselineRankFrozen[gs.seasonId][msg.sender] = true;
        if (gs.mode != MODE_PRACTICE) {
            gs.activeRankedSeason[msg.sender] = gs.seasonId;
            gs.rankedSeasonActive[msg.sender] = true;
        }
        gs.registered[msg.sender] = true;
        gs.roster.push(msg.sender);
        emit Entered(msg.sender, mirrorConsent);
    }

    function _roundKind(
        GameStorage storage gs,
        uint8 round
    ) internal view returns (uint8) {
        require(round >= 1 && round <= ROUNDS, "round");
        for (uint8 i; i < gs.longRoundCount; ++i) {
            if (gs.longRounds[i] == round) return ROUND_KIND_LONG;
        }
        return ROUND_KIND_NORMAL;
    }

    // Called in the same transaction that verifies the execution close.
    function _openRound(GameStorage storage gs, uint8 round) internal {
        require(round >= 1 && round <= ROUNDS, "round");
        require(gs.closeVerified[round - 1], "execution close");
        require(!gs.roundOpened[round - 1], "opened");
        if (round > 1) {
            require(
                gs.roundClosed[round - 2] &&
                    gs.closeFinalizedAt[round - 2] == block.timestamp,
                "previous close"
            );
        }
        BandarSchedule._requireFrozenSchedule(gs);

        uint8 kind = _roundKind(gs, round);
        uint32 duration = kind == ROUND_KIND_LONG
            ? gs.longDuration
            : gs.normalDuration;
        uint256 deadline = block.timestamp + uint256(duration);
        require(deadline <= type(uint64).max, "timestamp overflow");

        gs.round = round;
        gs.resolved = 0;
        gs.openedAt[round - 1] = uint64(block.timestamp);
        gs.lockAt[round - 1] = uint64(deadline);
        gs.roundOpened[round - 1] = true;

        emit RoundOpened(
            round,
            kind,
            uint64(block.timestamp),
            uint64(deadline),
            kind == ROUND_KIND_LONG ? gs.longActionLimit : gs.normalActionLimit
        );
        _transition(gs, SUBMIT);
    }

    function requestOpening(
        GameStorage storage gs
    ) external returns (bytes32 requestId) {
        _phase(gs, OPENING);
        FHE.makePubliclyDecryptable(gs.tape[0]);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(gs.tape[0]);
        return _request(gs, 1, address(0), 0, handles);
    }

    function finalizeOpening(
        GameStorage storage gs,
        bytes32 requestId,
        uint32 close,
        bytes32 salt,
        bytes calldata proof
    ) external {
        _phase(gs, OPENING);
        require(gs.round == 0 && !gs.closeVerified[0], "opened");
        require(close == START_MARK, "opening");
        require(
            gs.requests[requestId].wallet == address(0) &&
                gs.requests[requestId].index == 0 &&
                gs.requests[requestId].actionIndex == 0,
            "boundary"
        );
        // Pool mode: pick unknown at commit time, no salt digest exists;
        // the decryption proof on the selected handle binds the close.
        require(
            gs.poolMode ||
                keccak256(abi.encode(gs.seasonId, uint8(0), close, salt)) ==
                gs.closeDigests[0],
            "digest"
        );

        _verify(gs, requestId, 1, abi.encode(close), proof);
        gs.revealedClose[0] = close;
        gs.closeVerified[0] = true;

        emit CloseVerified(0, close);
        _openRound(gs, 1);
    }

// === V4SEASON PART2 ===
    function lockRound(GameStorage storage gs) external {
        _phase(gs, SUBMIT);
        uint8 r = gs.round;
        require(r >= 1 && r <= ROUNDS, "round");
        require(gs.roundOpened[r - 1] && !gs.roundClosed[r - 1], "round");
        require(block.timestamp >= gs.lockAt[r - 1], "early");
        _transition(gs, LOCKED);
    }

    function requestClose(
        GameStorage storage gs
    ) external returns (bytes32 requestId) {
        _phase(gs, LOCKED);
        uint8 r = gs.round;
        require(r >= 1 && r <= ROUNDS, "round");
        require(!gs.closeVerified[r], "verified");
        FHE.makePubliclyDecryptable(gs.tape[r]);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(gs.tape[r]);
        return _request(gs, 2, address(0), r, handles);
    }

    function finalizeClose(
        GameStorage storage gs,
        bytes32 requestId,
        uint32 close,
        bytes32 salt,
        bytes calldata proof
    ) external {
        _phase(gs, LOCKED);
        uint8 r = gs.round;
        require(r >= 1 && r <= ROUNDS, "round");
        require(!gs.closeVerified[r], "verified");
        require(close >= PRICE_MIN && close <= PRICE_MAX, "close");
        require(
            gs.requests[requestId].wallet == address(0) &&
                gs.requests[requestId].index == r &&
                gs.requests[requestId].actionIndex == 0,
            "boundary"
        );
        require(
            gs.poolMode ||
                keccak256(abi.encode(gs.seasonId, r, close, salt)) ==
                gs.closeDigests[r],
            "digest"
        );

        _verify(gs, requestId, 2, abi.encode(close), proof);
        gs.revealedClose[r] = close;
        gs.closeVerified[r] = true;
        emit CloseVerified(r, close);

        for (uint256 i; i < gs.roster.length; ++i) {
            require(gs.roundCompleted[gs.roster[i]][r], "players");
        }

        gs.roundClosed[r - 1] = true;
        gs.closeFinalizedAt[r - 1] = uint64(block.timestamp);

        if (r < ROUNDS) {
            _openRound(gs, r + 1);
        } else {
            _transition(gs, MIRROR);
        }
    }

    function completePlayerRound(
        GameStorage storage gs,
        address wallet
    ) external {
        require(gs.phase == SUBMIT || gs.phase == LOCKED, "phase");
        require(gs.round >= 1 && gs.round <= ROUNDS, "round");
        BandarRankedMath.settleMissing(gs, wallet);
    }

    function requestBucket(
        GameStorage storage gs,
        address wallet,
        uint8 round
    ) external returns (bytes32 requestId) {
        require(gs.phase == LOCKED || gs.phase == MIRROR, "phase");
        require(gs.registered[wallet], "player");
        require(round >= 1 && round <= ROUNDS, "round");
        require(gs.roundClosed[round - 1], "closed");
        require(gs.roundCompleted[wallet][round], "complete");
        require(!gs.bucketPublished[wallet][round - 1], "published");

        State storage s = gs.roundHistory[wallet][round - 1].state;
        FHE.makePubliclyDecryptable(s.retailCapacity);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(s.retailCapacity);
        return _request(gs, 3, wallet, round, handles);
    }

    function publishBucket(
    GameStorage storage gs,
    bytes32 requestId,
    uint32 capacity,
    bytes calldata proof
) external {
    Request storage q = gs.requests[requestId];
    require(q.wallet == msg.sender, "wallet");
    uint8 round = q.index;
    require(round >= 1 && round <= ROUNDS, "round");

    _verify(gs, requestId, 3, abi.encode(capacity), proof);

    uint8 bucket = capacity >= 900 ? 9 : uint8(capacity / 100);
    gs.publicBuckets[msg.sender][round - 1] = bucket;
    gs.bucketPublished[msg.sender][round - 1] = true;
    emit BucketPublished(msg.sender, round, bucket);
}

    function publishMirror(
        GameStorage storage gs,
        bytes32 manifestHash,
        string calldata uri,
        Manifest calldata manifest
    ) external {
        require(gs.phase == MIRROR, "phase");
        require(msg.sender == gs.mirrorPublisher, "publisher");
        require(manifestHash == gs.sealedManifestHash, "manifest");
        require(
            keccak256(BandarSchedule._scheduleEncoding(gs)) ==
                keccak256(abi.encode(
                    manifest.longRounds,
                    manifest.longRoundCount,
                    manifest.normalDuration,
                    manifest.longDuration,
                    manifest.normalActionLimit,
                    manifest.longActionLimit,
                    manifest.rulesVersion
                )),
            "schedule"
        );

        gs.manifest = manifest;
        gs.revealedManifestHash = manifestHash;
        gs.revealedManifestURI = uri;
        gs.manifestVerified = true;
        emit MirrorPublished(manifestHash, uri);
    }

    function requestTapeOpening(
        GameStorage storage gs,
        uint8 kind,
        uint8 index
    ) external returns (bytes32 requestId) {
        require(gs.phase == MIRROR, "phase");
        // Pool mode: draws/jitter are on-chain random, so the steward
        // must open them BEFORE it can publish a truthful manifest.
        require(gs.manifestVerified || gs.poolMode, "manifest");
        require(kind == 0 || kind == 1 || kind == 2, "kind");
        require(
            (kind == 0 && index < 9) ||
                (kind == 1 && index < 8) ||
                (kind == 2 && index < 8),
            "index"
        );

        bytes32 handle;
        if (kind == 0) {
            handle = euint32.unwrap(gs.tape[index]);
        } else if (kind == 1) {
            handle = euint32.unwrap(gs.draws[index]);
        } else {
            handle = euint32.unwrap(gs.jitterMagnitudes[index]);
        }
        FHE.makePubliclyDecryptable(
            kind == 0
                ? gs.tape[index]
                : kind == 1
                    ? gs.draws[index]
                    : gs.jitterMagnitudes[index]
        );
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = handle;
        return _request(gs, 5, address(0), index, handles);
    }

    function verifyTapeOpening(
        GameStorage storage gs,
        bytes32 requestId,
        uint8 kind,
        uint8 index,
        uint32 value,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR, "phase");
        require(gs.requests[requestId].index == index, "index");
        require(kind <= 2, "kind");
        require(!gs.tapeItemVerified[kind][index], "verified");

        _verify(gs, requestId, 5, abi.encode(value), proof);
        if (kind == 0) {
            require(index < 9 && value == gs.manifest.closes[index], "close");
        } else if (kind == 1) {
            require(index < 8 && value == gs.manifest.draws[index], "draw");
        } else {
            require(
                index < 8 && value == gs.manifest.jitterMagnitudes[index],
                "jitter"
            );
        }

        gs.tapeItemVerified[kind][index] = true;
        ++gs.tapeVerifiedCount;
        if (gs.tapeVerifiedCount == 25) gs.tapeVerified = true;
        emit TapeOpeningVerified(kind, index);
    }

    function replayInitialize(
        GameStorage storage gs,
        uint8 round,
        RoundPlain calldata plain,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR, "phase");
        BandarReplay.replayInitialize(
            gs,
            msg.sender,
            round,
            plain,
            proof
        );
    }

    function replayAction(
        GameStorage storage gs,
        uint8 round,
        uint16 actionIndex,
        RoundPlain calldata plain,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR, "phase");
        BandarReplay.replayAction(
            gs,
            msg.sender,
            round,
            actionIndex,
            plain,
            proof
        );
    }

    function replayComplete(
        GameStorage storage gs,
        uint8 round,
        RoundPlain calldata plain,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR, "phase");
        BandarReplay.replayComplete(
            gs,
            msg.sender,
            round,
            plain,
            proof
        );
        emit PlayerRoundVerified(msg.sender, round);
    }

    function requestStanding(
        GameStorage storage gs,
        address wallet
    ) external returns (bytes32 requestId) {
        require(gs.phase == MIRROR, "phase");
        require(gs.registered[wallet], "player");
        require(gs.replayRound[wallet] == ROUNDS, "replay");
        require(!gs.finalized[wallet], "finalized");
        bytes32[] memory handles = new bytes32[](0);
        return _request(gs, 6, wallet, ROUNDS, handles);
    }

    function submitStanding(
        GameStorage storage gs,
        bytes32 requestId,
        Standing calldata expected
    ) external {
        require(gs.phase == MIRROR, "phase");
        Request storage q = gs.requests[requestId];
        require(q.kind == 6 && q.wallet == msg.sender, "request");
        require(!gs.finalized[msg.sender], "finalized");

        _verify(gs, requestId, 6, abi.encode(expected), "");
        BandarScoring.finalizeStanding(gs, msg.sender);

        Standing storage actual = gs.standings[msg.sender];
        require(expected.value == actual.value, "value");
        require(expected.profit == actual.profit, "profit");
        require(expected.points == actual.points, "points");
        require(expected.rankBefore == actual.rankBefore, "rank before");
        require(expected.rankAfter == actual.rankAfter, "rank after");
        emit StandingVerified(
            msg.sender,
            actual.value,
            actual.profit,
            actual.points,
            actual.rankBefore,
            actual.rankAfter
        );
    }

    function standingOf(
        GameStorage storage gs,
        address wallet
    ) external view returns (Standing memory) {
        return gs.standings[wallet];
    }

    function finalizeSeason(GameStorage storage gs) external {
        _phase(gs, MIRROR);
        require(gs.manifestVerified && gs.tapeVerified, "reveal");
        require(gs.tapeVerifiedCount == 25, "tape items");
        require(
            !gs.poolMode ||
                (gs.poolIndexRevealed &&
                    gs.poolTapeVerified[gs.poolIndexPlain]),
            "pool reveal"
        );
        require(gs.standingsCount == gs.roster.length, "standings");
        require(gs.replayCount == gs.roster.length, "replays");

        for (uint8 i; i < ROUNDS; ++i) {
            require(gs.closeVerified[i] && gs.roundClosed[i], "closes");
        }
        for (uint256 i; i < gs.roster.length; ++i) {
            address wallet = gs.roster[i];
            require(gs.finalized[wallet], "player");
            require(gs.replayRound[wallet] == ROUNDS, "replay");
            require(gs.standings[wallet].finalized, "standing");
        }

        _transition(gs, FINALIZED);
        emit SeasonFinalized(gs.seasonId);
    }

}