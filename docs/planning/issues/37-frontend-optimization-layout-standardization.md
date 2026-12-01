# #37 — Frontend optimization & layout standardization

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/37
- **Priority:** P3
- **Status:** Open

## Scope
- **Fix `onBlur` + stale `defaultValue` mutations:** Replace uncontrolled `defaultValue` inputs (e.g. `people/page.tsx` member `Display name` / `Title`) with controlled state + explicit **Save** buttons or **Edit** modals, and update local state in-place from mutation responses instead of calling full-page `refresh()`.
- **Constant dimensions:** Keep section width/height consistent across tabs regardless of content.
- **Generic placeholders:** Remove specific placeholders (`"Raider Robotics..."`, `"Macbook..."`).
- **Asset loading states:** Use gradient pulse skeletons instead of spinners when loading storage image assets.
- **Real image assets in lists:** Display notebook and organization image assets in lists instead of generic icons.
- **Design doc:** Update `website/DESIGN.MD` (or move/sync with `docs/`) to match current `globals.css` and `layout.tsx` tokens (`Inter` + `Inconsolata`, current layout/sidebar patterns).
