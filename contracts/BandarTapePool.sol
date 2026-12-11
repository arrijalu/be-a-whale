// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint32,
    externalEuint32
} from "@fhevm/solidity/lib/FHE.sol";
import {
    GameStorage,
    PoolTapeInput,
    PoolInfo,
    Request,
    POOL_SIZE
} from "./BandarTypes.sol";
import {BandarSchedule} from "./BandarSchedule.sol";

// Tape-pool fairness (FAIRNESS-PRACTICE.md). The operator commits 8
// candidate tapes encrypted; the contract then draws the index with
// FHE.randEuint8(8) and obliviously muxes the selected tape into
// gs.tape. Capacity draws + jitter are generated on-chain too, so the
// operator knows none of the season's hidden values. Selected handles
// are allowThis-only, never ACL'd to the operator, and owner /
// mirrorPublisher cannot enter a pool season (BandarSeason.enter).
library BandarTapePool {
    uint8 private constant SETUP = 0;
    uint8 private constant MIRROR = 4;
    uint32 private constant PRICE_MIN = 25;
    uint32 private constant PRICE_MAX = 400;
    uint32 private constant START_MARK = 100;
    // Disclosure request kinds (existing kinds are 0..9 in BandarSeason /
    // BandarGame): 10 = pool index reveal, 11 = pool candidate opening.
    uint8 private constant KIND_POOL_INDEX = 10;
    uint8 private constant KIND_POOL_TAPE = 11;

    event PoolTapeCommitted(uint8 indexed index, bytes32 manifestDigest);
    event TapeDrawn(bytes32 commitment, bytes32 indexHandle);
    event PoolIndexRevealed(uint8 index);
    event PoolTapeVerified(uint8 indexed index);
    event DisclosureRequested(
        bytes32 indexed requestId,
        uint8 kind,
        address indexed wallet,
        uint8 index
    );

    // Local copies of BandarSeason._request/_verify: importing
    // BandarSeason here would create a library cycle (BandarSeason
    // gates finalizeSeason on pool verification state).
    function _request(
        GameStorage storage gs,
        uint8 kind,
        uint8 index,
        bytes32[] memory handles
    ) internal returns (bytes32 id) {
        bytes32 key = keccak256(abi.encode(
            address(this),
            block.chainid,
            gs.seasonId,
            gs.commitment,
            gs.rulesVersion,
            kind,
            address(0),
            index,
            uint16(0),
            handles
        ));
        require(gs.requestFor[key] == bytes32(0), "requested");
        id = keccak256(abi.encode(key, ++gs.requestNonce));
        Request storage q = gs.requests[id];
        q.kind = kind;
        q.wallet = address(0);
        q.index = index;
        q.handles = handles;
        q.actionIndex = 0;
        q.rulesVersion = gs.rulesVersion;
        gs.requestExists[id] = true;
        gs.requestFor[key] = id;
        emit DisclosureRequested(id, kind, address(0), index);
    }

    function _verify(
        GameStorage storage gs,
        bytes32 id,
        uint8 kind,
        bytes memory cleartext,
        bytes calldata proof
    ) internal {
        require(
            gs.requestExists[id] &&
                !gs.consumed[id] &&
                gs.requests[id].kind == kind &&
                gs.requests[id].rulesVersion == gs.rulesVersion,
            "request"
        );
        FHE.checkSignatures(gs.requests[id].handles, cleartext, proof);
        gs.consumed[id] = true;
    }

    function submitPoolTape(
        GameStorage storage gs,
        uint8 index,
        PoolTapeInput calldata input
    ) external {
        require(msg.sender == gs.owner, "owner");
        require(gs.phase == SETUP, "phase");
        require(!gs.setupImported && !gs.poolDrawn, "imported");
        require(gs.roster.length == 0 && gs.round == 0, "started");
        require(index < POOL_SIZE, "index");
        require(!gs.poolTapeSubmitted[index], "submitted");
        require(input.manifestDigest != bytes32(0), "manifest");
        BandarSchedule._validateSchedule(gs);

        if (!gs.poolMode) {
            gs.poolMode = true;
            gs.setupValid = FHE.asEbool(true);
            FHE.allowThis(gs.setupValid);
        }
        ebool valid = gs.setupValid;
        for (uint8 i; i < 9; ++i) {
            euint32 p = FHE.fromExternal(
                externalEuint32.wrap(input.closes[i]),
                input.inputProof
            );
            gs.poolTapes[index][i] = p;
            FHE.allowThis(p);
            valid = FHE.and(
                valid,
                FHE.and(FHE.ge(p, PRICE_MIN), FHE.le(p, PRICE_MAX))
            );
            if (i == 0) valid = FHE.and(valid, FHE.eq(p, START_MARK));
        }
        gs.setupValid = valid;
        FHE.allowThis(valid);
        gs.poolManifestDigests[index] = input.manifestDigest;
        gs.poolTapeSubmitted[index] = true;
        ++gs.poolSubmitted;
        emit PoolTapeCommitted(index, input.manifestDigest);
    }

    // One-shot, permissionless: randomness is encrypted, so who calls
    // (or re-rolls a fresh season) learns nothing about the pick.
    function drawTape(
        GameStorage storage gs,
        bytes32 salt,
        string calldata sealedURI
    ) external {
        require(gs.phase == SETUP, "phase");
        require(gs.poolMode && gs.poolSubmitted == POOL_SIZE, "pool");
        require(!gs.poolDrawn && !gs.setupImported, "drawn");
        BandarSchedule._validateSchedule(gs);

        euint8 idx = FHE.randEuint8(POOL_SIZE);
        gs.poolIndex = idx;
        FHE.allowThis(idx);
        ebool[8] memory isK;
        for (uint8 k; k < POOL_SIZE; ++k) {
            isK[k] = FHE.eq(idx, k);
            FHE.allowThis(isK[k]);
        }
        for (uint8 i; i < 9; ++i) {
            euint32 selected = gs.poolTapes[0][i];
            for (uint8 k = 1; k < POOL_SIZE; ++k) {
                selected = FHE.select(isK[k], gs.poolTapes[k][i], selected);
            }
            gs.tape[i] = selected;
            FHE.allowThis(selected);
        }
        // Capacity draws [0,200] and signal jitter [0,50] + sign are
        // on-chain random: the operator cannot know or tune them.
        // Bounded rand + fold (201..255 -> 0..54, 51..63 -> 0..12)
        // instead of rem(): measured draw-tx global HCU drops well
        // under the 20M cap; fold bias is disclosed in
        // FAIRNESS-PRACTICE.md (low values twice as likely, mean draw
        // ~84 vs legacy ladder mean 87.5).
        for (uint8 r; r < 8; ++r) {
            euint32 rawDraw = FHE.asEuint32(FHE.randEuint16(256));
            euint32 draw = FHE.select(
                FHE.ge(rawDraw, 201),
                FHE.sub(rawDraw, 201),
                rawDraw
            );
            gs.draws[r] = draw;
            FHE.allowThis(draw);
            euint32 rawJitter = FHE.asEuint32(FHE.randEuint8(64));
            euint32 magnitude = FHE.select(
                FHE.ge(rawJitter, 51),
                FHE.sub(rawJitter, 51),
                rawJitter
            );
            gs.jitterMagnitudes[r] = magnitude;
            FHE.allowThis(magnitude);
            ebool negative = FHE.randEbool();
            gs.jitterSigns[r] = negative;
            FHE.allowThis(negative);
        }

        gs.manifest.longRounds = gs.longRounds;
        gs.manifest.longRoundCount = gs.longRoundCount;
        gs.manifest.normalDuration = gs.normalDuration;
        gs.manifest.longDuration = gs.longDuration;
        gs.manifest.normalActionLimit = gs.normalActionLimit;
        gs.manifest.longActionLimit = gs.longActionLimit;
        gs.manifest.rulesVersion = gs.rulesVersion;
        gs.sealedManifestHash = keccak256(
            abi.encode(gs.poolManifestDigests)
        );
        gs.sealedManifestURI = sealedURI;
        gs.commitmentSalt = salt;

        bytes32[9][8] memory poolHandles;
        for (uint8 k; k < POOL_SIZE; ++k) {
            for (uint8 i; i < 9; ++i) {
                poolHandles[k][i] = euint32.unwrap(gs.poolTapes[k][i]);
            }
        }
        gs.commitmentEnvelope = abi.encode(
            poolHandles,
            gs.poolManifestDigests,
            gs.seasonId,
            block.chainid,
            address(this),
            BandarSchedule._scheduleEncoding(gs)
        );
        gs.commitment = keccak256(abi.encode(
            block.chainid,
            address(this),
            uint8(1), // pool-draw commitment domain (legacy setup = 0)
            gs.tapeId,
            salt,
            gs.commitmentEnvelope
        ));
        gs.poolDrawn = true;
        gs.setupImported = true;
        emit TapeDrawn(gs.commitment, euint8.unwrap(idx));
    }

    function requestPoolReveal(
        GameStorage storage gs
    ) external returns (bytes32 requestId) {
        require(gs.phase == MIRROR && gs.poolMode, "phase");
        require(!gs.poolIndexRevealed, "revealed");
        FHE.makePubliclyDecryptable(gs.poolIndex);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint8.unwrap(gs.poolIndex);
        return _request(gs, KIND_POOL_INDEX, 0, handles);
    }

    function verifyPoolReveal(
        GameStorage storage gs,
        bytes32 requestId,
        uint8 index,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR && gs.poolMode, "phase");
        require(!gs.poolIndexRevealed && index < POOL_SIZE, "index");
        _verify(gs, requestId, KIND_POOL_INDEX, abi.encode(index), proof);
        gs.poolIndexRevealed = true;
        gs.poolIndexPlain = index;
        // Only now does the sealed hash name the selected candidate, so
        // the existing publishMirror check binds the published manifest
        // to the pre-draw commitment set.
        gs.sealedManifestHash = gs.poolManifestDigests[index];
        emit PoolIndexRevealed(index);
    }

    function requestPoolTape(
        GameStorage storage gs,
        uint8 index
    ) external returns (bytes32 requestId) {
        require(gs.phase == MIRROR && gs.poolMode, "phase");
        require(index < POOL_SIZE && !gs.poolTapeVerified[index], "index");
        bytes32[] memory handles = new bytes32[](9);
        for (uint8 i; i < 9; ++i) {
            FHE.makePubliclyDecryptable(gs.poolTapes[index][i]);
            handles[i] = euint32.unwrap(gs.poolTapes[index][i]);
        }
        return _request(gs, KIND_POOL_TAPE, index, handles);
    }

    function verifyPoolTape(
        GameStorage storage gs,
        bytes32 requestId,
        uint8 index,
        uint32[9] calldata closes,
        bytes calldata proof
    ) external {
        require(gs.phase == MIRROR && gs.poolMode, "phase");
        require(index < POOL_SIZE && !gs.poolTapeVerified[index], "index");
        require(gs.requests[requestId].index == index, "request index");
        _verify(gs, requestId, KIND_POOL_TAPE, abi.encode(closes), proof);
        // The selected candidate must equal the published manifest tape.
        if (gs.poolIndexRevealed && index == gs.poolIndexPlain) {
            require(gs.manifestVerified, "manifest");
            for (uint8 i; i < 9; ++i) {
                require(closes[i] == gs.manifest.closes[i], "close");
            }
        }
        gs.poolTapeVerified[index] = true;
        emit PoolTapeVerified(index);
    }

    function poolInfo(
        GameStorage storage gs
    ) external view returns (PoolInfo memory info) {
        info.poolMode = gs.poolMode;
        info.submitted = gs.poolSubmitted;
        info.drawn = gs.poolDrawn;
        info.poolRoot = gs.poolMode && !gs.poolIndexRevealed
            ? gs.sealedManifestHash
            : keccak256(abi.encode(gs.poolManifestDigests));
        info.indexRevealed = gs.poolIndexRevealed;
        info.index = gs.poolIndexPlain;
        info.selectedVerified = gs.poolIndexRevealed &&
            gs.poolTapeVerified[gs.poolIndexPlain];
    }

    function poolManifestDigest(
        GameStorage storage gs,
        uint8 index
    ) external view returns (bytes32) {
        require(index < POOL_SIZE, "index");
        return gs.poolManifestDigests[index];
    }
}
