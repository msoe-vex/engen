# Copyright report and asset takedown

Reports may be sent to `accounts@msoevex.com`. Record the notice and review the claimed work, asset, authority, and applicable procedure before acting. This contact is not a representation that a DMCA agent has been registered. A formal designation requires the contact and registration details described by the [U.S. Copyright Office](https://copyright.gov/dmca-directory/).

For an identified organization or notebook asset, a service administrator can call `POST /admin/asset-takedowns` with `orgId`, `assetId`, an optional `notebookId`, and a short case reference in `reason`. For an account avatar, supply `uid` and `reason` instead. The endpoint deletes the stored original and derivative and then its metadata. It records the actor, asset, case reference, timestamps, and outcome under `assetTakedown/{id}`. Retry a failed action after investigating; storage deletions are idempotent. Do not put the notice or personal details in the reason field.

The operation does not remove previously compiled PDFs, exports, cached copies, backups, or external downloads. Identify and handle those copies separately under the incident process; do not claim that an asset deletion removed every copy. Follow applicable notice and counter-notice procedures and preserve the case record.
