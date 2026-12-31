# #27 — Entry Tagging & Conditional Notebook Generation

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/27
- **Status:** Open

## Details
Add generic tags to entries (alongside the existing `hidden` attribute) so users can filter or include/exclude specific tags when compiling or browsing.

## Plan and acceptance criteria

Follow the shared [compile modernization plan](../compile-modernization.md) for tag normalization, authorization, browsing, import/export, compile selection, and server-side filtering. Implemented behavior: empty include matches all eligible entries; any include tag matches; exclude wins; hidden, trashed and template entries remain excluded; the compile page shows the matching count and confirms zero matches. Keep this issue open until the broader modernization branch is reviewed and merged.
