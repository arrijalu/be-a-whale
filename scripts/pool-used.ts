// Pool reuse guard: a candidate set is burned forever once deployed.
// Mirror reveals the selected tape, and the 8 manifest digests are
// readable on-chain, so reusing a set (the 9001/9002/9008/9009 bug:
// identical poolRoot every rotation) leaks fairness. This module is
// the single burn authority on the operator machine that deploys:
// reservePool() records root + digests + schedule-independent tape
// fingerprints BEFORE any deploy tx is sent, so a crashed or hung
// deploy can never silently reuse the set. Reservations are never
// freed automatically; a failed deploy burns its set on purpose.
//
// File: scripts/pool-used.seed.json next to this module (override
// POOL_USED_PATH). The shipped seed burns the legacy practice pool
// (reused 9001/9002/9008/9009) and the ranked Season 13 pool by
// root + digests, all already public on-chain.
// Exactly one machine may write it at a time: after the practice
// steward takes over on the VPS, that copy is authoritative and the
// local copy must not be used to deploy again (copying an older file
// over a newer one would resurrect burned sets).
import { ethers } from "ethers";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  poolManifestDigest, poolRoot, type PoolTape, type ScheduleShape,
} from "./pool-common";

export interface PoolUsedEntry {
  root: string;
  digests: string[];
  fingerprints: string[];
  seasonId?: number;
  mode?: number;
  address?: string;
  status: "reserved" | "deployed" | "seed";
  reservedAt: string;
  note?: string;
}

export interface PoolUsedFile {
  version: 1;
  entries: PoolUsedEntry[];
}

export function poolUsedPath(): string {
  return process.env.POOL_USED_PATH
    ? path.resolve(process.env.POOL_USED_PATH)
    : path.resolve(__dirname, "pool-used.seed.json");
}

// Schedule-independent identity of one candidate tape: same closes on
// the same dates from the same source is the same tape even if the
// season schedule (and therefore the manifest digest) differs.
export function tapeFingerprint(tape: PoolTape): string {
  return ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify({
    source: tape.source,
    dates: tape.dates,
    closes: tape.closes.map(String),
  })));
}

export function poolIdentity(tapes: PoolTape[], schedule: ScheduleShape) {
  const digests = tapes.map((t) => poolManifestDigest(t, schedule));
  return {
    digests,
    root: poolRoot(digests),
    fingerprints: tapes.map(tapeFingerprint),
  };
}

export function loadPoolUsed(file = poolUsedPath()): PoolUsedFile {
  if (!fs.existsSync(file)) return { version: 1, entries: [] };
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (raw.version !== 1 || !Array.isArray(raw.entries)) {
    throw new Error(`pool-used file ${file} has unknown shape; refusing`);
  }
  return raw as PoolUsedFile;
}

function savePoolUsed(data: PoolUsedFile, file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  const dirFd = fs.openSync(path.dirname(file), "r");
  try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
}

// Best-effort cross-process lock on the same machine (O_EXCL lockfile).
// Stale locks older than 10 minutes are broken loudly: a deploy that
// hung holding the lock must not brick rotations forever, and its set
// is already burned by the reservation it wrote (or never wrote).
function withLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(lock, "wx", 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw e;
      const ageMs = Date.now() - fs.statSync(lock).mtimeMs;
      if (ageMs > 10 * 60_000) {
        console.log(`pool-used: breaking stale lock ${lock} (age ${Math.round(ageMs / 1000)}s)`);
        fs.unlinkSync(lock);
        continue;
      }
      if (attempt >= 50) throw new Error(`pool-used lock held: ${lock}`);
      const until = Date.now() + 200;
      while (Date.now() < until) { /* spin: sync API, short wait */ }
    }
  }
  try {
    return fn();
  } finally {
    try { fs.unlinkSync(lock); } catch {}
  }
}

export function assertPoolUnused(
  tapes: PoolTape[],
  schedule: ScheduleShape,
  file = poolUsedPath(),
) {
  if (tapes.length !== 8) throw new Error("pool draw needs exactly 8 tapes");
  const id = poolIdentity(tapes, schedule);
  const seen = new Set<string>();
  for (const fp of id.fingerprints) {
    if (seen.has(fp)) throw new Error("pool contains a duplicated tape");
    seen.add(fp);
  }
  const used = loadPoolUsed(file);
  for (const entry of used.entries) {
    if (entry.root.toLowerCase() === id.root.toLowerCase()) {
      throw new Error(
        `pool root ${id.root} already used (season ${entry.seasonId ?? "?"}, ${entry.status}); refusing reuse`,
      );
    }
    for (const d of id.digests) {
      if (entry.digests.some((x) => x.toLowerCase() === d.toLowerCase())) {
        throw new Error(
          `pool digest ${d} already used (season ${entry.seasonId ?? "?"}); refusing reuse`,
        );
      }
    }
    for (const fp of id.fingerprints) {
      if (entry.fingerprints.some((x) => x.toLowerCase() === fp.toLowerCase())) {
        throw new Error(
          `tape fingerprint ${fp} already used (season ${entry.seasonId ?? "?"}); refusing reuse`,
        );
      }
    }
  }
  return id;
}

// Reserve (burn) the set before deploying. Returns the identity.
export function reservePool(
  tapes: PoolTape[],
  schedule: ScheduleShape,
  meta: { seasonId: number; mode: number },
  file = poolUsedPath(),
) {
  return withLock(file, () => {
    const id = assertPoolUnused(tapes, schedule, file);
    const used = loadPoolUsed(file);
    used.entries.push({
      root: id.root,
      digests: id.digests,
      fingerprints: id.fingerprints,
      seasonId: meta.seasonId,
      mode: meta.mode,
      status: "reserved",
      reservedAt: new Date().toISOString(),
    });
    savePoolUsed(used, file);
    return id;
  });
}

export function markPoolDeployed(
  root: string,
  address: string,
  file = poolUsedPath(),
) {
  withLock(file, () => {
    const used = loadPoolUsed(file);
    const entry = used.entries.find(
      (e) => e.root.toLowerCase() === root.toLowerCase(),
    );
    if (!entry) throw new Error(`pool root ${root} not reserved; cannot mark deployed`);
    entry.status = "deployed";
    entry.address = address;
    savePoolUsed(used, file);
  });
}

export function seedPoolUsed(
  entries: PoolUsedEntry[],
  file = poolUsedPath(),
) {
  withLock(file, () => {
    const used = loadPoolUsed(file);
    for (const entry of entries) {
      if (!used.entries.some(
        (e) => e.root.toLowerCase() === entry.root.toLowerCase(),
      )) {
        used.entries.push(entry);
      }
    }
    savePoolUsed(used, file);
  });
}

// First set whose tapes are all unused under this schedule, or null.
export function firstUnusedSet(
  sets: PoolTape[][],
  schedule: ScheduleShape,
  file = poolUsedPath(),
): { index: number; tapes: PoolTape[] } | null {
  for (let i = 0; i < sets.length; i++) {
    try {
      assertPoolUnused(sets[i]!, schedule, file);
      return { index: i, tapes: sets[i]! };
    } catch {
      continue;
    }
  }
  return null;
}
