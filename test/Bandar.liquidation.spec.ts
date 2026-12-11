import { expect } from "chai";
import { ethers } from "hardhat";
import hre from "hardhat";
import {
  buildSetup,
  completeRoundFor,
  deadlineOf,
  deployGame,
  decryptPlayerState,
  driveOpening,
  increaseTo,
  lockAndRevealClose,
  publishLiquidationFor,
  revealCloseOnly,
  submitActionFor,
  submitAndSealSetup,
} from "./helpers/bandarFixture";

describe("Bandar liquidation mode", function () {
  async function opened(mode: number, closes?: bigint[]) {
    const { game, owner, players } = await deployGame(mode);
    const setup = await buildSetup({ game, owner, closes });
    await submitAndSealSetup(game, setup, players.slice(0, 2));
    await driveOpening(game);
    return { game, owner, players };
  }

  it("eliminates an overextended bandar after a shock; survivor keeps trading; gate enforced", async function () {
    const closes = [100n, 50n, 55n, 55n, 55n, 55n, 55n, 55n, 55n];
    const { game, players } = await opened(1, closes);
    const [p0, p1] = players;

    await submitActionFor(game, p0, 2000n, 0n);
    await submitActionFor(game, p0, 2000n, 0n);

    await lockAndRevealClose(game, 0);

    let status = await game.liquidationStatus(p0.address);
    expect(status.eliminated).to.equal(false);
    expect(status.aliveCount).to.equal(2n);

    const seasonInfo = await game.getFunction("seasonInfo()")();
    expect(seasonInfo.mode).to.equal(1n);

    const deadline = await deadlineOf(game);
    await increaseTo(deadline + 1n);
    await completeRoundFor(game, p0);
    await completeRoundFor(game, p1);
    await game.lockRound();

    await expect(
      game.finalizeClose(ethers.ZeroHash, 55, ethers.ZeroHash, "0x"),
    ).to.be.revertedWith("liquidation check");

    await publishLiquidationFor(game, p0.address, 2);
    await publishLiquidationFor(game, p1.address, 2);
    await revealCloseOnly(game, 1);

    status = await game.liquidationStatus(p0.address);
    expect(status.eliminated).to.equal(true);
    expect(status.eliminatedRound).to.equal(2n);
    expect(status.aliveCount).to.equal(1n);
    expect(status.threshold).to.equal(100000n);

    const survivorStatus = await game.liquidationStatus(p1.address);
    expect(survivorStatus.eliminated).to.equal(false);

    let reverted = false;
    try {
      await submitActionFor(game, p0, 1000n, 0n);
    } catch (error) {
      reverted = true;
      expect(String(error)).to.include("liquidated");
    }
    expect(reverted).to.equal(true);

    await submitActionFor(game, p1, 1000n, 0n);

    expect(await game.liquidationPoints(p0.address)).to.equal(100n);
    expect(await game.liquidationPoints(p1.address)).to.equal(1300n);

    const [leader, , alive] = await game.liquidationLeader();
    expect(leader).to.equal(p1.address);
    expect(alive).to.equal(1n);
  });

  it("ranked mode: same shock, no elimination, no gate", async function () {
    const closes = [100n, 50n, 55n, 55n, 55n, 55n, 55n, 55n, 55n];
    const { game, players } = await opened(0, closes);
    const [p0] = players;

    await submitActionFor(game, p0, 2000n, 0n);
    await submitActionFor(game, p0, 2000n, 0n);

    await lockAndRevealClose(game, 0);
    await lockAndRevealClose(game, 1);

    await submitActionFor(game, p0, 1000n, 0n);

    const status = await game.liquidationStatus(p0.address);
    expect(status.eliminated).to.equal(false);

    await expect(game.requestLiquidation(p0.address, 2)).to.be.revertedWith(
      "mode",
    );
  });

  it("liquidation crowd: rival KOL pressure congests at full strength", async function () {
    const closes = [100n, 110n, 104n, 120n, 114n, 108n, 130n, 125n, 100n];
    const { game, players } = await opened(1, closes);
    const [p0, p1] = players;

    await submitActionFor(game, p1, 1000n, 1n);
    await submitActionFor(game, p0, 0n, 0n);

    const state = await decryptPlayerState(game, p0);
    expect(state.crowdPenalty).to.equal(4000n);
  });

  it("liquidation HCU: submitAction and completeRound under caps", async function () {
    const closes = [100n, 110n, 104n, 120n, 114n, 108n, 130n, 125n, 100n];
    const { game, players } = await opened(1, closes);
    const [p0] = players;

    const actionTx = await submitActionFor(game, p0, 2000n, 6n);
    const actionReceipt = await hre.ethers.provider.getTransactionReceipt(
      actionTx.hash,
    );
    const actionHcu = await hre.fhevm.computeTransactionHCU(actionReceipt);
    expect(actionHcu.maxHCUDepth).to.be.lessThan(5_000_000);
    expect(actionHcu.globalHCU).to.be.lessThan(20_000_000);
    console.log(
      "submitAction HCU:",
      actionHcu.maxHCUDepth.toString(),
      actionHcu.globalHCU.toString(),
    );

    await increaseTo((await deadlineOf(game)) + 1n);
    const completion = await completeRoundFor(game, p0);
    const completionReceipt =
      await hre.ethers.provider.getTransactionReceipt(completion.hash);
    const completionHcu =
      await hre.fhevm.computeTransactionHCU(completionReceipt);
    expect(completionHcu.maxHCUDepth).to.be.lessThan(5_000_000);
    expect(completionHcu.globalHCU).to.be.lessThan(20_000_000);
    console.log(
      "completeRound HCU:",
      completionHcu.maxHCUDepth.toString(),
      completionHcu.globalHCU.toString(),
    );
  });
});
