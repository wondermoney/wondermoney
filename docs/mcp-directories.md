# Listing the MCP server in directories

**Applies to:** the hosted instance's MCP server, `https://api.wonder.money/v1/mcp` · Issue #1527

How WonderMoney's MCP server gets listed where AI apps and their users find connectors: the
official MCP Registry, the Claude connectors directory, Glama and mcp.so. Glama and PulseMCP read
from the registry, and every listing is also a mention of WonderMoney on another site
([geo-offsite-targets.md](geo-offsite-targets.md)). The ChatGPT plugin has its own steps in
[`integrations/chatgpt-plugin/README.md`](../integrations/chatgpt-plugin/README.md).

A self-hosted instance serves the same server at its own `https://<api>/v1/mcp` and is not listed
anywhere: its members connect it as a custom connector
([Connect an AI client](https://docs.wonder.money/en/docs/settings-security-privacy/connect-ai-client)).
Every listing below points at the hosted instance.

## What the repository provides

| Piece | Where |
|---|---|
| `serverInfo`: title, website and icon | `apps/api/src/services/mcp/mcp-server-info.ts`; the icon is `https://app.wonder.money/wondermoney-icon.png` (256 px) |
| Read and write annotations on every tool | `apps/api/src/services/mcp/mcp.service.ts` |
| The MCP Registry entry | [`server.json`](../server.json) at the repository root, checked by `pnpm --filter @wondermoney/api mcp-registry:check` |
| The registry's schema the check uses | `integrations/mcp-registry/server.schema.json` |
| The domain proof | `https://wonder.money/.well-known/mcp-registry-auth`, served by `apps/landing/src/pages/.well-known/mcp-registry-auth.ts` |
| The ChatGPT plugin package | `integrations/chatgpt-plugin/` |
| What a person connecting it reads | [Connect an AI client](https://docs.wonder.money/en/docs/settings-security-privacy/connect-ai-client) |

The description every listing uses is the landing site's one-liner (`llms.summary` in
`apps/landing/src/locales/en/common.json`), cut to the registry's 100 characters:

> Free, open-source personal finance: bank sync, envelope budgets, goals, investments and net worth.

## Official MCP Registry

The registry is in preview. The entry is `server.json`: the name `money.wonder/wondermoney`, the
title, the description above, the release version, `websiteUrl`, the GitHub repository, the icon
and one remote, `streamable-http` at `https://api.wonder.money/v1/mcp`.

`version` is the release. The release's follow-up pull request sets it with the image tags in
`render.yaml` (`CONTRIBUTING.md`, "Release notes", step 7), and CI's "API extras" job fails while
the two differ. Merging that pull request publishes the version (below); the registry refuses to
publish the same version twice.

### The domain proof

The `money.wonder/*` namespace needs proof that we control `wonder.money`. We prove it over HTTP:
`https://wonder.money/.well-known/mcp-registry-auth` answers `200`, as `text/plain` and with no
redirect, with this line:

```
v=MCPv1; k=ed25519; p=B3xb71HKwTQEQZICe9Rny40gb+T5Z1xEO/FXki//49M=
```

That is the public half of an Ed25519 key pair. The private key is the maintainer's: kept in their
password manager, and as a secret of the `mcp-registry` GitHub environment, never in this
repository's files. The landing site serves the line from an Astro
endpoint rather than a file in `public/`, so it gets the `text/plain` type and skips the locale
redirect every page has. The registry fetches it with `User-Agent: mcp-registry/1.0`, so no bot
rule on the site may block that agent. Check it with:

```bash
curl -sS -i -A 'mcp-registry/1.0' https://wonder.money/.well-known/mcp-registry-auth
```

**A new key pair.** With OpenSSL 3 (`brew install openssl@3` on macOS; LibreSSL has no Ed25519):

```bash
OPENSSL=/opt/homebrew/opt/openssl@3/bin/openssl
$OPENSSL genpkey -algorithm Ed25519 -out key.pem
echo "v=MCPv1; k=ed25519; p=$($OPENSSL pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
```

Replace the line in the endpoint and in its test (`apps/landing/src/lib/mcpRegistryAuth.test.ts`)
and release the landing site. Set the environment secret (below), then store `key.pem` with the
maintainer and delete the local copy.

### Publish (each release)

`.github/workflows/mcp-registry-publish.yml` runs when `server.json` changes on `develop`: it signs
in, publishes the version unless the registry already has it, and checks that it is listed as the
latest. Run it by hand from Actions > MCP Registry publish; that signs in even when there is nothing
to publish, so it also tests the key.

It reads the private key from the secret `MCP_REGISTRY_PRIVATE_KEY` of the environment
`mcp-registry`, which only `develop` may deploy to, so a pull request's run cannot read it. Never
make it a repository secret. To set or replace it, with `$OPENSSL` and `key.pem` as above:

```bash
$OPENSSL pkey -in key.pem -noout -text | awk '/^priv:/{f=1;next} /^pub:/{f=0} f' | tr -d ' :\n' |
  gh secret set MCP_REGISTRY_PRIVATE_KEY --env mcp-registry --repo wondermoney/wondermoney
```

Whoever has that key can publish under `money.wonder/*`; it opens nothing else. If it leaks, make a
new key pair: once the landing site serves the new proof, the old key no longer signs in.

**By hand**, when the workflow cannot run. From the repository root on `develop`, once the release's follow-up pull request has merged:

```bash
brew install mcp-publisher        # or the release binary from github.com/modelcontextprotocol/registry
mcp-publisher validate            # reads ./server.json
# The 32-byte private key as 64 hex characters: everything between "priv:" and "pub:"
PRIVATE_KEY="$($OPENSSL pkey -in key.pem -noout -text | awk '/^priv:/{f=1;next} /^pub:/{f=0} f' | tr -d ' :\n')"
mcp-publisher login http --domain wonder.money --private-key "$PRIVATE_KEY"
mcp-publisher publish
curl -s 'https://registry.modelcontextprotocol.io/v0/servers/money.wonder%2Fwondermoney/versions'
```

`login` fails with `token exchange failed with status 401` when the registry cannot read the proof
or the key does not match it: run the `curl` check above. It fails with `invalid seed length` or
`invalid hex private key format` when `PRIVATE_KEY` is not exactly the 64 hex characters of the
private key; OpenSSL 3 prints them on three lines and OpenSSL 4 on two, which the `awk` above
handles. The versions listing marks the new version `isLatest` once `publish` succeeds (the
`?search=` listing can lag behind); Glama and PulseMCP pick it up from there.

## Claude connectors directory

Submit at claude.ai/directory/manage. Anthropic scans the server and lists it as a community
connector, and may later review it with a reviewer account. Criteria:
https://claude.com/docs/connectors/building/review-criteria.

- [ ] OAuth works from claude.ai as a custom connector, with consent (`MCP_OAUTH_ENABLED=true` on the hosted API).
- [ ] Every tool has a title and `readOnlyHint` or `destructiveHint`; reads and proposals are separate tools.
- [ ] Tool names are at most 64 characters, and descriptions say what the tool does, with no instructions to the model beyond its input.
- [ ] Every tool answers valid input and returns a readable error for invalid input.
- [ ] Exercise every tool in the [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) and as a custom connector in Claude; the Inspector shows the title, icon and website from `serverInfo`.
- [ ] Privacy policy: https://docs.wonder.money/about/privacy-policy.
- [ ] Public documentation: [Connect an AI client](https://docs.wonder.money/en/docs/settings-security-privacy/connect-ai-client).
- [ ] Listing text: the description above.
- [ ] Reviewer access when the reviewer asks: the store review account on the hosted instance, with sample data and without two-factor authentication. Its credentials go into the submission form only, never into this repository.

## Glama and mcp.so

- **Glama** (glama.ai/mcp/servers) indexes public GitHub repositories and the MCP Registry. Once
  the registry entry is live, claim the WonderMoney entry with a GitHub account that administers
  `wondermoney/wondermoney`, then check its description, icon and remote URL.
- **mcp.so**: submit the form at https://mcp.so/submit with the name "WonderMoney", the GitHub
  URL, the remote URL `https://api.wonder.money/v1/mcp` and the description above.

Record the date and the listing link for each on #1527.
