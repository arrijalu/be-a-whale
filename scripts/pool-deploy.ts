// Deploy a pool-drawn season (any mode) + optional practice registry.
// The operator commits all 8 candidate tapes encrypted, then calls
// drawTape: the contract picks the index with FHE rand, so nobody —
// operator included — knows which tape is live at draw time. See
// FAIRNESS-PRACTICE.md for the design and its residual leak (the
// operator knows the 8 candidates and can infer the pick as closes
// reveal; owner/mirrorPublisher are banned from entering pool seasons).
//
// Candidate tapes are loaded from a JSON file OUTSIDE this repo
// (POOL_TAPES_JSON): publishing the candidates would let players
// identify the drawn tape early. scripts/pool-tapes.example.json shows
// the shape with placeholder data that this script refuses to deploy.
// Keys come from the environment / Hardhat vars only (see
// hardhat.config.ts) — never commit a key, mnemonic, or tape file.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { poolManifestDigest, poolRoot, type PoolTape } from "./pool-common";
import { markPoolDeployed, reservePool } from "./pool-used";

export interface PoolSeasonOpts {
  mode: number; // 0 ranked, 1 liquidation, 2 practice
  seasonId: number;
  normalDuration: bigint;
  longDuration: bigint;
  // Defaults to the deployer. Whoever holds these roles cannot enter
  // the season (enforced on-chain in pool mode).
  mirrorPublisher?: string;
  practiceWallet?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const isNonceRace = (e: any) =>
  /nonce|replacement transaction/i.test(
    String(e?.shortMessage || e?.message || e),
  );

// A steward sharing the deployer account may fire round txs while this
// runs: retry the SEND on nonce races with a fresh nonce.
export async function minedRetry(label: string, send: () => Promise<any>) {
  for (let attempt = 1; ; attempt++) {
    try {
      const tx = await send();
      console.log(`${label} tx: ${tx.hash}`);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error(`${label} failed`);
      return receipt;
    } catch (e: any) {
      if (!isNonceRace(e) || attempt >= 20) throw e;
      console.log(`${label} nonce race, retry ${attempt}`);
      await sleep(10_000);
    }
  }
}

export function scheduleFor(opts: PoolSeasonOpts) {
  return {
    longRounds: [5, 0],
    longRoundCount: 1,
    normalDuration: opts.normalDuration,
    longDuration: opts.longDuration,
    normalActionLimit: 60,
    longActionLimit: 60,
    rulesVersion: 5,
  };
}

// Load and validate the 8 candidate tapes from POOL_TAPES_JSON.
// Shape: [{ "name"?, "source", "dates": [9 strings],
//           "closes": [9 integers, closes[0] = 100, each in 25..400] }]
export function loadPoolTapes(path: string): PoolTape[] {
  const raw = JSON.parse(fs.readFileSync(path, "utf8"));
  if (!Array.isArray(raw) || raw.length !== 8) {
    throw new Error("POOL_TAPES_JSON must contain exactly 8 candidate tapes");
  }
  return raw.map((t: any, k: number) => {
    if (typeof t?.source !== "string" || t.source.length === 0) {
      throw new Error(`tape ${k}: missing source line`);
    }
    if (
      process.env.ALLOW_EXAMPLE_POOL !== "1" &&
      /EXAMPLE/i.test(t.source)
    ) {
      throw new Error(
        `tape ${k}: placeholder example tape — supply real candidates ` +
          "via POOL_TAPES_JSON (or ALLOW_EXAMPLE_POOL=1 for a dry run)",
      );
    }
    if (!Array.isArray(t.dates) || t.dates.length !== 9) {
      throw new Error(`tape ${k}: dates must have 9 entries`);
    }
    if (!Array.isArray(t.closes) || t.closes.length !== 9) {
      throw new Error(`tape ${k}: closes must have 9 entries`);
    }
    const closes = t.closes.map((c: unknown) => BigInt(c as any));
    if (closes[0] !== 100n) throw new Error(`tape ${k}: closes[0] must be 100`);
    for (const c of closes) {
      if (c < 25n || c > 400n) {
        throw new Error(`tape ${k}: close ${c} outside [25, 400]`);
      }
    }
    return {
      name: typeof t.name === "string" ? t.name : undefined,
      source: t.source,
      dates: t.dates.map(String),
      closes,
    };
  });
}

export async function deployPoolSeason(
  hre: any,
  opts: PoolSeasonOpts,
  tapes: PoolTape[],
) {
  if (tapes.length !== 8) throw new Error("pool draw needs exactly 8 tapes");
  // Burn the set BEFORE any deploy tx (pool-used.json guard): reuse
  // of a root/digest/tape fingerprint is refused, and a crashed
  // deploy cannot retry with the same candidates.
  const reserved = reservePool(tapes, scheduleFor(opts), {
    seasonId: opts.seasonId, mode: opts.mode,
  });
  console.log(`pool reserved root ${reserved.root} (season ${opts.seasonId})`);
  const { ethers } = hre;
  const [deployer] = await ethers.getSigners();
  const owner = await deployer.getAddress();
  const schedule = scheduleFor(opts);

  async function deploy(name: string, libraries = {}, args: unknown[] = []) {
    const factory = await ethers.getContractFactory(name, {
      signer: deployer,
      libraries,
    });
    for (let attempt = 1; ; attempt++) {
      try {
        const contract = await factory.deploy(...args);
        console.log(`${name} deployment tx: ${contract.deploymentTransaction()?.hash}`);
        await contract.waitForDeployment();
        return contract;
      } catch (e) {
        if (!isNonceRace(e) || attempt >= 20) throw e;
        console.log(`${name} nonce race, retry ${attempt}`);
        await sleep(10_000);
      }
    }
  }

  const rankedMath = await deploy("BandarRankedMath");
  const scheduleLib = await deploy("BandarSchedule");
  const scoring = await deploy("BandarScoring");
  const BandarRankedMath = await rankedMath.getAddress();
  const BandarSchedule = await scheduleLib.getAddress();
  const BandarScoring = await scoring.getAddress();
  const replay = await deploy("BandarReplay", { BandarRankedMath });
  const BandarReplay = await replay.getAddress();
  const tapePool = await deploy("BandarTapePool", { BandarSchedule });
  const BandarTapePool = await tapePool.getAddress();
  const season = await deploy("BandarSeason", {
    BandarRankedMath,
    BandarSchedule,
    BandarReplay,
    BandarScoring,
  });
  const BandarSeason = await season.getAddress();

  const game: any = await deploy(
    "BandarGame",
    { BandarRankedMath, BandarSeason, BandarSchedule, BandarTapePool },
    [{
      seasonId: opts.seasonId,
      tapeId: opts.seasonId,
      mode: opts.mode,
      mirrorPublisher: opts.mirrorPublisher ?? owner,
      practiceWallet: opts.practiceWallet ?? ethers.ZeroAddress,
      ...schedule,
    }],
  );
  const address = await game.getAddress();
  console.log(`BandarGame (pool, mode=${opts.mode}, season=${opts.seasonId}): ${address}`);

  await hre.fhevm.initializeCLIApi();
  const digests = tapes.map((t) => poolManifestDigest(t, schedule));
  for (let k = 0; k < tapes.length; k++) {
    const input = hre.fhevm.createEncryptedInput(address, owner);
    for (const close of tapes[k]!.closes) input.add32(close);
    const encrypted = await input.encrypt();
    await minedRetry(`submitPoolTape ${k}`, () =>
      game.submitPoolTape(k, {
        closes: encrypted.handles.map((h: any) => ethers.hexlify(h)),
        inputProof: encrypted.inputProof,
        manifestDigest: digests[k],
      }),
    );
  }
  // The salt only binds the draw commitment; it is not needed again
  // (pool mode has no close digests), so it is never printed or stored.
  const salt = `0x${randomBytes(32).toString("hex")}`;
  const sealedURI = `bandar://sepolia/pool-season-${opts.seasonId}/mode-${opts.mode}`;
  const drawReceipt = await minedRetry("drawTape", () =>
    game.drawTape(salt, sealedURI),
  );
  const info = await game.poolInfo();
  const mirror = await game.mirrorInfo();
  console.log("poolInfo:", {
    poolMode: info.poolMode,
    submitted: Number(info.submitted),
    drawn: info.drawn,
    poolRoot: info.poolRoot,
    rootMatches: String(info.poolRoot).toLowerCase() === poolRoot(digests).toLowerCase(),
    commitment: mirror.commitment,
    drawBlock: drawReceipt.blockNumber,
  });
  if (!info.drawn || String(info.poolRoot).toLowerCase() !== poolRoot(digests).toLowerCase()) {
    // reservation stays burned on purpose
    throw new Error("pool draw verification failed");
  }
  markPoolDeployed(reserved.root, address);
  return {
    game,
    address,
    owner,
    schedule,
    digests,
    sealedURI,
    commitment: String(mirror.commitment),
    poolRoot: String(info.poolRoot),
  };
}

export async function deployPracticeRegistry(hre: any) {
  const { ethers } = hre;
  const [deployer] = await ethers.getSigners();
  const factory = await ethers.getContractFactory("BandarPracticeRegistry", {
    signer: deployer,
  });
  for (let attempt = 1; ; attempt++) {
    try {
      const registry = await factory.deploy();
      console.log(`BandarPracticeRegistry deployment tx: ${registry.deploymentTransaction()?.hash}`);
      await registry.waitForDeployment();
      return registry;
    } catch (e) {
      if (!isNonceRace(e) || attempt >= 20) throw e;
      await sleep(10_000);
    }
  }
}
