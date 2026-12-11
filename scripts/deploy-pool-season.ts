// CLI entry: deploy one pool-drawn season (and optionally a practice
// registry pointing at it). See README "Deploying a pool season" and
// FAIRNESS-PRACTICE.md.
//
// Required environment:
//   POOL_TAPES_JSON   path to the 8 candidate tapes, OUTSIDE this repo
//                     (shape: scripts/pool-tapes.example.json)
//   DEPLOYER_PRIVATE_KEY  deployer key (or MNEMONIC via Hardhat vars)
// Optional:
//   MODE              0 ranked (default), 1 liquidation, 2 practice
//   SEASON_ID         default 1 (practice seasons use 9001+)
//   NORMAL_DURATION   seconds, default 120 (practice: 30)
//   LONG_DURATION     seconds, default 180 (practice: 30)
//   MIRROR_PUBLISHER  defaults to the deployer; cannot enter the season
//   PRACTICE_WALLET   defaults to the zero address
//   DEPLOY_REGISTRY   "1" also deploys BandarPracticeRegistry and points
//                     it at the new season
//   SEPOLIA_RPC_URL   defaults to a public Sepolia RPC (hardhat.config.ts)
//
//   POOL_TAPES_JSON=/path/outside/repo/tapes.json MODE=2 SEASON_ID=9001 \
//     NORMAL_DURATION=30 LONG_DURATION=30 DEPLOY_REGISTRY=1 \
//     npx hardhat run scripts/deploy-pool-season.ts --network sepolia
import hre from "hardhat";
import {
  deployPoolSeason,
  deployPracticeRegistry,
  loadPoolTapes,
  minedRetry,
} from "./pool-deploy";

function envInt(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return parsed;
}

async function main() {
  const tapesPath = process.env.POOL_TAPES_JSON;
  if (!tapesPath) {
    throw new Error(
      "POOL_TAPES_JSON is required: path to 8 candidate tapes outside " +
        "this repo (shape: scripts/pool-tapes.example.json)",
    );
  }
  const tapes = loadPoolTapes(tapesPath);
  const mode = envInt("MODE", 0);
  if (mode > 2) throw new Error("MODE must be 0, 1, or 2");
  const seasonId = envInt("SEASON_ID", 1);

  const deployed = await deployPoolSeason(hre, {
    mode,
    seasonId,
    normalDuration: BigInt(envInt("NORMAL_DURATION", 120)),
    longDuration: BigInt(envInt("LONG_DURATION", 180)),
    mirrorPublisher: process.env.MIRROR_PUBLISHER,
    practiceWallet: process.env.PRACTICE_WALLET,
  }, tapes);
  console.log(`season ${seasonId} (mode ${mode}) live at ${deployed.address}`);
  console.log(`poolRoot ${deployed.poolRoot}`);
  console.log(`commitment ${deployed.commitment}`);

  if (process.env.DEPLOY_REGISTRY === "1") {
    const registry: any = await deployPracticeRegistry(hre);
    const registryAddress = await registry.getAddress();
    await minedRetry("registry.setPractice", () =>
      registry.setPractice(deployed.address, seasonId));
    console.log(`BandarPracticeRegistry: ${registryAddress}`);
    console.log(`registry now points at season ${seasonId}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
