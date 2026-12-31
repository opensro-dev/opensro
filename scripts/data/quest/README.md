# v1.150 compiled quest evidence

Ninety-one v1.150 quests are hand-written C++ classes in the v1.188
`SR_GameServer`, not Lua scripts, so the script-backed catalog
(`apps/server/internal/game/quest/catalog_generated.json`) never covered them.
`generate_compiled_quests.py` compiles these committed snapshots into
`apps/server/internal/game/quest/.generated/`; the server embeds the result.
`pnpm task check:compiled-quests` checks byte-for-byte regeneration.

Non-compiled prerequisites come from the actual Go catalog composition,
not from searching source text for codename literals. The read-only
`quest-authored` tool derives `.generated/authored_quests.json` from that
same owner, including constant- and function-built definitions. The loader
and its tests reject metadata that adds, omits or duplicates a registration.
Refresh it whenever an authored table is registered (from `apps/server/`):

```text
go run ./cmd/tools/quest-authored --output internal/game/quest/.generated/authored_quests.json
```

Then run the Python compiler from the repository root. Its check remains
standard-library-only; the committed metadata has no runtime dependency on
the Go exporter or a research checkout.

## Inputs and reproduction

- `compiled-quests-source.json`: each class's initializer (vtable +0xDC),
  decoded from a Binary Ninja HLIL dump: the quest object's word writes and
  string lists, every mission object's field writes, and the vtable slots the
  class overrides beyond its destructor and initializer.
- `v150-text-source.json`: from the v1.150 `textquest.txt`, each mission's
  objective line (`SN_CON_*`) with the count it asks for, and each quest's
  advertised reward paragraph (`SN_PAYCON_*`).
- `sql-rewards-source.json`: the newer server's `refqusetreward` and
  `refquestrewarditems` rows for the same quests (a row's `ap` and `apType`
  carry `_RefQuestReward.AP` and column 15 APType; `apType` is empty for the
  `xxx` sentinel and names `TEMPLE_ANUBIS`/`TEMPLE_HAROERIS` on the 30 temple
  reward rows).

The HLIL and methods dumps the class snapshot is imported from are kept
outside the product, in `research/investigations/quest/compiled-dumps/`,
with `SHA256SUMS`. There are three pairs, given in this order:

- `compiled_hlil.json` (sha256 `1a23832e...`) and `compiled_methods.json`: the
  91 v1.150 classes;
- `meetroc_hlil.json` (sha256 `8ff172d3...`) and `meetroc_methods.json`: the
  Roc chain's six (`QNO_RM_MEETROC_1`, `_2`, `_6`, `_ECT_1` to `_ECT_3`, #3399).
  The ISRO-R questdata ships exactly these six; the v1.150 text's MEETROC_3-5
  and 7-12 symbols belong to no shipped quest;
- `archemy_hlil.json` (sha256 `051eca3f...`) and `archemy_methods.json`: the
  eight trophy exchanges (`QNO_RM_ARCHEMY_1` to `_8`, #3399 step 5d). These
  were decoded with revtool (rizin) rather than Binary Ninja: the
  initializers are hand-rendered in the same HLIL dialect, and the methods
  dump carries each override's name and address with an empty body - the
  importer reads only its keys.

The snapshot's `dumpSHA256` lists the HLIL hashes in that order. A class in
two dumps, or a method whose class its HLIL dump lacks, is refused.
Re-importing all three pairs must reproduce `compiled-quests-source.json` byte for
byte.

The Roc classes are inert on native data: v1.150's `questdata.txt` has no
MEETROC or ARCHEMY row, and the server admits a compiled spec only for a quest the loaded
catalog lists. The Roc variant build (`SRO_ROC`) stages those rows.

```text
node scripts/tasks/task.mjs python scripts/build/import_compiled_quest_evidence.py --hlil compiled_hlil.json --methods compiled_methods.json --hlil meetroc_hlil.json --methods meetroc_methods.json --hlil archemy_hlil.json --methods archemy_methods.json
node scripts/tasks/task.mjs python scripts/build/import_quest_text_evidence.py --textdata <v1.150-textdata> --sql <SR_GameRefData>
node scripts/tasks/task.mjs python scripts/build/import_quest_text_evidence.py --textdata <v1.150-textdata>   # the text snapshot alone
node scripts/tasks/task.mjs python scripts/build/generate_compiled_quests.py
node scripts/tasks/task.mjs python scripts/build/generate_compiled_quests.py --check
```

## What each source decides

The class supplies the structure: NPCs, dialogue symbols, prerequisites, the
completion limit, and each mission's kind, NPC, item, monsters and drop chance.
v1.188 rebalanced counts and rewards, so the v1.150 text wins wherever it names
them: an objective line's count, and the popup's advertised EXP, skill EXP,
gold and inventory slots. The SQL rows supply the reward items, and the scalars
of a quest whose popup advertises none, as they did for the script-backed
`QNO_RM_OLDWOMAN_1`. A popup body can span several lines of `textquest.txt`;
the importer joins them into one record.

Lists: 0xF3 completion NPCs, 0xF7 quest NPCs, 0x102 every quest completed,
0x10C quests active, 0x114 any one quest completed, 0x108 quests ended and
never completed (`CBasicQuest_MeetsPrerequisites` 9262A0; the server's
`EndedQuestIds`). 0x110 is not yet read.
A 0x102 entry must be completed as many times as its byte at +0x418 says
(one byte per entry, 1 by default). The importer records such byte and word
writes as `"0x106.b"`, keeping a value read at run time as null. The generator
projects the first entry's count as `RequiredQuestCompletions`, and refuses
any other field that differs from the constructor's default (91E200; 0x125.b
is cleared there and `QNO_RM_MEETROC_1` only rewrites it), such
as 0x15B/0x15C, which tie the quest to an instance world.
The condition table (0xC2) gates the offer through its flag word, which the
initializer sets through a pointer copy (`*eax |= 1`); the importer records
it as the table's `flags`. Flag 1 admits from +0x4, projected as `MinLevel`
(+0x23 is the questdata level, which only picks the marker); flag 2 checks
the repeat limit and the lists; 0x100 is the country. The generator refuses
any other flag, a condition the port does not check. Flag 4 requires held
items: every one of the vector the initializer pushes at +0x28 (begin/end
+0x2C) and, when listed, one of +0x38 (+0x3C), projected as
`RequiredHeldItems` / `RequiredAnyHeldItems`. The importer records those pushes
as the table's `"0x28"` / `"0x38"` lists, whether the initializer names the
table `arg3[0xc2]` or `*(arg1 + 0x308)`.

A class that overrides vtable slots has custom behaviour (NPC talk at +0x58,
dialogue at +0x90, the capture escort's +0x80/+0x9C/+0xA8 timers and events).
The generator projects it only once `CLASS_BEHAVIOUR` states that override in
QuestSpec fields (`QSP_KT_EXINVENTORY_3`'s +0x58 is a 10,000 gold turn-in fee),
and a quest waits while a prerequisite is neither projected nor actually
registered in the non-compiled catalog. This does not make unsupported
custom classes projectable. `compiled_quests_audit.json`
names every class still pending and why.

Mission field notes: +9 kind (1 gather from monster, 2 kill, 3 deliver, 4
gather from NPC, 6 dialog, 8 capture, 9 other quest cleared, 10 change item,
11 time check); +0xD objective symbol; +0x15 NPC. Gather: +0x19 monster count,
+0x1D monsters (stride 4), +0x14D drop percent (float, one per monster), +0x23D
count, +0x241 item, +0x249 losing the item regresses the quest
(QuestBase_RefreshMissionProgressAndCompletion 9259C0). Kill: +0x15 monster
count, +0x19 monsters, +0x149 count. Deliver: +0x19 (byte) the number of
items, +0x42 their codenames and +0x1A their quantities (stride 4, the pairs
9208D0 grants), +0xC0 the hand-over line, +0xC4 the not-yet-delivered line.
Dialog: +0x1E the line.

## Forgotten World quests (#4933)

The 98 `QNO_FW_*` quests are Lua chunks in the v1.188 `Quest.sct`, not
classes. `forgotten-world-source.json` keeps each chunk's calls in bytecode
order, from the decoded script (`research/investigations/quest/quest-bytecode-dossier.json`),
plus each quest's reward rows, read from the v1.188 `SR_GameRefData` by the
same reader as `sql-rewards-source.json`. The rows are the v1.188 shard's, not
ISRO-R's: the two shards' Forgotten World reward weapons differ. Every input
is pinned by its sha256.

The client build reads the same rows (`buildQuestDataAsset.mjs`): a quest whose
player picks the reward ships its choices from here or from
`sql-rewards-source.json`, and the server refuses a claim without a pick.

`generate_forgotten_world_quests.py` compiles the snapshot into
`apps/server/internal/game/quest/.generated/forgotten_world_quests.json`.
Every quest it does not project, and why, goes to
`forgotten_world_quests_audit.json`, which lists only:

- the four talisman quests, authored in `forgotten_world_collection_quests.go`.

The 15 RS quests pay skill points directly from their reward rows; the
spec carries that payment as `RewardSkillPoints`, and progression pays it
whole into the SP balance at the turn-in.

`pnpm task check:forgotten-world-quests` checks the regeneration byte for byte.

```text
node scripts/tasks/task.mjs python scripts/build/import_forgotten_world_quest_evidence.py --dossier <quest-bytecode-dossier.json> --sql <v1.188 SR_GameRefData>
node scripts/tasks/task.mjs python scripts/build/generate_forgotten_world_quests.py
node scripts/tasks/task.mjs python scripts/build/generate_forgotten_world_quests.py --check
```

The calls are read the way the server's Lua bindings store them
(`QuestLua_RegisterNativeBindings` 8706B0):

- **`LuaSetStartCodition`** (869F90): the marker level goes to quest +0x23 and the
  minimum level to condition table 0xC2 +0x4 (the minimum level comes last).
- **Kill, `LuaSetMissionData_EX`** (86B710): the first of its three trailing values
  becomes the kill count at mission +0x149.
- **Gather, `LuaSetCollectionItemMissionData`** (86BF20): each monster's float is
  copied unchanged into the drop percent at +0x14D by `QuestScript_BuildMissions`
  (929660). That is the same field as the compiled gathers above.
- **Delivery, `LuaSetDeliverMissionData`** (86AB00): the end NPC, (count, item)
  pairs, and the hand-over line.

The 52 `LuaSetRealTime` quests are daily in the original (#4933 slice 3): the
script's flag projects as `DailyReset`, the server's daily owner
(`apps/server/internal/game/quest/daily.go`) zeroes such a quest's completion
count at the first offer on a new real calendar day, and the count-limit menu
row projects as `CountLimitSymbol` for the day the quest is spent. 42 of the
52 are among the projected 79 today; the rest project as dailies when they
leave the audit.
