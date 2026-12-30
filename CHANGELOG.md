# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-30

### Removed
- Grammalecte engine: the `grammalecte` value of the `engine` parameter, its adapter
  and tests, the `GRAMMALECTE_URL` and `GRAMMALECTE_OPTIONS` variables and the related
  documentation. Removing a supported `engine` value is a breaking change under the
  tool-parameter compatibility promise; use `languagetool` or `grammaria` for French.

## [1.4.0] - 2026-12-30

### Added
- Harper engine (`engine: "harper"`, `GRAMMAR_ENGINE=harper`): English-only
  grammar/spelling/style checker running in-process through the `harper.js`
  WebAssembly package (Apache-2.0, no extra container or binary). Supports the
  `en-US`, `en-GB`, `en-AU`, `en-CA` and `en-IN` dialects via `language`; `auto`
  resolves to `en-US`. `format: "markdown"` uses Harper's own Markdown parser.
  Lints map to the existing categories and suggestions; `picky`,
  `disabled_rules` and `enabled_rules` are rejected like the other non-LanguageTool
  engines. The npm dependency is installed in the all-in-one Docker image.
- NBSP typography checks are off by default on all engines: LanguageTool and
  Grammaria skip `FRENCH_WHITESPACE` / `FRENCH_WHITESPACE_STRICT` unless re-enabled via
  `enabled_rules`; Grammalecte sends `options={"nbsp":false}` (override with
  `GRAMMALECTE_OPTIONS`); Harper has no NBSP rule
- Tests for Harper lint mapping, dialect selection, Markdown offsets, language
  validation, unsupported options and the default-off NBSP behavior

## [1.3.0] - 2026-12-30

### Added
- Pluggable grammar engines: `GRAMMAR_ENGINE` selects the default engine
  (`languagetool`, `grammalecte`, `grammaria`), and the existing tools accept an
  optional per-call `engine` parameter. Tool names and response schema stay compatible
- Grammalecte adapter: calls `POST /gc_text/fr` on a Grammalecte server
  (`GRAMMALECTE_URL`), maps grammar and spelling errors, keeps offsets in the original
  input text (CRLF and line breaks included) and converts code-point offsets to UTF-16;
  NBSP checks are disabled by default (`options={"nbsp":false}`), override with a JSON
  object in `GRAMMALECTE_OPTIONS`
- Grammaria adapter: manages a `grammaria serve` child process (`GRAMMARIA_BIN`,
  `GRAMMARIA_DATA`), sends byte-length framed requests, reuses the process, restarts
  it after crashes and stops it on shutdown; requests time out after
  `GRAMMARIA_TIMEOUT_MS` (default 30000 ms), kill the child and let the next check
  start a fresh one, and child stdin errors reject pending requests
- Markdown masking (`maskMarkdown`) for engines without AnnotatedText support:
  markup is blanked at identical offsets and matches inside markup are dropped
- `engine` field in `structuredContent` (additive; `schemaVersion` remains `1.0`)
- Dockerfile: bundles Grammaria 0.2.1 (`/usr/local/bin/grammaria`) and its French
  data (`/opt/grammaria/fr`) built from the dependency-free crates.io source, with
  the crate tarball verified against its SHA-256 checksum; image env defaults
  `GRAMMAR_ENGINE=languagetool`, `GRAMMARIA_BIN` and `GRAMMARIA_DATA` point at the
  bundled files
- Tests for LanguageTool regression, Grammalecte HTTP mapping, Grammaria framed
  protocol and crash recovery, markdown masking, Dockerfile/README consistency, and
  MCP tool routing

### Changed
- LanguageTool client moved from `src/services/languagetool.ts` to
  `src/engines/languagetool.ts`; shared normalization lives in
  `src/services/normalize.ts`
- Grammalecte and Grammaria are French-only (`language: "auto"` resolves to `fr`) and
  reject non-default `picky` / `disabled_rules` / `enabled_rules` with a clear error

## [1.2.0] - 2026-11-24

Fork release. Everything below was added on top of upstream 1.1.0, which is where
the upstream changelog ends.

### Added
- Self-hosted LanguageTool support: `LANGUAGETOOL_URL` points the server at your own
  instance instead of the Pro API, and `LANGUAGETOOL_CHAR_LIMIT` overrides the limit.
  `LT_USERNAME` / `LT_API_KEY` become optional when a self-hosted URL is set
- Streamable HTTP transport via `TRANSPORT=http` and `PORT`, alongside the stdio default
- All-in-one Dockerfile bundling the LanguageTool server and this MCP server in one
  container, based on `erikvl87/languagetool`
- ngrams volume documentation and `download_ngrams_for_langs` support
- Unit tests (`node --test`) for the environment-variable contract, the Markdown
  formatter, and the consistency of the Java heap variable names across the
  Dockerfile, the entrypoint and the README
- CI workflow: typecheck, test, and a Docker build

### Fixed
- The Java heap variables were unreadable. The Dockerfile set `JAVA_XMS` / `JAVA_XMX`
  and the README documented those names, but nothing consumed them - the entrypoint
  reads `Java_Xms` / `Java_Xmx`. Both files now use the name the entrypoint and the
  `erikvl87/docker-languagetool` base image actually read, and the defaults are
  consistent (`512m` / `2g`) instead of the entrypoint falling back to `256m` / `512m`

## [1.1.0] - 2026-03-13

### Added
- `schemaVersion` field in `structuredContent` of all tool responses for programmatic compatibility checks
- New `StructuredCheckResult` interface in `src/types.ts` as versioned schema for `structuredContent`

## [1.0.0] — 2026-03-12

### Added
- `lt_check_text` tool: full text check with categorized suggestions (spelling, grammar, punctuation, style, typography)
- `lt_check_text_summary` tool: compact one-line summary of check results
- `lt_list_languages` tool: list all supported languages with optional filtering
- Automatic language detection (`language: auto`)
- Picky mode for stricter style checking
- `disabled_rules` / `enabled_rules` for fine-grained rule control
- Markdown-formatted output with category icons
- Structured JSON output via `structuredContent` for programmatic use
- Context highlight: erroneous passage marked with `[square brackets]`
- stdio transport (default, for local Claude Code / Claude Desktop use)
- Streamable HTTP transport (via `TRANSPORT=http` env variable)
- GFM table support and markdown whitespace noise suppression
- Support up to 40,000 characters (LanguageTool Pro limit)
