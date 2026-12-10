# #50 — Calendar chronological list view

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/50
- **Status:** Open
- **Priority:** P4

## Goal and current behavior

Add a scrollable calendar list of entries grouped by date, newest dates first, alongside the existing month and week views. Entries already use a shared calendar `date` and same-day `order`; the existing calendar supports cross-day moves and same-day drag-and-drop through Core's day reorder operation.

## Plan

1. Extend the calendar view selector and existing route/query and workspace state to support `list`, including mobile layout and deep links; make month an entry-count overview and week a single-scroll agenda.
2. Reuse the calendar's filtered entries, date grouping, cards, actions, and local-date formatting. Render date groups newest first and entries in their existing same-day order; include undated entries in a clearly labeled group. Provide an empty state and a scrollable list covering all loaded entries, with incremental rendering only if needed for performance.
3. Reuse the current drag-and-drop sensors and calendar reorder path for moves within a date and between displayed date groups, including undated entries. Preserve date/order semantics, optimistic updates, failure handling, and archived-notebook restrictions. Offer an accessible non-drag way to perform equivalent moves and check touch and keyboard behavior.
4. Add focused tests for ordering, grouping, undated and template entries, view/deep-link state, reorder payloads, archived access, and responsive behavior; run affected website checks and exercise the list at desktop and phone widths.
5. Update `docs/specs/features/FR-schedule.md` and, if behavior changes require it, `docs/specs/quality/NFR-responsive.md` and relevant contract documentation.

## Transition fix plan

- Keep the open-entry view in a transition state during its own Trash action, including bulk actions; preserve the Trash screen for direct visits and recover on failed deletes.
- Keep the calendar in a creating state until navigation to a new entry, with error recovery and duplicate-click protection. Add regression tests for transition state and failure paths; update the Trash and Calendar specs.

## Acceptance criteria

- [ ] List view is selectable and linkable on desktop and mobile; dates appear newest first, with each entry in its persisted same-day order and undated entries clearly grouped.
- [ ] The list scrolls through all loaded calendar entries, excludes templates and trashed entries, and handles an empty notebook.
- [ ] Moving an entry within or between date groups persists the same date/order as the existing calendar, including moves to or from undated; explorer order is unchanged.
- [ ] Dragging and equivalent non-drag actions are accessible; archived notebooks cannot be mutated. Existing entry actions and navigation remain available.
- [ ] Month day selection opens the corresponding list group, including an empty day with a New entry action; week shows all seven days with detailed rows and empty drop targets.
- [ ] Local-date handling and existing deep links continue to work; tests cover the new behavior.

## Scope and implementation notes

- Expected touchpoints: `website/src/components/pages/CalendarView.tsx`, `website/src/lib/workspace/workspaceState.ts`, `website/src/lib/workspace/workspaceBridge.ts`, the schedule route, existing shared reorder helpers, and website tests. Reuse the existing Core day reorder API; no new schema or API is expected.
- “Endless” means scrolling the loaded entry history without month/week pagination; it does not require an infinite date grid or a new server pagination API.
