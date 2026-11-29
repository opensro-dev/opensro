# Optional Forgotten World (GOD temple worlds): Togui Village, Flame Mountain, Shipwreck

Port-only, not native. The default stays v1.150, and the switch below is off by default. The three worlds are
Forgotten World, called the port's temple bands in code (the 22 instanced worlds 63-84, `INS_GOD_*`, #1800 step 3): this import builds their kinds, nests
and regions from the two later sources the #3271 inventory names - the ISRO-R retail shard backup's authored
nests and the v1.696 client's character rows and map archives. Native rows, IDs and names never change.

## Switches

The worlds ride `SRO_CAP110_TEMPLE`. Their separate entry loop is built behind
`SRO_FORGOTTEN_WORLD_ENTRY`, off by default and requiring the temple switch. The importer and server loader
refuse `SRO_CAP110_TEMPLE` without `SRO_CAP110_MONSTERS`.

| Switch | Where | Effect |
| --- | --- | --- |
| `SRO_CAP110_TEMPLE` | Build and server | Forgotten World's worlds (the GOD temple worlds): their kinds, `cap110-temple.txt`, and their regions' terrain. No entrance on its own. Needs `SRO_CAP110_MONSTERS` |
| `SRO_CAP110_MONSTERS` | Build and server | The cap-110 monster template the temple kinds join |
| `SRO_FORGOTTEN_WORLD_ENTRY` | Build and server | The v1.188 way into Forgotten World; off by default, requires `SRO_CAP110_TEMPLE` |

The build reads the later client from `SRO_V1696_ROOT` (checked against `scripts/v1696_archive_pins.json`) and
the population from the export folder `SRO_GOD_DATABASE` names. The export
(`research/investigations/later-sources-3247`, `extract_god_population.py`) records the shard backup it was
extracted from; an export made from another backup is refused before anything is staged.

## What is imported

`scripts/build_alexandria_variant.py` runs `scripts/god_import.py` after the Jupiter merge. Behind the temple
switch: the kinds the population names converted into `characterdata_190000.txt` / `skilldata_190000.txt`, the
population written as `cap110-temple.txt` (the file the server's temple loader already reads), and the worlds'
regions merged from the same client - terrain remapped onto the merged tile catalog, navmesh and availability
bits, minimap tiles, and every Data file the native tree lacks.

| Part | Result (real inputs) |
| --- | --- |
| Regions | 497 distinct region ids across the 22 worlds (the tier copies share geography): Togui's 48 sectors, the Shipwreck's 448, Flame Mountain's single region |
| Interiors | 1 dungeon region (bit 15 set, Flame Mountain): its `ainavdata` rides the Data pass |
| Monsters | 272 kinds: 72 `MOB_GOD_TOGUI_` (levels 36-68), 104 `MOB_GOD_FLAME_` (71-89), 96 `MOB_GOD_GHOST_` (91-109) |
| Placements | 1,616 nests: 696 Togui, 552 Flame Mountain, 368 Shipwreck; 512 carry the database's second spawn kind |
| Worlds | The 22 `INS_GOD_*` bands as already registered (instanced, 50 layers, 4 or 8 residents a layer); this import changes no registration |

## Decisions recorded

These are inferences and port choices, not native evidence:

- **Provenance.** `cap110-temple.txt` was projected from the VSRO test-shard export inside `cap110_monsters.py`
  (its temple family, now retired). `god_import.py` writes the same file from the pinned retail export and the
  v1.696 kinds instead. The two sources agree on the population's shape - 1,616 nests, 512 of the second spawn
  kind - so the swap changes where the data comes from, not what spawns.
- **Admission windows.** Each world admits its own family at its authored band (Togui 36-68, Flame Mountain
  71-89, Shipwreck 91-109) and grades 0, 1, 3, 6, 8, inside the temple loader's wider 35-109 window
  (`monster/temple.go`). Nothing raises the player level cap.
- **NPC rows stay out.** The export also places the worlds' 132 NPC attendants (instance and field NPCs, all
  level 0). They are roster content for the NPC slice (#4891), not monsters, and never reach the population
  or the shard.
- **No authored loot.** The import writes no reward table; the kinds drop on the native posture. v1.188's
  region drops are #4892.
- **Identity band.** The import's character and skill shards own the 190000 band (120000 is the cap-110
  family's, 130000-150000 the pet import's, 160000 the Sky Temple's, 170000 Jupiter's, 180000 the second
  hunting grounds'). Identities are marker-persistent across rebuilds.
- **Region names.** The later client codes all 497 regions `xxx` and its zone-name table carries no rows for
  them; the only authored names are the Korean regioncode names. The merge adds no code or zone rows rather
  than inventing any. v1.188's `_RefRegion` names the four areas (#4893).
- **Entry and driving rules are the admission slice's** (#1800 step 3 slice 4: entry, the per-band level
  refusal, party layering, and what the second spawn kind does at spawn time - until then it rides the row as
  a preserved fact, as `monster/temple.go` records). Flame Mountain's interior geometry is the later client's
  DOF tree, published into the client's dungeon catalogue by its own slice (#4890, the Jupiter interiors'
  #3295 posture). Until those land, the bands stand registered with their populations and terrain, and no way in.

The server side is unchanged by this import: `monster.AppendTemple` reads `cap110-temple.txt` behind the same
switch, `world/temple` owns the band identity table, and `instance.TempleDefinitions` registers the worlds.


## Forgotten World entry: Phase 1

The entry chain is a qualifying open-world normal-monster kill → Dimension Pillar → its death summon
skill's ENVY_DROP monsters → Dimension Hole → Gap of Dimensions → the allocated world's start position.
The new importer stages the v1.188 pillars and Holes separately from the later temple populations, with
no pillar nests. The Hole's item cooldown (`0x71`, five hours) is independent of the character's
`GROUP_INS_GOD` entry cooldown (300 minutes). Flame Holes refuse with `0x183e` until the interior ships.
Later slices: the in-world trigger engine and BIG_GATE structures (#4889), the Flame Mountain interior
(#4890), the attendants (#4891), region drops (#4892) and region names (#4893). Party recall, quests and
elite damage are #4490's (U9-04, U17-03, U3-10).

The item clock starts when a Hole successfully opens its layer and gate. The ordinary item-use answer
starts the gray clock on every Hole in the bag and quickslots; login replays remaining group `0x71` time. Each character starts its own
entry keeper only when it enters. Same-allocation re-entry keeps the keeper's original expiry; another
allocation refuses with `0x1C32`, including after logout and restart. The native server records a layer;
the port adds a random 64-bit allocation nonce because packed layer IDs are reused (port choice, finding
claim 6). The layer owner holds that nonce, and the character persists `{layer, allocation, expiry}` at
the top level of schema 62 so a prior binary preserves it on a rewrite. No client notice packet is added.

A layer's absolute deadline closes it after two hours. An empty layer remains available for ten minutes
from allocation or the last resident's departure; entry resets that empty clock. Closure removes the gate
and returns residents to their InstanceReturn anchor. Login into a closed allocation restores the anchor
or the appointed rebirth point, without allocating a world from a saved packed ID. Gate access is checked
in one function. Owner decision (port choice): only the Hole user sees and can select or enter the gate;
no party is needed. Hole use requires town via the same live-position `_RefRegion.IsBattleField` predicate
as party summon/stalls. A Hole used outside town answers the native item-use refusal `0x3E` ("cannot be used"). The later client's own
text for it, `UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN`, is result word `0x1C37` on its instance-world replies
(v1.696 client router at `0xbe95cd`), which arrive with the party recall slice.

The retail backup's 22 Hole drop rows preserve their authored 0..1 tries and ratios 0.3/0.2/0.2/0.1 by
grade, so the effective per-kill rate includes the zero-try outcome. `import_temple_entry_evidence.py`
reads only this hash-pinned retail backup; the older loot evidence generator remains unchanged.

The Nomad job variable is outside the worktree in the private ops tree and has not been applied here.
The entry flag remains off by default, and `config/shard-settings.json` is unchanged.

The plan's port choices are:

| Point left open by the finding | Port choice |
| --- | --- |
| Pillar lifetime and caps | No cap; ordinary spawned monster until killed or its area unloads |
| Pillar summon timing | Owner decision (port choice): passive while alive; default ssou tuples once on death, at its position |
| Hole town or party requirement | Owner decision (port choice): town only; no party |
| Gate access | Owner decision (port choice): owner-only publication, selection and entry; native entry checks still apply |
| Gate lifetime | Until its destination layer closes |
| Layer lifetime | Authored two-hour deadline and ten-minute empty-remain interval |
| Death, return and close | Existing instance behavior and InstanceReturn evacuation |
| Cooldown client notice | Refusal `0x1C32` only; no invented notification packet |

Native provenance: `forgotten-world-entry-v1188.md`, claims 1-7, server SHA-256
`bec2375e2c4c1073e3bf7761571470c430de251de74b452dbb86537348ef5290`.
The Hole checks (`0x4a08e0`), world checks (`0x609c30`), code mapping (`0x5f9950`),
entry keeper (`0x60a070`) and summon count (`0x597060`) were read from that executable.
