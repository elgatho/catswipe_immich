# Contributing

Issues and pull requests in English or Polish are welcome. For larger changes, open an issue first.

## Setup and checks

See "Development" in the [README](README.md). Before a pull request run `npm run check`, `npm test` and `npm run build` in `backend/` and `frontend/`.

## Rules that are not negotiable

1. Never permanent delete (`force: true`) and never `/trash/empty`.
2. Only assets owned by the active account may be shown or deleted.
3. Passwords and tokens never appear in plain text in the database, logs or responses.
4. Automated tests run only against `backend/test/mock-immich.ts`, never against a real Immich.
5. Every UI text exists in both English and Polish.
6. No addresses, host names, e-mails, tokens or certificates in the repository.

A bug fix starts with a test that reproduces it.
