// No secrets or database credentials are passed to Next by the supervisor.
import { once } from "node:events";
import { createServer } from "node:http";
import next from "next";

if (!process.send) throw Error("Start with pnpm wm env up");
process.on("disconnect", () => process.exit());
const hostname = "127.0.0.1";
const port = Number(process.env.PORT);
// A managed stack can serve the build from scripts/qa/build-web.mjs instead of compiling pages.
const dev = process.env.NODE_ENV !== "production";
const app = next({ dev, hostname, port, ...(dev ? { webpack: true } : {}) });
const server = createServer(app.getRequestHandler());
await app.prepare();
server.listen(port, hostname);
await once(server, "listening");
process.once("SIGTERM", async () => {
  server.close();
  server.closeAllConnections();
  await app.close();
  process.exit();
});
process.send("ready");
