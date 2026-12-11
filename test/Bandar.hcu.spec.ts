import { expect } from "chai";
import hre from "hardhat";
import {
  buildSetup,
  completeRoundFor,
  deadlineOf,
  deployGame,
  driveOpening,
  increaseTo,
  lockAndRevealClose,
  submitActionFor,
  submitAndSealSetup,
} from "./helpers/bandarFixture";

async function prepared(playerCount = 2) {
  const deployment = await deployGame();
  const setup = await buildSetup({
    game: deployment.game,
    owner: deployment.owner,
  });
  const players = deployment.players.slice(0, playerCount);
  return { ...deployment, setup, players };
}

async function opened(playerCount = 2) {
  const context = await prepared(playerCount);
  await submitAndSealSetup(
    context.game,
    context.setup,
    context.players,
  );
  await driveOpening(context.game);
  return context;
}

function hcuValues(result: any) {
  const maxHCUDepth = result.maxHCUDepth ?? result.maxHcuDepth ?? result.depth;
  const globalHCU = result.globalHCU ?? result.globalHcu ?? result.global;
  return {
    maxHCUDepth: Number(maxHCUDepth),
    globalHCU: Number(globalHCU),
  };
}

describe("Bandar HCU measurements", function () {
  it("keeps every tool's submitAction usage below the mock caps", async function () {
    for (let tool = 0; tool <= 6; tool++) {
      const context = await opened();
      const receipt = await submitActionFor(
        context.game,
        context.players[0],
        1000n,
        BigInt(tool),
      );
      const raw = await hre.ethers.provider.getTransactionReceipt(receipt.hash);
      const usage = await hre.fhevm.computeTransactionHCU(raw as any);

      if (tool === 0) {
        console.log(usage);
      }

      const { maxHCUDepth, globalHCU } = hcuValues(usage);
      console.log(`tool ${tool}: depth=${maxHCUDepth}, global=${globalHCU}`);
      expect(maxHCUDepth).to.be.lessThan(5_000_000);
      expect(globalHCU).to.be.lessThan(20_000_000);
    }
  });

  it("keeps a worst-case round-three theatre action below the mock caps", async function () {
    const context = await opened();

    await submitActionFor(context.game, context.players[0], 2000n, 6n);
    await lockAndRevealClose(context.game, 0);

    await submitActionFor(context.game, context.players[0], 2000n, 6n);
    await lockAndRevealClose(context.game, 1);

    const receipt = await submitActionFor(
      context.game,
      context.players[0],
      2000n,
      6n,
    );
    const raw = await hre.ethers.provider.getTransactionReceipt(receipt.hash);
    const usage = await hre.fhevm.computeTransactionHCU(raw as any);
    const { maxHCUDepth, globalHCU } = hcuValues(usage);

    console.log(
      `worst case: depth=${maxHCUDepth}, global=${globalHCU}`,
    );
    expect(maxHCUDepth).to.be.lessThan(5_000_000);
    expect(globalHCU).to.be.lessThan(20_000_000);
  });

  it("keeps completeRound usage below the mock caps", async function () {
    const context = await opened();
    await increaseTo((await deadlineOf(context.game)) + 1n);
    const receipt = await completeRoundFor(
      context.game,
      context.players[0],
    );
    const raw = await hre.ethers.provider.getTransactionReceipt(receipt.hash);
    const usage = await hre.fhevm.computeTransactionHCU(raw as any);
    const { maxHCUDepth, globalHCU } = hcuValues(usage);

    console.log(
      `completeRound: depth=${maxHCUDepth}, global=${globalHCU}`,
    );
    expect(maxHCUDepth).to.be.lessThan(5_000_000);
    expect(globalHCU).to.be.lessThan(20_000_000);
  });

  it("keeps deployed contract bytecode below the EIP-170 limit", async function () {
    const names = [
      "BandarGame",
      "BandarRankedMath",
      "BandarSeason",
      "BandarSchedule",
      "BandarReplay",
      "BandarScoring",
    ];

    for (const name of names) {
      const artifact = await hre.artifacts.readArtifact(name);
      const size = (artifact.deployedBytecode.length - 2) / 2;
      console.log(`${name}: ${size} bytes`);
      expect(size).to.be.lessThan(24_576);
    }
  });
});