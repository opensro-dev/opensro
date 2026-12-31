# Asset delivery

How game data travels from the client on the operator's disk to a
player's browser, what each byte costs on the way, how the build keeps old
output from shipping, and how a data release is staged.
[ASSET_PIPELINE.md](ASSET_PIPELINE.md) covers the build commands;
[RELEASE.md](../operations/RELEASE.md) is the release checklist. This document explains
why things are the way they are, so read it before changing a builder, a
pack format, the asset worker or the release tools.

## The short version

1. `pnpm assets build` turns the game tree — the client's archives read in
   place, plus the `extracted/` overlay — into the public tree
   `.generated/client-public/assets/` and packs it into fewer than 200 binary
   packs (`assets/packs/*.bin`) listed in `assets/packs/manifest.json`.
2. The browser's asset worker reads every file through that manifest:
   a whole small pack or a byte range of a large pack. A member that gzip
   shrinks by at least a tenth is stored gzip-compressed inside its pack
   (SROPACK2) and decoded with the browser's native `DecompressionStream`.
   Every file is verified against its SHA-256 before anything uses it,
   then kept in the browser's Cache Storage.
3. A data release uploads only the bytes the live site does not already
   have, and pack layout is planned against the live manifest so unchanged
   packs keep their URLs and players' caches stay valid.
4. Every build process records which public files it produced (the
   publication ledger). The full build archives packed files no current
   builder produced; those are leftovers of older pipelines and must not
   ship.
5. One `pnpm assets build full` makes a complete tree, every focused family
   included, in about 6 minutes on 16 cores. Two fresh builds of the same commit are
   byte-identical, and an already built tree converges to the same bytes
   (see "Reuse is keyed by code").

## Where the bytes come from

| Stage | Location | Owner |
| --- | --- | --- |
| Client | `<game root>/*.pk2`, `SRO_Client.exe` | the player's own install, never committed |
| Overlay | `<game root>/extracted/` | imports and the variant write here; `pnpm assets prepare` adds only `Music_mp3` |
| Intermediate results | `.generated/intermediate/` | outdoor region records, encoded block textures |
| Public tree | `.generated/client-public/assets/` | the build steps (`scripts/build/`) |
| Packs | `.generated/client-public/assets/packs/` | the pack tail (`scripts/build/packPublicTree.mjs`) |
| Publication ledger | `.generated/publication-ledger/` | `scripts/build/shared/publicationLedger.mjs` |
| Release package | `apps/client-next/temp/artifacts/beta/<stamp>/package/` | `apps/client-next/tools/beta/build.mjs` |

`.generated/` is resolved by one owner (`scripts/lib/generatedRoot.mjs`).
A worktree finds the main checkout's `.generated` by itself
(see [AGENTS.md](../../AGENTS.md#worktrees)), so the public tree, the packs and
the ledger are shared by every worktree on a machine.

## Sizes, measured (2026-12-26 build)

The original install is 2.36 GB of PK2 archives: Data 1.3 GB, Map 622 MB,
Media 289 MB, Particles 68 MB, Music 36 MB. "The game is 1.3 GB" usually
means Data.pk2 alone.

A full build of a plain v1.150 client, without the optional later content, at
asset schema 6; the outdoor-world row and the totals are the schema 7 build of
2026-12-30. The live site's release also packs later content, so its
totals differ.

| Group | Load | Raw in packs | On the wire | Packs |
| --- | --- | --- | --- | --- |
| outdoor-world | manual (streamed by region) | 548 MiB | 281 MiB | 69 |
| game-models | lazy | 616 MiB | 331 MiB | 13 |
| mission-npc-vat | lazy | 288 MiB | 149 MiB | 44 |
| equipment-models | lazy | 260 MiB | 151 MiB | 6 |
| game-data | startup | 130 MiB | 124 MiB | 4 |
| game-audio | manual | 129 MiB | 120 MiB | 3 |
| mission-minimap | lazy | 101 MiB | 70 MiB | 3 |
| world-textures | startup | 98 MiB | 52 MiB | 3 |
| native-ui | startup | 97 MiB | 17 MiB | 3 |
| mission-cos-models | lazy | 84 MiB | 45 MiB | 2 |
| map-tiles | startup | 68 MiB | 54 MiB | 2 |
| particle-textures | startup | 25 MiB | 6 MiB | 1 |
| game-images | startup | 11 MiB | 3 MiB | 1 |
| ui-icons | startup | 9 MiB | 4 MiB | 2 |
| title-crowd-vat | lazy | 4 MiB | 2 MiB | 1 |
| hwan-models, developer-labs | lazy, manual | under 1 MiB | under 1 MiB | 2 |
| **Total** | | **2.41 GiB** | **1.38 GiB** | **159** |

"On the wire" is the packs' size: members are compressed inside them. A player
never downloads all of it at once: the client requests files on demand, and the
world streams as the player moves. "Load" is the group's intent label in
the manifest; the client does not preload a group because of it.

Three different sizes answer "how big is the game" (#6782):

| Size | Command | Live release of 2026-12-29 |
| --- | --- | --- |
| Published: every pack the host stores. This is what the 80% ceiling (1798 MiB) judges | `pnpm assets check served` | 3745 MiB |
| Selected: every file one kind of device can use, with one format of each texture. The transfer can be larger, since small packs are read whole | the same command | 3071 MiB on a computer (BC), 3285 MiB on a phone (ASTC) |
| Observed: what a browser downloads up to the login window, with an empty cache | `pnpm assets observe served -- --url=<client>/play --device=bc` (or `astc`, `none`) | about 84 MiB on a computer, 95 MiB on a phone |

`pnpm assets check served -- --manifest=FILE` reads a saved manifest, such as a
release's, instead of the local build. The observed sizes are one or
two runs each in a software-rendered browser; what a player downloads after
the login is not measured.

What the sizes come from:

- **Archive images ship as the original's compressed blocks.** Since asset
  schema 6 (#5301, #5302) every image from a client archive is published as a
  `.texture` container; only images the build draws itself (portraits, stitched
  pages, masks, the cursor) are PNG. The 2026-10-08 build, which still shipped
  PNG, came to 2.84 GiB raw and 2.04 GiB on the wire.
- **Outdoor region records are JSON**, gzip-compressed inside the packs
  (about 12% of the JSON). An average region is 57 KiB gzipped, of which the
  navmesh with its height grid is about two thirds (2,123 regions of the
  v1.150 client, 2026-12-30).
  Until 2026-11 every region also carried its terrain twice: the top-level
  `terrain.blocks` and `terrainTextures.blocks`, and again in a one-entry
  `sectors` list. A bundle that covers only its own sector now leaves the
  list out (`sectorList` in `buildMapLoaderRegionBundle.mjs`), which made
  each region about a third smaller (measured on 4 live regions: 626,000 to
  421,141 bytes gzipped). Every reader (client, server water surface,
  region index) takes the top-level rows when the list is absent, so the
  data needs no client release.
  Until asset schema 7 a region also carried its ground heights twice, in the
  terrain blocks and in the navmesh's height grid (#6782). The blocks now leave
  them out where the grid holds the same values (`terrainHeights.mjs`), and
  the client fills them in when it parses the region (`terrain-heights.ts`).
  Where the two differ, the region keeps both; in the v1.150 client that is one
  region of 2123 (0x6292).
- **Leftovers of older builds are kept out** by the publication ledger; see
  below.
- **The host serves packs uncompressed, and must.** A ranged read cannot use
  HTTP `Content-Encoding` (the range would apply to the compressed bytes),
  so compression is part of our own pack format (SROPACK2, below). Never
  configure the web server to encode `application/octet-stream`.

## The public tree and its owners

Every file under `client-public/assets/` is produced by exactly one owner:

| Owner | Entry point | Ledger record |
| --- | --- | --- |
| Outdoor world (every region) | `pnpm assets build world-outdoor` (`scripts/build/build_outdoor_world_resources.mjs`) | `outdoor-world` |
| Resource build (everything else the full build makes) | `pnpm assets build` (`scripts/build/build_sro_resources.mjs`) | `resource-build` |
| Focused families (code-selected images, rebuilt catalogs) | `pnpm assets refresh <family>` (`scripts/build/assetCommands.mjs family`) | `family-<family>` |
| Publishing families (skill UI, dungeon worlds, flares, ...) | `pnpm assets publish <family>` (`scripts/build/assetCommands.mjs family`) | `family-<family>` |
| World-map refresh (optional; files the resource build also writes) | `pnpm assets refresh world-map` | `world-map` |

A family's record is named after its task (`assets:refresh:<family>` or
`assets:publish:<family>`), not its pack folder, so the ledger can check the
task table for families that never ran.

`pnpm assets build full` runs the outdoor build, then the resource build,
which runs every family of `scripts/build/families/looseFamilies.mjs` after
its builders and before the image sweep and the pack tail. Each family still
records its own owner. `pnpm assets refresh <family>` and
`pnpm assets publish <family>` rerun one family into an existing tree while
you iterate on it; nothing needs them after a build.

### Focused families

A focused family is a handful of files the full build does not reach:
images the executable selects by literal path rather than through a
resinfo layout, and catalogs one build step rewrites. Each family is one
row of `scripts/build/families/looseFamilies.mjs`:

```js
"quickslot": {
	label: "native quickslot textures",   // log text
	packFolder: "quickslots",             // assets/packs/incremental/<packFolder>/
	defaultGroup: "native-ui",            // group for a file no group owns yet
	async produce( flags ) {              // writes the files, returns their public paths
		return { files: await publishImages( [ ... ] ) };
	}
}
```

`scripts/build/assetCommands.mjs family <family>` takes the generated-assets lock,
runs `produce`, and hands the files to `publishLooseFamily`
(`scripts/build/shared/looseFamilyPublication.mjs`). That picks the group
of each file and republishes only those groups through
`scripts/build/shared/packGroupRefresh.mjs`, the one refresh sequence every
focused publisher shares: rebuild the touched groups from their loose files,
merge them into the index (refused across asset schemas), check every file
landed in its group, publish the index, soft-archive the packs those groups
no longer use, and refresh the web manifest. Unrelated pack
members are never touched. The native-font, title-crowd, outdoor and
world-map refreshes use the same sequence.

To add a family: add a row, add its name to `REFRESH_FAMILIES` in
`scripts/tasks/assets.mjs` (`assetFamilyTasks.test.mjs` keeps the two equal),
and keep the native provenance comment that explains why the build does not
reach those files. Never add a new `refresh_*` script for a family.

Shared helpers in the family module: `publishImages` (converted images for a
list of DDJ references), `buttonStates` (a CIFButton's state DDJs),
`registerSprites` (keeps code-selected art in the CIF sprite catalog) and
`packedJson` (names loose JSON records; the packs derive their `.json.gz`
members from the raw files).

## The publication ledger

### The problem it solves

The build is incremental: it reuses whatever output is already on disk, and
the pack tail collects groups by sweeping the public tree by extension
(`scripts/build/assetPackGroups.mjs`). So when a builder changes what it
writes, the file the old code wrote stays on disk and keeps being packed and
uploaded. Pulling new code does trigger a rebuild (the resource-build
fingerprint covers `scripts/build/`), but a rebuild only adds; it never
learns that an old file is no longer anyone's output.

Real example: terrain ground tiles moved from PNG to native `.texture`
containers. The tiles' PNGs stayed in `assets/images/Map_extracted/tile2d/`
and shipped in a data release next to their replacements.

### How it works

- An owner opens a publication when it starts real work
  (`beginPublication( owner )`) and commits it when it finishes
  (`commitPublication()`). A failed run throws before the commit, so a good
  record is never replaced by a partial one.
- Every file reaches the public tree through a writer that claims it:
  `copyIntoPublicTree`, `writeIntoPublicTree` and `writeIntoPublicTreeSync`
  (`shared/publicWrite.mjs`, for copies, models, VAT payloads, sounds),
  `publishFileFromTemp` / `publishBytesAtomically` (`shared/atomicPublish.mjs`),
  `writeJsonIfChanged` and its sync twin (`shared/jsonOut.mjs`),
  `publishClientImage` (`shared/clientImages.mjs`), `writePublicFile`
  (`world/io.mjs`) and `publishBlockTextureFile`
  (`world/assets/blockTextures.mjs`). They claim a file whether they write it
  or find it already current. Never call `fs.writeFile` or `copyFile` on a
  public path directly.
- A builder that keeps an output without calling a writer (a fresh minimap
  tile, a fresh VAT, a reused outdoor region) claims it with
  `claimPublicFile` or `claimPublicPaths`. A step whose files another
  process writes claims them after that process ends (the cursors the
  Python extractor writes).
- A complete run replaces its owner's record. A partial run (one outdoor
  region with `--region=`) merges into it.
- `publishLooseFamily` records its family's files itself, so every focused
  family and standalone publisher is covered without code in each.
- A packed `.json.gz` member is derived from the raw `.json` at pack
  time, so the claim names the raw file; a gzip-primary `.json.gz` (the
  world region bundles) belongs to the builder that writes it. Loose
  precompressed sidecars (`.gz`, `.br`, `.zst` beside a base file) are
  claimed by nobody and are retired by the full build.
- Files under `assets/packs/` and `assets/manifest.json` belong to the pack
  tail and are never claimed.

Records are plain JSON, one per owner, in `.generated/publication-ledger/`.
They describe the shared tree, which is why they live beside it rather than
in a worktree's `.state/`.

### The audit and what it moves

The full build's pack tail compares every file it is about to pack with the
records (`auditClaims`). Only the records of known owners count: both
builds, every family and publisher of the task table, and the optional
world-map refresh. Each file lands in one of three classes:

| Class | Meaning | What happens |
| --- | --- | --- |
| Claimed | a current step produced or kept it | packed |
| Local-only | a claimed manifest or catalog names it (the client will load it), but no current step produced it: it exists only because of an earlier run or a hand-placed file on this machine, and a fresh clone would not have it | the build **fails** and lists it |
| Unclaimed | nothing produced it and nothing names it: a leftover of an older pipeline | soft-archived and left out of the packs |

"Names it" means the file's `/assets/...` path appears in the text of a
claimed JSON output, followed transitively through the JSON files it names.

The two outcomes need every expected owner to have a record:

- **Every expected owner has a record.** Local-only files fail the build.
  Otherwise each unclaimed file is soft-archived with its whole compressed
  family (`x.json`, `x.json.gz`, `.br`, `.zst`, unless one of them is
  claimed), because a stale base left behind would have its `.gz`
  regenerated by the next build. Archiving moves files through
  `archiveGeneratedArtifact` to
  `<build state>/cache/generated-artifacts-archive/<day>/unclaimed-public-asset/`
  (the `.state` beside the shared generated tree, one for every worktree)
  and never deletes. Records of owners that no longer exist (a renamed or
  removed family) claim nothing and are archived too.
- **An expected owner has no record** (a tree whose outdoor world has not
  had a full build yet, or a build that stopped before its families). Nothing
  moves and nothing fails: the files of a family that never ran cannot be
  told from garbage. The summary names the missing owners.

The build summary prints the result, and `.generated/unclaimed-assets.json`
lists every unclaimed file with its group and size, totals per folder, the
missing owners and the retired ones:

```
Publication ledger: <n> file(s), <MiB> MiB, claimed by no build owner; soft-archived to the build state's generated-artifacts-archive and left out of the packs. Report: .generated/unclaimed-assets.json
  /assets/images/Map_extracted/tile2d: <n> file(s), <MiB> MiB
```

The release packager (`apps/client-next/tools/beta/build.mjs`) is the hard
gate: it refuses to package unless every expected owner has a record and
every asset in the pack index is claimed, with no local-only file
(`verifyIndexClaims`).

`pnpm assets ledger` (`scripts/build/assetCommands.mjs ledger`) prints the
same check read-only for the installed pack index (`-- --json` for the full
list) and exits 1 unless it is empty. Run it before packaging, and after a
pull to see what the next build will archive.

The first enforcing build on the shared tree (2026-10-08) archived 1,572
files, 260.7 MiB: 1,430 PNGs and 47 DDS lightmaps whose `.texture`
replacements are claimed (all 426 tile2d tiles; the title-scene, dungeon and
character-select object textures; the title lightmaps), and 95 outdoor mesh
files the object index no longer names (their bases and sidecars followed
in the next build, once archiving took the whole compressed family).

Reading the report: a local-only file is needed but produced by no current
step; find which builder should write it and route the write through
`shared/publicWrite.mjs` (or claim the kept output). An unclaimed folder of
files whose format moved (PNG next to `.texture`) is real garbage, and
archiving it is the point. To restore a wrongly archived file, copy it back
from the archive folder; the path under the reason folder mirrors
`client-public/`.

## Build parallelism

One setting sizes every parallel stage of the asset build:
`SRO_BUILD_JOBS`, a positive integer. The default is every core but one,
capped at the jobs that fit in half the memory free when the build starts
(256 MB a job; `SRO_BUILD_MEMORY_MB` sets the budget instead), from
`scripts/build/shared/buildParallelism.mjs`. It sets:

| Stage | Before | Now |
| --- | --- | --- |
| Packs built at once (each holds its buffer, about 100 MiB) | 3 | `SRO_BUILD_JOBS` |
| libuv thread pool (runs the gzip compression the packer awaits) | 4 | `SRO_BUILD_JOBS` (at least 4) |
| Outdoor region builders (`--jobs=N` still overrides) | 2 | `SRO_BUILD_JOBS` |
| Resource-build lanes running side by side | 2 | `SRO_BUILD_JOBS` |

Outputs never depend on the setting: every stage writes the same bytes
whatever its concurrency, so it is not part of the build fingerprint. Lower it when the machine
must stay responsive, for example `SRO_BUILD_JOBS=4 pnpm assets build`.
Entry points import `buildParallelism.mjs` first, because libuv reads
`UV_THREADPOOL_SIZE` once, when the pool first starts.

Measured on 16 cores (`SRO_BUILD_JOBS` 15), 2026-10-08: a fresh full build
of an empty generated tree takes 352 s in one command; a rebuild with
nothing changed takes 3 s (the fingerprint). Image conversion went from
202 s to 42 s and uncached packs from 507 s to 163 s when the stages went
parallel.

### Compression the build does and does not do

The build writes packs whose members are gzip-stored when that saves at
least a tenth (`shared/memberCompression.mjs`), and derives each published
JSON's `.json.gz` pack member from the minified raw file
(`shared/jsonMemberGzip.mjs`). It writes no loose precompressed copies of
anything — no `.gz` sidecars, no Brotli or zstd: the dev middleware gzips
loose files on the fly, and the full build archives any sidecar it finds
(`precompressedSidecars.mjs`). The world region bundles stay the
exception: their builders publish `.json.gz` as the only loose form
(gzip-primary, `world/constants.mjs`), which the packer takes as the
member source as written.

### Reuse is keyed by code

The build reuses output already on disk wherever it can. Reuse is safe only
when the code that wrote the output is the code running now, so every reuse
cache is keyed by code, never by a file merely existing:

| Cache | Key |
| --- | --- |
| The whole build | the resource-build fingerprint: inputs, outputs, `scripts/build/`, every file the entries can run outside it (`sro_paths.py`, `scripts/lib/`), and the `SRO_ASSET_PACK_BASELINE` file |
| Outdoor region bundles and shared indexes | the outdoor builder hash (`outdoorRegionLedger.mjs outdoorBuilderHash`): what the builder's byte code reaches (`OUTDOOR_BYTE_CODE`, the functions the bundles and stores are made by) plus the seasonal layer table, then each region's own input digest. The pass around those functions (records, claims, locks, archives) is not in it |
| Archive images published as PNG (`textures/gameImages.mjs`) | none: each publisher decodes the archive entry and leaves a target holding the same bytes |
| Block textures (`.texture`) | the encoder's sha256 plus the source's |
| Crowd VAT bakes | `CROWD_VAT_COMPILER_VERSION` |
| The expanded game root (`build_alexandria_variant.py`) | the variant stamp (`variant_stamp.py`): the builder's code closure, every `SRO_*` value, the roots and the source files; `--force` rebuilds |

The reuse caches (the file hash cache, the lane memo, the minify, gzip and
WebP caches, the resource-build fingerprint) live in the build state beside
the generated tree (`generatedRoot.mjs` `buildStatePath`, Python
`sro_paths.build_state_path`), so a fresh worktree or release checkout finds
the last build's caches instead of starting cold. A worktree's own `.state`
copies of those names are leftovers from before the move: the release
cleanup removes them. A rebuilt variant gives every file it left
byte-identical its old mtime back (`variant_settle.py`), so the `(size,
mtime)` keys above still hit after a variant rebuild.

A code stamp (`scripts/build/shared/codeStamp.mjs`) is the sha256 of a
builder's source closure: the entry module, every module it imports through
relative paths, the Python helpers they name, and the modules beside those
helpers that they import. It lives in `.generated/build-stamps/`. When it
does not match, the cache is rebuilt in full, and only a complete run writes
the new stamp. Before stamps, a builder fix never reached a tree that was
already built: the main tree kept 2,126 outdoor regions an older builder had
written, while two fresh clones agreed with each other.

Packed outputs carry no build time. A packed manifest stamped with
`generatedAt` changes bytes on every run, which changes its pack's hash and
URL and makes players download it again for nothing; add a version field
when a reader needs to tell formats apart. The top-level indexes
(`packs/manifest.json`, the web manifest) are not packed and keep their
previous `generatedAt` unless their content changed.

## Packs

### Layout

A pack is `SROPACK2` (8 bytes), a little-endian u32 header length, a JSON
header (`{format: "sro-asset-pack", version: 2, files}`) listing its members
(`path`, `offset`, `length`, `mime`, `sha256` and, for a compressed member,
`stored: {length, encoding: "gzip"}`), then the members' stored bytes back
to back. `length` and `sha256` are always the decoded identity; `offset`
and `stored.length` describe the bytes in the pack. One module owns this
layout on the Node side, `scripts/build/shared/packFormat.mjs`; every
script reader goes through it. Its file name is
`<group>-<slot>-<first 12 hex of its sha256>.bin`, so a pack's URL changes
exactly when its bytes do. `assets/packs/manifest.json` lists every group,
pack and member; the client admits it only if counts, ranges and digests
agree (`apps/client-next/src/engine/runtime/assets/worker/packs/index/index.ts`).

### Stable layout across builds

Cutting each group's sorted files into fixed-size chunks would move every
later file into a different pack whenever one file is inserted, and every
player would download those packs again. `scripts/build/assetPackLayout.mjs`
plans the layout against a **baseline index**: a baseline pack whose members
are all present and unchanged keeps its members, order and slot, so it
rebuilds to the same bytes and URL. New and changed files, and the
survivors of a pack that lost a member, go into fresh slots. A group whose
pack count drifts more than `MAX_PACK_SLACK` (3) past its ideal is repacked
whole.

The baseline is the previous local build, or the live site's manifest when
`SRO_ASSET_PACK_BASELINE` points at it. **Always build a release against the
live manifest**; otherwise the layout follows your local history instead of
what players have cached.

### Stored members

A member is stored gzip-compressed (level 9) when that saves at least 10% of
its bytes; already-compressed media (PNG, MP3, `.json.gz`) stays raw.
`scripts/build/shared/memberCompression.mjs` owns the rule and caches each
verdict under `pack-member-gzip/` in the build state beside the generated
tree (`generatedRoot.mjs` `buildStatePath`) by the member's SHA-256 (a hit is
decoded and re-hashed before reuse; entries no full build used for the
retention period, `cacheRetention.mjs`, are pruned). The gzip header's operating-system byte is normalised to 255,
so the same input packs to the same bytes, and URLs, on Windows and Linux.

Why gzip and not zstd or Brotli, measured on 2026-10-09 (every seventh
member, same 10% rule): gzip-9 1.677 GiB, zstd-19 1.598 GiB, Brotli-11
1.547 GiB of 2.506 GiB raw. Browsers decode gzip natively; `DecompressionStream`
has no zstd in any engine and no Brotli in Chrome (proposed for Interop
2027), so either would have needed a bundled WebAssembly decoder in a
client that has no runtime dependencies. The 80-130 MiB difference did not
justify that.

The gzip transports and `delivery.json` that preceded SROPACK2 (asset
schema 3) are retired; a full build archives their files.

## How the browser reads a file

All reads happen in the asset worker
(`apps/client-next/src/engine/runtime/assets/worker/`). `readVerified` in
`packs/packs.ts` resolves the path through the manifest (a request for
`x.json` also finds `x.json.gz`) and tries, in order:

1. **Cache Storage** (`packs/persistent.ts`, caches `sro-next-verified-v2-<hex>`
   by the digest's first hex digit), keyed by the member's digest. A hit is
   re-hashed; a mismatch is removed. A read these miss is answered from the
   older single cache `sro-next-verified-v1` when the browser still has it,
   and that copy moves; the older cache is deleted 14 days after its first
   open, or when the origin refuses a write for quota.
2. **A resident pack** already in memory (up to 32 MiB of whole packs).
3. **The pack**:
   - a pack of at most 4 MiB is fetched whole, verified and kept;
   - a larger pack is read by HTTP Range. `packs/blocks.ts` groups adjacent
     members into reads of at most 1 MiB, never splitting a member, with at
     most four reads in flight and a 64 MiB block cache. A device that
     reports less than 4 GiB of memory, or reports none (Safari), reads
     256 KiB blocks and keeps 16 MiB. The header is read first (also by
     range) and must agree with the manifest.
   A stored member is decoded with `DecompressionStream("gzip")`, bounded
   by its declared length.
4. **A loose file**, for development trees that are not packed.

Every result is checked against the manifest's length and SHA-256 before
any caller sees it, then queued for Cache Storage. A large pack's member is
checked and queued even when the read that asked for it is cancelled once its
range block has been requested: the bytes are already on their way, and a
dropped member would be downloaded again on the next visit. Ranged responses are
fetched with `cache: "no-store"`, because different ranges share one URL;
Cache Storage, keyed by content digest, is the durable cache.

### Cache Storage budget

The verified-file store (`packs/persistent.ts`) may hold three quarters of the
origin's quota, at least 512 MiB and at most 8 GiB (`budgetFromQuota`). It keeps
files unpacked: the whole game was 2.8 GiB in the packs and 6.2 GiB in the store
on 31 December 2026, so a limit must be checked against the second figure.
Browsers give an origin far more than the game needs:

| Browser | Per-origin limit |
| --- | --- |
| Chrome, Edge | 60% of the disk |
| Firefox, best effort | the smaller of 10% of the disk and 10 GiB |
| Firefox, persistent | 50% of the disk |
| Safari (browser app) | about 60% of the disk |

So on most machines the whole game stays local and a player who explores
never downloads an area twice. Beyond the budget, files no admitted
manifest names (an older release's) leave first, then the rest least
recently used first, except the files of the startup groups (`native-ui`,
`game-data` and every other group the manifest marks `load: startup`):
those are never evicted, so the next start never waits for them. Which
files those are comes from the manifest the worker admitted
(`setStartup`), not from anything an older release stored: a file the new
manifest names is protected at once, and one only an older release named
becomes ordinary LRU data. A write that still cannot fit after eviction is
skipped, so the store never exceeds its budget. The budget used and the
startup count are in the store's `stats()`.

"Download the whole game" never makes the store trade one file of this release
for another: once only that would make room, the download stops and its row says
that there is not enough storage room (`hasSpareRoom`, `StoreFullError`).

Each worker lifetime rebuilds the store's inventory (every stored key and
its size) before its first write, and writes wait behind it. The sizes come
from the admitted manifests (`addSizes`, the HD set's index included); only
keys none of them names are read for their size, eight at a time. Reading
every entry used to take long enough on an explored store that the
publication backlog (64 writes, 32 MiB) filled and world-entry bursts were
skipped instead of stored.

When the device runs low on disk, browsers evict whole origins, least
recently used first, and never evict an origin marked persistent
([MDN: storage quotas and eviction](https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)).
Once per page load, from the page entry (`src/bootstrap.ts`), the client calls
`navigator.storage.persist()` (`foundation/assets/persistent-storage.ts`, a
declared async owner because `persist()` exists only on `Window`): Chrome,
Edge and Safari decide silently from site engagement, so a returning player
is granted. Firefox would answer with a permission prompt in
the middle of play, so it is not asked; its best-effort quota already holds
the game. The Chrome storage team recommends the Cache API for large binary
resources ([Chrome: cache models](https://developer.chrome.com/docs/ai/cache-models)),
which is what the store uses.

## Releasing data

A release that changes any public file is a **data release**: only the
machine with the build can produce it. The steps, from a worktree
at the commit being released:

1. Fetch the live manifest:
   `curl -o live-manifest.json https://<origin>/assets/packs/manifest.json`.
2. Build against it:
   `SRO_ASSET_PACK_BASELINE=live-manifest.json pnpm assets build`.
3. Run `pnpm assets ledger`. It must report no unclaimed asset and no
   missing owner; the packager refuses otherwise. If the build summary says
   it archived files, check they are leftovers (see the audit section).
4. Package: `node apps/client-next/tools/beta/build.mjs` (from
   `apps/client-next`). It writes
   `temp/artifacts/beta/<stamp>/package/` and verifies every pack and
   member against the manifest.
5. Stage and approve: the operator's release tooling (not part of this
   repository) reads the live release, uploads only the content the live
   site lacks (keyed by sha256), and approves the candidate.

Bumping `ASSET_SCHEMA` (`scripts/build/assetSchema.mjs`) makes old clients
refuse the new data; ship the rebuilt data and the matching client
together.

## After you pull

- Builder code changed: run `pnpm assets build`. The fingerprint notices
  changed pipeline code and rebuilds; with no change it prints "up to date"
  in seconds.
- A family or publisher changed: the same `pnpm assets build` reruns it.
- A new `ASSET_SCHEMA`: run `pnpm assets build full`.
- Then run `pnpm assets ledger`. The full build has already archived what
  no current builder produces; files it still lists mean the build did not
  complete, so run `pnpm assets build full`.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "SRO resources up to date" but you expected a rebuild | Only pipeline code, inputs and outputs are fingerprinted. Set `SRO_FORCE_RESOURCE_BUILD=1`. |
| `Asset absent from published manifest` in the client | The file was never packed: run the family or publisher that owns it (`pnpm task list --kind assets`). |
| `Pack header disagrees with manifest` | A pack was rewritten outside the pack owner. Rebuild with `pnpm assets build`. |
| An upload far larger than the change | The build was not planned against the live manifest (step 2 above), or a builder rewrote many files with new bytes. Compare the per-group totals of the two manifests before staging. |
| The build fails with "a fresh clone would not have them" | A manifest names files no current step wrote. Route that builder's write through `shared/publicWrite.mjs`, or claim the output its skip path keeps. |
| A live folder was archived | Its builder writes or skips without claiming and nothing names the files. Fix the builder as above and restore the files from `<build state>/cache/generated-artifacts-archive/<day>/unclaimed-public-asset/`. |
| The packager says "files the current pipeline did not produce" | Run `pnpm assets build full`, then `pnpm assets ledger`. |
| Another build "holds the generated-assets lock" | `pnpm assets lock` shows the holder. Builds refuse rather than corrupt the shared tree. |
