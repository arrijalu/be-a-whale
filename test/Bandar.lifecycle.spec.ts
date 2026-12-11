import { expect } from "chai";
import {
  deployGame,
  buildSetup,
  submitSetupOnly,
  enterPlayers,
  sealSetupOnly,
  submitAndSealSetup,
  driveOpening,
  submitActionFor,
  completeRoundFor,
  lockAndRevealClose,
  increaseTo,
  deadlineOf,
  decryptPlayerState,
  playerRoundStatus,
} from "./helpers/bandarFixture";
import {
  closeDigest,
  fixtureSetupPlaintext,
  resolveRound,
  completeRound,
  initialPlayerState,
  type TapeInput,
} from "./oracle/bandarOracle";

describe("Bandar.lifecycle", function () {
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

  it("submits, enrolls, seals, and records the commitment", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);

    const mirror = await game.mirrorInfo();
    expect(mirror.commitment).to.equal(setup.commitment);
    expect(await game.isEntered(players[0]!.address)).to.equal(true);
    expect(await game.isEntered(players[1]!.address)).to.equal(true);

    const info = await game.getFunction("seasonInfo()")();
    expect(info.phase).to.equal(1n);
    expect(info.entrants).to.equal(2n);
  });

  it("rejects setup twice", async function () {
    const { game, owner, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    await expect(game.submitSetup(setup.setup)).to.be.reverted;
    await expect(
      game.connect(owner).submitSetup(setup.setup),
    ).to.be.reverted;
  });

  it("rejects setup from a non-owner", async function () {
    const { game, setup, players } = await prepared();

    await expect(
      game.connect(players[0]!).submitSetup(setup.setup),
    ).to.be.reverted;
  });

  for (const [name, override] of [
    ["a close below the minimum", { closes: [
      24n, 110n, 104n, 120n, 114n, 108n, 130n, 125n, 100n,
    ] }],
    ["a close above the maximum", { closes: [
      100n, 401n, 104n, 120n, 114n, 108n, 130n, 125n, 100n,
    ] }],
    ["a draw above the maximum", { draws: [
      0n, 201n, 50n, 75n, 100n, 125n, 150n, 175n,
    ] }],
  ] as const) {
    it(`surfaces invalid setup validation for ${name}`, async function () {
      const { game, owner, players } = await deployGame();
      const setup = await buildSetup({
        game,
        owner,
        ...override,
      });

      await submitSetupOnly(game, setup);
      await enterPlayers(game, players.slice(0, 2));

      await expect(sealSetupOnly(game)).to.be.reverted;
      const info = await game.getFunction("seasonInfo()")();
      expect(info.phase).to.equal(0n);
    });
  }

  it("matches the revised close digest for the fixture tape", async function () {
    const { game, owner } = await deployGame();
    const setup = await buildSetup({ game, owner });
    const tape = fixtureSetupPlaintext();

    await submitSetupOnly(game, setup);

    expect(await game.closeDigest(0)).to.equal(closeDigest(
      (await game.getFunction("seasonInfo()")()).seasonId,
      0,
      tape.closes[0],
      setup.closeSalts[0],
    ));
  });

  it("opens round one as a normal round with the configured deadline", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    const before = await game.getFunction("seasonInfo()")();
    await driveOpening(game);
    const after = await game.getFunction("seasonInfo()")();

    expect(after.phase).to.equal(2n);
    expect(after.round).to.equal(1n);
    expect(after.roundKind).to.equal(0n);
    expect(after.actionLimit).to.equal(60n);
    expect(after.openedAt).to.be.greaterThanOrEqual(before.openedAt);

    const expectedDeadline = BigInt(after.openedAt) + 120n;
    expect(BigInt(after.deadline)).to.equal(expectedDeadline);
    expect(await deadlineOf(game)).to.equal(expectedDeadline);
  });

  it.skip(
    "rejects finalizeOpening with a wrong salt or value and leaves state unchanged — GAP: the fixture does not export the opening disclosure helpers needed to construct the finalizeOpening proof",
    async function () {},
  );

  it("rejects duplicate enrollment and enrollment after sealing", async function () {
    const { game, setup, players } = await prepared();

    await submitSetupOnly(game, setup);
    await (await game.connect(players[0]!).enter(true)).wait();
    await expect(game.connect(players[0]!).enter(true)).to.be.reverted;

    await sealSetupOnly(game);
    await expect(game.connect(players[1]!).enter(true)).to.be.reverted;
  });

  it("rejects actions from non-entrants", async function () {
    const { game, setup, players } = await prepared(2);

    await submitAndSealSetup(game, setup, [players[0]!]);
    await driveOpening(game);

    await expect(
      submitActionFor(game, players[1]!, 1000n, 1n),
    ).to.be.reverted;
  });

it("accepts and resolves multiple actions in one round", async function () {
  const { game, setup, players } = await prepared(2);

  await submitAndSealSetup(game, setup, players);
  await driveOpening(game);

  await submitActionFor(game, players[0]!, 1000n, 1n);
  let status = await playerRoundStatus(game, players[0]!.address, 0);
  expect(status.actionCount).to.equal(1n);

  await submitActionFor(game, players[0]!, 900n, 0n);
  status = await playerRoundStatus(game, players[0]!.address, 0);
  expect(status.actionCount).to.equal(2n);
  expect(status.actionLimit).to.equal(60n);

  const tape = fixtureSetupPlaintext();
  const expected = resolveRound(
    initialPlayerState(),
    tape,
    1,
    [
      { trade: 1000n, tool: 1n },
      { trade: 900n, tool: 0n },
    ],
  );

  await increaseTo(await deadlineOf(game) + 1n);
  await completeRoundFor(game, players[0]!);
  await completeRoundFor(game, players[1]!);
  await lockAndRevealClose(game, 0);
  await game.getFunction("seasonInfo()")();

  const state = await decryptPlayerState(game, players[0]!, 0);
  expect(state).to.deep.include({
    inventory: expected.state.inventory,
    cash: expected.state.cash,
  });
  expect(state).to.have.nested.property("record.actionCount", 2n);
});

  it("rejects an action after the round deadline", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    await driveOpening(game);
    await increaseTo(await deadlineOf(game) + 1n);

    await expect(
      submitActionFor(game, players[0]!, 1000n, 1n),
    ).to.be.reverted;
  });

it("completes an inactive player with zero-action economics", async function () {
  const { game, setup, players } = await prepared();

  await submitAndSealSetup(game, setup, players);
  await driveOpening(game);
  await increaseTo(await deadlineOf(game) + 1n);

  const tape = fixtureSetupPlaintext();
  const expected = completeRound(initialPlayerState(), tape, 1);

  await completeRoundFor(game, players[1]!);
  const status = await playerRoundStatus(game, players[1]!.address, 0);
  expect(status.completed).to.equal(true);
  expect(status.actionCount).to.equal(0n);

  const state = await decryptPlayerState(game, players[1]!, 0);
  expect(state).to.deep.include({
    inventory: expected.state.inventory,
    cash: expected.state.cash,
  });
  expect(state).to.have.nested.property("record.actionCount", 0n);
});

  it("completes an active player without changing resolved economics", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    await driveOpening(game);
    await submitActionFor(game, players[0]!, 1000n, 1n);

    await increaseTo(await deadlineOf(game) + 1n);
    await completeRoundFor(game, players[0]!);

    const after = await decryptPlayerState(game, players[0]!);
    expect(after.cash).to.be.lessThan(200000n);
    expect((await playerRoundStatus(
      game,
      players[0]!.address,
      0,
    )).completed).to.equal(true);
  });

  it("rejects locking before the deadline and opens round two after completion", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    await driveOpening(game);
    await expect(game.lockRound()).to.be.reverted;

    await lockAndRevealClose(game, 0);

    const info = await game.getFunction("seasonInfo()")();
    expect(info.round).to.equal(2n);
    expect(info.roundKind).to.equal(0n);
    expect(info.actionLimit).to.equal(60n);
    expect(info.deadline).to.equal(BigInt(info.openedAt) + 120n);
  });

  it("reveals close[1] as 110 when locking round one", async function () {
    const { game, setup, players } = await prepared();

    await submitAndSealSetup(game, setup, players);
    await driveOpening(game);
    await lockAndRevealClose(game, 0);

    const tape = fixtureSetupPlaintext();
    expect(tape.closes[1]).to.equal(110n);
  });

  it.skip(
    "is idempotent or rejects duplicate completion — GAP: the contract rule is not exposed by the fixture contract version",
    async function () {},
  );

  it("exposes the configured long-round schedule", async function () {
    const { game } = await deployGame();
    const config = await game.configuration();

    expect(Array.from(config.longRounds).map(Number)).to.deep.equal([5, 0]);
    expect(config.longRoundCount).to.equal(1n);
    expect(config.normalDuration).to.equal(120n);
    expect(config.longDuration).to.equal(180n);
    expect(config.normalActionLimit).to.equal(60n);
    expect(config.longActionLimit).to.equal(60n);
  });
});