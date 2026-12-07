# Move user file uploads directly to Cloud Storage

GitHub: [#74](https://github.com/msoe-vex/engen/issues/74) · Priority: P1

Core currently proxies user file uploads to storage. Move suitable uploads directly to storage so Core does not handle every byte while retaining authorization and upload controls.

## Acceptance criteria

- Start with notebook and organization assets; assess avatars and rubrics separately. Trusted worker transfers need not use the same flow.
- Core authorizes each upload, assigns a unique object key, and issues short-lived upload authorization. Configure browser CORS and signing permissions.
- Evaluate signed PUTs and signed policies for enforcing size and type constraints. Verify stored objects before marking uploads ready; handle abandoned or invalid objects, retries, and races.
- Preserve local development and test storage behavior, update callers and documentation, and test permissions, limits, completion, failures, and cleanup.
- Treat upload URLs as credentials and avoid logging them.
