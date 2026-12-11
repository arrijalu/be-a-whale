import hre, { ethers } from "hardhat";
import { FhevmType } from "@fhevm/mock-utils";
import type { ContractTransactionResponse, Signer } from "ethers";
import {
  fixtureSetupPlaintext,
  manifestEncoding,
  manifestDigest,
  commitmentDigest,
  scheduleEncoding,
  START_CASH,
  REWARD_STATUS,
  type TapeInput,
  type Thirteen,
  type Twelve,
} from "../oracle/bandarOracle";

type Game = Awaited<ReturnType<typeof ethers.getContractAt>>;
type Player = Signer & { address: string };

const coder = ethers.AbiCoder.defaultAbiCoder();
const saltFor = (label: string): string =>
  ethers.keccak256(ethers.toUtf8Bytes(`bandar.synthetic.fixture.v1:${label}`));

export async function now(): Promise<number> {
  const block = await ethers.provider.getBlock("latest");
  if (!block) throw new Error("Latest block unavailable");
  return block.timestamp;
}

export async function increaseTo(timestamp: number | bigint): Promise<void> {
  const target = Number(timestamp);
  if (!Number.isSafeInteger(target)) throw new RangeError("Unsafe timestamp");
  if (target <= await now()) return;
  await ethers.provider.send("evm_setNextBlockTimestamp", [target]);
  await ethers.provider.send("evm_mine", []);
}

export async function deadlineOf(game: Game): Promise<bigint> {
  return BigInt((await game.getFunction("seasonInfo()")()).deadline);
}

function scheduleOf(plaintext: TapeInput) {
  return {
    longRounds: [...plaintext.longRounds],
    longRoundCount: plaintext.longRoundCount,
    normalDuration: plaintext.normalDuration,
    longDuration: plaintext.longDuration,
    normalActionLimit: plaintext.normalActionLimit,
    longActionLimit: plaintext.longActionLimit,
    rulesVersion: plaintext.rulesVersion,
  };
}

const playerSigners = new Map<string, any>();

function registerPlayerSigner(signer: any) {
  playerSigners.set(signer.address.toLowerCase(), signer);
  return signer;
}

function playerSigner(wallet: string) {
  const signer = playerSigners.get(wallet.toLowerCase());
  if (!signer) {
    throw new Error(`No player signer registered for ${wallet}`);
  }
  return signer;
}

export async function deployGame(
  mode = 0,
  opts: { seasonId?: number; normalDuration?: bigint; longDuration?: bigint } = {},
) {
  const [owner, ...players] = await ethers.getSigners();
  players.forEach(registerPlayerSigner);

  const math = await (await ethers.getContractFactory("BandarRankedMath")).deploy();
  await math.waitForDeployment();

  const schedule = await (await ethers.getContractFactory("BandarSchedule")).deploy();
  await schedule.waitForDeployment();

  const scoring = await (await ethers.getContractFactory("BandarScoring")).deploy();
  await scoring.waitForDeployment();

  const replay = await (
    await ethers.getContractFactory("BandarReplay", {
      libraries: {
        BandarRankedMath: await math.getAddress(),
      },
    })
  ).deploy();
  await replay.waitForDeployment();

  const tapePool = await (
    await ethers.getContractFactory("BandarTapePool", {
      libraries: {
        BandarSchedule: await schedule.getAddress(),
      },
    })
  ).deploy();
  await tapePool.waitForDeployment();

  const season = await (
    await ethers.getContractFactory("BandarSeason", {
      libraries: {
        BandarRankedMath: await math.getAddress(),
        BandarSchedule: await schedule.getAddress(),
        BandarReplay: await replay.getAddress(),
        BandarScoring: await scoring.getAddress(),
      },
    })
  ).deploy();
  await season.waitForDeployment();

  const schedulePlain = fixtureSetupPlaintext();
  const config = {
    seasonId: opts.seasonId ?? 1,
    tapeId: opts.seasonId ?? 1,
    mode,
    mirrorPublisher: owner.address,
    practiceWallet: ethers.ZeroAddress,
    ...scheduleOf(schedulePlain),
    normalDuration: opts.normalDuration ?? schedulePlain.normalDuration,
    longDuration: opts.longDuration ?? schedulePlain.longDuration,
  };

  const game = await (
    await ethers.getContractFactory("BandarGame", {
      libraries: {
        BandarRankedMath: await math.getAddress(),
        BandarSeason: await season.getAddress(),
        BandarSchedule: await schedule.getAddress(),
        BandarTapePool: await tapePool.getAddress(),
      },
    })
  ).deploy(config);
  await game.waitForDeployment();

  return { game, season, tapePool, owner, players, config };
}

type SetupOptions = Partial<TapeInput> & {
  game?: Game;
  owner?: Player;
  sealedURI?: string;
  jitterSigns?: Twelve<boolean>;
};

export async function buildSetup(overrides: SetupOptions = {}) {
  const {
    game,
    owner,
    sealedURI = "fixture://bandar/synthetic-v5",
    jitterSigns: signOverride,
    ...plainOverrides
  } = overrides;
  if (!game || !owner) {
    throw new Error("buildSetup requires { game, owner } to bind encrypted inputs");
  }

  const plaintext: TapeInput = {
    ...fixtureSetupPlaintext(),
    ...plainOverrides,
    ...(signOverride && !plainOverrides.jitterNegative
      ? { jitterNegative: signOverride }
      : {}),
  };
  const address = await game.getAddress();
  const input = hre.fhevm.createEncryptedInput(address, owner.address);

  plaintext.closes.forEach(value => input.add32(value));
  plaintext.draws.forEach(value => input.add32(value));
  plaintext.jitterMagnitudes.forEach((magnitude, index) => {
    input.add32(magnitude);
    input.add8(Number(plaintext.jitterNegative[index]));
  });

  const encrypted = await input.encrypt();
  const handles = encrypted.handles.map(handle => ethers.hexlify(handle));
  const closes = handles.slice(0, 9) as unknown as Thirteen<string>;
  const draws = handles.slice(9, 17) as unknown as Twelve<string>;
  const jitterMagnitudes = Array.from(
    { length: 8 }, (_, index) => handles[17 + 2 * index]!,
  ) as unknown as Twelve<string>;
  const jitterSigns = Array.from(
    { length: 8 }, (_, index) => handles[18 + 2 * index]!,
  ) as unknown as Twelve<string>;

  const closeSalts = Array.from(
    { length: 9 }, (_, index) => saltFor(`close:${index}`),
  ) as unknown as Thirteen<string>;
  const manifestSalt = saltFor("manifest");
  const multiplierSalt = saltFor("multiplier");
  const salt = saltFor("commitment");
  const info = await game.getFunction("seasonInfo()")();
  const network = await ethers.provider.getNetwork();
  const schedule = scheduleOf(plaintext);

  const closeDigests = plaintext.closes.map((value, index) =>
    ethers.keccak256(coder.encode(
      ["uint32", "uint8", "uint32", "bytes32"],
      [info.seasonId, index, value, closeSalts[index]],
    )),
  ) as unknown as Thirteen<string>;

  const manifestDigestValue = manifestDigest(plaintext);
  const multiplierDigest = ethers.keccak256(coder.encode(
    ["uint256", "bytes32"], [plaintext.multiplier, multiplierSalt],
  ));

  const setup = {
    closes,
    draws,
    jitterMagnitudes,
    jitterSigns,
    inputProof: encrypted.inputProof,
    closeDigests,
    manifestDigest: manifestDigestValue,
    multiplierDigest,
    salt,
    sealedURI,
  };

  const commitmentEnvelope = coder.encode(
    [
      "bytes32[9]",
      "bytes32[8]",
      "bytes32[8]",
      "bytes32[8]",
      "bytes32[9]",
      "bytes32",
      "bytes32",
      "uint32",
      "uint256",
      "address",
      "bytes",
    ],
    [
      [...closes],
      [...draws],
      [...jitterMagnitudes],
      [...jitterSigns],
      [...closeDigests],
      manifestDigestValue,
      multiplierDigest,
      info.seasonId,
      network.chainId,
      address,
      scheduleEncoding(plaintext),
    ],
  );
  const commitment = ethers.keccak256(coder.encode(
    ["uint256", "address", "uint8", "uint32", "bytes32", "bytes"],
    [
      network.chainId,
      address,
      0,
      info.tapeId,
      salt,
      commitmentEnvelope,
    ],
  ));
  const result = {
    setup,
    plaintext,
    closeSalts,
    manifestSalt,
    multiplierSalt,
    manifestBytes: manifestEncoding(plaintext),
    commitment,
  };
  setups.set(address.toLowerCase(), result);
  return result;
}
type BuiltSetup = Awaited<ReturnType<typeof buildSetup>>;
const setups = new Map<string, BuiltSetup>();

async function fixtureFor(game: Game): Promise<BuiltSetup> {
  const fixture = setups.get((await game.getAddress()).toLowerCase());
  if (!fixture) throw new Error("Call buildSetup for this deployment first");
  return fixture;
}

export async function eventArgs(
  game: Game,
  tx: ContractTransactionResponse,
  name: string,
) {
  const receipt = await tx.wait();
  if (!receipt) throw new Error("Transaction not mined");
  const address = (await game.getAddress()).toLowerCase();
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== address) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args;
    } catch {
      // Ignore logs not represented by this interface.
    }
  }
  throw new Error(`Missing ${name} event`);
}

export async function requestId(game: Game, tx: ContractTransactionResponse) {
  return String((await eventArgs(game, tx, "DisclosureRequested")).requestId);
}

async function disclose(handles: readonly string[]) {
  const result = await hre.fhevm.publicDecrypt([...handles]);
  const values = handles.map(handle => {
    const value = result.clearValues[handle];
    if (value === undefined) throw new Error(`Missing decrypted handle ${handle}`);
    return value;
  });
  return { values, proof: result.decryptionProof };
}

async function registeredHandles(game: Game, id: string): Promise<string[]> {
  const disclosure = await game.disclosureRequest(id);
  return Array.from(disclosure.request.handles) as string[];
}

export async function discloseRequest(game: Game, id: string) {
  const handles = await registeredHandles(game, id);
  return { handles, ...await disclose(handles) };
}

const setupValidationHandles = new WeakMap<Game, string>();

export async function submitSetupOnly(game: Game, setup: BuiltSetup) {
  const submitted = await eventArgs(
    game, await game.submitSetup(setup.setup), "SetupSubmitted",
  );
  setupValidationHandles.set(game, String(submitted.validationHandle));
  return submitted;
}

export async function enterPlayers(game: Game, players: readonly Player[]) {
  for (const player of players) {
    await (await game.connect(player).getFunction("enter")(true)).wait();
  }
}

export async function sealSetupOnly(game: Game) {
  const handle = setupValidationHandles.get(game);
  if (handle === undefined) {
    throw new Error("Call submitSetupOnly before sealSetupOnly");
  }
  const id = await requestId(game, await game.requestSetupValidation());
  const { values, proof } = await discloseRequest(game, id);
  const receipt = await (await game.sealSetup(id, values[0], proof)).wait();
  setupValidationHandles.delete(game);
  return receipt;
}

export async function submitAndSealSetup(
  game: Game,
  setup: BuiltSetup,
  players: readonly Player[],
) {
  await submitSetupOnly(game, setup);
  await enterPlayers(game, players);
  return sealSetupOnly(game);
}

export async function driveOpening(game: Game) {
  const fixture = await fixtureFor(game);
  const id = await requestId(game, await game.requestOpening());
  const { proof } = await discloseRequest(game, id);
  // Finalization opens the round and sets openedAt + round-kind duration;
  // there is no constructor lockAt schedule to advance to.
  return (await game.finalizeOpening(
    id, fixture.plaintext.closes[0], fixture.closeSalts[0], proof,
  )).wait();
}

export async function submitActionFor(
  game: Game,
  player: Player,
  trade: number | bigint,
  tool: number | bigint,
) {
  const encrypted = await hre.fhevm
    .createEncryptedInput(await game.getAddress(), player.address)
    .add32(trade).add8(tool).encrypt();
  const tx = await game.connect(player).getFunction("submitAction")(
    encrypted.handles[0], encrypted.handles[1], encrypted.inputProof,
  );
  await tx.wait();
  return tx;
}

export async function completeRoundFor(game: Game, player: Player | string) {
  const wallet = typeof player === "string" ? player : player.address;
  return (await game.completeRound(wallet)).wait();
}

export async function lockAndRevealClose(game: Game, roundIndex: number) {
  if (!Number.isInteger(roundIndex) || roundIndex < 0 || roundIndex >= 8) {
    throw new RangeError("roundIndex");
  }
  const fixture = await fixtureFor(game);
  await increaseTo(await deadlineOf(game) + 1n);
  for (const wallet of await game.entrants()) {
    const status = await game.playerRoundStatus(wallet, roundIndex + 1);
    if (!status.completed) await completeRoundFor(game, wallet);
  }
  await (await game.lockRound()).wait();
  const info = await game.getFunction("seasonInfo()")();
  if (Number(info.mode) === 1) {
    for (const wallet of await game.entrants()) {
      await publishLiquidationFor(game, wallet, roundIndex + 1);
    }
  }
  const id = await requestId(game, await game.requestClose());
  const { proof } = await discloseRequest(game, id);
  const index = roundIndex + 1;
  return (await game.finalizeClose(
    id, fixture.plaintext.closes[index], fixture.closeSalts[index], proof,
  )).wait();
}
// Finish a round that is already locked and completed (and, in liquidation
// mode, already solvency-checked): request + finalize the close reveal.
export async function revealCloseOnly(game: Game, roundIndex: number) {
  const fixture = await fixtureFor(game);
  const id = await requestId(game, await game.requestClose());
  const { proof } = await discloseRequest(game, id);
  const index = roundIndex + 1;
  return (await game.finalizeClose(
    id, fixture.plaintext.closes[index], fixture.closeSalts[index], proof,
  )).wait();
}

export async function publishLiquidationFor(
  game: Game, wallet: string, round: number,
) {
  const id = await requestId(game, await game.requestLiquidation(wallet, round));
  const { values, proof } = await discloseRequest(game, id);
  return (await game.publishLiquidation(id, values[0], proof)).wait();
}

export async function publishBucketFor(
  game: Game, wallet: string, roundIndex: number,
) {
  const id = await requestId(game, await game.requestBucket(wallet, roundIndex));
  const { values, proof } = await discloseRequest(game, id);
  return (await game.connect(playerSigner(wallet)).publishBucket(id, values[0], proof)).wait();
}
const recordFields = [
  "inventory", "cash", "buyFill", "sellFill", "retailCapacity", "heat",
  "research", "researchRecords", "delayNow", "delayLater",
  "lockedTrade", "lockedTool", "crowdPenalty",
] as const;

const recordTypes = [
  FhevmType.euint32, FhevmType.euint64, FhevmType.euint32, FhevmType.euint32,
  FhevmType.euint32, FhevmType.euint32, FhevmType.euint32, FhevmType.euint16,
  FhevmType.euint32, FhevmType.euint32, FhevmType.euint32, FhevmType.euint8,
  FhevmType.euint32,
] as const;

function plainRecord(values: readonly unknown[]) {
  return Object.fromEntries(recordFields.map((field, index) => [
    field, values[index],
  ]));
}

async function decryptRecord(
  game: Game, player: Player, handles: readonly string[],
) {
  const values: bigint[] = [];
  // Mock decrypt queries share an event cursor and must run sequentially.
  for (let index = 0; index < recordFields.length; index++) {
    values.push(await hre.fhevm.userDecryptEuint(
      recordTypes[index]!, handles[index]!, game.target, player,
    ));
  }
  return plainRecord(values);
}
export async function playerRoundStatus(
  game: Game, wallet: string, roundIndex: number,
) {
  return game.playerRoundStatus(wallet, roundIndex + 1);
}
export async function actionRecord(
  game: Game, wallet: string, roundIndex: number, actionIndex: number,
) {
  return game.actionRecord(wallet, roundIndex + 1, actionIndex);
}
export async function decryptActionRecord(
  game: Game, player: Player, roundIndex: number, actionIndex: number,
) {
  const record = await actionRecord(game, player.address, roundIndex, actionIndex);
  const requestedBuy = await hre.fhevm.userDecryptEuint(
    FhevmType.euint32, record.requestedBuy, game.target, player,
  );
  const requestedSell = await hre.fhevm.userDecryptEuint(
    FhevmType.euint32, record.requestedSell, game.target, player,
  );
  const requestedTool = await hre.fhevm.userDecryptEuint(
    FhevmType.euint8, record.requestedTool, game.target, player,
  );
  const snapshot = await decryptRecord(
    game, player, Array.from(record.handles) as string[],
  );
  return {
    submittedAt: record.submittedAt,
    requestedBuy,
    requestedSell,
    requestedTool,
    snapshot,
  };
}
export async function decryptRoundRecord(
  game: Game, player: Player, roundIndex: number,
) {
  const record = await game.roundRecord(player.address, roundIndex);
  const snapshot = await decryptRecord(
    game, player, Array.from(record.handles) as string[],
  );
  const status = await playerRoundStatus(game, player.address, roundIndex);
  return {
    ...snapshot,
    actionCount: status.actionCount,
    completedAt: record.completedAt,
  };
}
export async function decryptPlayerState(
  game: Game, player: Player, roundIndex?: number,
) {
  const handles = await game.playerHandles(player.address);
  const state = await decryptRecord(
    game, player, recordFields.map(field => String(handles[field])),
  );
  return roundIndex === undefined ? state : {
    ...state,
    record: await decryptRoundRecord(game, player, roundIndex),
  };
}
export async function ladderRankOf(game: Game, wallet: string): Promise<bigint> {
  return BigInt(await game.ladderRankOf(wallet));
}

export async function requestAndSubmitStanding(game: Game, wallet: string) {
  const rankBefore = await ladderRankOf(game, wallet);
  const id = await requestId(game, await game.requestStanding(wallet));
  const handles = Array.from(await game.standingHandles(wallet)) as string[];
  const { values } = await disclose(handles);

  const inventory = BigInt(values[0]);
  const cash = BigInt(values[1]);
  const finalClose = BigInt(fixtureSetupPlaintext().closes[8]);

  const info = await game.getFunction("seasonInfo()")();
  const markBps = 9500n; // 95% settlement mark, both modes (Sol rebalance 2026-12-11; live S9/S10 stay 75%)
  const value = cash + (inventory * finalClose * markBps) / 10000n;
  const profit = value - 200000n;
  const points = profit > 0n ? profit : 0n;
  const playerGame = game.connect(playerSigner(wallet));

  return (await playerGame.submitStanding(id, {
    finalized: true,
    value,
    profit,
    points,
    rankBefore,
    rankAfter: rankBefore + profit,
    rewardStatus: REWARD_STATUS,
  })).wait();
}
export async function publishMirrorFor(game: Game, built: any) {
  const { plaintext, setup } = built;

  const manifest = {
    source: plaintext.source,
    dates: plaintext.dates,
    multiplier: plaintext.multiplier,
    closes: plaintext.closes,
    draws: plaintext.draws,
    jitterMagnitudes: plaintext.jitterMagnitudes,
    jitterNegative: plaintext.jitterNegative,
    longRounds: plaintext.longRounds,
    longRoundCount: plaintext.longRoundCount,
    normalDuration: plaintext.normalDuration,
    longDuration: plaintext.longDuration,
    normalActionLimit: plaintext.normalActionLimit,
    longActionLimit: plaintext.longActionLimit,
    rulesVersion: plaintext.rulesVersion,
  };

  await (
    await game.publishMirror(
      setup.manifestDigest,
      setup.sealedURI,
      manifest,
    )
  ).wait();
}

export async function openAllTape(game: Game) {
  const tapeKinds = [
    { kind: 0, count: 9 },
    { kind: 1, count: 8 },
    { kind: 2, count: 8 },
  ] as const;

  for (const { kind, count } of tapeKinds) {
    for (let index = 0; index < count; index++) {
      const id = await requestId(
        game,
        await game.requestTapeOpening(kind, index),
      );
      const { values, proof } = await discloseRequest(game, id);
      const value = typeof values[0] === "boolean"
        ? (values[0] ? 1n : 0n)
        : values[0];

      await (
        await game.verifyTapeOpening(id, kind, index, value, proof)
      ).wait();
    }
  }
}
export async function replayPlayer(game: Game, wallet: string) {
  const playerGame = game.connect(playerSigner(wallet));

  for (let roundIndex = 0; roundIndex < 8; roundIndex++) {
    let status = await game.playerRoundStatus(wallet, roundIndex + 1);
    const maxSteps = Number(status.actionCount) + 2;

    for (let step = 0; step < maxSteps && !status.replayCompleted; step++) {
      const id = await requestId(
        game, await game.requestPlayerMirror(wallet, roundIndex + 1),
      );

      let snapshotHandles: string[];
      if (!status.replayInitialized) {
        snapshotHandles = Array.from(
          await game.roundInitialHandles(wallet, roundIndex + 1),
        ) as string[];
      } else if (BigInt(status.replayActionCount) < BigInt(status.actionCount)) {
        const action = await game.actionRecord(
          wallet, roundIndex + 1, status.replayActionCount + 1n,
        );
        snapshotHandles = Array.from(action.handles) as string[];
      } else {
        const record = await game.roundRecord(wallet, roundIndex);
        snapshotHandles = Array.from(record.handles) as string[];
      }

      const { handles, values, proof } = await discloseRequest(game, id);
      const byHandle = new Map(handles.map((handle, index) => [
        handle.toLowerCase(), values[index],
      ]));
      const missing = snapshotHandles.filter(handle =>
        !byHandle.has(handle.toLowerCase()));
      if (missing.length > 0) {
        const extra = await disclose(missing);
        missing.forEach((handle, index) =>
          byHandle.set(handle.toLowerCase(), extra.values[index]));
      }
      const record = plainRecord(snapshotHandles.map(handle =>
        byHandle.get(handle.toLowerCase())));
      await (await playerGame.openPlayerMirror(id, record, proof)).wait();
      status = await game.playerRoundStatus(wallet, roundIndex + 1);
    }
  }
}
export async function getHCULimitAdapter() {
  return {
    async computeTransactionHCU(
      receipt: Parameters<typeof hre.fhevm.computeTransactionHCU>[0],
    ) {
      return hre.fhevm.computeTransactionHCU(receipt);
    },
  };
}