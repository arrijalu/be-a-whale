# Be a Whale — contracts

Confidential on-chain trading game built on [Zama FHEVM](https://docs.zama.ai/fhevm).
You play a whale ("bandar") against a sealed historical price tape: your
position, cash, inventory and tool use stay encrypted on-chain while the game
resolves every round homomorphically. Balances are mock/fictional — this is a
game, not an investment product.

## Deployed seasons (Ethereum Sepolia)

| Season | Mode | Contract | Tape selection |
| --- | --- | --- | --- |
| **S13** | **Pool Ranked** | [`0xe2135a6850dDa422888059d12761428F9495F3ee`](https://sepolia.etherscan.io/address/0xe2135a6850dDa422888059d12761428F9495F3ee#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xe2135a6850dDa422888059d12761428F9495F3ee)) | **Tape-pool draw: encrypted FHE draw from 8 committed candidates** |
| S11 | Ranked | [`0xdb343189E7A924298e5F00ed08721b47416A3952`](https://sepolia.etherscan.io/address/0xdb343189E7A924298e5F00ed08721b47416A3952#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xdb343189E7A924298e5F00ed08721b47416A3952)) | Legacy single-tape setup (pre-pool) |
| S12 | Liquidation | [`0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F`](https://sepolia.etherscan.io/address/0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F)) | Legacy single-tape setup (pre-pool) |
| 9002 | Practice (current, via registry) | [`0x4F83744F7eE196E31B975dE3a0df5018515bEA63`](https://sepolia.etherscan.io/address/0x4F83744F7eE196E31B975dE3a0df5018515bEA63#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0x4F83744F7eE196E31B975dE3a0df5018515bEA63)) | Tape-pool draw |
| — | Practice registry | [`0xB402815CFB4cFBde80541f03Ad01FE00E879717b`](https://sepolia.etherscan.io/address/0xB402815CFB4cFBde80541f03Ad01FE00E879717b#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xB402815CFB4cFBde80541f03Ad01FE00E879717b)) | Points at the current practice season |

**Judge path:** build a hidden position, buy exit capacity, and outlast
rivals before the sealed historical tape ends. Fastest first run is
Practice (30 s rounds, wallet on Sepolia required); S13 Pool Ranked is
the fairness-upgraded ranked room (120 s rounds, round 5 180 s); S11/S12
remain live as the pre-pool legacy rooms. Entry is during SETUP and the
roster freezes at seal, so check the live phase on the site before
connecting — if a ranked room is locked, Practice is the playable route.
Gas per action is ~15.67M (timing table below), i.e. ~0.000011 test ETH
at the measured Sepolia base fee; you need a Sepolia-funded wallet.

All five contracts above (S11, S12, S13 Pool Ranked, practice season
9002, and the practice registry) are source-verified on **both**
Etherscan (BandarGame / BandarPracticeRegistry, solc v0.8.27 — the
address links above open the Etherscan Code tab) and Sourcify
(match on all five; S11 is a runtime match, the other four are
creation+runtime matches — Sourcify links in the table). Note: S11/S12 were deployed from
the revision **before** the tape-pool fairness module (`BandarTapePool`) and
practice registry landed in this tree; the verified source on Etherscan is
the exact deployed revision, and their operator knew the single sealed tape
in advance (the commitment proved it did not change, not that it was
unknown). Practice seasons (9001 completed to mirror; 9002 current) and Season 13 Pool Ranked use the pool draw from
this tree (S13 draw tx
`0xe8deb9c4ba62801151fe2499beabd49caf5889eb998c56788d477887b8f09870`,
block 12316056; pool root and commitment in
[FAIRNESS-PRACTICE.md](FAIRNESS-PRACTICE.md)). This
Practice on Sepolia (wallet required), 30s rounds: the frontend
practice mode is built and playable against the current practice
season (9002 at last rotation) via the registry above.

## Economy (current tree)

- 8 rounds, 9 closes (first close = 100, closes in [25, 400]); start cash
  200,000 mock units; action cap 60/round (a cap, not a reachable pace —
  see timing below).
- Sells execute at **102%** of the round's execution close (quote floored);
  terminal inventory is marked at **95%** of the final close (5% haircut),
  in both ranked and liquidation modes.
- Tool fees, tools 1–6: **300 / 400 / 200 / 300 / 200 / 400**. Fees are
  taken from cash first, any shortfall from sell proceeds.
- Retail (exit) capacity per round: base `100 + draw` (draw in [0, 200]),
  scaled by tool/research/matured boost, capped at 700, then reduced by
  heat (5 bps per heat point) and by shared-crowd congestion: rivals'
  accumulated tool pressure this round (capped at 7000, halved in ranked
  mode; full strength capped at 4500 in liquidation mode). Units already
  sold this round consume the capacity budget.
- Liquidation mode additionally flags a player insolvent when cash +
  95%-marked inventory falls below 100,000 at round completion.

## How encryption and reveal work

1. **Sealed setup.** The steward encrypts the season tape (9 closes, crowd
   draws, jitter) client-side with the FHEVM relayer SDK and calls
   `submitSetup(SetupInput)` with the encrypted handles plus a hash
   commitment. `requestSetupValidation()` / `sealSetup(requestId, valid, proof)`
   publicly decrypts only a validity flag — the tape itself never appears in
   plaintext, and the commitment binds the steward to it.
2. **Encrypted actions.** Players call
   `submitAction(externalEuint32 trade, externalEuint8 tool, bytes inputProof)`.
   Inputs are encrypted in the browser; the contract ingests them with
   `FHE.fromExternal` and resolves fills, fees, crowd congestion and tool
   effects entirely on ciphertexts (`euint32`/`euint64` state per player).
   Nobody — including the steward — can read another player's position
   mid-season; ACL grants (`FHE.allow`) scope each handle to its owner.
3. **Round close reveal.** After a round locks, `requestClose()` marks the
   close handle publicly decryptable; anyone fetches the KMS decryption proof
   from the relayer and calls `finalizeClose(requestId, close, salt, proof)`.
   The contract checks the proof with `FHE.checkSignatures` and the salt
   against the setup commitment before publishing the close.
4. **Buckets, liquidation, standings.** The same request → public-decrypt →
   proof-verified-publish pattern drives `requestBucket`/`publishBucket`
   (coarse performance buckets), `requestLiquidation`/`publishLiquidation`
   (solvency flag in liquidation mode) and `requestStanding`/`submitStanding`
   (final balance, profit, points). Only the specific value being published
   is decrypted; the rest of the state stays sealed.
5. **Mirror reveal.** At season end `publishMirror(manifestHash, uri, manifest)`
   opens the sealed manifest (ticker, period, source) and
   `requestTapeOpening`/`verifyTapeOpening` plus
   `requestPlayerMirror`/`openPlayerMirror` let anyone replay every round
   against the now-public tape and verify each player's encrypted history
   handle-by-handle. `finalizeSeason()` then locks the ladder.

The tape-pool module (`BandarTapePool`, in this tree, not in S11/S12, used
by practice 9001 and Season 13 Pool Ranked) extends step 1: 8 candidate tapes are committed
encrypted, one is drawn with encrypted FHE randomness, and the unchosen
tapes are opened for audit at mirror. Design, practice mode, and the
residual operator-inference leak are documented in
[FAIRNESS-PRACTICE.md](FAIRNESS-PRACTICE.md).

## Honest limits

- **Operator inference in pool seasons.** The operator knows the contents
  of all 8 candidate tapes. The draw removes advance knowledge of *which*
  tape is live and any ability to pick or re-roll it, and owner /
  mirrorPublisher are banned from entering pool seasons — but as closes
  reveal round by round, the operator can match them against the
  candidate set and, after several closes, infer which tape was drawn.
  That knowledge cannot be traded by the operator (no seat, no position);
  off-chain collusion or season abandonment would be visible,
  reputational risks, not silent ones.
- **S11/S12 predate the pool module.** Their operator selected and knew
  the single sealed tape before round 1. The pool draw is not retroactive;
  S13 is the pool-drawn ranked successor, deployed alongside them.
- **Steward stall power.** A steward drives round timing and reveals.
  Reveals are proof-verified against the commitment, so the steward
  cannot change a close — but it can delay reveals or stall progression.
  Abandonment is visible and attributable, not silent.
- **Gas.** One action measured 15.66–15.68M gas on Sepolia (see timing).
  At a hypothetical 1 gwei that is ≈ 0.0157 ETH per action: this design
  is only viable on a testnet / cheap L2 at current FHE gas costs.
- **The 60-action cap is not reachable play** in a 120 s round (below).
  A realistic round is a handful of considered actions.
- Balances are mock/fictional; there is no payout. This is a game demo,
  not an investment product, and the tape is a scaled historical series
  disclosed in the sealed manifest at mirror.

## Action timing and signing burden (measured 2026-12-11)

| Piece | Number | Basis |
| --- | --- | --- |
| Hide the move (FHE encrypt + ZK proof), cold | ~24.5 s for a 5-move stack (10 values) | Measured, Node, Sepolia proof-reuse test. Browser worker time not yet sampled. |
| Hide the move, warm | ~0 s wait at ACT | Derived from code: the proof is pre-computed while the player decides. Changing the dial/tool at the last second = cold again. |
| Chain confirmation | ~1 Sepolia block | Measured: last 50 blocks averaged 12.96 s/block, so average wait ≈ 6.5 s, worst ≈ 13 s, plus 0.8 s receipt polling. |
| Gas per action | 15.66–15.68M gas | Measured on-chain from `ActionResolved` txs. The frontend sets an 18M gas limit. |
| Gas cost on Sepolia | ≈ 0.000011 test ETH/action | Derived: 15.67M × ~0.00072 gwei base fee measured in the same block. Test money. |
| Round close (steward, not player) | 24.7–25.7 s total | Measured live: batch1 mined 13.0–13.7 s, decrypt 8.3–9.5 s, batch2 2.2–3.7 s. This is the "~25 s revealing" between rounds. |
| Wallet's own estimate | "Estimated Time 30 s" per action | Measured in the wallet UI during playtest — the wallet's guess, not our timing. |

Realistic ACT cycle (derived): warm proof + 1 approval tap + ~1 block
≈ **10–20 s** for a single action; a cold proof adds up to ~25 s.

Signing burden: every action is its own transaction; one ACT press
carries at most 6 actions. Using the full 60-action cap in a round takes
10 approvals with a batch-capable wallet (EIP-5792 `wallet_sendCalls`),
60 approvals without — and even batched, 10 stacks × (1 approval + ~1
block, ACT locked in between) is ≈ 100–150 s before any thinking time,
so 60 is a cap, not an expected pace. Outside the rounds: 1 approval to
enter, 1 permit signature to read your own hidden book, and ≈ 19
approvals for end-of-season finalization (resumable; completed steps are
skipped).

## Layout

- `contracts/BandarGame.sol` — season contract (entry point, events, views)
- `contracts/BandarSeason.sol` — lifecycle: setup, rounds, close, mirror, standings
- `contracts/BandarRankedMath.sol` — encrypted action resolution and economy
- `contracts/BandarReplay.sol` — mirror replay verification
- `contracts/BandarTapePool.sol` — tape-pool fairness (commit → draw → audit)
- `contracts/BandarScoring.sol`, `BandarSchedule.sol`, `BandarTypes.sol` — scoring, schedule, shared types
- `contracts/BandarPracticeRegistry.sol` — practice-mode registry
- `scripts/deploy-pool-season.ts` — CLI: deploy a pool-drawn season (+ optional registry)
- `scripts/pool-deploy.ts`, `scripts/pool-common.ts` — pool deploy + manifest-digest helpers
- `scripts/pool-tapes.example.json` — placeholder shape for the operator's candidate file
- `test/` — Hardhat/FHEVM-mock test suites plus a plaintext oracle
  (`test/oracle/bandarOracle.ts`) that mirrors the encrypted economy,
  including shared-crowd congestion
- [FAIRNESS-PRACTICE.md](FAIRNESS-PRACTICE.md) — tape-pool fairness design
  and practice mode, with residual leaks stated

Candidate tape contents, steward state and deployment secrets are
deliberately not in this repo. Publishing the 8 candidates would let
players identify the drawn tape from the first revealed closes.

## Build and test

```sh
npm install
npm run compile
npm test
```

Solidity 0.8.27, optimizer 200 runs (keeps `BandarGame` under the EIP-170
limit), Cancun EVM. Secrets (mnemonic, deployer key, Etherscan API key) are
read from Hardhat vars / environment only — see `hardhat.config.ts`.

Test status (verified run, 2026-12-11): the full suite in the source
tree reported **55 passing, 13 pending, 0 failing**
(`npx hardhat test`, exit 0, FHEVM mock). This public package carries
the same tests minus `Bandar.pool.spec.ts` (3 tests, not included
here), so the public count is **52 passing, 13 pending, 0 failing**.
The 13 pending are documented skips, none failing: 6 security-spec skips
where the fixture exposes no helper/signature to construct the negative
case (unregistered-wallet action, double round completion, mirror by
non-publisher, mismatched-close reveal, consumed-disclosure reuse,
standing for another wallet); 3 season-spec GAPs (no season-status/
standing reader or documented idempotency in the fixture API); 2
lifecycle GAPs (opening-disclosure helpers and duplicate-completion rule
not exposed by the fixture); 2 scope-spec placeholders (practice in the
main ABI — practice shipped as a separate season instead — and
counterfactual front-run replay, designed not built). Security-spec
coverage is therefore thinner than gameplay coverage; source
verification and passing suites do not by themselves prove contract
correctness. Public count basis:
the run was in the source tree; the public package is identical apart
from that one spec. (At first packaging the suite reported 48 passing,
13 pending, 4 failing: oracle drift from the economy rebalance, 3 in
`Bandar.oracle.spec.ts` and 1 in `Bandar.season.spec.ts`. Those were
fixed by re-deriving the oracle expectations from the current economy
— 102% sell premium, 95% mark, tool fees 300/400/200/300/200/400,
capacity base 100 + draw — aligning the season spec from the old
12-round script to the current 8-round game, and modelling
shared-crowd congestion in the plaintext oracle. Assertions were not
weakened; the season spec additionally checks `crowdPenalty`.)

## Deploying a pool season

Candidate tapes live outside the repo. Prepare a JSON file with exactly 8
candidates in the shape of `scripts/pool-tapes.example.json`
(`source`, 9 `dates`, 9 integer `closes` with `closes[0] = 100` and each
close in [25, 400]); the example file itself is refused by the deploy
script unless `ALLOW_EXAMPLE_POOL=1` is set for a dry run. Keep the real
file out of version control — anyone with the candidate set can identify
the drawn tape as closes reveal.

```sh
# Ranked season (mode 0, 120 s / 180 s rounds)
POOL_TAPES_JSON=/path/outside/repo/tapes.json \
DEPLOYER_PRIVATE_KEY=... \
SEASON_ID=13 \
npm run deploy:pool:sepolia

# Practice season (mode 2, 30 s rounds) + fresh registry pointing at it
POOL_TAPES_JSON=/path/outside/repo/tapes.json \
DEPLOYER_PRIVATE_KEY=... \
MODE=2 SEASON_ID=9002 NORMAL_DURATION=30 LONG_DURATION=30 \
DEPLOY_REGISTRY=1 \
npm run deploy:pool:sepolia
```

Optional environment: `MIRROR_PUBLISHER` (defaults to the deployer;
owner and mirrorPublisher cannot enter a pool season),
`PRACTICE_WALLET`, `SEPOLIA_RPC_URL`. A mnemonic can be supplied via
Hardhat vars instead of `DEPLOYER_PRIVATE_KEY` (see `hardhat.config.ts`).
The script deploys the libraries and `BandarGame`, commits the 8
candidates encrypted, calls `drawTape`, and verifies the on-chain pool
root against the candidate digests before reporting the address. It
never prints keys or the draw salt. Deploying is only the setup: a
steward still has to seal, open, close each round, and mirror-finalize
(see FAIRNESS-PRACTICE.md); that steward loop is not part of this repo.

## License

BSD-3-Clause-Clear, following the Zama FHEVM Hardhat template this project
started from. See `LICENSE`.
