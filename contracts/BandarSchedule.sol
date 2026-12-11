// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    GameStorage,
    RULES_VERSION,
    NORMAL_ROUND_ACTION_LIMIT,
    LONG_ROUND_ACTION_LIMIT
} from "./BandarTypes.sol";

library BandarSchedule {
    uint8 private constant ROUNDS = 8;

    function _validateSchedule(GameStorage storage gs) public view {
            require(
                gs.longRoundCount == 1 || gs.longRoundCount == 2,
                "long round count"
            );
            require(
                gs.longRounds[0] >= 1 && gs.longRounds[0] <= ROUNDS,
                "long round"
            );
            if (gs.longRoundCount == 1) {
                require(gs.longRounds[1] == 0, "unused long round");
            } else {
                require(
                    gs.longRounds[1] >= 1 &&
                        gs.longRounds[1] <= ROUNDS &&
                        gs.longRounds[1] != gs.longRounds[0],
                    "long round"
                );
            }
            require(gs.normalDuration != 0 && gs.longDuration != 0, "duration");
            // Owner correction: every round permits up to 60 actions.
            require(
                gs.normalActionLimit == NORMAL_ROUND_ACTION_LIMIT &&
                    gs.longActionLimit == LONG_ROUND_ACTION_LIMIT,
                "action limits"
            );
            require(gs.rulesVersion == RULES_VERSION, "rules version");
        }

    function _scheduleEncoding(
            GameStorage storage gs
        ) public view returns (bytes memory) {
            return abi.encode(
                gs.longRounds,
                gs.longRoundCount,
                gs.normalDuration,
                gs.longDuration,
                gs.normalActionLimit,
                gs.longActionLimit,
                gs.rulesVersion
            );
        }

    function _requireFrozenSchedule(GameStorage storage gs) public view {
            _validateSchedule(gs);
            require(
                keccak256(_scheduleEncoding(gs)) ==
                    keccak256(abi.encode(
                        gs.manifest.longRounds,
                        gs.manifest.longRoundCount,
                        gs.manifest.normalDuration,
                        gs.manifest.longDuration,
                        gs.manifest.normalActionLimit,
                        gs.manifest.longActionLimit,
                        gs.manifest.rulesVersion
                    )),
                "schedule changed"
            );
        }

}
