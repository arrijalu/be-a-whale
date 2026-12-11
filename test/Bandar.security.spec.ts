import { expect } from "chai";
import hre, { ethers } from "hardhat";
import {
  deployGame,
  buildSetup,
  submitSetupOnly,
  enterPlayers,
  submitAndSealSetup,
  driveOpening,
  submitActionFor,
  completeRoundFor,
  lockAndRevealClose,
  increaseTo,
  deadlineOf,
  requestId,
  discloseRequest,
  publishMirrorFor,
  openAllTape,
  replayPlayer,
  ladderRankOf,
} from "./helpers/bandarFixture";
import { REWARD_STATUS } from "./oracle/bandarOracle";

// Security suite (strengthened 2026-12-11): the previous version had
// 2 real tests and 6 this.skip() placeholders claiming the fixture
// lacked helpers it actually exports. Every placeholder is now a real
// test, plus pool operator-seat / re-roll, commitment mismatch,
// unauthorized finalize, and replay-tamper coverage. Controls (the
// legitimate call succeeding) are asserted alongside rejections so a
// revert cannot pass for the wrong reason.
describe("Bandar security", function () {
  async function prepared(playerCount = 2) {
    const deployment = await deployGame();
    const setup = await buildSetup({
      game: deployment.game,
      owner: deployment.owner,
    });
    const players = deployment.players.slice(0, playerCount);
    return { ...deployment, setup, players, allPlayers: deployment.players };
  }

  async function opened(playerCount = 2) {
    const context = await prepared(playerCount);
    await submitAndSealSetup(context.game, context.setup, context.players);
    await driveOpening(context.game);
    return context;
  }

  // Full season to MIRROR phase with 2 players (alice acts each round).
  async function toMirror() {
    const context = await opened();
    const [alice, bob] = context.players;
    for (let r = 0; r < 8; r++) {
      await submitActionFor(context.game, alice, 1500n, 1n);
      await lockAndRevealClose(context.game, r);
    }
    const info = await context.game.getFunction("seasonInfo()")();
    expect(Number(info.phase)).to.equal(4); // MIRROR
    return { ...context, alice, bob };
  }

  function manifestOf(setup: Awaited<ReturnType<typeof buildSetup>>) {
    const p = setup.plaintext;
    return {
      source: p.source,
      dates: p.dates,
      multiplier: p.multiplier,
      closes: p.closes,
      draws: p.draws,
      jitterMagnitudes: p.jitterMagnitudes,
      jitterNegative: p.jitterNegative,
      longRounds: p.longRounds,
      longRoundCount: p.longRoundCount,
      normalDuration: p.normalDuration,
      longDuration: p.longDuration,
      normalActionLimit: p.normalActionLimit,
      longActionLimit: p.longActionLimit,
      rulesVersion: p.rulesVersion,
    };
  }

  it("rejects setup submitted by a non-owner", async function () {
    const context = await prepared();
    await expect(
      submitSetupOnly(
        context.game.connect(context.players[0]),
        context.setup,
      ),
    ).to.be.revertedWith("owner");
    // Control: the owner can submit the same setup.
    await submitSetupOnly(context.game, context.setup);
  });

  it("rejects sealing by a non-owner, then seals for the owner", async function () {
    const context = await prepared();
    await submitSetupOnly(context.game, context.setup);
    await enterPlayers(context.game, context.players);
    const id = await requestId(
      context.game, await context.game.requestSetupValidation());
    const { values, proof } = await discloseRequest(context.game, id);
    await expect(
      context.game.connect(context.players[0])
        .sealSetup(id, values[0], proof),
    ).to.be.revertedWith("owner");
    // Failed attempt must not consume the disclosure request.
    await (await context.game.sealSetup(id, values[0], proof)).wait();
  });

  it("rejects an action submitted by an unregistered wallet", async function () {
    const context = await opened();
    const [alice] = context.players;
    const outsider = context.allPlayers[5];
    expect(await context.game.isEntered(outsider.address)).to.equal(false);
    await expect(
      submitActionFor(context.game, outsider, 1500n, 1n),
    ).to.be.revertedWith("player");
    // Control: a registered player can act in the same round.
    await submitActionFor(context.game, alice, 1500n, 1n);
  });

  it("completing a round twice is idempotent, never a double settle", async function () {
    const context = await opened();
    const [alice, bob] = context.players;
    // Early completion (before the deadline) and completion for an
    // unregistered wallet both revert.
    await expect(completeRoundFor(context.game, alice))
      .to.be.revertedWith("deadline");
    await increaseTo((await deadlineOf(context.game)) + 1n);
    await expect(completeRoundFor(context.game, context.allPlayers[5]))
      .to.be.revertedWith("player");
    await completeRoundFor(context.game, alice);
    const before = await context.game.playerRoundStatus(alice.address, 1);
    expect(before.completed).to.equal(true);
    // Second completion: settleMissing returns early by design. The
    // security property is no state change (no double settle), which
    // is what we assert instead of the old placeholder's "reverts".
    await completeRoundFor(context.game, alice);
    const after = await context.game.playerRoundStatus(alice.address, 1);
    expect(after.completed).to.equal(true);
    expect(after.actionCount).to.equal(before.actionCount);
    void bob;
  });

  it("rejects a second setup submission after sealing", async function () {
    const context = await opened();
    await expect(
      submitSetupOnly(context.game, context.setup),
    ).to.be.reverted;
  });

  it("rejects revealing a close that does not match its commitment", async function () {
    const context = await prepared();
    await submitAndSealSetup(context.game, context.setup, context.players);
    // Opening reveal with a wrong salt: digest mismatch.
    const openId = await requestId(
      context.game, await context.game.requestOpening());
    const openDisclosure = await discloseRequest(context.game, openId);
    await expect(
      context.game.finalizeOpening(
        openId,
        context.setup.plaintext.closes[0],
        ethers.ZeroHash,
        openDisclosure.proof,
      ),
    ).to.be.revertedWith("digest");
    await (await context.game.finalizeOpening(
      openId,
      context.setup.plaintext.closes[0],
      context.setup.closeSalts[0],
      openDisclosure.proof,
    )).wait();

    // Round-1 close: wrong close value and wrong salt both revert on
    // the commitment digest, and neither consumes the request.
    await increaseTo((await deadlineOf(context.game)) + 1n);
    for (const player of context.players) {
      await completeRoundFor(context.game, player);
    }
    await (await context.game.lockRound()).wait();
    const closeId = await requestId(
      context.game, await context.game.requestClose());
    const { proof } = await discloseRequest(context.game, closeId);
    const realClose = context.setup.plaintext.closes[1];
    await expect(
      context.game.finalizeClose(
        closeId, BigInt(realClose) + 1n, context.setup.closeSalts[1], proof),
    ).to.be.revertedWith("digest");
    await expect(
      context.game.finalizeClose(
        closeId, realClose, ethers.ZeroHash, proof),
    ).to.be.revertedWith("digest");
    // Control: the committed close + salt finalizes with the same id.
    await (await context.game.finalizeClose(
      closeId, realClose, context.setup.closeSalts[1], proof)).wait();
  });

  it("rejects unauthorized/premature finalize and early lock", async function () {
    const context = await opened();
    const [alice] = context.players;
    // finalizeSeason is permissionless but phase/gate-bound: nobody
    // can finalize a season that is still in round 1.
    await expect(context.game.connect(alice).finalizeSeason())
      .to.be.revertedWith("phase");
    await expect(context.game.finalizeSeason()).to.be.revertedWith("phase");
    await expect(context.game.lockRound()).to.be.revertedWith("early");
  });

  it("pool: operator seat bar, one-shot draw, no re-roll", async function () {
    const { game, owner, players } = await deployGame();
    const address = await game.getAddress();
    const tapeInput = async (seed: number) => {
      const input = hre.fhevm.createEncryptedInput(address, owner.address);
      input.add32(100);
      for (let i = 1; i < 9; i++) input.add32(90 + seed * 3 + i);
      const encrypted = await input.encrypt();
      return {
        closes: encrypted.handles.map((h: unknown) => ethers.hexlify(h)),
        inputProof: encrypted.inputProof,
        manifestDigest: ethers.keccak256(
          ethers.toUtf8Bytes(`pool-candidate-${seed}`)),
      };
    };

    // Only the owner commits candidates; no duplicate index; no draw
    // before all 8 candidates are committed.
    await expect(
      game.connect(players[0]).submitPoolTape(0, await tapeInput(0)),
    ).to.be.revertedWith("owner");
    await (await game.submitPoolTape(0, await tapeInput(0))).wait();
    await expect(game.submitPoolTape(0, await tapeInput(0)))
      .to.be.revertedWith("submitted");
    await expect(
      game.drawTape(ethers.ZeroHash, "fixture://pool"),
    ).to.be.revertedWith("pool");
    for (let i = 1; i < 8; i++) {
      await (await game.submitPoolTape(i, await tapeInput(i))).wait();
    }
    await (await game.drawTape(
      ethers.keccak256(ethers.toUtf8Bytes("draw-salt")),
      "fixture://pool",
    )).wait();
    const info = await game.poolInfo();
    expect(info.drawn).to.equal(true);
    expect(Number(info.submitted)).to.equal(8);

    // Re-roll is impossible: a second draw and late candidate commits
    // both revert, whoever calls them.
    await expect(
      game.drawTape(ethers.ZeroHash, "fixture://pool-again"),
    ).to.be.revertedWith("drawn");
    await expect(
      game.connect(players[0]).drawTape(ethers.ZeroHash, "fixture://x"),
    ).to.be.revertedWith("drawn");
    await expect(game.submitPoolTape(3, await tapeInput(3)))
      .to.be.revertedWith("imported");

    // Operator seat bar: owner (also mirrorPublisher in this fixture)
    // knows the candidate set and may not enter; a player may.
    await expect(
      game.getFunction("enter")(true),
    ).to.be.revertedWith("operator seat");
    await (await game.connect(players[0]).getFunction("enter")(true)).wait();
    expect(await game.isEntered(players[0].address)).to.equal(true);
    expect(await game.isEntered(owner.address)).to.equal(false);
  });

  it("rejects mirror publication by a non-publisher", async function () {
    const { game, setup, alice } = await toMirror();
    await expect(
      game.connect(alice).publishMirror(
        setup.setup.manifestDigest, setup.setup.sealedURI, manifestOf(setup)),
    ).to.be.revertedWith("publisher");
    // Control: the publisher (owner in this fixture) can publish.
    await publishMirrorFor(game, setup);
  });

  it("rejects reusing a consumed disclosure request (bucket)", async function () {
    const { game, setup, alice, bob } = await toMirror();
    await publishMirrorFor(game, setup);
    await openAllTape(game);
    const id = await requestId(
      game, await game.requestBucket(alice.address, 1));
    const { values, proof } = await discloseRequest(game, id);
    // Another wallet cannot publish alice's bucket.
    await expect(
      game.connect(bob).publishBucket(id, values[0], proof),
    ).to.be.revertedWith("wallet");
    await (await game.connect(alice)
      .publishBucket(id, values[0], proof)).wait();
    // Same request id again: consumed.
    await expect(
      game.connect(alice).publishBucket(id, values[0], proof),
    ).to.be.revertedWith("request");
  });

  it("rejects replay tampering and cross-wallet replay", async function () {
    const { game, setup, alice, bob } = await toMirror();
    await publishMirrorFor(game, setup);
    await openAllTape(game);
    const id = await requestId(
      game, await game.requestPlayerMirror(alice.address, 1));
    const { handles, values, proof } = await discloseRequest(game, id);
    const fields = [
      "inventory", "cash", "buyFill", "sellFill", "retailCapacity",
      "heat", "research", "researchRecords", "delayNow", "delayLater",
      "lockedTrade", "lockedTool", "crowdPenalty",
    ] as const;
    const snapshotHandles = Array.from(
      await game.roundInitialHandles(alice.address, 1)) as string[];
    const byHandle = new Map(handles.map((h, i) => [h.toLowerCase(), values[i]]));
    const record: Record<string, unknown> = {};
    fields.forEach((field, i) => {
      record[field] = byHandle.get(snapshotHandles[i].toLowerCase());
    });
    // Bob cannot open alice's replay step.
    await expect(
      game.connect(bob).openPlayerMirror(id, record, proof),
    ).to.be.revertedWith("wallet");
    // Tampered snapshot (cash + 1) fails the state/proof check.
    await expect(
      game.connect(alice).openPlayerMirror(
        id, { ...record, cash: BigInt(record.cash as bigint) + 1n }, proof),
    ).to.be.reverted;
    // Control: the true snapshot opens with the same request id, and
    // the consumed id cannot be replayed afterwards.
    await (await game.connect(alice)
      .openPlayerMirror(id, record, proof)).wait();
    await expect(
      game.connect(alice).openPlayerMirror(id, record, proof),
    ).to.be.revertedWith("consumed");
  });

  it("rejects submitting a standing for another wallet or with tampered value", async function () {
    const { game, setup, alice, bob } = await toMirror();
    await publishMirrorFor(game, setup);
    await openAllTape(game);
    // Premature finalize in MIRROR: standings/replays incomplete.
    await expect(game.connect(alice).finalizeSeason())
      .to.be.revertedWith("standings");
    await replayPlayer(game, alice.address);
    const rankBefore = await ladderRankOf(game, alice.address);
    const id = await requestId(
      game, await game.requestStanding(alice.address));
    const handles = Array.from(
      await game.standingHandles(alice.address)) as string[];
    const decrypted = await hre.fhevm.publicDecrypt(handles);
    const inventory = BigInt(decrypted.clearValues[handles[0]]);
    const cash = BigInt(decrypted.clearValues[handles[1]]);
    const finalClose = BigInt(setup.plaintext.closes[8]);
    const value = cash + (inventory * finalClose * 9500n) / 10000n;
    const profit = value - 200000n;
    const expected = {
      finalized: true,
      value,
      profit,
      points: profit > 0n ? profit : 0n,
      rankBefore,
      rankAfter: rankBefore + profit,
      rewardStatus: REWARD_STATUS,
    };
    // Bob cannot submit alice's standing.
    await expect(
      game.connect(bob).submitStanding(id, expected),
    ).to.be.revertedWith("request");
    // Alice cannot inflate her own final value.
    await expect(
      game.connect(alice).submitStanding(
        id, { ...expected, value: value + 1n }),
    ).to.be.revertedWith("value");
    // Control: the true standing submits with the same request id.
    await (await game.connect(alice).submitStanding(id, expected)).wait();
    const standing = await game.standingOf(alice.address);
    expect(standing.finalized).to.equal(true);
    expect(BigInt(standing.value)).to.equal(value);
  });
});
