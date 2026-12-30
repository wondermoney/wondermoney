import assert from "node:assert/strict";
import { test } from "node:test";
import { shards, stacks, tasksFor } from "./refresh.mjs";

const journey = (id, ...targets) => ({
  id,
  targets: targets.map(([profile, fixture]) => ({ profile, fixture })),
});

test("groups the due profiles of a journey by fixture", () => {
  const journeys = [
    journey("plan", ["desktop", "owner"], ["phone", "owner"]),
    journey("first-run", ["desktop", "startdesk"], ["phone", "startphone"]),
    journey("debt", ["desktop", "owner"], ["phone", "owner"]),
  ];
  assert.deepEqual(
    tasksFor(journeys, new Set(["plan/phone", "first-run/desktop"])),
    [
      { fixture: "owner", journey: "plan", profiles: ["phone"] },
      { fixture: "startdesk", journey: "first-run", profiles: ["desktop"] },
    ],
  );
  assert.deepEqual(
    tasksFor(journeys).map((t) => [t.fixture, t.journey, t.profiles.length]),
    [
      ["owner", "debt", 2],
      ["owner", "plan", 2],
      ["startdesk", "first-run", 1],
      ["startphone", "first-run", 1],
    ],
  );
});

test("uses more runners only for larger updates and never drops a task", () => {
  const tasks = Array.from({ length: 77 }, (_, i) => i);
  assert.deepEqual(shards([], 4), []);
  assert.deepEqual(shards(tasks.slice(0, 5), 4), [[0, 1, 2, 3, 4]]);
  assert.equal(shards(tasks.slice(0, 9), 4).length, 2);
  const all = shards(tasks, 4);
  assert.equal(all.length, 4);
  assert.deepEqual(all.flat(), tasks);
  assert(
    Math.max(...all.map((s) => s.length)) -
      Math.min(...all.map((s) => s.length)) <=
      1,
  );
});

test("starts a new stack for each fixture and before one serves too many journeys", () => {
  const tasks = [
    "blank",
    "owner",
    "owner",
    "owner",
    "owner",
    "owner",
    "spend",
  ].map((fixture, i) => ({
    fixture,
    i,
  }));
  const groups = stacks(tasks, 2);
  assert.deepEqual(
    groups.map((g) => g.map((t) => t.i)),
    [[0], [1, 2], [3, 4], [5], [6]],
  );
  assert.deepEqual(stacks([]), []);
});
