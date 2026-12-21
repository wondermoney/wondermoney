import { spawn } from "node:child_process";

const children = [
  spawn(process.execPath, ["dist/server/entry.mjs"], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: "4321" },
    stdio: "inherit",
  }),
  spawn("nginx", ["-e", "/dev/null", "-c", "/app/apps/landing/dist/server/nginx.conf", "-g", "daemon off;"], {
    stdio: "inherit",
  }),
];

let stopping = false;
let exitCode = 0;
function stop(code) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 10_000).unref();
}

for (const child of children) {
  child.once("error", (error) => {
    console.error("Could not start a landing service:", error.code);
    stop(1);
  });
  child.once("exit", (code) => stop(code || 1));
}
process.once("SIGTERM", () => stop(0));
process.once("SIGINT", () => stop(0));
await Promise.all(children.map((child) => new Promise((resolve) => child.once("close", resolve))));
process.exitCode = exitCode;
