# Asset pipeline

Turns a Silkroad Online v1.150 client — its PK2 archives read in place —
into the data the browser client and server load. Nothing it produces is committed.

## Inputs and outputs

Inputs, in the game root (`SRO_GAME_ROOT`, else the folder containing the
checkout): `SRO_Client.exe` and the `.pk2` archives, which the build reads
in place; nothing is extracted. `extracted/` in the game root holds only
overlay content layered over the archives: the stage 1 import, content
imports, the variant's own files and `Music_mp3`.
`pnpm assets prepare` (`scripts/core/prepare_client_music.py`) produces
only `extracted/Music_mp3`, converting the ASCII-named `Music.pk2` tracks with `ffmpeg -codec:a libmp3lame -q:a 0`.
The CP949-named tracks are referenced only by the legacy `resinfo` sound table
the port does not read. `pnpm assets doctor` checks every input and tool; the
builds refuse to start while an input is missing
(`scripts/build/shared/clientInputs.mjs`). Python 3.12 with
`scripts/config/requirements-build.txt` is used for reading the archives (pycryptodome decodes their directories), image and font conversion.

Lens mip resources are generated automatically before image conversion, and
by standalone world builds before copying sky assets. This uses Windows'
built-in 32-bit PowerShell/.NET and the 32-bit `d3dx9_39.dll` from
[Microsoft's DirectX End-User Runtime](https://www.microsoft.com/en-us/download/details.aspx?id=35).
No C++ compiler or DirectX SDK is needed. The fixed runtime and process bitness
preserve the existing compressed mip bytes. Missing-runtime errors include the
installation link. Outputs are rebuilt from the game tree's `Map/sun/lens1..8.ddj`
and published as `Map_extracted/sun/lens<n>.texture`.

Character base materials, environment reflections and equipment glows share
`scripts/build/shared/nativeCharacterTextures.mjs`. Before model publication,
the full build generates complete native mip resources using that same D3DX
loader. The source DDS blocks are copied verbatim; only missing mip levels come
from D3DX. Each cached resource is bound to both its source bytes and generator
code and checked against every authored level before use.

The published data is at asset schema **7**; `scripts/build/assetSchema.mjs`
holds the number and what each version changed.

Since asset schema 3, the character model container can embed
`application/x-sro-texture` images. These carry BC1 (DXT1), BC2 (DXT3) or BC3 (DXT5)
mips. Uncompressed images, premultiplied DXT2 lightmaps and non-power-of-two
building images embedded in a model stay PNG. Images published as their own
files are `.texture` containers since schema 6, except the ones the build draws
itself. The worker transfers native
mip buffers once; the renderer keeps them for device restoration. A GPU without
BC support receives temporary RGBA uploads from the shared block decoder.
Terrain DDS fallback uses that decoder too.

For a standalone character publisher after changing retail texture inputs,
first run `pnpm task assets:step -- buildNativeCharacterTextures`. Both this
prerequisite and the full build acquire the generated-asset lock. The cache
lives in the build's `.state/cache/native-character-textures/` (or
`SRO_SHARED_CACHE_ROOT/native-character`). A missing or
mismatched entry fails publication rather than silently switching formats.
A client older than schema 5 cannot read these effects (since #3951 each EasyFX effect program and each BMS
mesh it draws is its own file under `/assets/effects/programs/` and `/assets/effects/meshes/`,
named by `apps/client-next/src/engine/foundation/assets/effect-programs.ts`; the single
`effects/programs.json` is gone); ship rebuilt data and the matching client together as a data
release.

| Output | Contents |
| --- | --- |
| `.generated/client-public/assets/` | Published browser assets, served at `/assets/...` |
| `.generated/client-public/assets/packs/` | `manifest.json` plus content-addressed `<group>-NNN-<hash>.bin` packs |
| `.generated/intermediate/` | Outdoor region records and encoded block textures, reused by later builds |
| `apps/server/.generated/game-data/1.150/server/` and sibling `server.srogz` | Verified server projection and its lossless archive, inside the Go module |

## Commands

| Command | Use |
| --- | --- |
| `pnpm assets prepare` | Convert the client's music into `extracted/Music_mp3`; reruns repair |
| `pnpm assets doctor` | Read-only report of every input and tool, with the fix for each problem |
| `pnpm assets build full` | Full build: every outdoor region, then the browser projection and every focused family (about 6 minutes on 16 cores; `SRO_BUILD_JOBS` sets the parallelism) |
| `pnpm assets build` | The browser projection, reusing the outdoor world of the last full build |
| `pnpm assets publish <family>` | Rerun one publishing family (skill UI data, dungeon worlds, flares, ...) into an existing tree; the build already runs them all |
| `pnpm task build server-game-data` | Server game-data projection and `server.srogz` |
| `pnpm assets build world-outdoor -- --region=0x6a48 --force --jobs=1` | Rebuild one outdoor region |
| `pnpm assets refresh <family>` | Re-publish one family into an existing tree (`pnpm task list --kind assets` lists them) |
| `pnpm assets refresh delivery` | Regenerate the web manifest and stale precompressed sidecars |
| `pnpm task assets:refresh:files -- <paths>` | Repack only the named published files (a rebaked `assets/data/teleportData.json`, a re-converted image) into the groups that hold them: seconds, where `repack` takes minutes. It packs, never produces: run the file's builder first (`pnpm task assets:step -- <step>`). A JSON resolves to its packed `.json.gz` twin, derived again from the JSON. Write paths without the leading slash under Git Bash |
| `pnpm task assets:step -- <step> [--skip-textures]` | Run one producer of the full build by its `RESOURCE_BUILD_STEPS` name (`buildSkillDataAsset`, `buildNpcVatAssets`, ...) under the generated-asset lock; a step that takes another step's output is refused. It publishes loose files: repack them with `assets:refresh:files` |
| `pnpm assets repack` | Rebuild every pack from the published loose tree |
| `pnpm assets gc` | Report asset-pack outputs the published index no longer uses; `-- --apply` soft-archives them to the build state's `generated-artifacts-archive` (publishers also do this after every index publish) |
| `pnpm assets check integrity` | Verify pack manifests and artifacts |
| `pnpm assets check served` | Measure the download as served (every pack) against 80% of the original PK2s |
| `pnpm assets ledger` | Read-only: packed assets no build owner claims (the publication ledger); exits 1 unless empty |
| `pnpm assets lock` | Show which process holds the generated-asset lock |

Every publisher and focused family is a row of
`scripts/build/families/looseFamilies.mjs`, and `assets build` runs them all.
Client source changes never need an asset build. Builds take the lock
exclusively while checks hold it as concurrent readers
(`scripts/lib/rebuildLock.mjs`), so concurrent builds refuse rather than corrupt
output.

Focused families are rows of `scripts/build/families/looseFamilies.mjs`, run
by `scripts/build/assetCommands.mjs family <family>`. Every build process records
the public files it produced in the publication ledger, and the full build
reports packed files no current builder produced. Sizes, the delivery path
in the browser, the ledger and data releases are described in
[ASSET_DELIVERY.md](ASSET_DELIVERY.md).

## Build switches

`scripts/core/build_env.py` resolves every `SRO_*` name the build reads, and
there are two answers to know about:

- An importer that stages content (`scripts/content/`) takes the environment
  variable, else its default: `shardsettings.go` for a shard row,
  `scripts/data/build-settings.json` for a build-only row. It never reads the
  profile, so an `on` in `apps/server/config/shard-settings.json` does not put
  that content in the tree; `SRO_CAP110_ITEMS` reads `off` in an import while
  the profile says `on`.
- The asset build publishes what the shard admits: the variable, else the
  profile's word, else the default (`scripts/build/shared/shardSwitch.mjs`,
  `scripts/build/shared/levelCap.mjs`: the level cap, the `SRO_CAP110_ITEMS`
  and `SRO_CAP110_QUESTS` visuals, Muhan, the Sky Temple, the Qin-Shi tomb,
  the survival arena and the cross-city teleports).

So a variant build names its switches in both steps: the variant builder that
stages the content (the [Alexandria](#alexandria-port-only-not-native) steps
below) and the asset build that publishes what the shard admits:

```
SRO_ALEXANDRIA=1 SRO_CAP110_ITEMS=on SRO_CAP110_MONSTERS=on SRO_LEVEL_CAP=100 \
  py -3 scripts/variant/build_alexandria_variant.py --variant-root <folder>
SRO_GAME_ROOT=<folder> SRO_GENERATED_ROOT=<folder>/.generated \
  SRO_ALEXANDRIA=1 SRO_CAP110_ITEMS=on SRO_CAP110_MONSTERS=on SRO_LEVEL_CAP=100 \
  pnpm assets build full
```

The importers that must agree with the shard rather than with their own
variable ask `build_env.deployed_switch`: the Qin-Shi tomb overlay rows an
import must not stage twice (`scripts/core/shard_switch.py`) and the later
mall goods (`scripts/content/later_mall_goods.py`).

`pnpm task check:build-settings` holds the one-reader rule: no module outside
`build_env.py` reads a setting's variable.

## Alexandria (port-only, not native)

v1.150 has no Alexandria. `SRO_ALEXANDRIA=1 py -3 scripts/vsro/import_vsro_alexandria.py --vsro-root <VSRO client>`
(or `SRO_VSRO_ROOT`) copies the city's 36 regions (map files, navmesh, the
ground tiles they paint), the VSRO tile and object catalogs and the city's
table rows into `extracted/Alexandria_extracted/`, with a manifest that
reports where the VSRO catalogs conflict with the native ones. It never
touches the v1.150 game root.

`SRO_ALEXANDRIA=1 py -3 scripts/variant/build_alexandria_variant.py --variant-root <folder>`
then makes a second game root: the native files hard-linked, plus the city's
regions (6 conflicting tile ids remapped), merged tile and object catalogs, the
VSRO building and effect files the native tree lacks and the city's navmesh.
Build it with `SRO_GAME_ROOT=<folder> SRO_GENERATED_ROOT=<folder>/.generated
pnpm assets build full`. It also adds the gates, region names, music, the
map (a local page for the city, the world overview widened to the VSRO box,
minimap tiles) and the 110 regions of the city and the Delta field. The M
window reads its pages and the overview box from the published
`worldmap-mapinfo.json`, so a build that ships them shows them and a plain
v1.150 build is unchanged. On the server, `SRO_ALEXANDRIA` opens the city with
its gates and NPCs, and `SRO_CAP110_MONSTERS` adds the field monsters; both are
off by default. After the region set changes, rebuild the outdoor world with
`pnpm assets build world-outdoor -- --force`: the shared object index is kept
when it exists.

The later worlds the shard settings switch on (Arabia, God, Jupiter, Muhan,
the Pharaoh Temple) also read a population export: the maintainers' extraction
from an ISRO-R shard backup, named by `SRO_ARABIA_NESTS` or `SRO_<WORLD>_DATABASE`.
The exports are not in the repository or a public clone, and none has a default.
With a switch on and its variable unset the variant build stops at once and names
both; unset the switch in the build's environment to build without that world.

## Packs

The owner's newer Survival Colosseum can also be staged into a separate
native-based root without editing PK2s. See
[Survival Arena map import](../features/SURVIVAL-ARENA-MAP.md) for the pinned
importer, shared texture/lighting publication and matched server projection.

Small assets are delivered in binary packs (about 50 MiB each; 8 MiB for the
outdoor world and the crowd animations) instead of thousands of loose files. `packs/manifest.json` maps every logical `/assets/...`
path to a pack, byte offset, length, MIME type and SHA-256. The build refuses to
write a manifest whose counts, sizes or ranges disagree, and the client verifies
each pack's length and hash before exposing any slice. Code keeps using the
logical `/assets/...` paths; only the loaders know about packs.

Tests that read published assets go through `scripts/lib/publishedAsset.mjs`,
which resolves a path through the installed packs and verifies it, so tests
read what the product reads.

## Layout

| Folder | Contents |
| --- | --- |
| `scripts/build/char/` | Characters, NPCs, items, skill effects, animation (`native/` holds v1.150 data-format tables) |
| `scripts/build/world/` | Terrain, regions, objects, navmesh, environment |
| `scripts/build/effects/`, `data/`, `server/` | Effect programs, gameplay data tables, server projection |
| `scripts/build/shared/` | Cross-domain I/O, hashing, atomic publication, compression |
| `scripts/build/reference/` | Native reference data the builders consume |
| `scripts/checks/` | Delivery, integrity, served-size and precompressed-sidecar checks; the observed download before login |
