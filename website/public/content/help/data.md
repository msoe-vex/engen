# Backup & ZIP

Cloud notebooks sync continuously. ZIP is an **optional backup / migration** tool, not a live Git sync.

## Export

From the notebook overflow menu, choose **Export ZIP** and pick what to include:

- **Full notebook** — entries, images, contributors, folders, phases, and layout. Saved PDF versions are included unless you turn them off.
- **Selected entries and folders** — only what you choose, with the images, folders, and phases those entries use. You can also start from the menu on an entry, a selection, or a folder.
- **Settings only** — folders, phases, and layout, to reuse in another notebook.

You can also include the generated source files for the PDF if you want to build it outside the app. A loading message stays on screen until the ZIP is ready to download.

## Import

**Import ZIP** uploads the file, checks it, and shows what's inside before anything changes. A loading message stays on screen while the file is uploaded, checked, and imported. Backups from older versions of the app work too.

For a full backup, choose **Everything** to also bring over its name, title, and layout, or **Entries only** to keep yours.

If some entries are already in the notebook, choose what to do:

- **Keep both** (default) adds imported copies.
- **Replace existing entries** overwrites them and restores any that are in Trash. This can't be undone.
- **Skip them** leaves your entries alone.

Entries that aren't in the backup are never removed.

You can restore saved PDFs from the backup, up to the 10-version limit. Restored PDFs are marked **Imported**. Share links and access settings are never imported.

## What ZIP is not

- Not a substitute for org membership or restricted ACL.
- Not bidirectional GitHub collaboration (legacy local/GitHub modes are retired).
- Not a full audit history — prefer the live cloud notebook as source of truth during the season.
