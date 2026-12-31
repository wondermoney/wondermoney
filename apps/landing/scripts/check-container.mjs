// Black-box tests of the image that will be published, without calling external
// data sources or sending analytics/IndexNow events.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { getLegacyRedirects } from "../src/lib/legacySlugs.ts";

const image = process.argv[2];
assert(image, "Provide the image tag to test");
const prefix = "landing-check-" + randomUUID().slice(0, 8);
const names = [];
const docker = (...args) => execFileSync("docker", args, {
  encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
}).trim();
const locales = ["pt", "en", "es", "fr", "de", "it"];
let checks = 0;
const testKey = "container-test-indexnow-12345678";

async function start(suffix, args = []) {
  const name = prefix + "-" + suffix;
  names.push(name);
  docker("run", "-d", "--platform", "linux/amd64", "--name", name,
    "-p", "127.0.0.1::8080", ...args, image,
    ...(suffix === "cache" ? ["/test/cache-fixture.mjs"] : []));
  const port = docker("port", name, "8080").split(":").at(-1);
  const base = "http://127.0.0.1:" + port;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(base + "/api/healthz", { signal: AbortSignal.timeout(1000) });
      if (response.ok && await response.text() === "ok") return { name, base };
    } catch { /* Wait for the process to start. */ }
    await setTimeout(100);
  }
  throw new Error("Container did not become healthy:\n" + docker("logs", name));
}

async function request(base, path, host, method = "GET", headers = {}) {
  // Host is part of the routing contract. Fetch may discard a custom Host;
  // use the HTTP client so these assertions exercise the intended virtual host.
  const result = await new Promise((resolve, reject) => {
    const request = httpRequest(new URL(path, base), {
      method, headers: host ? { ...headers, Host: host } : headers,
      signal: AbortSignal.timeout(15_000),
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.once("error", reject);
      response.once("end", () => resolve({
        response: {
          status: response.statusCode,
          headers: new Headers(Object.entries(response.headers)
            .filter(([, value]) => value !== undefined)
            .map(([name, value]) => [name, String(value)])),
        },
        text: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    request.once("error", reject);
    request.end();
  });
  checks++;
  return result;
}

try {
  const app = await start("app", ["-e", "INDEXNOW_KEY=" + testKey]);
  let result = await request(app.base, "/");
  assert.equal(result.response.status, 302);
  assert.equal(result.response.headers.get("location"), "/en");
  assert.match(result.response.headers.get("vary") ?? "", /accept-language/i);
  for (const [accept, location] of [["pt-PT,pt;q=0.9,en;q=0.8", "/pt"], ["de-CH,de;q=0.9", "/de"], ["nl", "/en"]]) {
    result = await request(app.base, "/?utm_source=check", undefined, "GET", { "Accept-Language": accept });
    assert.equal(result.response.status, 302);
    assert.equal(result.response.headers.get("location"), location + "?utm_source=check");
  }
  for (const locale of locales) {
    result = await request(app.base, "/" + locale);
    assert.equal(result.response.status, 200);
    assert.match(result.text, /<html/);
    result = await request(app.base, "/" + locale + ".md");
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.equal(result.response.headers.get("link"), '<https://wonder.money/' + locale + '>; rel="canonical"');
    assert.match(result.text, /^#/);
    assert.equal((await request(app.base, "/" + locale + "/llms.txt")).response.status, 200);
  }
  for (const path of ["/llms.txt", "/llms-full.txt", "/sitemap-index.xml", "/robots.txt"]) {
    assert.equal((await request(app.base, path)).response.status, 200);
  }
  result = await request(app.base, "/indexnow-key.txt");
  assert.equal(result.response.status, 200);
  assert.equal(result.text.trim(), testKey);
  result = await request(app.base, "/api/solar-production");
  assert.equal(result.response.status, 400);
  assert.equal(result.response.headers.get("cache-control"), "no-store");
  result = await request(app.base, "/api/solar-production", undefined, "POST");
  assert.equal(result.response.status, 405);
  assert.equal(result.response.headers.get("cache-control"), "no-store");
  result = await request(app.base, "/api/solar-production?lat=38.7&lon=-9.15&angle=35&aspect=0");
  assert.equal(result.response.status, 308);
  assert.equal(result.response.headers.get("location"),
    "/api/solar-production?lat=38.70&lon=-9.15&angle=35&aspect=0&loss=14");

  const query = "?migration_check=%2B";
  const rules = JSON.parse(readFileSync(new URL("../redirects.json", import.meta.url), "utf8")).redirects;
  for (const rule of rules) {
    for (const locale of rule.source.includes(":locale") ? locales : [""]) {
      const path = rule.source.replaceAll(":locale", locale);
      const target = rule.destination.replaceAll(":locale", locale) + query;
      result = await request(app.base, path + query, "wonder.money");
      assert.equal(result.response.status, rule.statusCode, path);
      assert.equal(result.response.headers.get("location"), target, path);
    }
  }
  for (const host of ["preview.invalid", "wonderXmoney", "www.wonder.money"]) {
    result = await request(app.base, "/en/pricing", host);
    assert.notEqual(result.response.headers.get("location"), "https://app.wonder.money/faq");
  }
  for (const rule of getLegacyRedirects()) {
    result = await request(app.base, rule.source + query, "preview.invalid");
    assert.equal(result.response.status, 301, rule.source);
    assert.equal(result.response.headers.get("location"), rule.destination + query, rule.source);
  }

  const fixture = fileURLToPath(new URL("../docker/cache-fixture.mjs", import.meta.url));
  const cache = await start("cache", [
    "--entrypoint", "node",
    "--mount", "type=bind,source=" + fixture + ",target=/test/cache-fixture.mjs,readonly",
  ]);
  const slowPath = "/api/solar-production?mode=slow";
  const concurrent = await Promise.all(Array.from({ length: 4 }, () => request(cache.base, slowPath)));
  assert.deepEqual(concurrent.map((item) => JSON.parse(item.text).count), [1, 1, 1, 1]);
  assert.equal(JSON.parse((await request(cache.base, slowPath)).text).count, 1);
  for (const mode of ["private", "error"]) {
    const path = "/api/solar-production?mode=" + mode;
    const first = await request(cache.base, path);
    const second = await request(cache.base, path);
    assert.equal(JSON.parse(first.text).count, 1);
    assert.equal(JSON.parse(second.text).count, 2);
  }
  const firstPost = await request(cache.base, "/api/solar-production?mode=post", undefined, "POST");
  const secondPost = await request(cache.base, "/api/solar-production?mode=post", undefined, "POST");
  assert.equal(JSON.parse(firstPost.text).count, 1);
  assert.equal(JSON.parse(secondPost.text).count, 2);

  // An upstream process failure must stop the container, not leave nginx serving
  // a permanently broken site behind a seemingly running container.
  const killServer = 'const fs=require("fs"); for(const id of fs.readdirSync("/proc").filter(x=>/^\\d+$/.test(x))){try{const args=fs.readFileSync("/proc/"+id+"/cmdline","utf8").split("\\0");if(args.includes("dist/server/entry.mjs")){process.kill(Number(id),"SIGTERM");break;}}catch{}}';
  docker("exec", app.name, "node", "-e", killServer);
  assert.equal(Number(docker("wait", app.name)), 1);
  console.log("Container checks passed: " + checks + " HTTP requests, delayed cache coalescing, no-store/method isolation and process supervision.");
} finally {
  for (const name of names) {
    try { docker("rm", "-f", "-v", name); } catch { /* Preserve the original test error. */ }
  }
}
