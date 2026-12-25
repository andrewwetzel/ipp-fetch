# Releasing

Releases are published from `.github/workflows/release.yml` using npm trusted publishing (OIDC) with provenance. No `NPM_TOKEN` secret is stored in GitHub.

## First-time setup (manual, in order)

`ipp-fetch` already exists on npmjs.com (latest `0.0.1`), so setup starts directly at the Trusted Publisher settings page, and `0.1.0` is the first version this workflow publishes:

1. On npmjs.com, open `ipp-fetch` -> Settings -> Trusted Publisher and configure GitHub Actions with exact case-sensitive values:
   - Organization or user: `andrewwetzel`
   - Repository: `ipp-fetch`
   - Workflow filename: `release.yml`
   - Environment: *(leave blank)*
   - Allowed actions: also allow `npm publish` (leave `npm dist-tag` off; the workflow does not use it)
2. Within 2 days (before a newly configured trusted publisher expires), tag `main` as `v0.1.0` and push the tag (`git tag v0.1.0 && git push origin v0.1.0`) so `.github/workflows/release.yml` publishes `0.1.0` with npm provenance.

## Subsequent releases

1. Bump `version` in `package.json` and add a section to `CHANGELOG.md`.
2. Tag the release commit on `main` (`git tag vX.Y.Z && git push origin vX.Y.Z`).
3. `.github/workflows/release.yml` runs on Node 24 with npm >= 11.5.1, verifies the tag matches `package.json` and is a stable `vX.Y.Z` release (prerelease tags containing a hyphen, such as `v0.2.0-rc.1`, are refused so they cannot be published to `latest`), runs typecheck, tests, and build, and publishes with `npm publish --provenance --access public`.
