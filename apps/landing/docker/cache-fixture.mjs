// Used only by the container smoke test, in place of the real PVGIS upstream.
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const counts = {};
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/api/healthz") {
    response.end("ok");
    return;
  }
  const key = request.method + " " + request.url;
  const count = counts[key] = (counts[key] ?? 0) + 1;
  const mode = url.searchParams.get("mode");
  const answer = () => {
    response.writeHead(mode === "error" ? 503 : 200, {
      "Content-Type": "application/json",
      "Cache-Control": mode === "private" || mode === "error"
        ? "no-store"
        : "public, s-maxage=2592000, stale-while-revalidate=86400",
    });
    response.end(JSON.stringify({ count }));
  };
  if (mode === "slow") setTimeout(answer, 6000);
  else answer();
});
server.listen(4321, "127.0.0.1", () => {
  const proxy = spawn("nginx", ["-e", "/dev/null", "-c", "/app/apps/landing/dist/server/nginx.conf", "-g", "daemon off;"], {
    stdio: "inherit",
  });
  proxy.once("error", () => process.exit(1));
  proxy.once("exit", () => process.exit(1));
  process.once("SIGTERM", () => {
    proxy.kill("SIGTERM");
    server.close();
  });
});
