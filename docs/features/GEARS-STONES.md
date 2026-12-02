# Optional gears magic stones

Port-only, not native. The default stays v1.150, and the switch below is off by default. The import adds the
later client's leveled magic stones on top of the native tables, joined by codename. Native rows, IDs and
names never change.

The Item Mall no longer lists these stones (owner decision 2026-11-28, issue #3257): the v1.696 client
sells them in no shop, package or price table. Their rows stay imported under `SRO_MALL_CATEGORIES` so
stones already bought stay valid and work in alchemy. No refund or inventory change is made. Premium uses
v1.696's carried Others tab when `SRO_NASRUN` is on, plus Awakening Item while
`SRO_NASRUN_UNIQUE_DROPS` is off. Without the carried tabs, the layout adds only Others for summon scrolls.
It adds no Gears tab. Empty layout tabs and new shops with no remaining tabs are omitted (#4846).
The v1.696 goods import (`scripts/content/later_mall_goods.py`) refuses any package holding a gears stone,
so a later client that listed one still could not sell it for silk.

## Switch

| Switch | Where | Effect |
| --- | --- | --- |
| `SRO_MALL_CATEGORIES` | Build and server | The mall's category layout and the 112 imported gears stone item rows; no stone listings |

The build reads the later client from `SRO_V1696_ROOT` (checked against `scripts/data/v1696_archive_pins.json`).

## What is imported

`scripts/variant/build_alexandria_variant.py` runs `scripts/content/gears_stone_import.py` after the second-hunting-grounds
pass. Behind the switch: exactly the 112 rows `ITEM_ETC_ARCHEMY_LEVEL_MAGICSTONE_<kind>_<degree>` (16 kinds,
degrees 1-7) staged in `itemdata_190000.txt`, under fresh identities above every published row of the merged
item tables, remembered in `.opensro-gears-stones.json` so a rebuild never moves an item. The mall layout
(`commerce/mallcategories.go`) lists none of them.

## Decisions recorded

These are inferences and port choices, not native evidence:

- **No new mechanic.** Each stone is a native magic stone (type 3/3/11/1, the solid kind 3/3/11/7) whose
  Descriptions[0] names a shipped magicoption at its degree, so the native alchemy stone path serves them
  unchanged: no catalog addition, no handler. The shipped table carries every kind's option at degrees 1-12.
- **Admission.** Exactly the 112 codename rows; a missing, miscast or mislabelled row refuses the build
  rather than staging a partial set of usable items.
- **Listing removed (#3257).** The former 30-silk, badged-new listings are gone; the imported item rows stay.
- **Listed once the system they serve stands (#3331, #3456 step 5).** The extension gear and jewel
  of the screenshot epic were searched for in every source this build reads. Sabakun's jewel
  (`ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE`) and the extension gear (`ITEM_MALL_NASRUN_EXTENSION`) stand in
  the pinned v1.696 client's `ItemData_24400.txt` (ids 24397 and 24395), in the VSRO client's
  `ItemData_25000.txt` (ids 24417 and 24415), and in the ISRO-R shard backup's item census. Both serve only
  the Devil's Spirit, so the owner's call (2026-11-12) was to port every prerequisite first: #3348 and
  #3456 built the wearable, the awakening clock and Nasrun alchemy ([NASRUN.md](NASRUN.md)), and now both
  target Premium's carried v1.696 Others tab (`MALL_PREMIUM_NASRUN_ETC`) — only while `SRO_NASRUN` stands
  and their item and tab rows are staged. With `SRO_NASRUN_UNIQUE_DROPS` off, the six Spirits list in
  Awakening Item (`MALL_PREMIUM_NASRUN`). In both unique-drops states, the layout's three summon scrolls
  share carried Others; without carried tabs the layout adds its own Others for the summon scrolls alone.
  The carried mall listings and authored 30-silk jewel offer work independently of the layout.
  With `SRO_NASRUN_UNIQUE_DROPS` on too, Awakening Item is hidden and the jewel is not authored; the mall
  also withholds any other Spirit or jewel package ([NASRUN.md](NASRUN.md)). Both gear and jewel sell
  for tokens on the honor shops' second tabs (step 3b) only with both Nasrun switches on.
- **The Halloween summon scrolls (#3331).** The screenshot's Joon (500 silk) and Firespirits (200)
  summon scrolls for HOT shop > Halloween Exclusive have no row in any source searched: the v1.150,
  VSRO and pinned v1.696 item tables, the ISRO-R shard census (40,691 codenames) and its game-reference
  item tables (whose only summon scrolls are the party scrolls and v1.150's own E050729 family). The
  content archive (#3329) packs world areas, not mall stock, and no pinned archive exists yet. With no
  source row there is nothing to price or summon, so the two stay unlisted; a future pinned source
  carrying their rows would admit them through the summon-scroll pattern `action/summonscroll.go`
  already serves.
