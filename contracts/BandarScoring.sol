// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    GameStorage,
    Standing,
    RoundPlain,
    MODE_LIQUIDATION,
    MODE_PRACTICE,
    RANKED_MARK_BPS,
    LIQUIDATION_MARK_BPS
} from "./BandarTypes.sol";

library BandarScoring {
    uint32 private constant BPS = 10000;
    uint64 private constant START_CASH = 200000;

    function _terminal(
            RoundPlain memory s,
            uint32 finalClose,
            uint32 markBps
        ) public pure returns (uint64 value, int256 profit, uint64 points) {
            uint256 balance = uint256(s.cash) +
                uint256(s.inventory) * finalClose * markBps / BPS;
            require(balance <= type(uint64).max, "balance overflow");
            value = uint64(balance);
            profit = int256(balance) - int256(uint256(START_CASH));
            points = profit > 0 ? uint64(uint256(profit)) : 0;
        }

    function finalizeStanding(
            GameStorage storage gs,
            address wallet
        ) public {
            require(gs.registered[wallet], "player");
            require(gs.manifestVerified && gs.tapeVerified, "tape");
            require(
                gs.replayRound[wallet] == 8 &&
                gs.replayCompleted[wallet][8],
                "replay incomplete"
            );
            require(gs.closeVerified[8] && gs.revealedClose[8] != 0, "final close");
            require(gs.baselineRankFrozen[gs.seasonId][wallet], "baseline");
            require(!gs.rankUpdated[gs.seasonId][wallet], "rank updated");
            require(!gs.finalized[wallet], "finalized");
            // Practice standings are display-only: no ranked lock was
            // taken at enter(), and none is released here.
            require(
                gs.mode == MODE_PRACTICE ||
                    (gs.rankedSeasonActive[wallet] &&
                        gs.activeRankedSeason[wallet] == gs.seasonId),
                "ranked season"
            );

            Standing storage standing = gs.standings[wallet];
            (uint64 value, int256 profit, uint64 points) =
                _terminal(
                    gs.replayState[wallet],
                    gs.revealedClose[8],
                    gs.mode == MODE_LIQUIDATION
                        ? LIQUIDATION_MARK_BPS
                        : RANKED_MARK_BPS
                );
            int256 beforeRank = gs.baselineRanks[gs.seasonId][wallet];
            int256 afterRank = beforeRank;
            if (gs.mode != MODE_PRACTICE) {
                require(
                    gs.ladderRank[wallet] == beforeRank,
                    "rank baseline changed"
                );
                afterRank = beforeRank + profit;
                gs.ladderRank[wallet] = afterRank;
                gs.rankedSeasonActive[wallet] = false;
            }

            gs.rankUpdated[gs.seasonId][wallet] = true;
            standing.finalized = true;
            standing.value = value;
            standing.profit = profit;
            standing.points = points;
            standing.rankBefore = beforeRank;
            standing.rankAfter = afterRank;
            gs.publishedPoints[wallet] = points;
            gs.finalized[wallet] = true;
            ++gs.standingsCount;
        }

}
