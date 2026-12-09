# Runbook: Collab / sync issues

## Symptoms

Editors diverge; “disconnected”; content missing after reload; flush errors in Collab logs.

## Checks

1. Collab service up; `NEXT_PUBLIC_COLLAB_WS_URL` / Cloud Run WSS (`wss://`)
2. Confirm the Collab revision is configured for one instance. A standby logs `Collaboration standby` until the Firestore lease expires; Cloud Run instance limits alone do not prevent overlaps.
3. `COLLAB_AUTH_DISABLED` must be false in prod
4. Core reachable from Collab (`CORE_API_URL`) for flush / `GET /internal/collab/yjs`
5. Local fake-gcs: Core must use `GCS_EMULATOR_ENDPOINT=http://gcs:4443` (not `STORAGE_EMULATOR_HOST`) and compose `-public-host`/`-external-url` must be `gcs:4443`. Wrong host or the Node env var makes `download()`/`exists()` 404 while `save()` still works.
6. Document name matches `org:…:notebook:…:entry:…`

## Mitigations

- Preserve affected editor tabs: unsaved changes may only exist in the browser. Reconnect before asking anyone to refresh or close a tab.
- Check Core and Firestore connectivity, then restart Collab if needed; verify lease acquisition and Core `/internal/collab/flush`.
- Compare GCS TipTap vs Yjs if investigating data loss.
- Interrupted flushes can leave unreferenced `.snapshot-*` objects. Never delete the object named by an entry's current `yjsGcsPath` when cleaning up.
- See [realtime.md](../../02-architecture/realtime.md)
