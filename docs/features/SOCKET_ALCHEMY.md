# Socket alchemy

Later-native content behind one switch (#3911): the v1.188 server's rules with the v1.696 client's items.
v1.150 has no sockets, so off is native.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_SOCKET_ALCHEMY` | Build and server | off | The build stages the 54 socket stones with the skills they name, the Magic Stone of Sockets and the Destruction Rondo from the v1.696 client. The server makes, fills and clears sockets and lends the stones' skills. A server switched on over a build without the stones or their skills refuses to start |

## Rules

- Weapons and chest pieces have up to three sockets. A row that names no count follows the v1.696 table:
  three, except on starter gear and fortress weapons, which have none.
- A Magic Stone of Sockets makes one socket. A Destruction Rondo clears one and destroys its stone. Both
  work at once.
- A socket stone fills a made, empty socket after the same wait as a strengthening. Moving either item,
  cancelling, dying or leaving stops it with nothing used.
- The stone's level is the lowest of three even picks among the levels its group has (three or five).
- A stone names the kind of item and the lowest degree it fits. An item cannot hold the same stone twice.
- Every step succeeds and costs no gold. The item must be in the bag, outside any stall or exchange.

## What a stone lends

The stone and its level name one skill. The wearer has it, without learning it, while the item is worn and
not broken. The socket keeps the skill's id, so nothing has to be updated when the item moves.

| Stone | Kind | Effect at the highest level |
| --- | --- | --- |
| Gold (`GOLD`) | Always on | Up to 15% more gold from monsters, never from uniques |
| Lethality (`CRITICAL`) | Always on | 15% more critical rate |
| Skill points (`SP`) | Always on | Up to 15% more skill experience from monsters |
| Berserk time (`HWAN`) | Always on | Berserk lasts up to 10 seconds longer |
| Damage return (`DMRETURN`) | Always on | An attacker takes back up to 65% of the damage a block stopped |
| Mental (`MENTAL`) | Always on | A cast that cost MP has up to a 35% chance to make the next one cost none |
| Weakness (`CS`) | Always on | An attacker within 5 metres that hurts the wearer has a 20% chance each of less physical defence, less magical defence and being frozen |
| Rapidity (`ER`), hit rate (`HR`) | Used | Raises evasion or hit rate for a short time |
| HP (`HPI`), MP (`MPI`) | Used | Raises the maximum for a short time |
| Iron Wall (`AR`) | Used | Absorbs 99% of damage for up to 12 seconds, every 10 minutes |
| Healing (`HEAL`) | Used | Heals up to a share of the wearer's own maximum HP, every 5 minutes |
| Block (`BL`) | Used | 25% more block rate for 20 seconds, every 5 minutes |
| Freedom (`ACTIONON`) | Used | Up to a 95% chance each to cure slow, sleep, root and stun, every minute, also while asleep or stunned |
| Stealth (`HD`) | Used | Hides for up to 60 seconds |
| Knockback (`KB`) | Used | Up to an 80% chance each to push back the selected enemy player and up to four more within 3 metres, every 3 minutes |
| Speed walk (`FW`) | Used | Moves the wearer to the chosen point |
| Transformation (`CM`) | Used | Fills a mask from a dead ordinary monster up to level 100, 105 or 120, every 30 minutes |

Two gold stones do not add up: the higher bonus counts, whatever the socket order. With the switch off a filled
socket stays saved but lends nothing.

The gold rule for uniques is the stone's own text. The v1.696 client only shows these effects, so the port
reads the skill rows as it reads every other skill: the second word of `cr` is a percentage of the critical
rate, as it is for `hr`, `er`, `hpi` and `mpi`. The unit of `hwit` (6, 7, 10) is inferred to be seconds, the unit
of the Energy of Life scroll's extra Berserk time. A used skill keeps its own cooldown, which an item swap does not clear.

The damage return stone's text only says that it reflects damage on a successful block. Its three numbers are read as the
physical share, the magical share and the range (10 metres), the order of the Warrior's damage return, with no chance to
roll. The share is taken from what the hit would have dealt, before a champion's or giant's damage bonus. A hit that has no
physical or magical part (on a transformed player or with a fortress weapon) returns nothing. The free spell keeps its HP
cost and its cooldown, needs the stone worn when it is cast, and is forgotten at logout. Aura upkeep neither uses it nor earns it.

The weakness stone authors the range word of the Warlock's Scream Mask and status blocks every skill can carry, so it takes
that skill's path with the wearer as the caster. The lower levels have a 5% and a 10% chance, and only the highest freezes.
A hit that is blocked or fully absorbed gets no answer. While a Scream Mask protects the wearer, the mask answers instead.

The knockback stone's skill needs an enemy player as its target and names no range. Its text says the enemies around the
wearer, so the target must stand within the 3 metres the skill authors. It pushes five metres, does no damage and leaves
the monsters around alone; it cannot be used on one.

The transformation stone's skill is the Rogue's Monster Mask (`mcap`) with the same target rules and no MP cost. It fills a
mask item of its own, which transforms the user for 10 minutes instead of 15. The build stages that mask and points the
stone's skill at the id the mask got (`point_at_mask` in `scripts/content/socket_stone_items_import.py`).

## Storage and wire

A socket is saved in the item's own row (`sockets`, store schema 104), so it follows the item through drops,
storage, trades, the Market and the buyback list. An older server cannot open a schema 104 store. An item
body carries its sockets only when it has one, marked by bit 27 of the reference word; every other body is unchanged.

An item body names a stone by id and level alone. The entry blob lists the stones (`socketStones`: id, name, icon and the
skill of each level) so the client can also name those on other players' items. The tooltip has one line for each made socket.

## The Socket page

The Alchemy window has one more tab on a shard that lists its stones (`runtime/ui/hud/socket-page.ts`). A piece of
equipment from the bag goes in first, then a socket is chosen. Make uses a Magic Stone of Sockets from the bag. A socket
stone, and Remove, are asked about before anything is sent, as both use up a stone for good. Putting a stone in takes
four seconds and can be stopped. The columns and art follow the v1.696 page (`res_ui/nifenchantwnd_re.2dt`); its rows are
closer together to fit this client's window.

## Using the skills

Right-click worn equipment that lends a skill to open a column beside it. As in the v1.696 client, the column shows
one slot for each made socket (`runtime/ui/hud/socket-skill-hud.ts`). Right-click an active skill to use it or drag
it to the hotbar. Right-click the item again to close the column. Double-clicking still takes the item off.

The tooltip offers the column only while it can show a skill. Right-click takes the item off if it is broken,
has only empty sockets or holds only stones the shard no longer publishes. Turning socket alchemy off preserves
the saved stones and restores ordinary right-click behavior.

The hotbar keeps a lent skill's place when the item comes off, but a press does nothing until the item is worn again. The
one rule of what may be cast without learning it is `foundation/gameplay/lent-skills.ts`.

## Where the stones come from

The two Alexandria accessory shops sell seven kinds at their lowest grade E for the v1.188 prices, 50,000 gold (gold, HP, MP,
mental) or 100,000 gold (hit rate, rapidity, healing), and the Magic Stone of Sockets for 100,000. That needs
`SRO_ALEXANDRIA` in the build. No shop sells the other stones or the Destruction Rondo.
[Crafting](CRAFTING.md) makes the four lower grades of six other kinds.
