# Security Policy

## Execution boundary

- **Browser Studio**: Runs 100% client-side inside an isolated Web Worker instantiating the zero-import `public/forma.wasm` binary (no WASI, no filesystem access, no outbound network telemetry).
- **CLI & MCP Server**: Execute `forma.wasm` locally in Node.js with in-memory sessions; files are only written when explicitly requested via `--write` or `--receipt <path>`.
- **Expression parsing**: `src/engine/parser.ts` restricts scalar expressions in `assert` contracts to numeric literals, arithmetic operators (`+ - * / ()`), and declared numeric scalar identifiers before evaluating.

## Reporting a vulnerability

If you discover a security or sandboxing issue (for example, malformed `.forma` inputs causing unbounded memory growth or unsafe script handling), please open a private security advisory on GitHub or email `nadiw.20260568@iit.ac.lk`.
