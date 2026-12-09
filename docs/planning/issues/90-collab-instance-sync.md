# Prevent collaboration data loss across instances

Track [#90](https://github.com/msoe-vex/engen/issues/90) (P1).

## Plan

- Use existing Firestore and storage to coordinate Collab ownership and prevent stale writes, without adding managed Redis or another service.
- Account for Cloud Run instance overlap during deployments and failure, including safe recovery and availability limits.
- Test concurrent editors, overlapping instances, stale owners, and recovery.
- Document topology, operational requirements, and limitations.

## Acceptance criteria

- Concurrent editors share the authoritative live document and saved state retains both users' edits.
- Overlapping or stale instances cannot silently serve conflicting documents or overwrite newer data.
- Tests cover coordination and recovery; documentation matches the deployed configuration.
- A clean installation includes the Hocuspocus runtime peer dependencies and can import the server before the integration test starts.
- The website image build excludes integration tests that require Core source, while normal CI continues to type-check and run them.

## Deployment

- The first rollout and any rollback to a pre-lease revision require a coordinated maintenance window; old revisions do not enforce the lease. Follow the cutover instructions in [external services setup](../../guides/external-services-setup.md) before enabling editors.
