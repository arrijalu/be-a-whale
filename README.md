# Be a Whale — contracts

Confidential on-chain trading game built on [Zama FHEVM](https://docs.zama.ai/fhevm).
You play a whale ("bandar") against a sealed historical price tape: your
position, cash, inventory and tool use stay encrypted on-chain while the game
resolves every round homomorphically. Balances are mock/fictional — this is a
game, not an investment product.

## Deployed seasons (Ethereum Sepolia)

| Season | Mode | Contract |
| --- | --- | --- |
| S11 | Ranked | [`0xdb343189E7A924298e5F00ed08721b47416A3952`](https://sepolia.etherscan.io/address/0xdb343189E7A924298e5F00ed08721b47416A3952) |
| S12 | Liquidation | [`0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F`](https://sepolia.etherscan.io/address/0xBbD754247295a3bDA8F30b063BDf5bA8553fbd5F) |

Both are source-verified on Etherscan. Note: S11/S12 were deployed from the
revision before the tape-pool fairness module (`BandarTapePool`) and practice
registry landed in this tree; the verified source on Etherscan is the exact
deployed revision.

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

The tape-pool module (`BandarTapePool`, in this tree, not in S11/S12) extends
step 1: several candidate tapes are committed encrypted, one is drawn with a
revealed salt, and the unchosen tapes are opened for audit.

## Layout

- `contracts/BandarGame.sol` — season contract (entry point, events, views)
- `contracts/BandarSeason.sol` — lifecycle: setup, rounds, close, mirror, standings
- `contracts/BandarRankedMath.sol` — encrypted action resolution and economy
- `contracts/BandarReplay.sol` — mirror replay verification
- `contracts/BandarTapePool.sol` — tape-pool fairness (commit → draw → audit)
- `contracts/BandarScoring.sol`, `BandarSchedule.sol`, `BandarTypes.sol` — scoring, schedule, shared types
- `contracts/BandarPracticeRegistry.sol` — practice-mode registry
- `test/` — Hardhat/FHEVM-mock test suites plus a plaintext oracle
  (`test/oracle/bandarOracle.ts`) that mirrors the encrypted economy

Steward scripts, tape pool contents and deployment secrets are deliberately
not in this repo.

## Build and test

```sh
npm install
npm run compile
npm test
```

Solidity 0.8.27, optimizer 200 runs (keeps `BandarGame` under the EIP-170
limit), Cancun EVM. Secrets (mnemonic, deployer key, Etherscan API key) are
read from Hardhat vars / environment only — see `hardhat.config.ts`.

Test status at packaging (2026-12-11, FHEVM mock, this tree):
**48 passing, 13 pending, 4 failing.** The 4 failures are oracle drift from
the in-flight economy rebalance (3 in `Bandar.oracle.spec.ts`, 1 in
`Bandar.season.spec.ts`); the plaintext oracle has not yet been re-synced to
the rebalanced contract economy. They are reported, not hidden.

## License

BSD-3-Clause-Clear, following the Zama FHEVM Hardhat template this project
started from. See `LICENSE`.
