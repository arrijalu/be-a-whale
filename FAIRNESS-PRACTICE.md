# Fairness (tape-pool draw) + on-chain practice

## Problem

Legacy setup: the operator picks ONE tape, encrypts it, and knows every
close / draw / jitter before round 1. The setup commitment proves the tape
did not change; it does not prove the operator did not know it. Seasons
S11 (ranked) and S12 (liquidation) were deployed with that legacy setup,
before the tape-pool module in this tree existed — that is an honest
limit of those two seasons, stated in the README. The practice seasons
(9001 completed, 9002 current), **Season 13 Pool Ranked** (below), and any season deployed with
`scripts/deploy-pool-season.ts` use the pool draw below. S13 sits
alongside S11/S12; it does not replace or rewrite their history.

## Pool draw (`contracts/BandarTapePool.sol`)

1. The operator commits a POOL of 8 candidate tapes (real historical
   windows; the candidate contents are operator-supplied at deploy time
   via `POOL_TAPES_JSON` and are deliberately not in this repo — publishing
   them would let players identify the tape from the first revealed
   closes) one per tx: `submitPoolTape(k, closes[9], manifestDigest_k)`.
   Each candidate is range-validated in FHE (close0 = 100, closes in
   [25, 400]); validation accumulates into the same `setupValid` handle
   the seal flow already proof-checks. Candidate manifest digests bind
   source/dates/multiplier/closes/schedule (`poolManifestDigest` in
   `scripts/pool-common.ts`); the pool root = keccak(digests) is the
   sealed manifest hash until mirror.
2. `drawTape(salt, sealedURI)` (permissionless, one-shot, only after all
   8 are committed): `idx = FHE.randEuint8(8)` (uniform, power-of-two
   bound), selected close[i] = oblivious mux over pool[k][i] with
   eq(idx, k) computed once and reused. Capacity draws and signal jitter
   are ALSO generated on-chain (`randEuint16(256)` folded into [0, 200],
   `randEuint8(64)` folded into [0, 50], `randEbool()`; fold = values
   above the range wrap to the low end, so low draws are twice as
   likely, mean draw ~84 vs the legacy ladder mean 87.5), so the operator
   knows none of them. Selected handles get `allowThis` only — never
   ACL'd to the operator. The draw sets setupImported + commitment
   (binding all 72 pool handles, digests, schedule, salt), so the
   existing enter/seal/open/round flow is unchanged downstream.
3. Owner and mirrorPublisher are BANNED from `enter()` in pool seasons.
   Residual leak, stated plainly: the operator knows the contents of all
   8 candidate tapes, so as closes reveal round by round the operator
   can match them against the candidate set and, after several closes,
   infer which tape was drawn — potentially before the season ends.
   With no seat and no position that knowledge cannot be traded by the
   operator; off-chain collusion / season abandonment remain visible,
   reputational risks, not silent ones. Players never see the
   candidates. The draw removes the operator's *advance* knowledge and
   the ability to pick or re-roll a favourable tape; it does not make
   the operator blind for the whole season.
4. Mirror audit: `requestPoolReveal`/`verifyPoolReveal` proof-reveals idx
   (and only then sets sealedManifestHash = digests[idx], so
   `publishMirror` is unchanged); `requestPoolTape(k)`/`verifyPoolTape`
   proof-opens a candidate's 9 closes and, for k = idx, checks them
   against the published manifest closes. `finalizeSeason` requires both
   in pool mode. Anyone can recompute digests[idx] from the published
   manifest off-chain.
5. Close digests are skipped in pool mode (the operator cannot
   precompute a salt for an unknown pick). Close authenticity is already
   bound by the FHE decryption proof on the selected-tape handle
   (`checkSignatures`).

Why FHE rand over blockhash commit-reveal: blockhash is public the moment
it exists — the operator would know idx before round 1 and could abort /
re-roll seasons until a favourable tape appears. Encrypted rand is
unobservable to everyone (operator included) until mirror, so re-rolling
buys nothing.

## Season 13 Pool Ranked — live deployment + residual inference limit

Season 13 is the ranked deployment of the pool draw, so the fairness
property above is not practice-only: mode 0, 8 × 120 s rounds (round 5:
180 s), same economy as S11 (sell 102%, settlement mark 95%, tool fees
300/400/200/300/200/400, capacity base 100 capped at 700).

| Fact | Value (Sepolia) |
| --- | --- |
| Contract | `0xe2135a6850dDa422888059d12761428F9495F3ee` |
| Candidate count | 8 fresh real-history tapes, distinct from the practice pool; contents private, never published (publishing them would let players identify the draw as closes reveal) |
| Pool root | `0x8e08517623d81cf32d29c4bdee6cff44fcbeae50ccf013ecb2d3cb6e62b79062` |
| Commitment | `0x04d9b9fe5e239e2faeab796a3b42a16197b053cd485eaeb06eb17b49ee89057a` |
| Draw tx / block | `0xe8deb9c4ba62801151fe2499beabd49caf5889eb998c56788d477887b8f09870` / 12316056 |
| Etherscan + Sourcify source | Verified on both (Etherscan Code tab + Sourcify creation+runtime match), as are S11, S12, practice 9002 and the registry — links in the README table. |

Mitigations, and exactly what each one does and does not buy:

1. **No seat.** Owner and mirrorPublisher revert in `enter()` in pool
   seasons (verified on S13 at deploy: the deployer's `enter` reverts
   "operator seat"; a fresh wallet's `enter` staticCall succeeds). The
   operator holds no position, so inferred tape knowledge cannot be
   traded in-room by the operator.
2. **No pick, no re-roll.** All 8 candidates were committed encrypted
   before the one-shot, permissionless `drawTape`; the index is
   `FHE.randEuint8(8)` and stays encrypted (selected handles get
   `allowThis` only, never ACL'd to the operator). Re-rolling buys
   nothing because nobody can observe the index to know whether a
   re-roll helped. Capacity draws and signal jitter are likewise
   generated on-chain, unknown to the operator.
3. **Commitment before play.** The pool root and commitment above bind
   all 72 candidate handles, digests, schedule and salt before round 1;
   the committed tape cannot be replaced without failing verification.
   Commitment is integrity, not secrecy from the operator.
4. **Mirror verification.** At season end `requestPoolReveal` /
   `verifyPoolReveal` proof-reveals the drawn index, `requestPoolTape(k)`
   / `verifyPoolTape` proof-opens candidates (the drawn one is checked
   against the published manifest closes), and `finalizeSeason` requires
   both in pool mode. Anyone can recompute `digests[idx]` from the
   published manifest off-chain and re-fetch the raw historical closes,
   apply the disclosed transform (rebased to 100, returns ×2 clamped
   ±4%/round), and replay the season.

**Residual limit — operator inference, quantified as far as honesty
allows.** The operator supplied and therefore knows all 8 candidates:
the draw carries only 3 bits of uncertainty to the operator. Close 0 is
100 for every candidate, so it discriminates nothing; each revealed
close can only shrink the matching set, and after several closes the
operator may identify the drawn tape before the season ends — possibly
well before round 8. We do not claim a specific round: how fast the set
collapses depends on the private candidates, and publishing them to
prove a slower collapse would destroy the secrecy the pool exists for.
What bounds the damage: no seat and no position (above), no ability to
change closes or the draw, and the two remaining abuse channels —
off-chain collusion (telling a player) and season abandonment/stalling
by the steward — are visible, attributable, reputational acts, not
silent ones. The steward can delay reveals/progression; it cannot alter
a close. Players never see the candidate set, so inference asymmetry
runs operator-vs-players, bounded as stated — not zero. Removing it
entirely needs candidates the operator never knows (e.g. third-party /
MPC candidate sourcing, or a much larger pool: each doubling adds one
bit and delays identification); that is roadmap, not shipped, and is
not claimed here.

## Practice mode (mode 2)

- Same `BandarGame`, mode = 2, normalDuration = longDuration = 30 s,
  pool-drawn tape. `enter()` does not take the ranked-season lock and
  scoring does not move the ladder (rankBefore = rankAfter), so practice
  can run while a ranked season is live and never touches standings.
- Start anytime: the steward seals ~10 s after the first non-operator
  entry, drives 8 × 30 s rounds + reveals, then mirror-finalizes. When a
  practice season reaches MIRROR (or sits empty past a TTL), the practice
  steward deploys the NEXT pool practice season and points
  `BandarPracticeRegistry.currentPractice` at it; the frontend reads the
  registry, so the Practice card always lands on a joinable room.
- A full practice run: enter → seal/open ~1 min → 8 rounds × (30 s play +
  ~25 s reveal) → settlement/finalize-standing in the frontend.
- Live practice deployment (Sepolia): registry
  `0xB402815CFB4cFBde80541f03Ad01FE00E879717b` (the source of truth —
  practice rotates), current practice season 9002
  `0x4F83744F7eE196E31B975dE3a0df5018515bEA63` (pool-drawn). Season 9001
  (`0x55B90Bcc62f1454fB3dE69D2892138489131A0D9`) completed end-to-end
  through mirror + standing on 2026-12-11; its enter/action/mirror/
  standing/finalize tx hashes are in the README judge guide. All five
  live contracts are Etherscan- and Sourcify-verified (README table).
- Published candidate hashes: the 8 manifest digests for S13 and for
  practice 9002, with pool roots, are listed in the README section
  "Fairness: published candidate hashes" and are readable on-chain via
  `poolManifestDigest(i)`.
