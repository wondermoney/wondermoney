// Keep the shared Atlas captures of the web app current. CI runs this after merges to
// develop (.github/workflows/atlas-captures.yml). See the README for running it by hand.
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const web = "desktop,phone";
const usage = `node scripts/qa/refresh.mjs plan [--all] [--shards 4]
node scripts/qa/refresh.mjs capture --tasks JSON`;

/** One task per journey and fixture. `due` holds journey/profile pairs, or everything if unset. */
export function tasksFor(journeys, due) {
  const tasks = new Map();
  for (const { id, targets } of journeys)
    for (const { profile, fixture } of targets) {
      if (due && !due.has(id + "/" + profile)) continue;
      const key = fixture + "\t" + id;
      if (!tasks.has(key))
        tasks.set(key, { fixture, journey: id, profiles: [] });
      tasks.get(key).profiles.push(profile);
    }
  // Neighbours share a fixture, so a shard starts as few stacks as possible.
  return [...tasks.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, task]) => task);
}

/** Split into even runs of neighbours. Small updates stay on one runner. */
export function shards(tasks, limit, minimum = 8) {
  const count = Math.min(limit, Math.ceil(tasks.length / minimum));
  return Array.from({ length: count }, (_, i) =>
    tasks.slice(
      Math.round((i * tasks.length) / count),
      Math.round(((i + 1) * tasks.length) / count),
    ),
  );
}

/** Group neighbours by fixture. The Next development server grows with every page it compiles
 * and died after about a dozen journeys on a CI runner, so no stack serves more than `limit`. */
export function stacks(tasks, limit = 8) {
  const groups = [];
  for (const task of tasks) {
    const last = groups.at(-1);
    if (last && last[0].fixture === task.fixture && last.length < limit)
      last.push(task);
    else groups.push([task]);
  }
  return groups;
}

const atlas = (...args) =>
  JSON.parse(
    execFileSync("atlas", [...args, "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
const wm = (...args) => {
  try {
    execFileSync(process.execPath, ["scripts/qa/cli.mjs", "env", ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    // Atlas explains a failed step on stdout. A successful run's output is not needed.
    throw Error(
      [error.stdout, error.stderr].join("\n").trim().slice(-3000) ||
        error.message,
    );
  }
};

function plan({ all, shards: limit = "4" }) {
  if (!/^[1-9]\d?$/.test(limit)) throw Error(usage);
  let due;
  if (!all) {
    const { outdated, uncommitted, missing } = atlas(
      "baseline",
      "--profile",
      web,
    );
    due = new Set([...outdated, ...uncommitted, ...missing]);
  }
  return shards(
    tasksFor(atlas("catalog", "--profile", web).journeys, due),
    Number(limit),
  );
}

const attempt = (name, run) => {
  try {
    run();
    return true;
  } catch (error) {
    console.error(name + " failed: " + error.message);
    return false;
  }
};

async function stop() {
  // A stack that is already shutting down refuses the command until it has finished.
  for (let i = 0; i < 12; i++) {
    try {
      return wm("down");
    } catch (error) {
      if (i === 11) throw error;
      await delay(5000);
    }
  }
}

async function run(group) {
  const [{ fixture }] = group;
  const failed = [];
  let ready = attempt(fixture + " startup", () =>
    wm("up", "--fixture", fixture),
  );
  for (const [i, task] of group.entries()) {
    const { journey, profiles } = task;
    const started = Date.now();
    // Some journeys save data. Give each one the original seed.
    if (ready && i && !attempt(fixture + " reset", () => wm("reset"))) {
      await stop();
      ready = attempt(fixture + " restart", () =>
        wm("up", "--fixture", fixture),
      );
    }
    const done =
      ready &&
      attempt(journey, () => {
        const before = new Set(atlas("runs"));
        wm("capture", "--journey", journey, "--profile", profiles.join(","));
        const added = atlas("runs").filter((id) => !before.has(id));
        if (added.length !== 1) throw Error("Expected one completed capture");
        // Share each one right away, so a later failure cannot lose it.
        atlas("baseline", "--run", added[0]);
      });
    if (!done) failed.push(task);
    console.log(
      (done ? "ok     " : "failed ") + journey,
      Math.round((Date.now() - started) / 1000) + "s",
    );
  }
  await stop();
  return failed;
}

async function capture(tasks) {
  const pass = async (list) => {
    const failed = [];
    for (const group of stacks(list)) failed.push(...(await run(group)));
    return failed;
  };
  let failed = await pass(tasks);
  if (failed.length) {
    console.log("Trying " + failed.length + " again on a fresh stack");
    failed = await pass(failed);
  }
  if (failed.length) {
    const names = failed.map((t) => t.journey + "/" + t.profiles.join(","));
    console.error("::error::Not refreshed: " + names.join(" "));
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: "boolean" },
      shards: { type: "string" },
      tasks: { type: "string" },
    },
  });
  if (positionals.length === 1 && positionals[0] === "plan")
    console.log(JSON.stringify(plan(values)));
  else if (
    positionals.length === 1 &&
    positionals[0] === "capture" &&
    values.tasks
  )
    await capture(JSON.parse(values.tasks));
  else throw Error(usage);
}
