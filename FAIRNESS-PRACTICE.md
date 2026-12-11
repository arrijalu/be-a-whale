# Fairness (tape-pool draw) + on-chain practice

## Problem

Legacy setup: the operator picks ONE tape, encrypts it, and knows every
close / draw / jitter before round 1. The setup commitment proves the tape
did not change; it does not prove the operator did not know it. Seasons
S11 (ranked) and S12 (liquidation) were deployed with that legacy setup,
before the tape-pool module in this tree existed — that is an honest
limit of those two seasons, stated in the README. The practice season
(9001) and any season deployed with `scripts/deploy-pool-season.ts` use
the pool draw below.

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
  `0xB402815CFB4cFBde80541f03Ad01FE00E879717b`, practice season 9001
  `0x55B90Bcc62f1454fB3dE69D2892138489131A0D9` (pool-drawn). See the
  README for verification status.
