# Optional Pharaoh Temple

Port-only, not native. v1.150 has no temple, and the switch is off by default. The job temple in the Storm and Cloud
Desert is seven dungeons (the Temple and six sanctums) behind two desert gates: one for the merchant and hunter jobs,
one for the thief job. With the switch on, the dungeons, their gates and their monsters are on the shard.

## Switch

| Switch | Where | Effect |
| --- | --- | --- |
| `SRO_PHARAOH_TEMPLE` | Build and server | The seven dungeons (regions `0x800A`-`0x8010`), the four gates, and the 26 kinds and 103 nests in them, `pharaoh-temple.txt` |

The live shard profile (`apps/server/config/shard-settings.json`) turns it on. The code default stays off.

The build reads:
- the VSRO client (`--vsro-root`) for the dungeons and gates (`scripts/content/pharaoh_temple.py`) and for the
  27 repeatable quests' rows, guide articles and strings (`scripts/content/pharaoh_temple_quest_tables.py`);
- the later client from `SRO_V1696_ROOT`, checked against `scripts/data/v1696_archive_pins.json`, for the kinds,
  the three guild agents and the nine collect-quest proof items;
- the population export from the folder `SRO_PHARAOH_TEMPLE_DATABASE` names (`temple-population.json`, from the
  pinned ISRO-R shard backup).

An export made from another backup is refused before anything is staged.

## What is imported

`scripts/content/pharaoh_temple_import.py` runs with the later-world layers (`variant_later_layers.py`). It is the shared
monster pass alone (`later_world_import.add_monsters`): the dungeons themselves are VSRO Data the variant build already
stages.

| Part | Result (real inputs) |
| --- | --- |
| Monsters | 26 kinds admitted, in `characterdata_270000.txt` (the Osiris kind rides the Pharaoh Tomb pass's standing row when that pass staged it first), 104 skills in `skilldata_270000.txt` |
| Placements | 102 nests across the seven dungeons, joining the default world |
| Keepers | Selkis, Neith, Anubis, Isis and Seth (grade 3), one each in their sanctums (Anubis two), from their parked nests only while their sanctum is open; the source nests keep their authored 3-hour respawn while open (not shortened by `SRO_BETA_UNIQUE_RESPAWN`, since the window is 90 minutes) |
| Uniques | Osiris (`MOB_SD_OSIRIS_3`, grade 8), one nest in the Temple on an 8-hour respawn; Haroeris (`MOB_SD_HAROERIS`, grade 3), his kind and skills only: no nest places him (below) |
| Guild agents | `NPC_SD_GUILD_AGENT` (Mohaira, thief), `NPC_SD_GUILD_AGENT2` (Kapado, trader/hunter) and `NPC_SD_GUILD_AGENT3` (Mansuana, job union), in `characterdata_270001.txt` and on their three v1.696 npcpos stands inside the Temple (`pharaoh_temple_people.py`) |
| Quest proof items | the nine `ITEM_QNO_SD_GU_*` rows in `itemdata_270001.txt` (`pharaoh_temple_quest_items_import.py`) |
| Temple quests | all 33 `QNO_SD_GU_*` quests: the three field intro talks (001-003), Anubis's 12 kill/collect lines and 3 "Bloody Fatal Combat" player-kill lines (004-008, 010-014, 016-020) and Haroeris's 15 (022-026, 028-032, 034-038), with their rows, guide articles, strings and AP rewards (`pharaoh_temple_quest_tables.py`, `quest/pharaoh_temple_quests.go`) |

Each repeatable quest line is gated on the dressed job suit (Trader, Hunter or Thief) and level 105, repeats
without a limit, and pays experience, skill points, gold and its `_RefQuestReward` area points (Anubis
100/200/500, Haroeris 100/200/300/1000) through `QuestSpec.RewardAP` / `RewardAPType`. The three field-to-temple
intro talks (001-003) are one-time job-line talks from the field union president to the Temple agent of the line,
carrying no AP. The three Anubis "Bloody Fatal Combat" quests (008, 014, 020) ask for 20 enemy-job players at
level 105 or higher in the Temple (`ObjectivePlayerKill`); their region test takes all seven temple regions
(`pharaohtemple.IsRegion`, an inference) and reads the victim's worn job suit and pre-death level in the fatal
kill's door. The collect lines draw their proof item from the 19 placed kinds of the 21-kinded `quest.txt` target
list at 100% (an inference, the same as Arabia's proof goods); `MOB_SD_PETBE` and `MOB_SD_SOPEDU` are listed there
but have no staged kind or nest.

The server loader (`monster.AppendPharaohTemple`) admits a nest only in one of the seven dungeon regions, and only
when its source world is the one its dungeon is grouped under (51-56, and 60 for the Temple); the one exception is
the Osiris nest, which v1.188 groups under the field world and which is admitted from there alone. Every other
population keeps refusing dungeon regions.

## Native evidence and decisions

- **Source.** The v1.188 server places the same 25 kinds in these regions, with the same nest counts and the same
  keeper counts and respawns (research `tactics-recovered/Tab_RefNest.json`, 105 nests joined through
  `Tab_RefTactics.json`). Its recovered tactics keep 10 of the fields a nest's controls carry, so the rows come from the
  ISRO-R export, whose tactics are whole.
- **Shared hive.** The Sanctum of Punishment's healing, power and guard priests are four nests in one hive, with a
  total of 3 alive (v1.188 hive 639). The export carries the cap but not the hive id, so the import keys the hive by
  world, region and cap. The server caps the four nests as one (`HiveKey` / `HiveMaxCount`).
- **NPC rows.** The export's guild agents and the Mentuhotep and Berenice stands are roster content and stay out of
  the population.
- **The Osiris exception.** v1.188's one `MOB_SD_OSIRIS_3` nest (40999) is grouped under the field world
  (hive 2761), not under the Temple's world 60, so the ISRO-R export carries no row for it and the projection
  would drop the one it was handed. The import names it as a single authored row with the v1.188 database's
  full tactics row (57573, read whole), and the server admits it alone from the field world into the Temple
  region, at the grade its tomb brothers carry (8). The kind is the Pharaoh Tomb's too: whichever pass stages
  it first, the other places its nest on the standing row (one codename, one row).
## Sanctum gates

With the switch on, each pair of sanctums opens twice a day, as the later server opens them. The windows are
_Schedule_copy1 defines 12-14 of the pinned shard, two hours each, in shard time:

| Pair | Windows | Gates open |
| --- | --- | --- |
| Selkis & Neith | 00:00, 09:30 | 00:30, 10:00 |
| Anubis & Isis | 01:30, 11:00 | 02:00, 11:30 |
| Haroeris & Seth | 03:00, 12:30 | 03:30, 13:00 |

- **Open.** Half an hour into a window, the pair's enter gates stand in the Temple and its leave gates in the
  sanctums, and each opened sanctum's keeper nest activates and hatches its authored count at its own nest for the
  rest of the window (Anubis's nest carries two). The keepers are held only while their sanctum is open: their
  nests stay parked outside the window and keep the ordinary nest path inside it (authored point, home radius,
  tactics, unique notice and kill credit, death and summons). The gates are the two teleporter buildings the VSRO
  client carries (INS_TEMPLE_TELEPORT, INS_TEMPLE_SETH_TELEPORT), at the points _RefGameWorldGroup_Config gives each
  GROUP_TEMPLE_* group.
- **Who may enter.** The Anubis & Isis and Haroeris & Seth enter gates admit only the union that won the opening (the
  gate state under *Temple area points*): state 1 the Trader and the Hunter, state 2 the Thief, by the job joined, not
  the suit worn; a character of no job passes only in state 3. Anyone else is answered 0x1C2F and stays. On equal
  Haroeris totals (state 0) no enter gate stands. The later server does the same: it writes the condition on the gate
  as it stands it, tests it when the gate is used, and stands none in state 0. Selkis & Neith's gates and Seth's admit
  anyone (only those let in to Haroeris reach Seth's). Port-only: every sanctum of an open pair has its leave gate,
  which asks nothing, also on equal totals and in Seth's sanctum while Haroeris lives. A restart brings Haroeris back,
  so without it someone would be shut in.
- **Moves that use no gate.** The later server's sanctums are instance worlds (`_RefGame_World` 51-56 are type 1; the
  Temple, 60, is type 0), and its travel rules ask for a type-0 world: no recall or death point is saved in a sanctum,
  the reverse return scroll is refused there with 0x18F5 and a guild recall from there with 0x18C1. The port's
  sanctums are regions of the open world, so `action/temple_sanctum_place.go` answers those rules by region, and a
  point an older build saved inside one counts as missing. The later scroll choices follow: no location is enrolled in a sanctum and no party
  move goes to a member inside one.
- **Coming back.** A character who left the game inside a sanctum enters there again only while its pair is open for
  the union the character joined; otherwise at the sanctum's leave target in the Temple, and a move
  there that cannot be saved refuses the login. Port-only: a later opening
  the same union won is not told apart from the one the character left.
- **Haroeris and Seth.** The Haroeris window spawns Haroeris once at the native wave's point, for the rest of the
  window. Seth's gate and Seth's keeper nest open in Haroeris's sanctum once he is dead.
- **Close.** At the window's end the gates come down, the keeper nests close and their keepers and summons leave
  silently (alive or dead), Haroeris and his summons leave, and everyone still inside one of the pair's sanctums
  leaves to that sanctum's leave target in the Temple.
- **Countdown.** At the window's start, +20 and +25 minutes (30, 10 and 5 minutes before the open) the pair's alarm
  goes to every player of the division: the later shrine alarm line
  `UIIT_MSG_EGYPT_SHRINE_ENTRANCE_ALARM` ("[%s] entering has only %d minutes left.") with the pair's name and the
  minutes. The v1.150 client has no 0x300C string-notice handler, so the port keeps this existing notice on
  0x3058 kind 0x18 with its schedule-order pair byte (0 Selkis & Neith, 1 Anubis & Isis, 2 Haroeris & Seth), so a
  v1.150 tab keeps decoding it (action/temple_sanctum.go; client unique-notices.ts); the English text is a port
  copy since the v1.150 catalogue lacks the row.
- **Union entrance notice.** When a pair's gates open the later 0x0C18 notice carries the native client pair
  byte (0 Anubis & Isis, 1 Haroeris & Seth, 2 Selkis & Neith), the gate state, and for Anubis/Haroeris its two
  four-byte schedule stamps; Selkis & Neith carries Show all (3) with no stamps. The port carries it as 0x3058
  kind 0x17, which the v1.150 client ignores silently, and the v1.696 client formats
  `UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01`, or `_04` for Haroeris in state 0: the reputation is equal, so no
  side can enter. It goes out only on the tick that opens the gate period, so a restart inside the open window does
  not announce it twice. At the window's close a 0x0C19 notice writes the state back to 0 (0x3058 kind 0x19,
  consumed silently; Selkis sends none).

The server owns the table (pharaohtemple/sanctum.go, with its evidence) and the runtime
(action/temple_sanctum.go). The build stages the two teleporters (pharaoh_temple.TELEPORTER_CODES).

## Temple area points (AP)

The later client's Temple area Point window shows two associations, Anubis (which covers Selkis/Neith and
Anubis/Isis) and Haroeris (which covers Haroeris/Seth), each with the Trader/Hunter and Robber (Thief) totals
and the union allowed to enter next. The v1.188 database keeps the four totals in _AssociationReputation and
writes them through _UpdateAssociationReputation; its quest reward table (_RefQuestReward) carries the AP and
APType fields the temple repeatable quests pay (30 rows name TEMPLE_ANUBIS or TEMPLE_HAROERIS).

The v1.188 shard server's gate state is a per-window result, not a live comparison of the totals. When an
association's gates open, half an hour into its window (the Anubis & Isis schedule for Anubis, the Haroeris &
Seth schedule for Haroeris; ShardManager 0x661230 / 0x662440), the shard server computes the state byte from that
area's two totals and then zeroes and persists both totals:

- Trader/Hunter higher than Robber: state 1 (Hunter Guild);
- Robber higher than Trader/Hunter: state 2 (Thief Guild);
- equal totals: state 3 (Show all) on Anubis, state 0 (Not possible) on Haroeris;
- the shard's VIOLANCE_RESTRICT TEENAGE setting forces state 3 on both (the port has no shard setting
  for it yet; the gate-period seam takes the override as a flag).

On the reference server the state bytes live in memory only and start at 0 after a restart; the close notice writes
them back to 0, and the totals persist. The v1.696 client fills the state label from the state byte the server sends (client RVA
0xa55fe0 and 0xa56820; the jump table is client RVA 0x9a279c), while its equal-totals warning is a separate
client message. The table's `PriorOccupation` column is in the native schema and GameServer's
`CInstanceAssociatedReputation` descriptor (0x85e27c), but the ShardManager loader (0x434600) reads only
`Reputation` and `_UpdateAssociationReputation` writes only the four totals; no game path reads or writes it, so
the port's meta-plane standing does not carry it.

What the port has (port-only, SRO_PHARAOH_TEMPLE):

- the book (pharaohtemple/reputation.go): the two associations' four totals, the gate-state rule above, the
APType-to-area and job-to-union mappings (job 1/3 Trader/Hunter, 2 Robber), and the award and gate-period
seams;
- per-division persistence in the store's meta plane (data/store/temple_reputation.go): the totals and each area's
last opening (its instant and the state it decided) are saved; the shown state returns to 0 at the close notice;
- the native wire: the v1.696 client's AP icon asks 0x74DF {1} and the server answers 0xB4DF with both rows
(state, schedule bytes, totals) (pharaohtemple/reputation_wire.go, action/temple_reputation.go). The later
server's totals-only 0xB4E0 answer is not carried: the port's ask always gets both full rows;
- the schedule stamps in the 0xB4DF rows (pharaohtemple/schedule_stamps.go): each 4-byte stamp is month, day,
hour and minute in shard local time, read from the association's daily windows. The first stamp is the next
window's opening plus the 30-minute world open time, and the second is the latest opening at or before now
plus the same offset (the Anubis & Isis windows for Anubis, Haroeris & Seth for Haroeris). The v1.696 client
shows the first stamp as the next entering time and the second ~ first as the AP period;
- the gate periods on the sanctum schedule (action/temple_sanctum.go): when the Anubis & Isis gates open the
book resets Anubis, when the Haroeris & Seth gates open it resets Haroeris, once per window. Each area's opened
gate-open instant is saved with the totals it reset (port-only), so a restart later in the window does not reset
them again and the area points earned since the opening survive; a pre-timing saved window-start key for the
same window is accepted as already opened, so updating inside a window keeps its totals. A fresh open sends the
union notice (0x3058 kind 0x17) and the close sends the state reset (0x3058 kind 0x19). The state is saved with
that instant (port-only), because the port stands an open window's gates again after a restart and they must still
know who may enter; the restart sends no second union notice. A failed period save has decided nothing, so the
gates and the notice wait for the retry that succeeds. A window opened by a build that did not save the state
admits no one for the rest of that one window;
- the temple-association entry limit on the desert gates (pharaohtemple/entry.go, action/temple_entry.go): when
a gate lands in the Temple region (0x8010), the occupants of all seven temple regions (the Temple and
its six sanctums, the `USER_COUNTING_ON_TEMPLE_ASSOCIATION` groups) are counted as trader/hunter (jobs 1 and 3)
and thief (job 2) by their registered job, worn suit or not (only the traveller is judged by the suit worn),
and a trader/hunter suit is refused with 0x1C2D (the native entry check's reason 0x15) while its union holds at least 70% of at least
30 counted characters, or a thief suit while the thief union holds at least 70%; jobless occupants are not
counted and a jobless traveller is admitted;
- the quest reward row's AP/APType fields (`QuestSpec.RewardAP` / `RewardAPType`, projected from
`_RefQuestReward.AP` / `APType` by the compiled-quest generator and authored directly on the 30 AP-carrying
temple quests):
a completion pays the points through
`quest.Runtime.AwardTempleAP` and `action.AwardTempleReputationForJob` with the dressed job byte (job 1/3
Trader/Hunter, 2 Robber, any other job no union), the port's equivalent of the v1.188 GameServer's 0x74DB to the
ShardManager; a save refusal is logged after the native rewards committed and never refuses the turn-in;
- the three Anubis player-kill repeatables (`quest/player_kill_objective.go`, `action.UpdateQuestPlayerKill`): a
fatal player kill inside one of the seven temple regions with the line's enemy job suit and level 105+ advances
the killer's active line by one, with no monster party fan-out; the hook runs inside the fatal hit's door with the
victim's pre-death job suit, level and region.

On the client (`apps/client-next`, port-only, later-native v1.696, #5994):

- the Experimental row **Temple area Point** (`templeReputation`), off by default, adds the Features menu entry and
  the `"Temple area Point"` panel; the client sends nothing but the 0x74DF `{1}` ask when the window opens;
- the worker lane (`temple-reputation/temple-reputation.ts`) decodes 0xB4DF mode 0 (two 17-byte rows: state, start
  and end stamps, Hunter and Robber totals), and consumes the 0x3058 temple notices: kind 0x17 updates the matching row's state and stamps and kind
  0x19 resets its state to 0; both leave their text to unique-notices; a malformed body is refused whole;
- the temple notices (`unique-notices.ts`, `port-copy.ts`): kind 0x18 is the countdown in schedule pair order,
  kind 0x17 the union line in native pair order (`_ALARM_01`, or for Haroeris state 0 `_ALARM_04`, "The guilds are
  tied, so no one can enter"), kind 0x19 no text;
- the gate refusals (`native-notice.ts`, `port-copy.ts`): 0x1C2F, not allowed through this gate, and 0x1C2D, the
  guild share, in the chat as the later client prints them;
- under the v1.696 interface the window draws `res-ui-v1696/reputation.json` (both CNIFConfirmReputationSlot rows,
  state labels, `"[ caption ]"` statics, `MM-DD HH:MM` stamps, `pt` totals and the `CNIFBothSidesGauge` split with
  the equal-totals centre ratio and at least a tenth for each side); under v1.150 a fallback panel draws the same feed;
- the v1.696 text keys (`UIIT_PAG_EGYPT_SHRINE_REPUTATION`, the entrance, period and state keys, `UIIT_STT_SCHEDULE`,
  `UIIT_PAG_COMPANY_HENTER` / `_THIEF`, the zone `SN_ZONE_*` names) come from the filtered v1.696 text table, with
  English fallbacks in `foundation/gameplay/temple-reputation.ts`.

- **Not yet here** (#3787):
  - the keepers' native AI tactic rows (which ssou wave the native selector picks). Their summons
    already land on the authored _RefGameWorldNPC points, and each god's linked loot body stands
    with him, untouchable, and falls in the same killer's name when he falls.
