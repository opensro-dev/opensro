# The Bandit and Hotan fortresses, and one switch per fortress

Every fortress has its own switch, named after its codename and read by the build and the server alike
(#5322). The switches are port-only, not native: the v1.150 shard always runs Jangan's fortress, and turning
a fortress off is an operator's choice for a shard whose guilds cannot fill every war. Only Jangan is on by
default. The Bandit fortress is later-native content (#3586): the v1.188 client has it, but since #5322 it
runs only while its switch is on. The Hotan fortress is port-only, not native (#3886). v1.150 ships both
fortresses' siege worlds (`INS_FORT_BJ`,
`INS_FORT_HT`), their emblems and every fortress staff character, but no siegefortress row, event zone,
structure or staff standing for either. The imports add the v1.188 client's, on top of the native tables,
joined by codename and region id. With a fortress's switch off, the build is byte-identical to the build
without that import.

## Switches

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_FORT_JANGAN` | Server | on | Jangan's fortress (v1.150 native). Its data is the v1.150 client's, so only the server reads the switch |
| `SRO_FORT_BIJEOKDAN` | Build and server | off | The Bandit fortress: 16 regions, 43 event zones, its fort stone and small gate, its siegefortress row (id 6), its staff and its world-map page |
| `SRO_FORT_HOTAN` | Build and server | off | The Hotan fortress: 40 regions, 52 event zones, its fort stone and big gate, its siegefortress row (id 3) and its staff |
| `SRO_FORT_CONSTANTINOPLE` | Build and server | off | The Constantinople fortress ([CONSTANTINOPLE.md](CONSTANTINOPLE.md)) |
| `SRO_FORTRESS_BLESS` | Build and server | off | The v1.188 blessing at the Jangan, Hotan and Bandit fortress managers (#4980): a member of the holding guild or its union pays gold and their guild pays GP for a 30 or 60 minute buff. The build adds the six skills; without them the row stays away |
| `SRO_FORTRESS_SIEGE_ENGINES` | Build and server | off | The catapult and the battering ram of every fortress war ([SIEGE_ENGINES.md](SIEGE_ENGINES.md)) |
| `SRO_FORTRESS_QUESTS` | Build and server | off | The v1.188 siege quests (#4979), below. The build adds the five scrolls and their skills from the v1.696 client; without them a step pays its points alone |

### Siege quests

There is nothing to accept: a deed in a fortress at war pays at once. The points are skill experience, as
multiples of the level's monster experience.

| Deed | Counted | Points | Scroll |
| --- | --- | --- | --- |
| Guard tower or gate destroyed | each | 15 | - |
| Fort stone destroyed | each | 25 | - |
| Flag or headquarters destroyed | each | 10 | - |
| Guards killed | 10 / 20 / 30 | 3 / 7 / 10 | parry / hit / speed |
| Players killed | 10 / 30 / 60 / 100 | 10 / 20 / 30 / 40 | parry / hit / damage / defence |

- The deed belongs to whoever dealt the target the most damage. In a party, every living member within
  1,000 in the same world gets the scroll, and the points are divided by the party's size.
- The counts start again with each war and are not saved: a restart during a war loses them.
- A scroll that finds no room in the bag is lost, and the player reads "The inventory is full.".
- Each scroll lasts 30 minutes (damage, defence) or an hour, and can be used again after two hours.

"1", "on" or "true" turns a switch on. Jangan's is on unless it is "0", "off" or "false".

A switched-off fortress is not registered. It has no fortress-list row and no application, its official
serves it no longer, it has no staff or tax binding, and no field-gate revival link. Its siege world is closed, with no structures or siege
objects, and it takes no part in the shared war schedule. With every fortress off there is no fortress war,
and no fortress-war notice is sent. The client needs no switch: it shows only the fortresses the server
lists.

Switching a fortress off never deletes its stored state: owner, temporary holder, treasury, tax rate,
structure levels and hit points, staff, forge orders, applications and siege objects. The fortress
authority leaves those rows in the store, unread, and switching the fortress on again restores them.

### Upgrade note (#5322)

The Bandit fortress is now **off by default**. A shard that wants it must set `SRO_FORT_BIJEOKDAN=on` and
rebuild (the switch is a build input too). A shard that still sets the retired `SRO_FORT_BIJEOKDAN=off`
simply keeps it off. Jangan stays on unless `SRO_FORT_JANGAN=off`.

The build reads the v1.188 client from `SRO_VSRO_ROOT` (checked against `vsro_archive_pins.json`).

## What is imported

`scripts/variant/build_alexandria_variant.py` runs `scripts/content/bandit_fortress_import.py` and then
`scripts/content/hotan_fortress_import.py` right after the Roc import. Both are specs over one engine,
`scripts/content/later_fortress_import.py`, which Constantinople (`scripts/content/constantinople_import.py`, from v1.696)
now uses too. Each import stages:

- the fortress regions' terrain, object catalogue and navmesh;
- the region code and zone name rows;
- the model closure of the placed objects and the new structures;
- the event-zone rows and the siegefortress row;
- the structure characters the shipped tables lack, in the import's own character shard;
- the fortress staff's v1.188 `npcpos` standings, by the shipped character ids, and with them the pulleys
  that open the fortress's gates;
- the fortress's gates with their buildings and links: the field gates that lead in, the fortress gates
  behind them, and the charge, glory and revival gates. The names ship with v1.150. A field gate stands on
  v1.150's own land, which v1.188 reshaped near Hotan, so the import moves it by the difference of the two
  grounds; as authored, one gate would hang 32 units in the air. The building at a field gate is a map
  placement of the later client (`fort_gate.bsr`, Jangan's own), which v1.150's map lacks: the import adds
  it to the region's `.o2` and navmesh, moved by the same rule (`later_field_gates.py`). It has no
  foundation, and v1.150's land falls up to 23 units over its width, so the ground under it is brought level
  with its foot and runs out over 110 units, in the drawn and the walked ground alike
  (`later_gate_ground.py`); the later client reshaped the hills around as well, which stays out;
- the upgrade levels of its gates and stone (levels 2 to 4) with their `siegestructupgradedata` rows;
- the look of its structures when damaged and destroyed, with the sounds and fires (`atstructeffect.txt`,
  `later_fortress_ruins.py`): v1.150 lists Jangan's and the Bandits' structures only, and a structure without a
  block keeps its whole model at 0 hit points;
- the store of the fortress's combat assistant (`later_fortress_shop.py`): v1.150 ships a store for every
  fortress and all the guard scrolls, but opened and stocked Jangan's alone. The rows that open the store are
  Jangan's with the fortress's letters and ids, the goods are v1.188's (Persian guards for Hotan, Chinese for
  the Bandits, whose opening rows v1.188 forgot and v1.696 has). A fortress with a clerk of its own gets the
  clerk's store too, with the goods Jangan's clerk sells in v1.150;
- the crest banners on the fortress's and its town's walls (`force_addobject.txt`);
- the zones' placements as `Data_extracted/navmesh/objectstring.<fortress>.portonly.ifo`.

Both imports also publish the fortress's world-map page. Bandit's is the v1.188 `worldmap_mapinfo.txt` row for
page 1002, the `worldmap_localinfo.txt` icon rows that name it (the two `fort_small_worldmap` icons at
91009-91010 and the page's eleven markers, rows 95016-95026: the staff trio and the revival, charge,
pulley, fort and glory gate icons - thirteen rows name the page in all, and the engine imports each
one), and the Media art the native tree lacks (`map_fort_bijuckdan.ddj`,
`fort_small_worldmap.ddj`, the fortress crest). The M map opens the page from those icons, as it opens
Jangan's page 1001, and the battle aide's fortress map reads the same page row. Hotan's is page 1003 with
its seventeen icon rows (91011-91013 and 95027-95040), its twelve labels (14092-14103) and `map_fort_hotan.ddj`.
Bandit's page has ten labels (14075-14085, of those v1.188 names). A label without a text is left out.

The server bundle's structure-zones projection merges every `objectstring.*portonly.ifo` beside the native
`objectstring.ifo`. A zone two files place differently stops the build.

A fortress gate blocks movement while it stands shut: its BMS cells name the generic event `EVENT`, the
structure-zone placement gives that name the gate's zone, and the server stops a mover at the doorway
until the pulley opens it or it is destroyed (`movement/event_zone_gate.go`, `action/gate_blocking.go`,
#4894). Leaving an open gate's cells never blocks.

Hotan's bridges and stairs run over one flat plate that lies under the whole castle, closed all round.
A closed object at a deck's height is a wall to the walker there (port-only, #3668), so the plate shut all three
gates for good. A walker on one of this fortress's own buildings, known by the Hotan zones its mesh names, passes
(`movement/fortress_ground.go`, `deck-wall.ts`). Every other deck keeps the rule, Jangan's included.
`TestEveryFortressStructureCanBeReachedOnFoot` walks from a camp to every structure of every fortress.

Guard towers and barricades block at their own event zones too: a tower's zone is its footing and stops
an entering mover always (standing, destroyed or not yet built), and a barricade stops an entering mover
while it stands built and passes once it is destroyed or before it is built. Leaving either never blocks
(#4952).

| Part | Bandit (real inputs) | Hotan (real inputs) |
| --- | --- | --- |
| Regions | 16 (`RN_FORT_BIJEOKDAN`, sectors x 77-80, z 67-70; they already exist natively and are replaced) | 40 (`RN_FORT_HOTAN`) |
| Zones | 43 | 52 |
| Characters | `STRUCTURE_FORT_STONE_BJ_01`, `STRUCTURE_SMALL_GATE_BJ_01` in `characterdata_290000.txt` | `STRUCTURE_BIG_GATE_HT_01`, `STRUCTURE_FORT_STONE_HT_01` in `characterdata_300000.txt` |
| Gates | 8: two in the field, three into the fortress, charge, glory, revival | 10: three in the field, four into the fortress, charge, glory, revival |
| Pulleys and banners | 2 and 8 | 3 and 12 |
| Staff | `NPC_CH_FORTRESS_MANAGER2`, `_BATTLEAIDE2`, `_SMITH2` (v1.188 stands no `_TRAINER2`) | `NPC_KT_FORTRESS_OFFICIAL` (in Hotan town), `_MANAGER`, `_BATTLEAIDE`, `_SMITH`, `_TRAINER` |
| Registration | siegefortress id 6, fee 500,000, tax targets 96; world-map page 1002 | siegefortress id 3, fee 1,000,000, tax targets 63; world-map page 1003 |

The Hotan off path is exact. It removes every row the marker (`.opensro-hotan-fortress.json`) names, and
puts back the native bytes of every file it replaced. A marker is written before the first change, so a
run that stops partway still leaves the off path what it needs. The Bandit off path
(`.opensro-bandit-fortress.json`) is the same, and puts back the native bytes of the 16 sectors it
replaced.

`apps/server/internal/game/action/later_fortress_war_e2e_test.go` plays each fortress's war on a tree built
with it: the guild applies at the town's official, walks through every gate, breaks the towers and the
stone, revives, works the pulleys and upgrades a gate. It also checks that everything stands on a floor.

The fortresses then run on the port's existing fortress line. The authority catalog binds each siege world
to its fortress by the world's first string column, `appendFortressStructures` stands each zone's default
structure, and `enterworld.siegeFortressRows` carries the rows to the client's fortress list in id order
(Jangan 1, Hotan 3, Constantinople 4, Bandit 6).

## Decisions recorded

These are inferences and port choices, not native evidence:

- **Two Bandit model paths no client ships.** The Bandit structure rows name `fort_stone_bj.bsr` and
  `small_gate_bj.bsr`. Neither is in the `Data.pk2` of v1.150, v1.188, v1.657 or v1.696. Each client ships
  the fortress's own models under other names:
  - **Fort stone:** every client ships exactly eight fort stones (`bd, ct, dw, er, hd, ht, ja, sk`) for
    exactly eight siege worlds (`INS_FORT_BJ, CT, DW, ER, HM, HT, JA, SK`). The two "-dan" fortresses
    carry the "d": Bijeokdan's stone is `fort_stone_bd`, Heukmakdan's `fort_stone_hd`.
  - **Gate:** `Bldg\guild\bj\` holds one gate, `big_gate_bj.bsr`. The later maps' `object.ifo` (v1.188,
    v1.657 and v1.696 alike) places it as object 1979. The Bandit rows author no big gate, only the
    small one.

  Only the drawn model changes. If a source ever ships the authored file, the import stops and asks for
  the mapping to be removed.
- **One misfiled model.** Hotan's big gate names `Bldg\guild\ht\big_gate_ht.bsr`, but both clients ship
  that file in `Bldg\guild\hotang\`, beside the fortress's bridge, plaza and castle gate. The import uses
  the file where it is shipped.
- **Unparsable shipped models pass.** The v1.188 sectors place models the dependency reader cannot parse.
  These are v1.150's own `tre_bamboo04.bsr` and the palms that stage 1 already copies into every variant.
  The walk lets through only files the variant already ships. A missing file, or an unparsable one that
  only this walk brought in, stops the build.
- **The Bandit fortress shares Jangan's official.** v1.188 stands one `NPC_CH_FORTRESS_OFFICIAL`, at
  Jangan's fortress, and both siegefortress rows name it.
- **Identities.** One importer per shard file: 290000 is the Bandit fortress's and 300000 Hotan's. Both
  allocate after Roc, so their structure identities stay above every earlier layer's rows. They are kept
  in the marker across rebuilds.

Every fortress switch is registered in `shardsettings` and described on the public rules page. None is a
catalogue setting, because the catalogue publishes no fortress state.
