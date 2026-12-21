// The final image must load its real server and answer a health request before
// publication. This catches omitted lazy dependencies in the production trace.
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const child = spawn(process.execPath, ["dist/server/entry.mjs"], {
  env: { ...process.env, HOST: "127.0.0.1", PORT: "4321" },
  stdio: "inherit",
});
let exited = false;
let healthy = false;
child.once("error", () => { exited = true; });
child.once("exit", () => { exited = true; });
const closed = new Promise((resolve) => child.once("close", resolve));
try {
  for (let attempt = 0; attempt < 30 && !exited; attempt++) {
    try {
      const response = await fetch("http://127.0.0.1:4321/api/healthz", {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok && await response.text() === "ok") {
        healthy = true;
        break;
      }
    } catch { /* The process may still be starting. */ }
    await setTimeout(200);
  }
} finally {
  child.kill("SIGTERM");
  await closed;
}
if (!healthy) throw new Error("The packaged landing runtime failed its health check");
console.log("Packaged landing runtime health check passed.");
