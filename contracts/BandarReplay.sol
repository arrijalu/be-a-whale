// SPDX-License-Identifier: MIT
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
import {
    GameStorage,
    State,
    Tool,
    ActionRecord,
    RoundSnapshot,
    RoundPlain
} from "./BandarTypes.sol";
import {BandarRankedMath} from "./BandarRankedMath.sol";

library BandarReplay {
    uint32 private constant BPS = 10000;
    uint32 private constant BASE_CAPACITY = 100;
    uint32 private constant BOOST_LIMIT = 20000;
    uint32 private constant BUY_CAP = 1000;
    uint32 private constant CAPACITY_LIMIT = 700;
    uint32 private constant COLLAPSE_FACTOR = 5000;
    uint32 private constant COLLAPSE_THRESHOLD = 9500;
    uint32 private constant FLOAT = 10000;
    uint32 private constant HEAT_CAPACITY_PENALTY = 5;
    uint32 private constant HEAT_DECAY = 40;
    uint32 private constant HEAT_LIMIT = 1000;
    uint32 private constant RESEARCH_LIMIT = 2000;
    uint32 private constant SELL_CAP = 1000;
    uint64 private constant START_CASH = 200000;
    uint8 private constant TOOL_ENCODING = 6;
    uint32 private constant TRADE_ENCODING = 2000;

    function _stateHandles(
            State storage s
        ) private view returns (bytes32[] memory h) {
            h = new bytes32[](13);
            h[0] = euint32.unwrap(s.inventory);
            h[1] = euint64.unwrap(s.cash);
            h[2] = euint32.unwrap(s.buyFill);
            h[3] = euint32.unwrap(s.sellFill);
            h[4] = euint32.unwrap(s.retailCapacity);
            h[5] = euint32.unwrap(s.heat);
            h[6] = euint32.unwrap(s.research);
            h[7] = euint16.unwrap(s.researchRecords);
            h[8] = euint32.unwrap(s.delayNow);
            h[9] = euint32.unwrap(s.delayLater);
            h[10] = euint32.unwrap(s.lockedTrade);
            h[11] = euint8.unwrap(s.lockedTool);
            h[12] = euint32.unwrap(s.crowdPenalty);
        }

    function _verifyState(
            State storage encrypted,
            RoundPlain memory plain,
            bytes calldata proof
        ) private {
            FHE.checkSignatures(_stateHandles(encrypted), abi.encode(plain), proof);
        }

    function _same(
            RoundPlain memory expected,
            RoundPlain memory actual
        ) private pure {
            require(
                keccak256(abi.encode(expected)) == keccak256(abi.encode(actual)),
                "state mismatch"
            );
        }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
            return a < b ? a : b;
        }

    function _replayReady(
            GameStorage storage gs,
            address wallet,
            uint8 r
        ) private view {
            require(gs.registered[wallet], "player");
            require(gs.manifestVerified && gs.tapeVerified, "tape");
            require(r >= 1 && r <= 8, "round");
            require(gs.replayRound[wallet] == r - 1, "replay order");
            require(!gs.replayCompleted[wallet][r], "replayed");
            require(gs.roundCompleted[wallet][r], "not completed");
            require(gs.closeVerified[r - 1], "execution close");
            require(gs.revealedClose[r - 1] != 0, "price");
        }

    function _plainCapacity(
            GameStorage storage gs,
            uint8 r,
            uint32 mature,
            uint32 immediate,
            uint32 research,
            uint32 heat,
            uint32 crowdPenalty
        ) private view returns (uint32) {
            uint256 boost = _min(
                uint256(immediate) + mature + research,
                BOOST_LIMIT
            );
            uint256 capacity = _min(
                (uint256(gs.manifest.draws[r - 1]) + BASE_CAPACITY) *
                    (BPS + boost) / BPS,
                CAPACITY_LIMIT
            );
            return uint32(
                capacity * (BPS - uint256(heat) * HEAT_CAPACITY_PENALTY - crowdPenalty) / BPS
            );
        }

    function _plainActionStateStage(
            GameStorage storage gs,
            address wallet,
            uint8 r,
            RoundPlain memory s,
            Tool memory t,
            uint32 crowdPenalty
        ) private view {
            {
                uint256 positionHeat = s.inventory >= 3000 ? 120 :
                    s.inventory >= 2000 ? 60 : s.inventory >= 1000 ? 20 : 0;
                s.heat = uint32(_min(
                    uint256(s.heat) + positionHeat + t.toolHeat,
                    HEAT_LIMIT
                ));
            }
            s.research = uint32(_min(
                uint256(s.research) * t.growth / BPS + t.researchAdd,
                RESEARCH_LIMIT
            ));
            s.crowdPenalty = crowdPenalty;
            s.retailCapacity = _plainCapacity(
                gs, r, gs.replayMature[wallet],
                uint32(_min(uint256(gs.replayBoost[wallet]) + t.immediate, BOOST_LIMIT)),
                s.research, s.heat,
                crowdPenalty
            );
        }

    function _plainActionTradeStage(
            GameStorage storage gs,
            uint8 r,
            RoundPlain memory s,
            uint32 rawTrade,
            // cash in high bits, feeDue (<=400) in low 16 bits: stack fit.
            uint256 cashFee,
            address wallet
        ) private view {
            uint256 cash = cashFee >> 16;
            uint256 feeDue = cashFee & 0xffff;
            {
                uint32 x = uint32(_min(rawTrade, TRADE_ENCODING));
                uint32 buy = x > BUY_CAP ? x - BUY_CAP : 0;
                uint32 sell = x < SELL_CAP ? SELL_CAP - x : 0;
                uint256 price = gs.revealedClose[r - 1];

                s.buyFill = uint32(_min(
                    _min(buy, _min(cash / price, BUY_CAP)),
                    FLOAT - s.inventory
                ));
                uint32 soldBefore = gs.replaySold[wallet];
                uint32 remaining = s.retailCapacity > soldBefore
                    ? s.retailCapacity - soldBefore : 0;
                s.sellFill = uint32(_min(
                    _min(sell, s.inventory), remaining
                ));
            }

            s.inventory = s.inventory - s.sellFill + s.buyFill;
            uint256 price = gs.revealedClose[r - 1];
            uint256 proceeds = uint256(s.sellFill) * (price * 102 / 100);
            uint256 nextCash = cash - uint256(s.buyFill) * price +
                proceeds - _min(feeDue, proceeds);
            require(nextCash <= type(uint64).max, "cash overflow");
            s.cash = uint64(nextCash);
        }

    function _plainAction(
            GameStorage storage gs,
            address wallet,
            uint8 r,
            RoundPlain memory s,
            uint32 rawTrade,
            uint8 rawTool,
            uint32 crowdPenalty
        ) private view returns (RoundPlain memory, Tool memory t) {
            t = BandarRankedMath._table(rawTool <= TOOL_ENCODING ? rawTool : 0);
            uint256 cash;
            uint256 feeDue;
            {
                uint256 feeUpfront = _min(uint256(s.cash), t.fee);
                cash = uint256(s.cash) - feeUpfront;
                feeDue = uint256(t.fee) - feeUpfront;
            }

            _plainActionStateStage(gs, wallet, r, s, t, crowdPenalty);
            _plainActionTradeStage(
                gs, r, s, rawTrade, (cash << 16) | feeDue, wallet
            );

            s.researchRecords += t.recordAdd;
            s.lockedTrade = rawTrade;
            s.lockedTool = rawTool;
            return (s, t);
        }

    function _verifyAction(
            ActionRecord storage record,
            RoundPlain memory plain,
            bytes calldata proof
        ) private {
            bytes32[] memory stateHandles = _stateHandles(record.state);
            bytes32[] memory handles = new bytes32[](16);
            for (uint256 i; i < 13; ++i) handles[i] = stateHandles[i];
            handles[13] = euint32.unwrap(record.requestedBuy);
            handles[14] = euint32.unwrap(record.requestedSell);
            handles[15] = euint8.unwrap(record.requestedTool);

            uint32 x = uint32(_min(plain.lockedTrade, TRADE_ENCODING));
            uint32 buy = x > BUY_CAP ? x - BUY_CAP : 0;
            uint32 sell = x < SELL_CAP ? SELL_CAP - x : 0;
            FHE.checkSignatures(
                handles,
                abi.encode(plain, buy, sell, plain.lockedTool),
                proof
            );
        }

    function replayInitialize(
            GameStorage storage gs,
            address wallet,
            uint8 r,
            RoundPlain calldata plain,
            bytes calldata proof
        ) public {
            _replayReady(gs, wallet, r);
            require(gs.roundInitialized[wallet][r], "initialization");
            require(!gs.replayInitialized[wallet][r], "initialized");

            RoundPlain memory s;
            if (r == 1) {
                s.cash = START_CASH;
                s.lockedTrade = 1000;
            } else {
                s = gs.replayState[wallet];
            }
            s.heat = s.heat > HEAT_DECAY ? s.heat - HEAT_DECAY : 0;
            s.buyFill = 0;
            s.sellFill = 0;
            s.retailCapacity = 0;
            s.crowdPenalty = 0;
            s.lockedTrade = 1000;
            s.lockedTool = 0;

            uint256 factor = BPS;
            if (
                r > 1 &&
                uint256(gs.revealedClose[r - 1]) * BPS <=
                uint256(gs.revealedClose[r - 2]) * COLLAPSE_THRESHOLD
            ) {
                factor = COLLAPSE_FACTOR;
            }

            _same(s, plain);
            _verifyState(gs.roundInitialState[wallet][r], plain, proof);
            gs.replayMature[wallet] = uint32(uint256(s.delayNow) * factor / BPS);
            gs.replayNewDelay1[wallet] = 0;
            gs.replayNewDelay2[wallet] = 0;
            gs.replaySold[wallet] = 0;
            gs.replayBoost[wallet] = 0;
            gs.replayState[wallet] = s;
            gs.replayInitialized[wallet][r] = true;
        }

    function replayAction(
            GameStorage storage gs,
            address wallet,
            uint8 r,
            uint16 index,
            RoundPlain calldata plain,
            bytes calldata proof
        ) public {
            _replayReady(gs, wallet, r);
            require(gs.replayInitialized[wallet][r], "initialization");
            require(index == gs.replayActionCount[wallet][r] + 1, "action order");
            require(index <= gs.actionCounts[wallet][r], "action count");
            require(index <= BandarRankedMath._actionLimit(gs, r) && index <= 60, "budget");

            ActionRecord storage record = gs.actionRecords[wallet][r][index];
            require(record.actionIndex == index, "record index");
            require(
                record.submittedAt >= gs.openedAt[r - 1] &&
                record.submittedAt < gs.lockAt[r - 1],
                "action time"
            );
            if (index > 1) {
                require(
                    record.submittedAt >=
                        gs.actionRecords[wallet][r][index - 1].submittedAt,
                    "time order"
                );
            }

            (RoundPlain memory expected, Tool memory t) = _plainAction(
                gs, wallet, r, gs.replayState[wallet],
                plain.lockedTrade, plain.lockedTool, plain.crowdPenalty
            );
            _same(expected, plain);
            _verifyAction(record, plain, proof);

            gs.replayNewDelay1[wallet] = uint32(_min(
                uint256(gs.replayNewDelay1[wallet]) + t.newDelay1,
                BOOST_LIMIT
            ));
            gs.replayNewDelay2[wallet] = uint32(_min(
                uint256(gs.replayNewDelay2[wallet]) + t.newDelay2,
                BOOST_LIMIT
            ));
            gs.replaySold[wallet] += expected.sellFill;
            gs.replayBoost[wallet] = uint32(_min(
                uint256(gs.replayBoost[wallet]) + t.immediate, BOOST_LIMIT
            ));
            gs.replayState[wallet] = expected;
            gs.replayActionCount[wallet][r] = index;
        }

    function replayComplete(
            GameStorage storage gs,
            address wallet,
            uint8 r,
            RoundPlain calldata plain,
            bytes calldata proof
        ) public {
            _replayReady(gs, wallet, r);
            require(gs.replayInitialized[wallet][r], "initialization");
            uint16 count = gs.actionCounts[wallet][r];
            require(gs.replayActionCount[wallet][r] == count, "missing actions");
            require(count <= BandarRankedMath._actionLimit(gs, r) && count <= 60, "budget");

            RoundSnapshot storage snapshot = gs.roundHistory[wallet][r - 1];
            require(snapshot.actionCount == count, "snapshot count");
            require(snapshot.completedAt >= gs.lockAt[r - 1], "completion time");

            RoundPlain memory s = gs.replayState[wallet];
            if (count == 0) {
                s.buyFill = 0;
                s.sellFill = 0;
                s.lockedTrade = 1000;
                s.lockedTool = 0;
                s.crowdPenalty = plain.crowdPenalty;
                s.retailCapacity = _plainCapacity(
                    gs, r, gs.replayMature[wallet], 0, s.research, s.heat,
                    plain.crowdPenalty
                );
            }
            s.delayNow = uint32(_min(
                uint256(s.delayLater) + gs.replayNewDelay1[wallet],
                BOOST_LIMIT
            ));
            s.delayLater = gs.replayNewDelay2[wallet];
            _same(s, plain);
            _verifyState(snapshot.state, plain, proof);

            gs.replayState[wallet] = s;
            gs.replayCompleted[wallet][r] = true;
            gs.replayRound[wallet] = r;
            if (r == 8) ++gs.replayCount;
        }

}
