# Small features

Short notes for features that need no guide of their own.

## Grab pets

Summon the pet from its inventory item, then open its Info command in the pet
command bar. The same window provides Basic Info, Inventory, and Setting.

### Using the window

- Basic Info shows the saved pet name (or No name), remaining rental time, and
  the retail no-stats message. Grab pets do not level or fight.
- Inventory holds the pet's collected items. The initial bag has 28 slots.
  Drag items between the pet bag and player inventory to transfer them. The
  existing inventory authority validates capacity and stack limits.
- Setting has Grab function ON/OFF, Grab only my items/Grab all items, and
  Gold/Equipment/Other items. Confirm saves the selection; Cancel restores
  the last saved selection. New pets initially have grabbing OFF, as in the
  provided reference. Turn it ON and Confirm to start collecting.

Pets follow independently of whether auto-grab is enabled. Following and
pickup approach use the server's terrain and wall checks. Items go into the
pet bag; gold credits the player's gold balance without occupying bag slots.
Only legally available drops can be picked: All items does not override a
different player's temporary ownership reservation. Party-shared drops honor
the existing party pickup rules. Quest-special drops are excluded.

The bag, name, and settings remain attached to the summoner item when the pet
is dismissed or the player logs out. A full pet bag disables automatic pickup;
clear space and enable grabbing again. Expiry dismisses the pet and keeps its
stored items. Lease renewal restores access to that same pet.

Summoned item icons show the retail animated edge; dead or expired item icons
have the retail blue wash. As in the original server, monsters ignore grab
pets (their hostility check refuses a grab pet first), so direct and area
monster attacks cannot damage them.

One server option is port-only and off by default; the game server reads it
once at startup. Set `SRO_PET_PACING=1` to move grab and growth pets at 80% of
their run speed; walking and mount speeds are unchanged, and the native follow
and battle speed rules still compare the unpaced speed. Unset, pets move at
their native speeds.

Pet bag pages are port-only and on by default (five pages of 28 slots), one
setting per pet kind: `SRO_GRAB_PET_INVENTORY_PAGES` sizes a grab pet's bag and
`SRO_TRANSPORT_PET_INVENTORY_PAGES` a transport's cargo bag. Each takes `on`
(five pages), `off` (native: 28 slots for a grab pet, the authored size for a
transport) or a page count from 1 to 9; any other value stops the game server
at startup. A kind left unset follows the older shared `SRO_PET_INVENTORY_PAGES`
(`on` or `off`, default `on`). A bag is only ever raised, when the pet is
summoned or restored: a lower setting never shrinks a bag or removes an item.

### Clock of Reincarnation

Right-click the clock to arm the retail yellow cursor (A6), then left-click
a previously summoned grab-pet item in your bag and confirm Yes. Escape or
right-click cancels targeting without consuming the clock. The
standard ITEM_COS_P_EXTENSION adds 28 days; ITEM_COS_P_EXTENSION_1D adds one
day, using the retail item parameter in minutes. A valid use consumes one
clock and adds time to max(current expiry, now). It preserves the pet name,
settings and stored items; a dormant pet stays dormant until summoned.

The clock accepts grab pets only. Clicking any occupied item slot opens the
confirmation; confirming an unsuitable item produces the native chat refusal
without sending an item-use packet. Grass of Life requires a dead attack pet
and cannot renew a grab pet. Grab pets retain their native target health gauge
but ignore periodic damage and resource debits. Rental expiry still dismisses
them. Renewal changes rental time without resetting health or mana.

## Pet owner nameplates

Every companion whose spawn carries an owner name (attack and loot pets,
trade transports, guild companions) shows that name on a separate, centered
row 20 pixels above its own name, while the Options window's "Monster
names" box is on. With the box off the row is hidden, even on a hovered
pet. The row also follows the pet's name visibility (distance, hidden pets,
ridden companions). Pet status bars stack above the owner row, and drop
back to their usual height when the row is hidden.

The row copies the visible owner's current name color, including party and
special character colors. If the owner is outside the visible entity set,
the spawn's owner name still appears in white. The pet's own name retains
its existing color. Joining, leaving, or dissolving a party updates the
label through the existing entity snapshots; no server or protocol change
is required.

## GM training dummy

Enable `SRO_GM_TRAINING_DUMMY=on` and restart the GameWorld. It defaults to
`off`; the Nomad variable is `gm_training_dummy`. Refresh/reconnect the browser
after enabling it so it receives the new reference catalogue.

As a GM, open the console with **Shift+`** and enter:

```text
/TRAININGDUMMY 21
```

The number is the dummy's level, from 1 to 140. Omitting it spawns level 1.
It appears at your position. Step aside before selecting it.

- Uses the existing wooden Mangnyang body, named **Training Dummy**.
- Has 100,000,000 HP, zero defense and zero elemental resistance.
- Never walks, chases or attacks. Knockback/knockdown cannot displace it.
- Accepts damage, freeze, stun, poison and other normal combat statuses.
- Can die, including through execute, but awards no EXP, SP, loot, berserk
  charge or quest-kill progress. It has no nest or respawn.
- Select it and use `/MOBKILL 1` to remove it. A server restart also removes it.

The native GM command also works:

```text
/LOADMONSTER MOB_GM_TRAINING_DUMMY_021 1 NORMAL
```

For a clean Blizzard test, cast once and order **Follow** immediately after
the initial hit. Keep the target within the storm circle. Expected result:
one initial hit followed by three yellow damage ticks, one second apart.
The dummy does not test pet survival or effects requiring incoming damage.

This is a GM test tool, not a normal monster or a replacement for live combat
balance tests. Original monster references and game archives remain unchanged.

## Beta mastery allowance

The game-world operator switch `SRO_BETA_MASTERY=on` gives both Chinese and
European characters a **5,000 total mastery-level budget**. This is an explicit
beta policy, not a native rule. Individual mastery ceilings, character-level
requirements, skill prerequisites and SP prices remain unchanged.

It is off by default (native, owner 2026-11-13). To turn it on, put `on` in
`<state-dir>/beta-mastery.txt` (`apps/server/.state/cluster/beta-mastery.txt`
with the default layout) and deploy normally. The deployer passes this
persistent setting to the Nomad job's `beta_mastery` variable; it survives
future releases. Put `off` in the same file, or remove it, to keep native
limits. An empty or invalid file refuses deployment. For a directly launched binary, unset
`SRO_BETA_MASTERY` or set it to `off`, then restart. Native total allowances
are Chinese **300** and European **min(2 × character level, 240)**.

### Early beta characters

`SRO_BETA_MASTERY_EARLY=on` (port-only, not native; owner 2026-11-18, #3551)
keeps the 5,000 budget for characters created before the native totals went
live (2026-11-14 13:57 UTC, `enterworld.EarlyBetaCutoff`). Characters created
since train under the native totals. On that day 416 of 1,218 live characters
were over their native total, most of them fully trained, and could not raise
any mastery. The character's server-stamped `createdAt` decides; a character
without a readable one is native. `SRO_BETA_MASTERY=on` still gives everyone
the budget and wins over this switch. Off (the default) is native for all.
The closed beta now sets the early exception **off**. With
`SRO_BETA_MASTERY_REBUILD=on`, the server checks early builds after
acquiring the shard and before admission. Only over-budget builds are
reset. Paid ranks and mastery costs return as SP. Basic skills and stat
allocations stay. The character gets one optional bound Stat Recall
scroll. Leave a bag slot free at restart if the first grant had no room.
A receipt and the character update commit together. Turning the switch
off prevents future repairs and does not undo a committed reset.
See [Beta fair play](BETA-FAIR-PLAY.md) for the rehearsal and rollback.

The game world reads the switch once at startup and publishes its override
with every world-entry bootstrap. The browser skill window uses that value;
there is no separate client build flag. Missing configuration uses the existing
native display calculation, including level changes.

Changing the switch does **not** delete learned masteries, skills or spent SP.
A character above the native total can still enter the game, but further mastery
training is refused until the total is within the restored allowance. An official
launch character reset, if desired, is a separate operator decision.

## Item links in chat

Port-only, not native: the original client has no item links. While typing
a chat line (or a Global Chatting line), hold Alt and click an item in the
inventory window (bag, worn equipment or costume), your own open storage, or
the pet's bag. The guild's storage cannot be linked. The line shows `<Name +N>` where the link sits; Backspace removes
the whole link. Readers hover the name in the chat log to see the item's
tooltip exactly as it was when the line was sent: plus, stats, blues and
durability.

- One link per line. A second Alt+click replaces the first.
- Every channel typed in the chat input carries links (All, whisper, party,
  guild, union) and so does the Global Chatting window; the audience is the
  channel's own. Stall chat does not carry links.
- The server reads the item itself from the sender's character, so a link
  cannot show an item its sender does not hold. A link to an item that moved
  before the line was sent is dropped and the line goes out as text.
- Without a chat line being typed, Alt+click keeps its usual effect (bag to
  pet with the pet window open), and Shift+click still splits a stack.
- The website's public chat feed and the staff chat log store the line as
  text with `<Name +N>` in place of the link.

Settings:

- Server: `SRO_CHAT_ITEM_LINKS` (default `off`; off is the native text-only
  chat) and `SRO_CHAT_ITEM_LINKS_PER_MESSAGE` (default 1, at most 8, read at
  boot).
- Client: Experimental window, Chat tab, "Item links in chat" (on by
  default). Off inserts nothing and shows received links as plain text.

## Quick fuse

In the original client, pressing Fuse in the alchemy window first plays a short
preparation effect (about 0.8 s, sixteen 50 ms cells) and sends the attempt
only when it ends; Fuse then ignores presses until the result effect has played.
That is the default here.

`SRO_QUICK_FUSE=on` (port-only, off by default; read at startup and sent at
world entry) makes Fuse send the attempt on the press and take the next press as
soon as the result arrives. The result effect still plays, and a press while an
attempt is still out is ignored, as before. The server's reinforcement and its
success rates do not change. This shard deploys it on.

## Storage pages

Natively a storage keeper's warehouse holds 5 pages of 30 slots (150), and
guild storage opens at guild level 2 with 1 page and grows a page a level to 4
pages at level 5.

Two port-only settings raise them, read once at startup; unset or `off` is
native:

- `SRO_STORAGE_PAGES=<5-8>`: the account warehouse's pages.
- `SRO_GUILD_STORAGE_PAGES=<4-8>`: guild storage's pages at level 5. The lower
  levels keep the native proportion, rounded up: `8` gives 2, 4, 6 and 8 pages
  at levels 2 to 5. Level 1 still has no guild storage.

Eight pages (240 slots) is the most either can hold: the storage list carries
its capacity, row count and every slot number in one byte each. A raised
account warehouse is saved at its new size and never shrinks, so lowering the
setting later never strands an item. This shard deploys 8 for both.

## One-day character deletion

Port-only, not native. `SRO_QUICK_CHARACTER_DELETE` (shard setting, default
`off`; our shard `on`, owner 2026-11-27) shortens the wait before a deleted
character is archived from the native seven days to one day. The store owns
the window (`store.DeletionWindow`); the reaper and the character list read
it, and the list sends `deleteMaturesAt`, so the select screen's countdown
spans the same day. A client that gets no `deleteMaturesAt` (an older
server) counts down the native seven days. Every row also carries
`deletionWindowHours`, so the warning before the player confirms names the
real wait instead of the shipped "7 days". Off is native.

## Berserk looks

Port-only, not native. The later Magic POP pays three scrolls that change how a
character looks in Berserk: a panda, a penguin and a white tiger
(`ITEM_ETC_WHAN_LOOK_CHANGE_C_*`). `SRO_BERSERK_LOOKS` (shard setting, default
`off`) lets players use them; off, they cannot be used.

- A scroll puts a one-hour row on the buff bar (the length is the item's own).
- While it runs, every Berserk wears the suit instead of the plain Berserk body.
- Another scroll replaces the look that is running, as the later client's own
  text says. A scroll cannot be used while Berserk is active.
- The server tells everyone who wears which look with the port-only `0x3FE5`
  frame (`action/berserklook.go`): u32 object id, u8 look
  (1 panda, 2 penguin, 3 white tiger, 0 none).
- The suits come from the v1.696 client and are published only by a build that
  imports the Magic POP (`SRO_MAGIC_POP_V1696`). A client without them, and an
  older open tab, shows the plain Berserk.

## Firework shows

Port-only, custom. A player types `/fireworks` and a five-minute show of fifty
kinds of fireworks burns around the place they stand. Everybody within about
280 metres gets the show's own night sky, and the day comes back when it ends.
`SRO_FIREWORKS` (shard setting, default `off`) holds the last day, in UTC, on
which players may start one, as `2027-01-03`. A value that is no date stops the
game server at startup. Off, the line is ordinary chat.

- One place carries one show: nobody starts another within 300 metres until the
  running one is over and the place has rested a minute. If a crowd types the
  command together, the first line starts the show and the others are told
  that one is already running.
- At most six shows burn in the world at once, and one account starts one in
  thirty minutes. A game master is free of the last day and of that wait only.
- No show starts for a dead character, in a dungeon, an instance or an arena, or
  on fortress ground at war.
- The line reaches nobody else's chat, and its answer goes to its writer alone.
- The server sends the port-only `0x3FE6` frame (`game/fireworks/frame.go`)
  with the show's seed, place and age. Every client builds the same show from
  the seed, so a player who arrives late joins it where it is. Each player's
  copy is turned to the way they looked when it began, so the year stands
  before everybody.
- The picture is made on the GPU and the sounds are synthesized in a worker, so
  the show needs no new asset. Options > Experimental > Firework shows turns
  it off for one player.
