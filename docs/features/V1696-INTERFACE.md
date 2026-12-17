# v1.696 interface

Port-only, not native (#5118). The Experimental row **v1.696 interface** (Interface tab, Windows section,
`v1696Interface`) draws the HUD and windows of the later v1.696 client in place of v1.150's. The row is off by default;
off, every window is v1.150's and draws exactly as before.

Every piece is a port of the v1.696 client, not a new design: the layouts are the client's own `.2dt` files and art,
published by the build from `Sro-v1.696` (`SRO_V1696_ROOT`, `scripts/vsro/import_v1696_res_layouts.py`), and the
positions code places are traced in `sro_client.exe`. The server is unchanged: a v1.696 window that needs a request the
v1.150 wire does not have stays disabled or hidden unless the shard advertises the corresponding extension.

## Switching it

- **Experimental window:** Interface, Windows, **v1.696 interface**. It applies at once.
- **Address bar (developers, not in beta builds):** `?v1696ui=1` turns it on, `?v1696ui=0` turns it off. The platform
  saves it as the ordinary option at boot.

## What is ported

| Area | v1.696 pieces | PR |
| --- | --- | --- |
| Under menu bar and menu | `CNIFUnderMenuBar`, the menu popup (Craft and Title rows disabled, Collection book live when the shard runs it), the 16 px lift of chat, COS and party floor | #5225 |
| Extended quick slots | bar 1 pages 41-80 and bar 2 (slots 81-120) | #5225 |
| Minimap, player gauge, target | `CNIFMinimap`, `ifplayerminiinfo` / `ifpetminiinfo` with the job emblem, the 236 px target frames, the player target menu | #5259 |
| Party | `CNIFPartyMainWnd` (normal party; appoint wired to 0x706E, union tab hidden), party summon | #5259, #5218 |
| Chat, alarms, options | the v1.696 chat window and command helper (`/whisper` only), alarms and notifications, the option window | #5253 |
| Guild and community | the guild window, friends and block lists (the note tab keeps the v1.150 letter page) | #5193 |
| Macro, auto potion, events | the macro and auto potion windows, attendance | #5215 |
| Mall, market, arena, pet | stall network and buy box, mall dialogs, gacha select, COS info, arena strip | #5192 |
| Other windows and lobby | return scroll, world map, exchange, login and character select screens | #5212, #5218 |

## What stays v1.150

- The compact (touch) HUD layout and the fonts.
- Windows with no v1.696 counterpart the server can drive: the enchant window keeps the v1.150 alchemy window, the
  open market keeps the consignment window, the renewal item mall keeps its own window.

## Second quick slot bar

v1.696 keeps 120 quick slots on the server; the port's server keeps 51 (`QuickSlotCount`). Slots 51-120 are stored in
the browser (`localStorage`), per character, so they do not follow the player to another browser or device. Clearing
site data clears them.

## Not ported

The pieces below need server systems v1.150 does not have. Each is listed in the umbrella issue #5118, which tracks
them:

- union party and party modes; the party matching hover card
  (party leader appoint is ported: later-native 0x706E + type-9 delegate; also offered on the v1.150 party chrome)
- server-side storage of quick slots 51-120 and ext bar 1 pages 2-4
- fatigue, crafting, secondary password, job choice, relic and expert-skill equipment slots
- the v1.696 mailbox, guild introduction, GP and guild history, remote guild storage, friend groups, refusal categories
- title window, event word, quest reward window, shrine reputation, survival PvP arena, fellow pet window
- web item mall, silk received list, magic lamp, in-game survey and other later-only alarms
- the chat command helper's other twelve rows, the +8 reinforce centre message, later buff icons

## Party leadership

The beta shard enables `SRO_V1696_SOCIAL`. With the setting absent or off, a vanilla shard has no appointment handler and the original leader succession rule still applies.

In the later window, select a member by name, then click **Appoint**. In the classic window, target the member and click **Appoint** beside **Summon**. Check the name in the confirmation. Only a connected player in your party can take over. Leadership moves without changing the loot rotation or join order. The old leader?s Party Matching listing closes and the new leader can list again.

This setting also enables the later Party Matching member card. Right-click a listing to see the displayed names, races, levels and two masteries. The public card omits precise positions, guilds and character IDs.
