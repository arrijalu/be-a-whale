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
    MODE_LIQUIDATION,
    GameStorage,
    State,
    Tool,
    EncryptedTool,
    ActionRecord,
    RoundSnapshot,
    RoundPlain,
    Standing
} from "./BandarTypes.sol";

library BandarRankedMath {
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

    uint32 private constant FLOAT = 10000;
    uint64 private constant START_CASH = 200000;
    uint32 private constant BUY_CAP = 1000;
    uint32 private constant SELL_CAP = 1000;
    uint32 private constant TRADE_ENCODING = 2000;
    uint8 private constant TOOL_ENCODING = 6;
    uint32 private constant BPS = 10000;
    uint32 private constant BASE_CAPACITY = 100;
    uint32 private constant CAPACITY_LIMIT = 700;
    uint32 private constant BOOST_LIMIT = 20000;
    uint32 private constant RESEARCH_LIMIT = 2000;
    uint32 private constant HEAT_LIMIT = 1000;
    uint32 private constant HEAT_DECAY = 40;
    uint32 private constant HEAT_CAPACITY_PENALTY = 5;
    uint32 private constant COLLAPSE_THRESHOLD = 9500;
    uint32 private constant COLLAPSE_FACTOR = 5000;

    function _table(uint8 id) external pure returns (Tool memory) {
        return _toolTable(id);
    }

    function _toolTable(uint8 id) private pure returns (Tool memory t) {
        t.growth = BPS;
        if (id == 1) {
            t.fee = 300;
            t.immediate = 4000;
            t.toolHeat = 80;
        } else if (id == 2) {
            t.fee = 400;
            t.immediate = 6000;
            t.toolHeat = 110;
        } else if (id == 3) {
            t.fee = 200;
            t.immediate = 3000;
            t.toolHeat = 160;
        } else if (id == 4) {
            t.fee = 300;
            t.newDelay1 = 5000;
            t.newDelay2 = 5000;
            t.toolHeat = 100;
        } else if (id == 5) {
            t.fee = 200;
            t.growth = 11000;
            t.researchAdd = 200;
            t.recordAdd = 1;
            t.toolHeat = 20;
        } else if (id == 6) {
            t.fee = 400;
            t.immediate = 2000;
            t.newDelay1 = 3000;
            t.toolHeat = 130;
        }
    }

    function _selectTool(euint8 id) external returns (EncryptedTool memory) {
        return _encryptedTool(id);
    }

    function _encryptedTool(
        euint8 id
    ) private returns (EncryptedTool memory t) {
        t.fee = FHE.asEuint64(0);
        t.immediate = FHE.asEuint32(0);
        t.growth = FHE.asEuint32(BPS);
        t.researchAdd = FHE.asEuint32(0);
        t.toolHeat = FHE.asEuint32(0);
        t.newDelay1 = FHE.asEuint32(0);
        t.newDelay2 = FHE.asEuint32(0);
        t.recordAdd = FHE.asEuint16(0);

        for (uint8 i = 1; i <= TOOL_ENCODING; ++i) {
            Tool memory a = _toolTable(i);
            ebool hit = FHE.eq(id, i);
            t.fee = FHE.select(hit, FHE.asEuint64(a.fee), t.fee);
            t.immediate = FHE.select(
                hit, FHE.asEuint32(a.immediate), t.immediate
            );
            t.growth = FHE.select(hit, FHE.asEuint32(a.growth), t.growth);
            t.researchAdd = FHE.select(
                hit, FHE.asEuint32(a.researchAdd), t.researchAdd
            );
            t.toolHeat = FHE.select(
                hit, FHE.asEuint32(a.toolHeat), t.toolHeat
            );
            t.newDelay1 = FHE.select(
                hit, FHE.asEuint32(a.newDelay1), t.newDelay1
            );
            t.newDelay2 = FHE.select(
                hit, FHE.asEuint32(a.newDelay2), t.newDelay2
            );
            t.recordAdd = FHE.select(
                hit, FHE.asEuint16(a.recordAdd), t.recordAdd
            );
        }
    }

    function _grant(euint8 h, address wallet) internal {
        FHE.allowThis(h);
        FHE.allow(h, wallet);
    }

    function _grant(euint16 h, address wallet) internal {
        FHE.allowThis(h);
        FHE.allow(h, wallet);
    }

    function _grant(euint32 h, address wallet) internal {
        FHE.allowThis(h);
        FHE.allow(h, wallet);
    }

    function _grant(euint64 h, address wallet) internal {
        FHE.allowThis(h);
        FHE.allow(h, wallet);
    }

    function _acl(State storage s, address wallet) internal {
        _grant(s.inventory, wallet);
        _grant(s.cash, wallet);
        _grant(s.buyFill, wallet);
        _grant(s.sellFill, wallet);
        _grant(s.retailCapacity, wallet);
        _grant(s.heat, wallet);
        _grant(s.research, wallet);
        _grant(s.researchRecords, wallet);
        _grant(s.delayNow, wallet);
        _grant(s.delayLater, wallet);
        _grant(s.lockedTrade, wallet);
        _grant(s.lockedTool, wallet);
        _grant(s.crowdPenalty, wallet);
    }

    // Called once by the season-start transition, before opening round one.
function initializePlayers(GameStorage storage gs) public {
    require(gs.round == 0 && !gs.roundOpened[0], "started");

    for (uint256 i; i < 8; ++i) {
        gs.crowdPressure[i] = FHE.asEuint32(0);
        FHE.allowThis(gs.crowdPressure[i]);
    }
    gs.resolved = 0;
    gs.standingsCount = 0;
    gs.replayCount = 0;
    delete gs.leaderboard;

    for (uint256 i; i < gs.roster.length; ++i) {
        address wallet = gs.roster[i];
        require(gs.registered[wallet], "player");

        State storage s = gs.players[wallet];
        s.inventory = FHE.asEuint32(0);
        s.cash = FHE.asEuint64(START_CASH);
        s.buyFill = FHE.asEuint32(0);
        s.sellFill = FHE.asEuint32(0);
        s.retailCapacity = FHE.asEuint32(0);
        s.heat = FHE.asEuint32(0);
        s.research = FHE.asEuint32(0);
        s.researchRecords = FHE.asEuint16(0);
        s.delayNow = FHE.asEuint32(0);
        s.delayLater = FHE.asEuint32(0);
        s.lockedTrade = FHE.asEuint32(1000);
        s.lockedTool = FHE.asEuint8(0);
        s.crowdPenalty = FHE.asEuint32(0);
        _acl(s, wallet);

        gs.playerRound[wallet] = 0;
        gs.finalized[wallet] = false;
        gs.publishedPoints[wallet] = 0;
        gs.replayRound[wallet] = 0;

        gs.replayState[wallet].cash = START_CASH;
        gs.replayState[wallet].lockedTrade = 1000;
        gs.replayMature[wallet] = 0;
        gs.replayNewDelay1[wallet] = 0;
        gs.replayNewDelay2[wallet] = 0;

        require(
            gs.baselineRankFrozen[gs.seasonId][wallet],
            "baseline"
        );
        require(!gs.rankUpdated[gs.seasonId][wallet], "rank updated");

        gs.standings[wallet].rankBefore =
            gs.baselineRanks[gs.seasonId][wallet];
        gs.standings[wallet].rankAfter =
            gs.baselineRanks[gs.seasonId][wallet];
    }
}

    function _actionLimit(
        GameStorage storage gs,
        uint8 r
    ) public view returns (uint16) {
        for (uint8 i; i < gs.longRoundCount; ++i) {
            if (gs.longRounds[i] == r) return gs.longActionLimit;
        }
        return gs.normalActionLimit;
    }

    function _initializeRound(
    GameStorage storage gs,
    address wallet,
    uint8 r
) internal {
    if (gs.roundInitialized[wallet][r]) return;

    require(gs.registered[wallet], "player");
    require(gs.playerRound[wallet] == r - 1, "order");
    require(gs.roundOpened[r - 1], "not opened");
    require(gs.closeVerified[r - 1], "execution close");
    require(gs.revealedClose[r - 1] != 0, "price");

    State storage s = gs.players[wallet];

    euint32 decayedHeat = FHE.sub(
        FHE.max(s.heat, HEAT_DECAY),
        HEAT_DECAY
    );
    s.heat = decayedHeat;

    s.buyFill = FHE.asEuint32(0);
    s.sellFill = FHE.asEuint32(0);
    s.retailCapacity = FHE.asEuint32(0);
    s.lockedTrade = FHE.asEuint32(1000);
    s.lockedTool = FHE.asEuint8(0);
    s.crowdPenalty = FHE.asEuint32(0);
    gs.ownPressure[wallet][r] = FHE.asEuint32(0);
    FHE.allowThis(gs.ownPressure[wallet][r]);
    gs.roundSold[wallet][r] = FHE.asEuint32(0);
    FHE.allowThis(gs.roundSold[wallet][r]);
    gs.roundBoost[wallet][r] = FHE.asEuint32(0);
    FHE.allowThis(gs.roundBoost[wallet][r]);

    uint32 factor = BPS;
    if (
        r > 1 &&
        uint64(gs.revealedClose[r - 1]) * BPS <=
        uint64(gs.revealedClose[r - 2]) * COLLAPSE_THRESHOLD
    ) {
        factor = COLLAPSE_FACTOR;
    }

    euint32 mature = FHE.div(
        FHE.mul(s.delayNow, factor),
        uint32(BPS)
    );

    gs.roundMature[wallet][r] = mature;
    gs.roundNewDelay1[wallet][r] = FHE.asEuint32(0);
    gs.roundNewDelay2[wallet][r] = FHE.asEuint32(0);

    _grant(gs.roundMature[wallet][r], wallet);
    _grant(gs.roundNewDelay1[wallet][r], wallet);
    _grant(gs.roundNewDelay2[wallet][r], wallet);

    _acl(s, wallet);

    gs.roundInitialState[wallet][r] = s;
    _acl(gs.roundInitialState[wallet][r], wallet);

    gs.roundInitialized[wallet][r] = true;
}

    struct ResolveWork {
        State s;
        EncryptedTool t;
        euint32 trade;
        euint8 tool;
        euint32 buy;
        euint32 sell;
        euint64 cash;
        euint32 heat;
        euint32 research;
        euint32 capacity;
        euint32 crowdPenalty;
        euint32 buyFill;
        euint32 sellFill;
        euint32 soldBefore;
        euint64 feeDue;
    }

    // Shared crowd: rivals' accumulated tool pressure this round congests
    // exit liquidity. Penalty is capped by construction (pressure capped at
    // PRESSURE_LIMIT, halved) so heatFactor stays positive: heat<=1000.
    uint32 private constant PRESSURE_LIMIT = 7000;
    // Liquidation mode: rival pressure congests at full strength (no halving)
    // but saturates lower, so heatFactor = 10000 - heat*5 - penalty keeps a
    // 500 bps floor (heat <= 1000) and never underflows.
    uint32 private constant LIQUIDATION_PRESSURE_LIMIT = 4500;
    uint64 private constant LIQUIDATION_THRESHOLD = 100000;
    uint64 private constant INVENTORY_MARK_BPS = 9500; // 95% mark, 5% haircut (economy rebalance 2026-12-11: 25% made BEP unreachable on real-tape moves)

    function _crowdPenalty(
        GameStorage storage gs,
        address wallet,
        uint8 r
    ) private returns (euint32) {
        euint32 rival = FHE.sub(
            gs.crowdPressure[r - 1],
            gs.ownPressure[wallet][r]
        );
        // Plaintext mode branch: ranked op count/depth unchanged.
        return gs.mode == MODE_LIQUIDATION ? rival : FHE.shr(rival, 1);
    }

    function _capacity(
    GameStorage storage gs,
    address wallet,
    uint8 r,
    euint32 mature,
    euint32 immediate,
    euint32 research,
    euint32 heat
) internal returns (euint32, euint32) {
    euint32 boost = FHE.min(
        FHE.add(
            FHE.add(immediate, mature),
            research
        ),
        BOOST_LIMIT
    );

    euint32 drawBase = FHE.add(
        gs.draws[r - 1],
        BASE_CAPACITY
    );

    euint32 boostFactor = FHE.add(
        boost,
        BPS
    );

    euint32 grossCapacity = FHE.div(
        FHE.mul(drawBase, boostFactor),
        BPS
    );

    euint32 cappedCapacity = FHE.min(
        grossCapacity,
        CAPACITY_LIMIT
    );

    euint32 crowdPenalty = _crowdPenalty(gs, wallet, r);

    euint32 heatFactor = FHE.sub(
        FHE.sub(
            BPS,
            FHE.mul(heat, HEAT_CAPACITY_PENALTY)
        ),
        crowdPenalty
    );

    return (
        FHE.div(
            FHE.mul(cappedCapacity, heatFactor),
            BPS
        ),
        crowdPenalty
    );
}

    function _resolveProduction(
    GameStorage storage gs,
    address wallet,
    uint8 r,
    ResolveWork memory w
) internal {
    {
        euint32 heat1000 = FHE.select(
            FHE.ge(w.s.inventory, 1000),
            FHE.asEuint32(20),
            FHE.asEuint32(0)
        );

        euint32 heat2000 = FHE.select(
            FHE.ge(w.s.inventory, 2000),
            FHE.asEuint32(40),
            FHE.asEuint32(0)
        );

        euint32 heat3000 = FHE.select(
            FHE.ge(w.s.inventory, 3000),
            FHE.asEuint32(60),
            FHE.asEuint32(0)
        );

        euint32 positionHeat = FHE.add(
            FHE.add(heat1000, heat2000),
            heat3000
        );

        euint32 heatWithPosition = FHE.add(
            w.s.heat,
            positionHeat
        );

        euint32 heatWithTool = FHE.add(
            heatWithPosition,
            w.t.toolHeat
        );

        w.heat = FHE.min(
            heatWithTool,
            HEAT_LIMIT
        );
    }

    {
        euint32 researchProduct = FHE.mul(
            w.s.research,
            w.t.growth
        );

        euint32 researchScaled = FHE.div(
            researchProduct,
            BPS
        );

        euint32 researchWithAdd = FHE.add(
            researchScaled,
            w.t.researchAdd
        );

        w.research = FHE.min(
            researchWithAdd,
            RESEARCH_LIMIT
        );
    }

    (w.capacity, w.crowdPenalty) = _capacity(
        gs,
        wallet,
        r,
        gs.roundMature[wallet][r],
        FHE.add(gs.roundBoost[wallet][r], w.t.immediate),
        w.research,
        w.heat
    );
}

    function _resolveFills(
    uint32 price,
    ResolveWork memory w
) internal {
    // The affordability branch is independent of the inventory and sell
    // branches until the final buy-fill clamp.
    euint64 affordableByCash = FHE.div(
        w.cash,
        uint64(price)
    );
    euint64 affordable = FHE.min(
        affordableByCash,
        uint64(BUY_CAP)
    );

    // Each three-way minimum has the minimum possible dependency depth.
    euint32 buyCashFill = FHE.min(
        w.buy,
        FHE.asEuint32(affordable)
    );
    w.buyFill = FHE.min(
        buyCashFill,
        FHE.sub(
            FHE.asEuint32(FLOAT),
            w.s.inventory
        )
    );

    euint32 sellInventoryFill = FHE.min(
        w.sell,
        w.s.inventory
    );
    // Per-round capacity budget: units already sold this round consume
    // the budget; repeated ACTs cannot re-spend it.
    euint32 remainingCapacity = FHE.sub(
        w.capacity,
        FHE.min(w.capacity, w.soldBefore)
    );
    w.sellFill = FHE.min(
        sellInventoryFill,
        remainingCapacity
    );

    // Inventory necessarily depends on both resolved fills.
    euint32 inventoryAfterSell = FHE.sub(
        w.s.inventory,
        w.sellFill
    );
    w.s.inventory = FHE.add(
        inventoryAfterSell,
        w.buyFill
    );

    // Buy and sell cash branches are independent and are joined only once.
    euint64 buyCost = FHE.mul(
        FHE.asEuint64(w.buyFill),
        uint64(price)
    );
    // Retail distribution premium: sells execute at 102% of close,
    // quote floored in plaintext so FHE depth is unchanged.
    euint64 proceeds = FHE.mul(
        FHE.asEuint64(w.sellFill),
        uint64(price) * 102 / 100
    );
    euint64 cashAfterBuy = FHE.sub(
        w.cash,
        buyCost
    );
    // Tool fee shortfall (cash was 0 / all-in) is taken from sell
    // proceeds, capped at proceeds so cash never underflows.
    w.s.cash = FHE.sub(
        FHE.add(cashAfterBuy, proceeds),
        FHE.min(w.feeDue, proceeds)
    );

    w.s.buyFill = w.buyFill;
    w.s.sellFill = w.sellFill;
    w.s.retailCapacity = w.capacity;
    w.s.crowdPenalty = w.crowdPenalty;
    w.s.heat = w.heat;
    w.s.research = w.research;
    w.s.researchRecords = FHE.add(
        w.s.researchRecords,
        w.t.recordAdd
    );

    // Queues in State remain unchanged until round completion.
    w.s.lockedTrade = w.trade;
    w.s.lockedTool = w.tool;
}

    function _storeAction(
        GameStorage storage gs,
        address wallet,
        uint8 r,
        ResolveWork memory w
    ) internal {
        gs.roundNewDelay1[wallet][r] = FHE.min(
            FHE.add(gs.roundNewDelay1[wallet][r], w.t.newDelay1),
            BOOST_LIMIT
        );
        gs.roundNewDelay2[wallet][r] = FHE.min(
            FHE.add(gs.roundNewDelay2[wallet][r], w.t.newDelay2),
            BOOST_LIMIT
        );
        // Shared crowd accumulation: this action's tool pressure joins the
        // round pool for subsequent actions (first-mover advantage).
        uint32 pressureLimit = gs.mode == MODE_LIQUIDATION
            ? LIQUIDATION_PRESSURE_LIMIT
            : PRESSURE_LIMIT;
        gs.crowdPressure[r - 1] = FHE.min(
            FHE.add(gs.crowdPressure[r - 1], w.t.immediate),
            pressureLimit
        );
        FHE.allowThis(gs.crowdPressure[r - 1]);
        gs.ownPressure[wallet][r] = FHE.min(
            FHE.add(gs.ownPressure[wallet][r], w.t.immediate),
            pressureLimit
        );
        FHE.allowThis(gs.ownPressure[wallet][r]);
        _grant(gs.roundNewDelay1[wallet][r], wallet);
        _grant(gs.roundNewDelay2[wallet][r], wallet);
        gs.roundSold[wallet][r] = FHE.add(w.soldBefore, w.sellFill);
        FHE.allowThis(gs.roundSold[wallet][r]);
        gs.roundBoost[wallet][r] = FHE.min(
            FHE.add(gs.roundBoost[wallet][r], w.t.immediate),
            BOOST_LIMIT
        );
        FHE.allowThis(gs.roundBoost[wallet][r]);

        gs.players[wallet] = w.s;
        _acl(gs.players[wallet], wallet);

        uint16 index = gs.actionCounts[wallet][r] + 1;
        gs.actionCounts[wallet][r] = index;
        ActionRecord storage record = gs.actionRecords[wallet][r][index];
        record.actionIndex = index;
        record.submittedAt = uint64(block.timestamp);
        record.requestedBuy = w.buy;
        record.requestedSell = w.sell;
        record.requestedTool = w.tool;
        record.state = w.s;
        _grant(record.requestedBuy, wallet);
        _grant(record.requestedSell, wallet);
        _grant(record.requestedTool, wallet);
        _acl(record.state, wallet);

        RoundSnapshot storage snapshot = gs.roundHistory[wallet][r - 1];
        snapshot.actionCount = index;
        snapshot.completedAt = 0;
        snapshot.state = w.s;
        _acl(snapshot.state, wallet);
        emit ActionResolved(wallet, r, index);
    }

    // Retains v3's encrypted trade encoding:
    // 0..999 sell, 1000 neutral, 1001..2000 buy; larger values clamp.
    function submitAction(
        GameStorage storage gs,
        externalEuint32 trade,
        externalEuint8 tool,
        bytes calldata inputProof
    ) public {
        uint8 r = gs.round;
        address wallet = msg.sender;
        require(gs.phase == 2, "phase");
        require(gs.registered[wallet], "player");
        require(gs.eliminatedRound[wallet] == 0, "liquidated");
        require(r >= 1 && r <= 8, "round");
        require(gs.roundOpened[r - 1] && !gs.roundClosed[r - 1], "window");
        require(
            block.timestamp >= gs.openedAt[r - 1] &&
            block.timestamp < gs.lockAt[r - 1],
            "deadline"
        );
        require(
            !gs.roundCompleted[wallet][r] &&
            gs.playerRound[wallet] == r - 1,
            "order"
        );
        uint16 limit = _actionLimit(gs, r);
        require(limit > 0 && limit <= 60, "action limit");
        require(gs.actionCounts[wallet][r] < limit, "budget");

        _initializeRound(gs, wallet, r);
        ResolveWork memory w;
        w.s = gs.players[wallet];
        w.trade = FHE.fromExternal(trade, inputProof);
        w.tool = FHE.fromExternal(tool, inputProof);

        euint32 x = FHE.min(w.trade, TRADE_ENCODING);
        w.buy = FHE.sub(FHE.max(x, BUY_CAP), BUY_CAP);
        w.sell = FHE.sub(
            FHE.asEuint32(SELL_CAP), FHE.min(x, SELL_CAP)
        );

        euint8 admitted = FHE.select(
            FHE.le(w.tool, TOOL_ENCODING), w.tool, FHE.asEuint8(0)
        );
        w.t = _encryptedTool(admitted);
        // Tool always admitted; fee is taken from cash first and any
        // shortfall from sell proceeds (capped there), so an all-in
        // bandar (cash 0) can still buy exit tools. Dropping the old
        // cash>=fee admission select + second tool-table pass also
        // frees HCU depth for the per-round capacity budget.
        euint64 feeUpfront = FHE.min(w.s.cash, w.t.fee);
        w.feeDue = FHE.sub(w.t.fee, feeUpfront);
        w.cash = FHE.sub(w.s.cash, feeUpfront);
        w.soldBefore = gs.roundSold[wallet][r];

        _resolveProduction(gs, wallet, r, w);
        _resolveFills(gs.revealedClose[r - 1], w);
        _storeAction(gs, wallet, r, w);
    }

    // Completion is permissionless even if the global lock transaction lags.
    // It neither executes an additional action nor implicitly opens a round.
    function settleMissing(
        GameStorage storage gs,
        address wallet
    ) public {
        uint8 r = gs.round;
        require(r >= 1 && r <= 8, "round");
        require(gs.registered[wallet], "player");
        if (gs.roundCompleted[wallet][r]) return;

        require(gs.phase == 2 || gs.phase == 3, "phase");
        require(gs.roundOpened[r - 1], "not opened");
        require(block.timestamp >= gs.lockAt[r - 1], "deadline");
        require(gs.playerRound[wallet] == r - 1, "order");
        _initializeRound(gs, wallet, r);
        _completeRound(gs, wallet, r);
    }

    function _completeRound(
        GameStorage storage gs,
        address wallet,
        uint8 r
    ) internal {
        if (gs.roundCompleted[wallet][r]) return;
        require(gs.roundInitialized[wallet][r], "initialization");
        require(gs.playerRound[wallet] == r - 1, "order");

        State storage s = gs.players[wallet];
        uint16 count = gs.actionCounts[wallet][r];
        if (count == 0) {
            // A quote only: no position heat, fee, research activation,
            // fictitious submission, or second heat decay.
            s.buyFill = FHE.asEuint32(0);
            s.sellFill = FHE.asEuint32(0);
            s.lockedTrade = FHE.asEuint32(1000);
            s.lockedTool = FHE.asEuint8(0);
            (s.retailCapacity, s.crowdPenalty) = _capacity(
                gs,
                wallet,
                r,
                gs.roundMature[wallet][r],
                FHE.asEuint32(0),
                s.research,
                s.heat
            );
        }

        s.delayNow = FHE.min(
            FHE.add(s.delayLater, gs.roundNewDelay1[wallet][r]),
            BOOST_LIMIT
        );
        s.delayLater = gs.roundNewDelay2[wallet][r];
        _acl(s, wallet);

        RoundSnapshot storage snapshot = gs.roundHistory[wallet][r - 1];
        snapshot.actionCount = count;
        snapshot.completedAt = uint64(block.timestamp);
        snapshot.state = s;
        _acl(snapshot.state, wallet);

        // Liquidation check (mode 1 only, outside submitAction so its HCU
        // depth is untouched): marked value at this round's execution close
        // with the 25% inventory haircut (75% mark). The encrypted flag is
        // disclosed and proof-verified before the next round may open.
        if (gs.mode == MODE_LIQUIDATION) {
            euint64 marked = FHE.div(
                FHE.mul(
                    FHE.asEuint64(s.inventory),
                    uint64(gs.revealedClose[r - 1]) * INVENTORY_MARK_BPS
                ),
                uint64(BPS)
            );
            ebool insolvent = FHE.lt(
                FHE.add(s.cash, marked),
                LIQUIDATION_THRESHOLD
            );
            gs.liquidationFlag[wallet][r] = insolvent;
            FHE.allowThis(insolvent);
            FHE.allow(insolvent, wallet);
        }

        gs.roundCompleted[wallet][r] = true;
        gs.playerRound[wallet] = r;
        ++gs.resolved;
        emit RoundCompleted(wallet, r, count);
    }

// === V4MATH PART2 ===
    // Completion and snapshot freezing are performed by _completeRound above.
    // Replay authenticates each plaintext boundary/action independently.
    

    

    

    

    

    

    

    

    

    

    

    

    

    

    
}