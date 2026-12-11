// Shared pool-season helpers: candidate manifest digest + manifest shape.
// The digest binds everything the operator commits per candidate BEFORE
// the draw (source/dates/multiplier/closes/schedule). Draws + jitter are
// generated on-chain at draw time, so they cannot be in the digest; they
// are anchored instead by the encrypted handles and verified at mirror
// via tape openings against the published manifest fields.
//
// Candidate tape contents are operator-supplied (see pool-deploy.ts) and
// are deliberately NOT part of this repo: publishing the 8 candidates
// would let anyone identify the drawn tape from the first revealed
// closes. See FAIRNESS-PRACTICE.md.
import { ethers } from "ethers";

export interface PoolTape {
  // Human label for the operator's own records; never sent on-chain.
  name?: string;
  // Sealed-manifest source line, revealed at mirror. Must describe the
  // data source and scaling honestly enough for anyone to re-fetch the
  // same closes and verify the scaled tape.
  source: string;
  // 9 sample dates, one per close.
  dates: string[];
  // Scaled closes: closes[0] = 100, every close in [25, 400].
  closes: bigint[];
}

export interface ScheduleShape {
  longRounds: readonly (number | bigint)[];
  longRoundCount: number | bigint;
  normalDuration: number | bigint;
  longDuration: number | bigint;
  normalActionLimit: number | bigint;
  longActionLimit: number | bigint;
  rulesVersion: number | bigint;
}

export const POOL_MULTIPLIER = 7919n;

const coder = ethers.AbiCoder.defaultAbiCoder();

export function poolManifestDigest(
  tape: PoolTape,
  schedule: ScheduleShape,
): string {
  return ethers.keccak256(coder.encode(
    ["string", "string[9]", "uint256", "uint32[9]",
     "uint8[2]", "uint8", "uint32", "uint32", "uint16", "uint16", "uint32"],
    [tape.source, tape.dates, POOL_MULTIPLIER, tape.closes,
     [...schedule.longRounds], schedule.longRoundCount,
     schedule.normalDuration, schedule.longDuration,
     schedule.normalActionLimit, schedule.longActionLimit,
     schedule.rulesVersion],
  ));
}

export function poolRoot(digests: string[]): string {
  return ethers.keccak256(coder.encode(["bytes32[8]"], [digests]));
}

// Manifest as publishMirror expects it; draws/jitter are the values
// learned from mirror tape openings (on-chain random, unknown earlier).
export function poolManifest(
  tape: PoolTape,
  schedule: ScheduleShape,
  draws: bigint[],
  jitterMagnitudes: bigint[],
  jitterNegative: boolean[],
) {
  return {
    source: tape.source,
    dates: tape.dates,
    multiplier: POOL_MULTIPLIER,
    closes: tape.closes,
    draws,
    jitterMagnitudes,
    jitterNegative,
    longRounds: [...schedule.longRounds],
    longRoundCount: schedule.longRoundCount,
    normalDuration: schedule.normalDuration,
    longDuration: schedule.longDuration,
    normalActionLimit: schedule.normalActionLimit,
    longActionLimit: schedule.longActionLimit,
    rulesVersion: schedule.rulesVersion,
  };
}
