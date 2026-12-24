import assert from "node:assert/strict";

import { test } from "vitest";

import { allocationSegments } from "./allocation-segments";

const item = (type: string, percentage: number) => ({ type, percentage });

test("the parts run largest first, each in its own colour", () => {
  const segments = allocationSegments([item("B", 30), item("A", 70)]);

  assert.deepEqual(
    segments.map(({ names, color }) => [names, color]),
    [
      [["A"], "var(--chart-1)"],
      [["B"], "var(--chart-2)"],
    ],
  );
});

test("everything past the ramp folds into one neutral part, and none is lost", () => {
  const segments = allocationSegments(
    ["A", "B", "C", "D", "E", "F", "G"].map((name, index) =>
      item(name, 28 - index * 4),
    ),
  );

  assert.equal(segments.length, 6);
  assert.deepEqual(segments[5], {
    names: ["F", "G"],
    percentage: 12,
    color: "var(--muted-foreground)",
  });
  assert.equal(new Set(segments.map(({ color }) => color)).size, 6);
});

test("a part with no value is left out", () => {
  assert.deepEqual(allocationSegments([item("A", 0)]), []);
});
