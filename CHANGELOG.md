# Changelog

All notable changes to mcp-holdpoint (formerly mcp-server-esign-mock). The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project has no version tags yet, so
past entries are grouped by merged pull request and date.

Every change adds an entry under **Unreleased** in the same pull request. CI checks this.

## [Unreleased]

### Changed
- Renamed to `mcp-holdpoint`. Environment variables are now `HOLDPOINT_FALLBACK` and
  `HOLDPOINT_DEV_TOOLS`; the old `ESIGN_` names are still read.
- The approval gate is its own module (`createHoldPoint` in `src/gate.ts`), and the code fallback
  reply now says `done: false` instead of `sent: false`.

### Fixed
- An approval given after the agent had cancelled the tool call still sent or cancelled the envelope.

### Added
- Browser demo where the visitor is the approver, deployed as a static page.
- `CHANGELOG.md` (this file), a pull request template, and a CI job that fails a pull request
  which doesn't update the changelog. Label a PR `skip-changelog` to bypass it.
- README "Changelog and contributing" section.

### Security
- Updated dependencies to clear 7 npm audit advisories (1 critical, 1 high).
- The `changelog` CI workflow now limits its token to read-only repository access.

## PR #2 (2026-10-12)

### Added
- First real `NOTES.md` entries.

## PR #1 (2026-10-12)

### Added
- Architecture diagram in the README, install-from-GitHub instructions for Claude Desktop, MIT license, and CI (typecheck, tests, build).

## Initial commit (2026-10-12)

### Added
- MCP server for a mock e-signature workflow over stdio: template, envelope and status tools, an
  in-memory store, and a human approval gate on sending or cancelling an envelope.
