import { expect } from "chai";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { PoolTape } from "../scripts/pool-common";
import {
  assertPoolUnused,
  loadPoolUsed,
  reservePool,
} from "../scripts/pool-used";
import { scheduleFor } from "../scripts/pool-deploy";

// Pool reuse guard: a deployed candidate set is burned forever
// (mirror reveals the selected tape; digests are public on-chain).
const practice = scheduleFor({
  mode: 2, seasonId: 9001, normalDuration: 30n, longDuration: 30n,
});

function syntheticTapes(offset: number): PoolTape[] {
  return Array.from({ length: 8 }, (_, k) => ({
    name: `synthetic-${offset}-${k}`,
    source: `synthetic test tape ${offset}-${k}`,
    dates: Array.from({ length: 9 }, (_, i) => `2020-01-0${i + 1}`),
    closes: Array.from({ length: 9 }, (_, i) =>
      BigInt(100 + ((offset + k + i) % 5))),
  }));
}

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-used-"));
  return path.join(dir, "pool-used.json");
}

describe("pool-used reuse guard", function () {
  it("shipped seed burns legacy practice + S13 roots", function () {
    const seed = loadPoolUsed(
      path.resolve(__dirname, "..", "scripts", "pool-used.seed.json"));
    const roots = seed.entries.map((e) => e.root.toLowerCase());
    expect(roots).to.include(
      "0x95f890e0dd6465c6f81e9d4f5b29029bfc4163e2399de26db47678bcebbbf75a");
    expect(roots).to.include(
      "0x8e08517623d81cf32d29c4bdee6cff44fcbeae50ccf013ecb2d3cb6e62b79062");
  });

  it("reserve burns the set; reuse and smuggled tape are refused", function () {
    const file = tmpFile();
    const tapes = syntheticTapes(0);
    reservePool(tapes, practice, { seasonId: 9010, mode: 2 }, file);
    expect(() => reservePool(tapes, practice,
      { seasonId: 9011, mode: 2 }, file)).to.throw(/already used/);
    const mixed = [tapes[0]!, ...syntheticTapes(10).slice(1)];
    expect(() => assertPoolUnused(mixed, practice, file))
      .to.throw(/already used/);
    assertPoolUnused(syntheticTapes(20), practice, file);
  });

  it("duplicated tape inside one set is refused", function () {
    const tapes = syntheticTapes(0);
    const dup = [...tapes.slice(0, 7), tapes[0]!];
    expect(() => assertPoolUnused(dup, practice, tmpFile()))
      .to.throw(/duplicated/);
  });
});
