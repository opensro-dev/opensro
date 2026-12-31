# Optional Forgotten World (GOD temple worlds): Togui Village, Flame Mountain, Shipwreck

Port-only, not native. The default stays v1.150, and the switch below is off by default. The three worlds are
Forgotten World, called the port's temple bands in code (the 22 instanced worlds 63-84, `INS_GOD_*`, #1800 step 3): this import builds their kinds, nests
and regions from the two later sources the #3271 inventory names - the ISRO-R retail shard backup's authored
nests and the v1.696 client's character rows and map archives. Native rows, IDs and names never change.

## Switches

The worlds ride `SRO_CAP110_TEMPLE`. Their separate entry loop is built behind
`SRO_FORGOTTEN_WORLD_ENTRY`, which requires the temple switch. Both are off in the server's defaults (native
v1.150) and on in the shipped shard profile, `apps/server/config/shard-settings.json`. The importer and server loader
refuse `SRO_CAP110_TEMPLE` without `SRO_CAP110_MONSTERS`.

| Switch | Where | Effect |
| --- | --- | --- |
| `SRO_CAP110_TEMPLE` | Build and server | Forgotten World's worlds (the GOD temple worlds): their kinds, `cap110-temple.txt`, their regions' terrain, the talismans' Collection Book and its four theme-reward quests. No entrance on its own. Needs `SRO_CAP110_MONSTERS` |
| `SRO_CAP110_MONSTERS` | Build and server | The cap-110 monster template the temple kinds join |
| `SRO_FORGOTTEN_WORLD_ENTRY` | Build and server | The v1.188 way into Forgotten World, its in-world triggers, gates, notices and attendant NPCs, and its quests' 47 items; off by default, on in the shipped shard profile; requires `SRO_CAP110_TEMPLE` |

The build reads the later client from `SRO_V1696_ROOT` (checked against `scripts/data/v1696_archive_pins.json`) and
the population from the export folder `SRO_GOD_DATABASE` names. The export
(`research/investigations/later-sources-3247`, `extract_god_population.py`) records the shard backup it was
extracted from; an export made from another backup is refused before anything is staged.

## What is imported

`scripts/variant/build_alexandria_variant.py` runs `scripts/content/god_import.py` after the Jupiter merge. Behind the temple
switch: the kinds the population names converted into `characterdata_190000.txt` / `skilldata_190000.txt`, the
population written as `cap110-temple.txt` (the file the server's temple loader already reads), and the worlds'
regions merged from the same client - terrain remapped onto the merged tile catalog, navmesh and availability
bits, minimap tiles, and every Data file the native tree lacks.

| Part | Result (real inputs) |
| --- | --- |
| Regions | 497 distinct region ids across the 22 worlds (the tier copies share geography): Togui's 48 sectors, the Shipwreck's 448, Flame Mountain's single region |
| Interiors | 1 dungeon region (bit 15 set, Flame Mountain): its `ainavdata` and its `flame.dof` tree ride the Data pass, and the dungeon catalogue publishes the region from them |
| Monsters | 272 kinds: 72 `MOB_GOD_TOGUI_` (levels 36-68), 104 `MOB_GOD_FLAME_` (71-89), 96 `MOB_GOD_GHOST_` (91-109) |
| Placements | 1,616 nests: 696 Togui, 552 Flame Mountain, 368 Shipwreck; 512 carry the database's second spawn kind |
| Worlds | The 22 `INS_GOD_*` bands as already registered (instanced, 50 layers, 4 or 8 residents a layer); this import changes no registration |

## Maps (minimap and M window)

The worlds' field minimap (Togui's and the Shipwreck's sector tiles) was already merged by the GOD import's
minimap pass; only the radar's dungeon floor and the M window's regional pages come from the later client's
own tables.

| World | Minimap | M window |
| --- | --- | --- |
| Flame Mountain (region `0x8012`) | 210 tiles, `minimap_d/flame_dungeon/flame_dungeon01_{x}x{y}.ddj`; `import_vsro_tomb_minimap.py` publishes them into `later-dungeon-minimap.json` | `worldmap_mapinfo.txt` Dungeonmap row 2019 (14 x 16 tiles, `interface\worldmap\dungeon\map_world_mountain_`), with 4 labels and 2 signs from `worldmap_localinfo.txt`; `import_vsro_dungeon_maps.py` publishes `later-dungeon-map.json` |
| Togui Village, the Shipwreck ("Green Sea") | already merged field tiles, nothing imported | `worldmap_mapinfo.txt` WLocalmap rows 13-15 (kind 1, `map_ship_in`, `map_ship_out`, `map_togui`), captioned `UIIT_STT_GOD_WRECK`/`UIIT_STT_GOD_TOGUI`, with 8 labels and 5 signs from `worldmap_localinfo.txt`; `import_vsro_arena_maps.py` publishes `later-forgotten-world-map.json` |

The three importers run only when the asset build has the pinned later client (`SRO_VSRO_ROOT`); no retail art
or table is committed. The M window adds the Forgotten World's pages by the player's position, and the Battle
Arena's (port-only, #3910) only while the shard runs it.

## Decisions recorded

These are inferences and port choices, not native evidence:

- **Provenance.** `cap110-temple.txt` was projected from the VSRO test-shard export inside `cap110_monsters.py`
  (its temple family, now retired). `god_import.py` writes the same file from the pinned retail export and the
  v1.696 kinds instead. The two sources agree on the population's shape - 1,616 nests, 512 of the second spawn
  kind - so the swap changes where the data comes from, not what spawns.
- **Admission windows.** Each world admits its own family at its authored band (Togui 36-68, Flame Mountain
  71-89, Shipwreck 91-109) and grades 0, 1, 3, 6, 8, inside the temple loader's wider 35-109 window
  (`monster/temple.go`). Nothing raises the player level cap.
- **NPC rows are the attendants (#4891).** The export also places the worlds' 132 NPC attendants (instance and
  field NPCs, all level 0). They are the two attendant kinds of "Attendants (#4891)", staged by the trigger
  import while the entry switch is on; they never reach the population or the monster shard. Their services
  are #4896.
- **Drops are per monster (#4892).** The import now joins the bosses' and treasure boxes' authored
  random groups to the items a variant installs; see "Drops (#4892)" below. No drop is keyed by
  region.
- **Identity band.** The import's character and skill shards own the 190000 band (120000 is the cap-110
  family's, 130000-150000 the pet import's, 160000 the Sky Temple's, 170000 Jupiter's, 180000 the second
  hunting grounds'). Identities are marker-persistent across rebuilds.
- **Region names (#4893).** The merge joins the later client's zone-name table by region id, and that table
  names all 497 regions: Togui Village, Flame Mountain, Inside of the Shipwreck and Outside of the
  Shipwreck (`forgotten-world-region-names.md` claim 3). The later client codes every one `xxx`, so the
  regioncode merge adds no code - and the port needs none: the client resolves a region's name by its id
  (`map-tools.ts`, `regionName`).
- **Entry and driving rules are the admission slice's** (#1800 step 3 slice 4: entry, the per-band level
  refusal, party layering, and what the second spawn kind does at spawn time - until then it rides the row as
  a preserved fact, as `monster/temple.go` records). Flame Mountain's interior is published as its own note
  below.

The server side is unchanged by this import: `monster.AppendTemple` reads `cap110-temple.txt` behind the same
switch, `world/temple` owns the band identity table, and `instance.TempleDefinitions` registers the worlds.


## Forgotten World entry: Phase 1

The entry chain is a qualifying open-world normal-monster kill → Dimension Pillar → its death summon
skill's ENVY_DROP monsters → Dimension Hole → Gap of Dimensions → the allocated world's start position.
The new importer stages the v1.188 pillars and Holes separately from the later temple populations, with
no pillar nests. The Hole's item cooldown (`0x71`, five hours) is independent of the character's
`GROUP_INS_GOD` entry cooldown (300 minutes). The attendants are below (#4891), and their talk
options, party recall included, are #4896; the bosses' drops are "Drops (#4892)" below. The in-world
triggers and BIG_GATE structures are Phase 2 below (#4889).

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
in one function.

Two rules the first entry build had as port choices are native:

- **A Hole works anywhere outside an instance world.** Neither the server nor either client tests a town,
  a safe zone, a region type or a region flag; `0x184b` is the only location refusal, and it is a Type-1
  (instance) world. The clients' town wording is the message for that refusal.
- **The Hole's gate is owner-only.** It admits only the character who used the Hole, never a party member,
  and another player's client never shows it. A use by anyone else answers the access rule's refusal
  `0x1C2F`. The port realises "not shown" by sending the gate to its owner alone, where v1.188 broadcasts
  it into the layer and the client skips it: the same result for every player.

A pillar that a qualifying kill spawns lands on the native 300-unit banded ring around the killer: 70 of
101 rolls land in 200..300 units, 20 in 100..200 and 11 in 0..100, with a uniform angle and a facing
drawn apart (the trigger action's LOAD_MONSTER placement). The spawn resolves both the killer's point and
the landing point, then line-checks the walk between them: a blocked walk leaves the rarity-0 pillar
unspawned instead of moving it onto the killer, where a monster of another rarity lands there. The pillar
summons its authored `ENVY_DROP` monsters only when it dies: its one skill is a death skill cast once in
the dead state, its tactics carry no aggression, and nothing fires while it lives. Each `ENVY_DROP` lands
on its own point of the ordinary skill-summon ring around the pillar, independent of the corpse.

The retail backup's 22 Hole drop rows preserve their authored 0..1 tries and ratios 0.3/0.2/0.2/0.1 by
grade, so the effective per-kill rate includes the zero-try outcome. `import_temple_entry_evidence.py`
reads only this hash-pinned retail backup; the older loot evidence generator remains unchanged.

The Nomad job variable is outside the worktree in the private ops tree and has not been applied here.
The entry flag remains off by default, and `config/shard-settings.json` is unchanged.

The entry slice's rules are:

| Point | Rule |
| --- | --- |
| Pillar lifetime and caps | Port choice: no cap; ordinary spawned monster until killed or its area unloads |
| Pillar landing | Native: the 300-unit banded ring around the killer; a blocked walk drops the rarity-0 pillar |
| Pillar summon timing | Native: the only skill is a death skill, cast once in the dead state; nothing while alive |
| Hole location rule | Native: anywhere in the normal world outside an instance world; no party check on use |
| Gate place | Port choice: 20 to 100 from the user on each axis, where a straight walk arrives; the user's own spot when eight tries find none |
| Gate access | Native: only the character who used the Hole, no party; other clients never show it |
| Gate lifetime | Until its destination layer closes |
| Layer lifetime | Authored two-hour deadline and ten-minute empty-remain interval |
| Death, return and close | Existing instance behavior and InstanceReturn evacuation |
| Cooldown client notice | Refusal `0x1C32` only; no invented notification packet |

Native provenance: the research findings `forgotten-world-entry-v1188` (claims 1-7),
`forgotten-world-hole-location-v1188` (a Hole works anywhere outside an instance world),
`forgotten-world-gate-access-v1188` (the gate is owner-only and other clients hide it),
`forgotten-world-pillar-death-summon-v1188` (the pillar summons only on death) and
`trigger-load-monster-v1188` (the trigger action's landing ring, rarity and parameters), each
verified against the v1.188 server and clients. The findings cite the disassembly and the shard rows;
this doc keeps their behaviour, wire words and counts rather than addresses.

## Phase 2: in-world triggers (#4889)

The v1.188 shard binds 350 triggers to worlds 63-84. Each has one event (`MONSTER_KILL` or
`WORLD_ENTRANCE`), at most one condition (a hive's kill total or one monster codename) and an ordered
action list: activate dormant nests, open or close a gate event zone, post a notice in the notify or
system window, or spawn a monster beside a player. This phase ports that engine, the dormant nests and
the gates; the evidence is `forgotten-world-triggers-v1188.md`, claims 1-6 and its inference list.

| Part | Result |
| --- | --- |
| Data | `scripts/build/import_temple_trigger_evidence.py` writes the committed `scripts/data/temple-trigger-source.json`: the 350 triggers, 320 hive totals, 52 active `POS_STRUCTURE_GOD_*` zones and the 18 notice keys their actions name |
| Dormant nests | A temple `SpawnType` 1 nest starts disabled; `ACTION_MONSTER_ACTIVE_NEST` enables it in that layer, and it then hatches on its own timer up to its authored count |
| Kills | Each kill of a hive's monster adds one to that layer's counter; the trigger fires when the counter reaches the sum of the hive's nests' `dwMaxTotalCount` |
| Gates | The 52 zones stand closed in every new layer; `SWITCH_EVENTZONE` changes the gate's state word and sends `0x351E {gid, 0x10, flag}` to the layer's players (flag 1 open, 0 closed) |
| Notices | `0x300C {u16 0x0C1C, u8 window, UIIT key}`: window 1 is the notify window, window 2 the system chat line |
| Entrance | Entering a layer fires its repeat entrance trigger: the system line at once, the notify copy after the authored 20 s delay |
| Curse ghosts | `ACTION_MONSTER_LOAD_MONSTER` spawns `NUM_INPUT_2` (clamped to 1..250) of its codename around each anchor player, at `NUM_INPUT_1`'s rarity, on the action's one `FLOAT_INPUT` roll |

The build stages the trigger file, the gate zones' `eventzonedata.txt` rows, the gate structure kinds and
the notice texts from the pinned VSRO client; the gates' placements come from the v1.696 client's
`objectstring.ifo` (the source the GOD region merge already reads). The switch off removes all of it.

Inferences and port choices (the finding marks them; each is recorded in code):

- **Fire once.** A non-repeat trigger fires at most once per layer; a repeat trigger every time. The 22
  repeat triggers are the entrance notices.
- **Delays.** A delayed action runs on the layer's tick. If the layer closed first, the action is dropped.
- **Targets.** `TARGET_PLAYER_ALL` is every resident, `EVENT_USER` the kill's killer or the entering
  character, `RANDOM` one random resident.
- **Gates.** A gate starts closed. The port opens and closes its state and sends `0x351E`; a shut gate now
  stops a mover at its doorway and an open one lets it through (`movement/event_zone_gate.go`,
  `action/gate_blocking.go`, #4894), as the fortress gates do. The Shipwreck gates' doorways are named in
  the room meshes (`..._r<yaw>`: the zone codename plus the gate's yaw) and now stop a mover while shut,
  whether or not the gate is in view. Flame Mountain's doorways are named the same way and sit in its
  dungeon; the dungeon walk asks the gate rule at each cell crossing (`movement/dungeon_walk.go`), so a
  shut big gate stops a mover there too. Only the three big gates have doorway cells in the shipped
  meshes; no cell carries a small gate's name, so the small gates do not block, natively either.
  The browser client hides an opened gate rather than inventing an open animation.
- **`LOAD_MONSTER`.** `NUM_INPUT_1` is the spawn rarity (the low nibble: 0 normal, 1 champion, 6 elite);
  every shipped row holds its named monster's own rarity. The rarity applies the native HP multiplier
  (x2 for 1, x4 for 6), picks the champion tactics list, and decides the blocked-point rule: a blocked
  landing keeps a nonzero-rarity monster on the player, while rarity 0 is not spawned. `FLOAT_INPUT` is
  one chance roll for the whole action run, before any target or spawn, stored as
  `trunc(value x 1,000,000)` capped at 1,000,000 and rolled in 1..1,000,000. `NUM_INPUT_2` is the count
  per anchor player, read back as a byte and clamped to 1..250; each monster lands on the 300-unit ring
  described above.
- **Structure kind.** The gate rows pack as OBJECT event zones rather than CICATStruct, so the port marks
  the staged `STRUCTURE_GOD_*` kinds as structures and gives them the structure create row.
## Flame Mountain interior (#4890)

Flame Mountain's nests stand in one interior, the later clients' dungeon 18: region `0x8012` (32786),
`Dungeon\Property\flame\flame.dof`. Both later clients' `dungeon/dungeoninfo.txt` bind index 18 to that file,
and the DOF's embedded general region id is `0x8012` (the port's `temple.FlameMountainRegion`); the v1.150
client's table has no row 18. The GOD import's Data pass already copies the DOF and every file it references -
the room BSRs under `res/dun/property/flame/`, their BMS meshes and materials, the
`prim/ani/dun/property/flame/` animations and the `prim/lightmap/dun/property/flame/` lightmaps - because the
native tree has none of them.

`dungeonInfo.mjs` publishes the region through the dungeon catalogue the way the Jupiter interiors do (#3295):
the row joins only when `flame.dof` sits beside `dungeoninfo.txt` in the variant build, and the dungeon builders
publish `0x8012`'s bundle from the DOF's blocks, resolving each block's BSR, its BMS and that mesh's material,
lightmap and animations from the same Data tree. A build without the temple switch has no such file and its
catalogue is byte-identical.

With the interior published, the entry chain no longer refuses Flame Mountain's Dimension Holes: a Hole that
opens world 69-76 raises its gate like Togui's and its user arrives at the Flame start position in `0x8012`
(`_RefInstance_World_Start_Pos`, entry finding claim 7.2).

## Timed boss attacks

The Flame Cow King's fire storm (`MSKILL_GOD_FLAME_COWKING_*_ATTACK04`) and the Togui Elder's
`ATTACK03` take a share of the target's maximum hit points on top of their damage. `Tab_RefAISkill` puts
both on a 60-second timer, and the reference server never draws such a skill in its weighted choice. The
server does the same for the bosses in the temple and for their copies in the Survival Arena
(`world/monster/ai_timed_skills.go`). Their summons and timed
self effects are #7006. The Togui Elder's `ATTACK05` has no row in the AI table:
it is drawn by weight like an attack (`action/monsterdummyattack.go`).

## Drops (#4892)

The Forgotten World's authored drops are per monster. There is no region-keyed drop table: the old
plan's "145 region drops" for `GOD_WRECK_OUT` do not exist in the shard, and `forgotten-world-drops-v1188.md`
claim 1 records the check. The pinned retail v1.188 shard assigns 52
`_RefMonster_AssignedItemRndDrop` rows, all enabled, over six `_RefDropItemGroup` groups to the
`MOB_GOD_*` bosses and treasure boxes (claim 2):

| Kinds | Rows | Group |
| --- | --- | --- |
| `MOB_GOD_TOGUI_TREASUREBOX_*`, `MOB_GOD_TOGUI_TOGUIELDER_*` | 12 | `ITEM_TALISMAN_TOGUI_DROPGROUP` (8) |
| `MOB_GOD_FLAME_TREASUREBOX_*`, `MOB_GOD_FLAME_COWKING_*` | 16 | `ITEM_TALISMAN_FLAME_DROPGROUP` (8) |
| `MOB_GOD_GHOST_TREASUREBOX_*` | 8 | the Shipwreck's two talisman groups (8 each) |
| `MOB_GOD_GHOST_UNDINE_*` | 16 | `WRECK_A`/`WRECK_B` talismans (8 each), `ITEM_SHIELD_11_SET_A_RARE_DROPGROUP` (2) and `ITEM_WEAPON_11_SET_B_RARE_DROPGROUP` (16) |

`scripts/build/import_god_rewards.py` reads that hash-pinned shard into
`scripts/data/god/rewards-source.json`, in the Roc's source format. `scripts/content/god_rewards.py` joins it
at build time to the items the variant installs and writes `god-rewards.txt`, which
`loot.InitGod` reads at startup behind `SRO_CAP110_TEMPLE` (the entry switch requires
`SRO_CAP110_MONSTERS`). A group keeps its installed members at the authored weights; a rule whose
group keeps none waits and is listed in the build summary, and with nothing kept no file is written.

The degree-11 members come from `SRO_CAP110_ITEMS`: the Shipwreck boss's four shield and four
weapon rules (8 of the 52) join wherever those 18 pieces are installed. The 32 `ITEM_TALISMAN_*`
members are TypeID 3/3/12/5, a kind v1.150 never had; `scripts/content/temple_talisman_import.py` stages them
while `SRO_CAP110_TEMPLE` is on ([Talismans](#talismans-4898)), so their four groups keep their
members: all 52 rules join where the degree-11 pieces are installed too, and the 44 talisman rules
join on their own otherwise. The 22 `ENVY_DROP` Hole fixed rows are the entry chain's (#4879) and are
not carried twice. The `MOB_GOD_*` kinds still roll the ordinary category passes like any monster;
the overlay adds only their authored assigned rules, so nothing doubles up.

The server rolls each assigned rule once per kill: one chance for the whole batch, so a level-4 box
drops four talismans at the rule's ratio or none. The beta drop rate's extra assigned rounds skip
talisman rules, because extra rounds would multiply the Collection Book's rate (port-only, not
native; `forgotten-world-talisman-drop-rate-v1188.md`, play test 2026-12-01). Instead, while the beta
drop rate is on, the kill's one talisman roll is three times as likely, capped at a sure drop
(`progression.BetaTalismanFactor`, port-only, not native, beta balance): a Shipwreck 91-100 box rolls
60% at one or two stars and always drops at three or four.

## Talismans (#4898)

The 32 raw talismans are native rows: four themed sets of eight (`TOGUI`, `FLAME`, `WRECK_A`,
`WRECK_B`), TypeID 3/3/12/5, stack 50, the shared icon `item\etc\talisman.ddj`, the drop model
`item\etc\drop_ch_eventbox.bsr`, and the one description `SN_ITEM_TALISMAN_TT_DESC` the original
writes for all of them. They are staged from the pinned v1.696 client, whose 32 rows are the VSRO
1.188 client's own apart from the numeric id and the Korean name cell; neither is read here.

`scripts/content/temple_talisman_import.py` runs as a later layer before `god` (`variant_later_layers.py`),
because the rewards join reads the installed items: with the talismans not yet in the tree their
four drop groups would keep no member and their 44 rules would wait. The layer rides
`SRO_CAP110_TEMPLE`, keeps the identities in `.opensro-temple-talismans.json` so a rebuild never
moves an item, and writes `itemdata_190005.txt`, the shard it owns alone. A switch off reaps exactly
what the marker records, including the book's data file, texts and art.

## Collection Book (#4898)

The Collection Book is the v1.188 book the talismans register into: four themes of eight
(`THEME_GOD_TOGUI_RED_BLOOD`, `THEME_GOD_FLAME_BURNING_ABYSS`, `THEME_GOD_WRECK_GREEN_DEEP_SEE`,
`THEME_GOD_WRECK_BLAME_SEE`), each complete at eight. The themes, the 32 slots and every name,
description and story string are the client's own `collectionbook_theme.txt`,
`collectionbook_item.txt` and `textdata_object.txt` rows; the evidence is
`research/findings/forgotten-world-collection-book-v1188.md`.

**Registering.** Using a talisman is an ordinary item use: the request names the bag slot and the
type word, and the server finds the theme and the slot from the item's codename - a client never
sends a theme or slot. The item is consumed one at a time; a codename the book does not name is
refused with error 2, and a talisman already registered is refused with error `0x1818` and kept.
There is no casting time and no removal, so a registration is permanent.

**Confirm, then register (port choice 2).** Using a talisman opens the client's confirmation box
("Do you want to register talisman into your collection?"). Yes sends the ordinary item use; a
success shows the record-finished message and `0x1818` shows the record-error message. The native
confirm text exists; the exact native client branch was not traced, so this ordering is the port's
choice.

**Storage (schema 63).** Each character carries a top-level `collectionBook` map of theme ID to a
slot bitmask (bit `slot-1`), persisted with the character record. Schema 63 is additive: an older
record has no book, and the offline upgrade rewrites no record. The book survives a relog.

**The snapshot frame (port choice 3).** The book is native to v1.188: it rides the player serialization
at login. The port's bootstrap is its own, so the shard sends the book as the port's own server-to-client
frame (wire `0x3FD4`) once at enter-world and again after every registration: a theme count, then each
non-empty theme's ID and mask, sorted by theme. It is sent only while the switch is on. No protocol
version moved for it: a client that predates the opcode drops the unknown frame, and no older behaviour
changes.

**The window.** The underbar system menu gains a "Collection book" entry with the book icon, shown
only on a shard running the book. The window lists the four themes, the selected theme's eight big
icons (a registered slot's big icon, an unregistered one on the archive's own "?" card), the theme
description and "n/8"; a registered slot opens its story page. The three window layouts and their
code-set art are imported from the pinned VSRO client by `scripts/vsro/import_vsro_res_layouts.py`;
`scripts/content/temple_talisman_import.py` publishes the book's own data file and the 32 big icons and
underbar icon from the pinned v1.696 client.

**The switch.** Everything - the rows, the texts, the captions, the icons, the catalogue, the item
family, the frame and the menu entry - rides `SRO_CAP110_TEMPLE` (port choice 5). Off is today's
game exactly: the talismans do not exist and nothing is admitted, sent or shown.

**Port choices.**

1. **Book only.** No reward quest inside the book's own slice; the predicates
   they read stand as Go functions in `internal/game/collectionbook`. The
   four theme-reward quests are "Collection Book quests (#4933)" below.
2. **Confirm, then register.** The confirmation box, then the ordinary item use (see above).
3. **State on the wire.** The book rides the port's own snapshot frame, sent at enter-world and
   after each registration, because the port's bootstrap is its own.
4. **Opening the window.** A system-menu entry with the book icon, only where the book is on.
5. **One switch.** `SRO_CAP110_TEMPLE` covers the whole feature.

Not in this PR: any removal of registrations. Registration has no casting
time natively: the v1.188 item-use packet handler calls the use inline and
registers immediately, and the collection cast gauge (`0x30DA`) is sent only
by the quest countdown command (#5285).

## Collection Book quests (#4933)

The v1.188 server's four theme-reward quests are a one-time quest each, given and taken back by one
town NPC: finish the NPC's Collection Book theme (all eight talismans registered) and pick one of
fourteen weapons of the theme's degree. They are Lua chunks in the v1.188 `Quest.sct`, never compiled
classes; the evidence is `research/findings/forgotten-world-collection-quests-v1188.md`.

| Quest | Giver = turn-in | Theme | Min level | Reward family |
| --- | --- | --- | --- | --- |
| `QNO_FW_RB1_001` | `NPC_KT_DESIGNER` | `THEME_GOD_TOGUI_RED_BLOOD` | 35 | `ITEM_<race>_<weapon>_08_C_RARE` |
| `QNO_FW_BA1_001` | `NPC_KT_MINISTER` | `THEME_GOD_FLAME_BURNING_ABYSS` | 71 | `..._09_C_RARE` |
| `QNO_FW_GS1_001` | `NPC_KT_GUILD` | `THEME_GOD_WRECK_GREEN_DEEP_SEE` | 91 | `..._10_B_RARE` |
| `QNO_FW_RS1_001` | `NPC_SD_M_AREA_SENMUTE` | `THEME_GOD_WRECK_BLAME_SEE` | 101 | `..._11_SET_A_RARE` |

**Offer.** Level ≥ the quest's minimum, with no upper bound, and no prerequisite quest, race, job,
gender or item. One completion only (`LuaSetAchievementLimit(1)`, no daily reset): a finished quest
is never offered again.

**Objective.** The v1.188 talisman mission (mission type 13): done when the theme's registered count
equals its `CompleteNum` (8). It is ticked by the registration, not at the NPC: every successful
talisman use runs the book's registration and then the quest lane's inventory updater in the same
item-use transaction, so the book bit, the spent talisman and the quest progress commit together, and
the eighth registration carries the quest's achieved-now line (`_07`). A theme finished before the
quest was accepted (or before a relog) stands complete as soon as the quest is taken or the entry
section is built. The turn-in consumes nothing: the talismans stay registered.

**Reward.** The choose-one window (`SelectionCnt 1`, `IsCheckCountry 1`): fourteen weapons, five
Chinese (`BLADE`, `BOW`, `SPEAR`, `SWORD`, `TBLADE`) and nine European (`AXE`, `CROSSBOW`, `DAGGER`,
`DARKSTAFF`, `HARP`, `STAFF`, `SWORD`, `TSTAFF`, `TSWORD`), one item each, and no gold or exp. The
other race's weapons are not offered, and a forged pick of one is refused. A full bag answers `_05`
and leaves the quest achieved and unpaid.

**The switch and the skips.** Everything rides `SRO_CAP110_TEMPLE` through the build:
`scripts/content/temple_quest_tables.py` imports the quest rows, the contents rows, the game-guide rows and
the quest strings (with each giver's conversation opener), and the server admits a quest only when
its row stands. Off, the tool removes exactly what the marker records and restores the text it
replaced, so the server admits no Collection Book quest. A quest whose giver or rewards the build
does not carry is left out whole: `QNO_FW_RS1_001` needs `SRO_ALEXANDRIA` (Senmute), and
`QNO_FW_GS1_001` and `QNO_FW_RS1_001` need `SRO_CAP110_ITEMS` (the degree 10/11 weapons).

## Forgotten World quests (#4933)

The v1.188 server's Forgotten World has 98 `QNO_FW_*` quests, all Lua chunks in its `Quest.sct`.
The census comes from the decoded script (`investigations/quest/quest-bytecode-dossier.json`,
sha256 `bf8d6f31...`), whose 98 chunks match the vSRO 1.188 shard's 98 `_RefQuest` rows:

- 42 kill missions, 41 gather-from-monster missions, 6 deliveries, 5 dialogs and the 4 talisman
  missions above;
- 35 quests require an earlier one;
- 52 call `LuaSetRealTime`, the daily quests.

**Items (slice 1).** The gather and delivery missions name 47 quest items (`ITEM_QNO_FW_*`,
TypeID 3/3/9/0), exactly the shard's 47 rows. `scripts/content/temple_quest_items_import.py` stages
them while `SRO_FORGOTTEN_WORLD_ENTRY` is on: the shared later-items pass, its own shard
`itemdata_380001.txt`, identities kept in `.opensro-temple-quest-items.json`. The pinned v1.696 rows
equal the VSRO 1.188 client's apart from the numeric id and the Korean name, the two cells the pass
replaces. 28 of their 39 icons are v1.150 files; the other 11 come with the shared asset closure.
The entry switch without the temple switch is refused before any archive opens, with the one error
every entry layer shares (`god_import.require_entry_pairing`).

**Quests (slice 2).** `scripts/build/generate_forgotten_world_quests.py` compiles the committed
snapshot `scripts/data/quest/forgotten-world-source.json` (each chunk's calls and its v1.188 reward
rows) into the server's table `apps/server/internal/game/quest/.generated/forgotten_world_quests.json`
(`check:forgotten-world-quests`, `scripts/data/quest/README.md`). The table holds all 94 others:

- 41 kill, 41 gather (the monster drops at the script's percent), 6 delivery, 5 talk, and
  `QNO_FW_RB1_021`'s two parallel kills;
- four pay a choose-one degree 6 to 9 rare weapon (`RB1_010`, `RB1_015`, `RB1_022`, `BA1_008`),
  all native v1.150 items; every giver is a native Hotan, Chinese or European NPC;
- the 15 RS quests pay skill points directly from their v1.188 reward rows (100 to 1000): the spec
  carries the payment as `RewardSkillPoints`, and progression pays it whole into the SP balance at
  the turn-in. Their givers are the temple's Alexandria NPCs, so their rows follow the switches
  those NPCs stand under. The audit now lists only the four talisman quests above.

`temple_quest_tables.py` imports the client rows of every quest in that table, read from the table
itself, beside the four above. Those rows also need `SRO_FORGOTTEN_WORLD_ENTRY`, because their quest
items come from slice 1. A quest the server cannot run gets no row, so no guide article lists a quest
no NPC offers. The server loads a spec only where its row stands, so the switch decides both sides
at once. Read against the VSRO 1.188 client and the v1.150 tables, all 98 rows exist, no quest id
collides, and the four region headers 210000-240000 head every article.

The 52 daily quests (`LuaSetRealTime`) reset at the first offer on a new real calendar day
(#4933 slice 3): the server's daily owner zeroes the completion count, and a daily spent for
today answers at its NPC with the quest's count-limit line. All 52 are in the projected table
(the ten RS2 dailies landed with the skill-point reward).

## Attendants (#4891)

The v1.188 shard places 132 non-monster `Tab_RefNest` rows in worlds 63-84: 92
`NPC_FWORLD_RECALL_PARTY` and 40 `NPC_INS_EXIT_TELEPORT`, all level 0
(`forgotten-world-attendants.md` claim 1). The census joins `Tab_RefNest` → `Tab_RefHive.GameWorldID` →
`Tab_RefTactics.dwObjID` → `_RefObjCommon` and keeps every codename that does not start with `MOB_`;
a third non-monster kind is refused by name.

| Part | Result |
| --- | --- |
| Data | `scripts/build/import_temple_attendant_evidence.py` writes the committed `scripts/data/temple-attendant-source.json`: each placement's world, nest, codename, region, position and `wInitialDir` |
| Staging | `temple_trigger_import.py` stages the two character rows from the pinned VSRO client, their names and their model closure, beside the gate structures' shard, and copies the projection to `temple-attendants.json` |
| Placement | Each record becomes a world NPC of its world definition, so it stands in every layer of that world (and no other world), at the nest's position and heading |
| Select | A typed `0xB45A` result with zero flags: the client opens its talk window with no service rows |

The two services are later-client talk options: party recall `0x27` and instance exit `0x29`. Both are past
the 32 options the v1.150 select u32 carries (`npcServiceLastTalkBit`), so `NpcServices.TalkFlags` drops them
and the code records why they are quiet. #4896 tracks reading their request opcodes and implementing the
exit teleport, and party recall itself (`0x751A`). The switch off stages nothing and stands no attendant.
