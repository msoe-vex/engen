# FR-schedule: Calendar

Status: partial  
Related: [glossary](../../00-product/glossary.md) (`date` + `order`), [cloud UX plan](../plans/cloud-ux-hardening.md)

## Summary

**Calendar** arranges non-template entries by **date**; same-day sequence uses **order**. Reorder persists via Core `mode: "day"`.

## Actors and permissions

Notebook accessors.

## User-facing behavior

- Label: **Calendar** (route `/…/schedule`; `/calendar` redirects)
- Month shows entry counts and up to three distinct phase-colored dots per day, with a count of additional phases; selecting a day opens and highlights it in the list. Week is a single scrolling agenda with all seven dates, including empty drop targets. The list groups loaded entries newest date first, with undated entries last. Week and list support drag and same-day move actions and offer New entry for every displayed date unless the notebook is archived. Switching to list scrolls to the selected date, including an empty date; Today scrolls to the current local date in every view. Week and list display an insertion line at the drag destination.
- Week and list use the same day layout and show title, phase, and authors when available. Deep links `?date=&view=` support `month`, `week`, and `list` on desktop and mobile.
- Creating an entry from a day shows a loading state until its editor opens; failed creation returns to the calendar.
- Month day cells stretch to fill the notebook main pane; week and list each scroll as a single area.
- Entry / calendar “today” uses the browser’s local calendar date (`getLocalDateString`), not UTC `toISOString().slice(0, 10)`

## Acceptance criteria

- [ ] Moving an entry updates `date` and same-day `orderedIds` via API
- [ ] Explorer `explorerOrder` unchanged by calendar DnD
- [ ] Templates excluded from calendar
- [ ] Month day cells share equal height regardless of entry count; selecting a day opens that date in the list
- [ ] Week displays seven dates in one scrollable agenda with entry details and empty drop targets
- [ ] List groups dated entries newest first, preserves same-day order, and groups undated entries last
- [ ] List reorder and date actions respect archived notebooks and use the existing calendar order

## Data and APIs

- `reorderEntries` mode `day` with `date` + `orderedIds`
- Densified metadata via `workspaceState` for CalendarView

## Non-goals

- External calendar sync (Google/Outlook)
