# #111 — Notebook contributors as denormalized credit records

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/111
- **Status:** Open
- **Priority:** P1

## Goal

Notebook credits should be their own records. Today a notebook stores `contributorUids`, an ordered list of organization member IDs, and the Contributors page, compile snapshot, and PDF team page resolve name, title, and photo from org People. That list cannot credit someone who helped but never made an account, and removing a person from the org also removes them from the credits.

## Desired behavior

- Each contributor is a notebook-owned record with its own ID, name, role, and optional image.
- Contributor IDs are notebook IDs. They are not org member IDs and are not live links to org People or user profiles.
- Admins can add a contributor who is not an org member by entering name, role, and image.
- Admins can also add an existing org member. That copies the member's current name, title, and photo into a new contributor record. Later edits to People do not change the credit.
- The add and edit UI is a modal for name, role, and image.
- Photos copied from an org member are stored as notebook assets so the credit keeps its image if the org photo changes or the person leaves.
- Leaving or removing someone from the org leaves their notebook credit in place.
- Editing an entry can still add that editor to the credits once, by creating a contributor record copied from their current org profile. A later edit must not create a duplicate.
- ZIP export and import already use denormalized `members` in `notebook.json`. Import should write the same contributor records and keep their order. Import still does not add org members.
- `contributorUids` stops being the live credits list. The Contributors page currently prefers that list and rewrites older roster rows into org member IDs, dropping anyone who is not in the org.

## Out of scope

- Migrating existing notebooks from `contributorUids` into contributor records. The product is still in testing, so existing test notebooks can have their credits added again.
- Changing notebook access, org People, or profile editing.

## Acceptance criteria

- [ ] Contributors are stored as notebook records with name, role, order, and optional image, independent of org member IDs.
- [ ] An admin can add a contributor with no account, including name, role, and image, and can later edit those fields.
- [ ] Adding an org member creates a new contributor record with a copied name, role, and photo.
- [ ] Credits, compile, and ZIP export use the contributor records. `contributorUids` is no longer the live list.
- [ ] Removing an org member does not remove that person's notebook credit.
- [ ] The first entry edit by an org member adds one copied contributor record and does not duplicate it on later edits.
- [ ] Full ZIP import restores contributor records from `notebook.json`.
- [ ] Tests cover add, edit, reorder, guest contributors, org-member copy, auto-add, org-member removal, and ZIP round-trip. Docs describe the contributor record model.
