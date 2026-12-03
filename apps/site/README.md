# apps/site — speedaitech.com

The marketing site: landing (both skins — dev quickstart above the fold, buyer
evidence below), docs mirror, changelog.

- **Docs mirror** renders the repo's `docs/*.md` at request time — never a copy.
- **Changelog** renders the repo's `.changeset/` entries — the same source the
  versioning tool consumes.
- **Evidence numbers** on the landing page each cite the command that produces
  them; the claim-by-claim trace lives in `docs/launch/claims.md`.

```sh
pnpm --filter @speedai-apps/site dev     # local
pnpm --filter @speedai-apps/site build   # production build
```
