# #72 — Fix npm dependency security advisories

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/72
- **Priority:** P1
- **Status:** Implemented locally; awaiting review and merge.

## Plan

- Check both website and monorepo npm audits and trace affected dependency paths.
- Update compatible dependencies or narrowly scoped overrides, retaining application compatibility.
- Re-run audits and the affected website and service tests and type checks; document any remaining advisory.

## Progress

The website lockfile updates `cross-spawn`, `minimatch`, `websocket-driver`, and `ws` to patched versions. The root, Core, and Collab lockfiles also update the vulnerable WebSocket driver; Core uses Zod 4 with compatible record validation. The root workspace lockfile was regenerated to include previously missing Core dependencies. Website, root, Core, and Collab npm audits report zero vulnerabilities; a clean workspace `npm ci --dry-run` accepts the regenerated lockfile.
