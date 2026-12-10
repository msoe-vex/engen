# #27 — Entry Tagging & Conditional Notebook Generation

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/27
- **Status:** Open

## Details
Add generic tags to entries (alongside the existing `hidden` attribute) so users can filter or include/exclude specific tags when compiling or browsing.

## Plan and acceptance criteria

Follow the shared [compile modernization plan](../compile-modernization.md) for tag normalization, authorization, browsing, import/export, compile selection, and server-side filtering. An empty include filter matches all eligible entries; otherwise any include tag matches, and any exclude tag wins. Hidden, trashed and template entries remain excluded. Display the matching count and handle zero matches explicitly. Test old entries, permissions, duplicate/case variants, filter precedence, ordering and backup round trips; update the schema, API and user docs.
