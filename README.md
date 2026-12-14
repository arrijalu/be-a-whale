# Be a Whale — contracts

[![tests](https://github.com/arrijalu/be-a-whale/actions/workflows/test.yml/badge.svg)](https://github.com/arrijalu/be-a-whale/actions/workflows/test.yml)

Confidential on-chain trading game built on [Zama FHEVM](https://docs.zama.ai/fhevm).
You play a whale ("bandar") against a sealed historical price tape: your
position, cash, inventory and tool use stay encrypted on-chain while the game
resolves every round homomorphically. Balances are mock/fictional — this is a
game, not an investment product.

## Play / demo

- **Play (Practice, guest wallet):** https://arrijalu.github.io/bandar-demo-gpt/
- **Info + Proof:** https://arrijalu.github.io/bandar-info/
- **Pitch video:** _link added after the take (before submission)_
- **X post:** _link added after posting (before submission)_

## Deployed seasons (Ethereum Sepolia)

| Season | Mode | Contract | Tape selection |
| --- | --- | --- | --- |
| **S13** | **Pool Ranked** | [`0xe2135a6850dDa422888059d12761428F9495F3ee`](https://sepolia.etherscan.io/address/0xe2135a6850dDa422888059d12761428F9495F3ee#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xe2135a6850dDa422888059d12761428F9495F3ee)) | **Tape-pool draw: encrypted FHE draw from 8 committed candidates** |
| S11 | Ranked | [`0xdb343189E7A924298e5F00ed08721b47416A3952`](https://sepolia.etherscan.io/address/0xdb343189E7A924298e5F00ed08721b47416A3952#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xdb343189E7A924298e5F00ed08721b47416A3952)) | Legacy single-tape setup (pre-pool) |
| S12 | Liquidation | [`0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F`](https://sepolia.etherscan.io/address/0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F)) | Legacy single-tape setup (pre-pool) |
| rotates | Practice (current season: read the registry below) | registry `currentPractice()` / `currentSeasonId()` | Tape-pool draw, fresh candidate set burned per rotation (`scripts/pool-used.seed.json` guard refuses reuse) |
| — | Practice registry | [`0xB402815CFB4cFBde80541f03Ad01FE00E879717b`](https://sepolia.etherscan.io/address/0xB402815CFB4cFBde80541f03Ad01FE00E879717b#code) ([Sourcify](https://sourcify.dev/server/v2/contract/11155111/0xB402815CFB4cFBde80541f03Ad01FE00E879717b)) | Points at the current practice season |

**Judge path:** build a hidden position, buy exit capacity, and outlast
rivals before the sealed historical tape ends. Fastest first run is
Practice (60 s rounds, one-click guest wallet — no MetaMask or
Sepolia ETH needed; the guest wallet is funded by the drip); S13 Pool Ranked is
the fairness-upgraded ranked room (120 s rounds, round 5 180 s); S11/S12
remain live as the pre-pool legacy rooms. Entry is during SETUP and the
roster freezes at seal, so check the live phase on the site before
connecting — if a ranked room is locked, Practice is the playable route.
Gas per action is ~14.7M measured (15.9M limit, timing table below),
i.e. ~0.000011 test ETH at the measured Sepolia base fee; ranked rooms
need a Sepolia-funded wallet, Practice does not (guest wallet + drip).

The ranked contracts above and the practice registry are source-verified on **both**
Etherscan (BandarGame / BandarPracticeRegistry, solc v0.8.27 — the
address links above open the Etherscan Code tab) and Sourcify
(S11 is a runtime match, the others are creation+runtime matches —
Sourcify links in the table; the current practice season is verified
the same way after each rotation). Note: S11/S12 were deployed from
the revision **before** the tape-pool fairness module (`BandarTapePool`) and
practice registry landed in this tree; the verified source on Etherscan is
the exact deployed revision, and their operator knew the single sealed tape
in advance (the commitment proved it did not change, not that it was
unknown). Practice seasons (9001 completed to mirror; current season via the
registry — it rotates with a fresh, never-reused candidate set) and
Season 13 Pool Ranked use the pool draw from
this tree (S13 draw tx
`0xe8deb9c4ba62801151fe2499beabd49caf5889eb998c56788d477887b8f09870`,
block 12316056; pool root and commitment in
[FAIRNESS-PRACTICE.md](FAIRNESS-PRACTICE.md)). This
Practice on Sepolia uses a one-click guest wallet (no MetaMask,
60s rounds): read `currentPractice()` / `currentSeasonId()` on the
registry for the live season; do not trust a season number printed
in docs, practice rotates.


## Judge guide — 5 minutes, no trust required

1. **Minute 0–1 — see it live (no wallet).** Open
   https://arrijalu.github.io/bandar-demo-gpt/ — the welcome page shows
   the live ladder and a completed Season 4 mirror read from Sepolia.
   About page: https://arrijalu.github.io/bandar-info/
2. **Minute 1–3 — play practice.** Tap **Play Practice as a guest**
   (one-click guest wallet, no MetaMask or Sepolia ETH needed — the
   guest wallet is created in your browser and dripped test ETH), pick
   **Practice** (60 s rounds; the frontend resolves the current season
   from the registry `0xB402815CFB4cFBde80541f03Ad01FE00E879717b` —
   practice rotates, the registry is the source of truth — read it
   for the current season). Enter
   during SETUP, stack tools into one encrypted ACT, watch each sealed
   close reveal only after choices lock. Ranked rooms (S13 Pool Ranked,
   S11, S12) take seats during SETUP only; if one is locked mid-season,
   Practice is the playable route and the ranked ladder is still
   readable without a wallet.
3. **Minute 3–4 — verify finished practice seasons on-chain.**
   One-press finalize was proven in four guest seasons on
   2026-12-14 (S9034–S9036 no-trade, S9037 traded R1), taking
   **17–22 minutes** each; the guest leaderboard row filled and bot
   rows stayed pending — not instant, not a full leaderboard.
   Spot-check the final `submitStanding` tx per season on Sepolia
   Etherscan:
   S9034 (`0x518463F74E16C5757A9a63F9F9d11FF849766a2B`, value 200,000)
   [`0x4f663a81…b8d8`](https://sepolia.etherscan.io/tx/0x4f663a814f6037da9dae24617444ad0b7103284feb12addf17498c61b05bb8d8);
   S9035 (`0xb0C8F766D9Fe98F6357bdB8D7D8599Ee1E7D5520`, value 200,000)
   [`0xd1dc2a32…118`](https://sepolia.etherscan.io/tx/0xd1dc2a32e46af0357053523a1c21022fb0e7e668b50fbe698857d2320483c118);
   S9036 (`0x50A0D178a13c966a229DdF8AFe91C5Ec89738326`, value 200,000)
   [`0x5c313f06…001`](https://sepolia.etherscan.io/tx/0x5c313f063532d0031f9d0f78744805ec3a62cb026d48c51499d36c39f2c23001);
   S9037 (`0x6e2439C8ec1fcDbce9496c127460503eB02F9c8A`, R1 BUY landed,
   value 192,275)
   [`0x2138df5f…0b7`](https://sepolia.etherscan.io/tx/0x2138df5f1c812334fd7cb1d53fac86bcdc51030e62cadf278a2c551ecffa90b7).
   Earlier practice season S9001 (2026-12-11) round-1 encrypted action
   [`0x73677b0d…de3f7`](https://sepolia.etherscan.io/tx/0x73677b0d87d2a65c65cf1e7d4d2a343ecc8ed2e26ebced9a6fb64374c84de3f7)
   shows the FHE action cost in its receipt.
4. **Minute 4–5 — verify code and fairness.** All five live contracts
   (table above) are source-verified on Etherscan (`#code` links) and
   Sourcify. The 8 committed candidate-tape hashes for S13 and the
   historical practice pool are published in "Fairness: published
   candidate hashes" below; the current practice season's hashes are
   readable on-chain via `poolManifestDigest(i)` on the contract the
   registry points at. Tests:
   `npm ci && npm test` — **63 passing, 1 pending, 0 failing**
   (security spec 12 passing, 0 pending; the single pending test is
   counterfactual front-run replay, designed not built), also run by
   GitHub Actions on every push to `main` (badge above).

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


### What is encrypted, who can decrypt it, and when it opens

| Data | On-chain form | Who can decrypt | When it becomes public |
| --- | --- | --- | --- |
| Player action inputs (trade, tool) | `externalEuint32` / `externalEuint8` + input proof, ingested via `FHE.fromExternal` | Nobody — resolved homomorphically; only the resulting state handles are ACL'd to the owner | Requested trade/tool of an action open only in the mirror replay (`openPlayerMirror`) |
| Player book: cash | `euint64` | The owning wallet only (`FHE.allow` to owner + `allowThis`) | Final value/profit/points at standing publication; full book in mirror replay |
| Player book: inventory, buy/sell fills, retail capacity, heat, research, delay, locked trade, crowd penalty | `euint32` (`lockedTool`: `euint8`, `researchRecords`: `euint16`) | The owning wallet only | Mirror replay, handle by handle |
| Crowd state: `crowdPressure`, `ownPressure`, `roundSold`, `roundBoost`, `roundMature` | `euint32` | Nobody (`allowThis` only) — rivals see counts/buckets, not pressure values | Never directly; effects surface as each owner's own `crowdPenalty` |
| Sealed tape: 9 closes, 8 capacity draws, 8 jitter magnitudes/signs | `euint32` / `ebool` | Nobody during play | Each close after its round locks (proof-verified); draws/jitter at mirror tape opening |
| Pool candidates: 8 × 9 closes; drawn index | `euint32[9][8]`; `poolIndex` `euint8` | Nobody — selected handles get `allowThis` only, never ACL'd to the operator | Index + candidates proof-opened at mirror (`verifyPoolReveal` / `verifyPoolTape`) |
| Setup validity flag | `ebool` | Public decryption of the flag only | At seal (`sealSetup` with KMS proof) — the tape stays sealed |
| Performance bucket / liquidation flag | `euint8` bucket, `ebool` flag | Public decryption of that one value | When published after the round (`publishBucket` / `publishLiquidation`) |
| Wallet addresses, entrant list, action counts, phase/round/deadline, revealed closes, published standings, ladder | Plaintext | Everyone | Always — no anonymity claim; only the book, moves and tape are confidential |

Public decryption is always scoped: a disclosure request marks only
the specific handle(s) being published as publicly decryptable, and
the contract verifies the KMS proof (`FHE.checkSignatures`) before
accepting the plaintext. Everything not listed as opening stays
ciphertext for the life of the contract.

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


## Fairness: published candidate hashes (8 tapes, per pool season)

Each pool candidate is bound before the draw by a manifest digest
`keccak256(abi.encode(source, dates[9], multiplier, closes[9],
schedule…))` (`poolManifestDigest` in `scripts/pool-common.ts`), and
`poolRoot = keccak256(abi.encode(bytes32[8] digests))`. The digests
below were read live from Sepolia via `poolManifestDigest(i)` on each
contract (anyone can re-read them; the candidate *contents* stay
private until mirror, because publishing them would let players
identify the drawn tape from the first revealed closes). At mirror,
the drawn index and candidates are proof-opened and anyone can
recompute the digest from the published manifest and check it against
this list and the pool root.

**Season 13 Pool Ranked** (`0xe2135a6850dDa422888059d12761428F9495F3ee`),
poolRoot `0x8e08517623d81cf32d29c4bdee6cff44fcbeae50ccf013ecb2d3cb6e62b79062`,
draw tx `0xe8deb9c4ba62801151fe2499beabd49caf5889eb998c56788d477887b8f09870`:

| # | Candidate manifest digest |
| --- | --- |
| 0 | `0x8561f2973d728ecc06cd1c30c10904d6aee7dc274ee90e41e1bf722cb14bda0b` |
| 1 | `0x3c24bb4e7ea836e43428e19471dc3bf94fd242e093f504adf8fc19a3f3930535` |
| 2 | `0x3683ccd1cd9bd0cc086db635ea5ae82930cc28fbbfd77045d16dc857d50fd490` |
| 3 | `0x09a04c3cacb97e2c25b434d6ce49875c45b2206a9e880ca76d7087d9c514d1f9` |
| 4 | `0x0f61d149513259411f49a7c9ad78dad798871d7c7a075275b81c091302dd8196` |
| 5 | `0xc666b65633b7aebd5a1323e7f3f6b45b2871dfaccb691bbc8e0c39a35bbc8ac3` |
| 6 | `0x89f45f786747827211f8620f3e49203a99b9ba8dc70625040f906ae12f070c98` |
| 7 | `0x8d1c318d156baf0c5bfaa6ef09b74a8de8abe775fbaa63feecc2fc8b6f3d5804` |

**Historical practice pool (seasons 9001/9002/9008/9009 — burned,
never reused)**. This candidate set was reused across those seasons;
that leak is fixed: every rotation now burns a fresh set and the
deploy guard (`scripts/pool-used.seed.json`) refuses a reused root,
digest or tape. Read the registry
`0xB402815CFB4cFBde80541f03Ad01FE00E879717b` for the current practice
season and its digests (`poolManifestDigest(i)` on-chain). Burned
poolRoot
`0x95f890e0dd6465c6f81e9d4f5b29029bfc4163e2399de26db47678bcebbbf75a`:

| # | Candidate manifest digest |
| --- | --- |
| 0 | `0xcd776c3cc9375fa7716e65f2c98be738d6c940fb9c9d69c8c303470753436930` |
| 1 | `0x09a19577df18f9de37f66779d06f9f31e404cc062e91237558c8071b61bd3dfc` |
| 2 | `0x97c4a20fa02a2c93f5de278cf9efa9e72a99de2055fa3e3d5c1746397b5485dc` |
| 3 | `0x7e64e27e6a3d02e0719dd319bda4ff63a9e43bec303dd868bc6c375a12e6396c` |
| 4 | `0x7c21ff164f22275a7c18db3ca4aff378e37e6a87a5f80fb30188d4342d85870f` |
| 5 | `0xb49f8332dde0342959f91737e85fdcd1aed9a1826b0c75e2a3a086069d5fa655` |
| 6 | `0x5308afbfe0ac7394ba5876da0208c593cc3278df15abd017f8897587ba8bd034` |
| 7 | `0x0e5153dd36d64c07a5941c7fb2efede3f41e1d1a850d5d3b0ae3eea74fc5160a` |

**Practice season 9010 snapshot (deployed 2026-12-13, first fresh-set
rotation)** (`0xF88d0d52eb4ACc3A6262259f22B21af1d18287EF`, Sourcify
creation+runtime match; deploy tx
`0x9706919d5b5a3d71835541e82d1e356df5b63b0921b3990d09d3d0b0f0d8f88c`,
draw tx `0x298ff9f3195db5add1ba6afe2a19a4bdf9bfc2ad24d208dd4241663a1a07a4c8`,
registry `setPractice` tx
`0x9624a6bfacc38cbcc069548568b901c4e23c498ec3fb69cd60080e198732ecc4`).
Practice keeps rotating with a fresh set each time — read the registry
for the current season. 9010 poolRoot
`0xbb8dec740b65524e40ebf4d667cc35bafe23e0dab77a404950e2c1d2838e082d`:

| # | Candidate manifest digest |
| --- | --- |
| 0 | `0x48972b01f42b8edb27b0b8c34c7503ef63566459c6648ddf71602ac59be16f53` |
| 1 | `0x903e7044b4c67d0671c19a13bbf032465faf1689632350e59731c2e353fff52c` |
| 2 | `0x80d40de8c2d76747662bd919b0653587304bc1b800fccf8f989d2d36db95af8c` |
| 3 | `0xf2c1c486abb08d7e070a0eb281f59aecc304f6135a1755bcf698a7a78fa73182` |
| 4 | `0x4c1e51e31d378ab81f1c4719feb10a8151c80526f7616a015765ec7fc633a457` |
| 5 | `0xbdf538c58066db44622c3da26c8f3e5860011d055f27e9c5c0af676d4b2311cf` |
| 6 | `0x84bd9fdfb5a992294546b99b54f4fc396978993cef2ed43bd0340389856a0466` |
| 7 | `0xa5017c0dfc0c99fb7814ba4fefe86bc87d0731b03e001ad1a8696eef8504b834` |

## Action timing and signing burden (measured 2026-12-11)

| Piece | Number | Basis |
| --- | --- | --- |
| Hide the move (FHE encrypt + ZK proof), cold | ~24.5 s for a 5-move stack (10 values) | Measured, Node, Sepolia proof-reuse test. Browser worker time not yet sampled. |
| Hide the move, warm | ~0 s wait at ACT | Derived from code: the proof is pre-computed while the player decides. Changing the dial/tool at the last second = cold again. |
| Chain confirmation | ~1 Sepolia block | Measured: last 50 blocks averaged 12.96 s/block, so average wait ≈ 6.5 s, worst ≈ 13 s, plus 0.8 s receipt polling. |
| Gas per action | 15.66–15.68M gas | Measured on-chain from `ActionResolved` txs. The frontend sets an 18M gas limit. |
| Gas cost on Sepolia | ≈ 0.000011 test ETH/action | Derived: ~14.7M measured × ~0.00072 gwei base fee measured in the same block. Test money. |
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

Test status (verified run, 2026-12-11, `npm ci && npm test`, exit 0,
FHEVM mock): **63 passing, 1 pending, 0 failing** in this public
package — the same suite GitHub Actions runs on every push to `main`
(badge at the top). The security spec runs in full: **12 passing,
0 pending** (non-owner setup/seal, unregistered-wallet action, double
round completion idempotency, second setup after sealing,
mismatched-close reveal, unauthorized/premature finalize and early
lock, pool operator-seat bar + one-shot draw/no re-roll, mirror by
non-publisher, consumed-disclosure reuse, replay tampering and
cross-wallet replay, standing for another wallet / tampered value).
The single pending test is a documented scope placeholder:
counterfactual front-run replay in the mirror (designed, not built —
the mirror replays the player's own rounds for verification only).
Earlier placeholder skips were removed on 2026-12-11 by converting
them to real coverage rather than deleting the assertions: practice
mode is now tested as a separate unranked season via the registry,
the season spec asserts published standings, standing-resubmission
rejection and the FINALIZED phase, and the lifecycle placeholders
duplicated security-spec tests that now run. Passing suites and
source verification do not by themselves prove contract correctness.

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

# Practice season (mode 2, 60 s rounds) + fresh registry pointing at it
POOL_TAPES_JSON=/path/outside/repo/tapes.json \
DEPLOYER_PRIVATE_KEY=... \
MODE=2 SEASON_ID=<next-practice-id> NORMAL_DURATION=30 LONG_DURATION=30 \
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
