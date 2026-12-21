// Generate the container's HTTP policy from the existing Vercel and Astro sources.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getLegacyRedirects } from "../src/lib/legacySlugs.ts";

const escapeRegex = (value) => value.replace(/[.*+?^()|[\]{}\\$]/g, "\\$&");

export function routePattern(source) {
  const params = [];
  const pattern = source.split("/").map((part) => {
    const param = /^:([A-Za-z]\w*)$/.exec(part);
    if (param) {
      params.push(param[1]);
      return "([^/]+)";
    }
    assert(!part.includes(":"), "Unsupported redirect parameter in " + source);
    return escapeRegex(part);
  }).join("/");
  return { pattern, params };
}

export function buildPortableServer() {
  if (process.env.ASTRO_ADAPTER !== "node") return;
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const legacy = getLegacyRedirects();
  const rules = [...vercel.redirects, ...legacy.map((rule) => ({ ...rule, statusCode: 301 }))];
  const map = [];
  for (const rule of rules) {
    assert.equal(rule.statusCode, 301, "Extend the nginx policy before adding another redirect status");
    const conditions = rule.has ?? [];
    assert(conditions.length <= 1 && conditions.every((condition) => condition.type === "host"),
      "Unsupported redirect condition in " + rule.source);
    const host = conditions.length ? escapeRegex(conditions[0].value) : "[^:]+";
    const { pattern, params } = routePattern(rule.source);
    assert(!/[?\r\n;"{}$]/.test(rule.destination), "Unsupported redirect destination");
    const destination = rule.destination.replace(/:([A-Za-z]\w*)/g, (_match, name) => {
      const index = params.indexOf(name);
      assert(index >= 0, "Unknown redirect parameter " + name);
      return "$" + (index + 1);
    });
    map.push("    ~^" + host + ":" + pattern + "/?$ " + JSON.stringify(destination) + ";");
  }
  const config = [
    "worker_processes 1;",
    "pid /tmp/nginx.pid;",
    // Neither access nor upstream-error logs may disclose solar location queries.
    "error_log /dev/null;",
    "events { worker_connections 1024; }",
    "http {",
    "  access_log off;",
    "  include /etc/nginx/mime.types;",
    "  default_type application/octet-stream;",
    "  client_body_temp_path /tmp/nginx/client;",
    "  proxy_temp_path /tmp/nginx/proxy;",
    "  proxy_cache_path /tmp/nginx/solar levels=1:2 keys_zone=solar:8m max_size=128m inactive=30d use_temp_path=off;",
    '  map "$host:$uri" $landing_redirect {',
    '    default "";',
    ...map,
    "  }",
    "  gzip on;",
    "  gzip_vary on;",
    "  gzip_types text/plain text/css text/markdown application/json application/javascript application/xml image/svg+xml;",
    "  server {",
    "    listen 8080;",
    "    server_name _;",
    "    absolute_redirect off;",
    '    if ($landing_redirect != "") { return 301 $landing_redirect$is_args$args; }',
    "    proxy_set_header Host $http_host;",
    "    proxy_set_header X-Forwarded-Host $http_host;",
    "    proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;",
    "    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "    proxy_http_version 1.1;",
    '    proxy_set_header Connection "";',
    "    proxy_connect_timeout 5s;",
    "    proxy_read_timeout 65s;",
    "    proxy_send_timeout 65s;",
    "    location ~ ^/(?<markdown_path>.+)\\.md$ {",
    "      root /app/apps/landing/dist/client;",
    "      types { text/markdown md; }",
    "      default_type text/markdown;",
    "      charset utf-8;",
    "      charset_types text/markdown;",
    '      add_header Link "<https://wonder.money/$markdown_path>; rel=\\"canonical\\"" always;',
    "      try_files $uri =404;",
    "    }",
    "    location = /api/solar-production {",
    "      proxy_cache solar;",
    '      proxy_cache_key "$host$request_uri";',
    "      proxy_cache_valid 200 30d;",
    "      proxy_cache_lock on;",
    "      proxy_cache_lock_timeout 60s;",
    "      proxy_cache_lock_age 60s;",
    "      proxy_cache_background_update on;",
    "      proxy_pass http://127.0.0.1:4321;",
    "    }",
    "    location / { proxy_pass http://127.0.0.1:4321; }",
    "  }",
    "}",
    "",
  ].join("\n");
  mkdirSync(new URL("../dist/server", import.meta.url), { recursive: true });
  writeFileSync(new URL("../dist/server/nginx.conf", import.meta.url), config);
  const routes = legacy.map(({ source, destination }) => ({
    src: "^" + routePattern(source).pattern + "/?$",
    status: 301,
    headers: { location: destination },
  }));
  routes.push({ handle: "filesystem" });
  writeFileSync(new URL("../dist/server/coolify-routes.json", import.meta.url), JSON.stringify({ routes }));
  console.log("Portable server: " + rules.length + " HTTP redirects and bounded solar cache configured.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) buildPortableServer();
