# languagetool-mcp-server (self-hosted fork)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> **Fork of [dpesch/languagetool-mcp-server](https://codeberg.org/dpesch/languagetool-mcp-server)** - adapted for **self-hosted LanguageTool** instances in addition to the Pro API.

MCP server for **LanguageTool** - brings spell-checking, grammar, and style suggestions directly into Claude Code and other MCP-compatible clients.

## What changed from the original

This fork adds support for **self-hosted LanguageTool** (Docker or standalone) without requiring a Pro subscription:

- `LANGUAGETOOL_URL` env var to point to your own instance (default: Pro API)
- `LANGUAGETOOL_CHAR_LIMIT` env var to override character limit
- Credentials (`LT_USERNAME` / `LT_API_KEY`) are now **optional** - self-hosted instances don't need them
- Fully backward-compatible with LanguageTool Pro (set credentials as before)

---

## Prerequisites

- Node.js ≥ 18
- **Either:** a self-hosted LanguageTool instance (e.g. Docker `erikvl87/languagetool`)
- **Or:** a LanguageTool Pro account with API access ([subscription required](https://languagetool.org/pro))

### Self-hosted (free)

Run your own LanguageTool server:

```bash
docker run -d \
  --name languagetool \
  -p 8010:8010 \
  -e Java_Xms=512m \
  -e Java_Xmx=2g \
  --restart unless-stopped \
  erikvl87/languagetool:latest
```

### Pro API (paid)

Find your API key at: https://languagetool.org/editor/settings/access-tokens

---

## Docker (all-in-one)

Bundle LanguageTool server + MCP server in a single container.
Base image: [erikvl87/languagetool](https://github.com/Erikvl87/docker-languagetool) (Community Apps, shell entrypoint).

```bash
git clone https://github.com/BaconDroid/languagetool-mcp-server
cd languagetool-mcp-server
docker build -t languagetool-mcp:latest .
```

```bash
docker run -d \
  --name languagetool-mcp \
  -p 8010:8010 \
  -p 3456:3456 \
  -e Java_Xms=512m \
  -e Java_Xmx=2g \
  -v /mnt/user/appdata/languagetool/ngrams:/ngrams \
  --restart unless-stopped \
  languagetool-mcp:latest
```

Health check: `curl http://localhost:8010/v2/languages`

### Environment variables

| Variable                  | Default                                  | Description                         |
| ------------------------- | ---------------------------------------- | ----------------------------------- |
| `LANGUAGETOOL_URL`          | `http://127.0.0.1:8010/v2`                | LanguageTool API URL                |
| `LANGUAGETOOL_CHAR_LIMIT`   | `40000`                                  | Max characters per check            |
| `GRAMMAR_ENGINE`            | `languagetool`                           | Default engine (`languagetool`, `grammalecte`, `grammaria`) |
| `GRAMMALECTE_URL`           | `http://127.0.0.1:8080`                  | Grammalecte server URL (external service) |
| `GRAMMARIA_BIN`             | `/usr/local/bin/grammaria`               | Bundled Grammaria binary            |
| `GRAMMARIA_DATA`            | `/opt/grammaria/fr`                      | Bundled Grammaria French data directory |
| `GRAMMARIA_TIMEOUT_MS`      | `30000`                                  | Request timeout before the Grammaria child is killed and restarted |
| `TRANSPORT`                 | `stdio`                                    | `stdio` or `http`                     |
| `PORT`                      | `3456`                                   | Port for HTTP transport             |
| `Java_Xms`                  | `512m`                                   | Java heap min                       |
| `Java_Xmx`                  | `2g`                                     | Java heap max                       |

> The heap variables are named `Java_Xms` / `Java_Xmx` (partial camelCase) because
> that is the name `entrypoint-mcp.sh` reads and the name used by the
> [erikvl87/docker-languagetool](https://github.com/Erikvl87/docker-languagetool)
> base image - so the same `-e Java_Xms=...` flags work for both the standalone
> LanguageTool container and this all-in-one image. The values are passed straight
> through to the JVM as `-Xms` / `-Xmx`. The defaults shown here are the ones
> baked into the image via `ENV` in the `Dockerfile` and are mirrored as fallbacks
> in `entrypoint-mcp.sh`.

---

## Installation (standalone)

```bash
git clone https://github.com/BaconDroid/languagetool-mcp-server
cd languagetool-mcp-server
npm install
npm run build
```

---

## Environment Variables

| Variable                  | Required           | Description                                         | Default                                  |
| ------------------------- | ------------------ | --------------------------------------------------- | ---------------------------------------- |
| `LANGUAGETOOL_URL`          | No                 | Base URL of your LanguageTool instance              | `https://api.languagetoolplus.com/v2`    |
| `LANGUAGETOOL_CHAR_LIMIT`   | No                 | Max characters per request                          | `40000`                                  |
| `LT_USERNAME`               | Pro API only       | LanguageTool username (email)                       | -                                        |
| `LT_API_KEY`                | Pro API only       | API key from account settings                       | -                                        |
| `GRAMMAR_ENGINE`            | No                 | Default engine: `languagetool`, `grammalecte` or `grammaria` | `languagetool`                  |
| `GRAMMALECTE_URL`           | No                 | Base URL of a running Grammalecte server            | `http://127.0.0.1:8080`                  |
| `GRAMMALECTE_OPTIONS`       | No                 | JSON object merged over Grammalecte's defaults (NBSP checks are off by default: `{"nbsp":false}`) | - |
| `GRAMMARIA_BIN`             | No                 | Grammaria (`grammaria-rc`) binary used for `serve`  | `grammaria`                              |
| `GRAMMARIA_DATA`            | No                 | Language data directory passed as `--data`          | binary default                           |
| `GRAMMARIA_TIMEOUT_MS`      | No                 | Request timeout before the Grammaria child is killed and restarted | `30000`                 |
| `TRANSPORT`                 | No                 | `stdio` (default) or `http`                           | `stdio`                                    |
| `PORT`                      | No                 | Port for HTTP transport                             | `3456`                                   |

---

## Grammar engines

The three tools keep their `lt_*` names for compatibility, but they can run against
different grammar checkers. Pick the default for the server process with
`GRAMMAR_ENGINE`, or override it per call with the optional `engine` tool parameter.

| Engine | `engine` value | Languages | Backend |
| ------ | -------------- | --------- | ------- |
| LanguageTool (default) | `languagetool` | API-dependent, `language: "auto"` detects | HTTP API (`LANGUAGETOOL_URL`) |
| Grammalecte | `grammalecte` | French only (`auto` resolves to `fr`) | HTTP server (`GRAMMALECTE_URL`) |
| Grammaria | `grammaria` | French only (`auto` resolves to `fr`) | `grammaria serve` child process (`GRAMMARIA_BIN`, `GRAMMARIA_DATA`) |
| Harper | `harper` | English only: `en-US`, `en-GB`, `en-AU`, `en-CA`, `en-IN` (`auto`/`en` resolve to `en-US`) | In-process WebAssembly via the `harper.js` npm package |

Capabilities differ per engine:

- **Grammalecte / Grammaria / Harper** do not support `picky` or `disabled_rules`;
  passing non-default values returns an error. Grammaria additionally accepts
  `enabled_rules` only for the NBSP rules (`FRENCH_WHITESPACE`,
  `FRENCH_WHITESPACE_STRICT`). Grammalecte and Grammaria accept only `auto`, `fr` and
  `fr-*`; Harper accepts only `auto`, `en` and the English dialect codes above.
- **NBSP spacing checks are off by default on every engine.** LanguageTool and
  Grammaria skip `FRENCH_WHITESPACE` and `FRENCH_WHITESPACE_STRICT` unless the rule is
  passed in `enabled_rules`; Grammalecte sends `options={"nbsp":false}` (override with
  `GRAMMALECTE_OPTIONS`); Harper has no NBSP lint rule.
- `format: "markdown"` works on all engines. LanguageTool receives AnnotatedText;
  Grammalecte and Grammaria get Markdown markup blanked with spaces at identical
  offsets with matches inside markup dropped; Harper uses its own Markdown parser.
- `structuredContent` includes an additive `engine` field (e.g. `"grammalecte"`);
  `schemaVersion` stays `1.0`.

### Grammalecte

Run the Grammalecte server (Python 3.7+, from the official Grammalecte distribution):

```bash
python3 grammalecte-server.py --host 127.0.0.1 --port 8080
```

The adapter calls `POST /gc_text/fr`. Start the MCP server with
`GRAMMAR_ENGINE=grammalecte` (or pass `engine: "grammalecte"` per call). NBSP typography
checks are off by default (`options={"nbsp":false}` is sent); override Grammalecte
options with a JSON object in `GRAMMALECTE_OPTIONS`, e.g. `{"nbsp":true}` to turn NBSP
checking back on.

### Grammaria

The all-in-one Docker image already bundles the `grammaria` 0.2.1 binary
(`/usr/local/bin/grammaria`) and its French data (`/opt/grammaria/fr`), so no extra
container is needed there - set `GRAMMAR_ENGINE=grammaria` or pass
`engine: "grammaria"` per call.

For standalone installs, install the `grammaria` binary from
[`grammaria-rc`](https://github.com/WillIsback/grammaria-rc) (or `cargo install grammaria`)
and point `GRAMMARIA_DATA` at its French data directory (`assets/fr`, containing `lt/`
and `grammaria/`):

```bash
GRAMMAR_ENGINE=grammaria GRAMMARIA_BIN=grammaria GRAMMARIA_DATA=/path/to/assets/fr \
  node dist/index.js
```

The MCP server spawns `grammaria serve --data DIR` on the first check, reuses the
process for later checks, restarts it if it exits, and stops it on shutdown. A request
that does not answer within `GRAMMARIA_TIMEOUT_MS` (default `30000` ms) kills the child
and fails that check; the next check starts a fresh child.

### Harper (English)

Harper is bundled as the `harper.js` npm dependency (Apache-2.0, WebAssembly) and runs
inside the MCP server process - no separate service. Use it via
`GRAMMAR_ENGINE=harper` or per call:

```json
{ "text": "She go to the store.", "language": "en-US", "engine": "harper" }
```

`language` selects the English dialect (`en-US`, `en-GB`, `en-AU`, `en-CA`, `en-IN`;
`auto` resolves to `en-US`). `format: "markdown"` is handled by Harper's own Markdown
parser. The first Harper check loads and initialises the WebAssembly module (about a
second); checks are then serialised through one linter instance.

---

## Sources and Credits

This fork combines open-source projects:

| Component | Source | License | Purpose |
|-----------|--------|---------|----------|
| **MCP Server** (this repo) | [dpesch/languagetool-mcp-server](https://codeberg.org/dpesch/languagetool-mcp-server) | MIT | MCP protocol wrapper for LanguageTool API |
| **LanguageTool Docker** | [Erikvl87/docker-languagetool](https://github.com/Erikvl87/docker-languagetool) | LGPL-2.1 | Base image for all-in-one Docker (shell entrypoint, Community Apps) |
| **LanguageTool** | [languagetool-org/languagetool](https://github.com/languagetool-org/languagetool) | LGPL-2.1 | Grammar/spell checker engine |
| **Harper** | [Automattic/harper](https://github.com/Automattic/harper) via [`harper.js`](https://www.npmjs.com/package/harper.js) | Apache-2.0 | English grammar/spelling checker engine (WebAssembly) |

The 3 official community Docker images referenced by LanguageTool:

| Project | Stars | Port | Entry point | Notes |
|---------|-------|------|-------------|-------|
| [Erikvl87/docker-languagetool](https://github.com/Erikvl87/docker-languagetool) | 721 | 8010 | Shell script | **Used as base image** - Community Apps, fastText auto-download |
| [meyayl/docker-languagetool](https://github.com/meyayl/docker-languagetool) | 273 | 8081 | Binary | More features (read-only FS, user mapping), auto ngrams |
| [silviof/docker-languagetool](https://hub.docker.com/r/silviof/docker-languagetool) | - | 8010 | Shell script | 1M+ pulls, no fastText, no auto ngrams |

### What was changed

- `src/constants.ts`: `LT_API_URL` now reads from `LANGUAGETOOL_URL` env var (default: Pro API)
- `src/constants.ts`: `CHARACTER_LIMIT` now reads from `LANGUAGETOOL_CHAR_LIMIT` env var
- `src/engines/languagetool.ts`: `getCredentials()` returns `null` instead of throwing when credentials are missing
- `src/engines/languagetool.ts`: `ltPost()` only sends auth params when credentials are present
- `src/engines/`: pluggable backends for LanguageTool, Grammalecte and Grammaria (see [Grammar engines](#grammar-engines))

---

## Setup with MCPElevator

This server works as a stdio command in [MCPElevator](https://github.com/pacnpal/mcpelevator):

```json
{
  "name": "LanguageTool",
  "runner": "command",
  "command": "node",
  "args": ["/path/to/languagetool-mcp-server/dist/index.js"],
  "env": {
    "LANGUAGETOOL_URL": "http://127.0.0.1:8010/v2"
  },
  "enabled": true
}
```

Then access via `http://<mcpelevator>:<port>/s/languagetool/mcp`.

---

## Setup in Claude Code (stdio)

### Self-hosted LanguageTool (free)

```json
{
  "mcpServers": {
    "languagetool": {
      "command": "node",
      "args": ["/path/to/languagetool-mcp-server/dist/index.js"],
      "env": {
        "LANGUAGETOOL_URL": "http://localhost:8010/v2"
      }
    }
  }
}
```

### LanguageTool Pro API (paid)

```json
{
  "mcpServers": {
    "languagetool": {
      "command": "node",
      "args": ["/path/to/languagetool-mcp-server/dist/index.js"],
      "env": {
        "LT_USERNAME": "your@email.com",
        "LT_API_KEY": "your-api-key"
      }
    }
  }
}
```

---

## Setup as HTTP server (for multiple clients)

```bash
LT_USERNAME=your@email.com LT_API_KEY=your-key TRANSPORT=http PORT=3456 node dist/index.js
```

Then in your MCP configuration:

```json
{
  "mcpServers": {
    "languagetool": {
      "type": "http",
      "url": "http://localhost:3456/mcp"
    }
  }
}
```

Health check: `GET http://localhost:3456/health`

---

## Available Tools

### `lt_check_text`
Full text check with categorized suggestions and corrections.

**Parameters:**
- `text` — text to check (max. 40,000 characters)
- `language` — language code (`de-DE`, `en-US`, …) or `auto` (default)
- `picky` - stricter checking with more style hints (default: `false`)
- `disabled_rules` - rule IDs to ignore
- `enabled_rules` - additional rule IDs to enable
- `format` - `plain` (default) or `markdown` (markup is skipped)
- `engine` - optional per-call override: `languagetool`, `grammalecte`, `grammaria` or `harper`

### `lt_check_text_summary`
Compact one-line summary without individual details - useful for quick checks.
Accepts the same `language`, `picky`, `format` and `engine` parameters as `lt_check_text`.

### `lt_list_languages`
All supported languages of the selected engine with language codes. Optionally filterable
via `filter` and selectable via `engine`.

---

## Categories

| Icon | Category       |
|------|----------------|
| :red_circle: | Spelling       |
| :orange_circle: | Grammar        |
| :yellow_circle: | Punctuation    |
| :blue_circle: | Style          |
| :white_circle: | Typography     |
| :black_circle: | Other          |

---

## Development

```bash
# Watch mode
npm run dev

# Single build
npm run build

# Type check only
npm run typecheck
```

---

## License

[MIT](LICENSE) © 2026 Dominik Pesch