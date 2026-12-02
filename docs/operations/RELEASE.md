# Release checklist

Source control carries source only. A release assembly additionally
carries the locally generated compact client packs and the server archive, so
a shipped tree needs no parent checkout or original installation at runtime.

Before tagging a release:

1. `pnpm install --frozen-lockfile`
2. `pnpm check source` (includes the Go server gates).
3. On a client extraction: `pnpm assets build`,
   `pnpm task build server-game-data`, then the full `pnpm check`. For a
   data release, build the packs against the live layout so unchanged packs
   keep the bytes and URLs players have cached (assetPackLayout.mjs):
   `curl -o live-manifest.json https://opensro.online/assets/packs/manifest.json`,
   then `SRO_ASSET_PACK_BASELINE=live-manifest.json pnpm assets build`.
   The later client's art (dungeon pages, map buttons, tomb minimap, the
   reverse return table) comes from the archive `SRO_VSRO_ROOT` names, else
   from the one the variant was built from (its `.state/variant-stamp.json`).
   A named folder without its `Media.pk2` fails the build; only a tree with
   neither skips, in one line per step (#2956).
   Then `pnpm assets ledger` must report no unclaimed assets and no missing
   owner (run `pnpm assets build full` if it does); the beta packager
   refuses otherwise. [docs/architecture/ASSET_DELIVERY.md](../architecture/ASSET_DELIVERY.md)
   explains the ledger.
4. `git status --ignored` must list `.generated/`, `temp/` and `.state/` as
   ignored, and nothing generated as tracked.
5. `pnpm --filter @sro/client-next build:release` packages the browser
   release: the client check's asset lane (the source lanes already ran in
   the freeze's green CI), then the beta build (#4386). Keep its `private/`
   source maps outside the deployable package. A data release is staged
   from this package (`data_release.py`, see
   [docs/architecture/ASSET_DELIVERY.md](../architecture/ASSET_DELIVERY.md)) before step 6.
6. `pnpm assets check served` measures the packs exactly as the host serves
   them (members are gzip inside, so pack bytes are download bytes) against
   the ceiling of 80% of the original PK2 payload, and names every group.
   `pnpm assets check footprint` holds the build side: what the generated
   tree and build state keep beside those packs may not grow (#5005). The
   compact profile that used to run here was retired by e4c11c187 (#408).
7. `pnpm release` removes ignored build and profiling output.
8. No file selected by `git ls-files` may be 50 MiB or larger.
9. Review licensing and trademark language for the release.

Never force-add extracted PK2 data, generated media, asset packs,
precompressed sidecars, logs, caches or probe output.
