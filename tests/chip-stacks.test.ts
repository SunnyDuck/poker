import assert from "node:assert/strict";
import test from "node:test";

import { chipStacks } from "../src/domain/chipStacks.ts";

test("decomposes balances into exact denomination counts", () => {
  for (const amount of [0, 25, 50, 100, 225, 675, 1500, 4325, 100_001]) {
    const { towers, remainder } = chipStacks(amount);
    assert.equal(
      towers.reduce(
        (sum, tower) => sum + tower.count * tower.denomination,
        remainder,
      ),
      amount,
    );
    assert.ok(
      towers.every((tower) => tower.visibleCount === Math.min(tower.count, 8)),
    );
  }
  assert.deepEqual(
    chipStacks(1500).towers.map(({ denomination, count }) => [
      denomination,
      count,
    ]),
    [
      [500, 2],
      [100, 2],
      [50, 4],
      [25, 4],
    ],
  );
  for (const amount of [25, 675, 1500, 20_000, 100_001]) {
    const { towers } = chipStacks(amount);
    for (const denomination of [25, 50, 100, 500]) {
      assert.ok(
        towers.filter((tower) => tower.denomination === denomination).length <=
          4,
      );
    }
  }
  assert.equal(
    chipStacks(20_000).towers.filter((tower) => tower.denomination === 500)
      .length,
    4,
  );
  assert.deepEqual(chipStacks(17), { towers: [], remainder: 17 });
  assert.deepEqual(chipStacks(-25), { towers: [], remainder: 0 });
});
