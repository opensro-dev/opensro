# Clothing and jewelry exchange

Port-only, custom. A town's protector trader (`NPC_<town>_ARMOR`) swaps a piece of clothing or jewelry made for
another race or gender for the same piece made for the character that carries it, for gold. The original game has no
such service, so the switch is off by default.

## Settings

| Setting | Read by | What it does |
| --- | --- | --- |
| `SRO_GEAR_EXCHANGE` | Server | `on` gives the protector traders the "Exchange clothing and jewelry" row. Off (the default) leaves them native |
| `SRO_GEAR_EXCHANGE_PRICE` | Server | Replaces parts of the default price, as `base=20000000,share=10,min=5000000,max=1000000000,accounts=20,normal=50,jewelry=100`. Any subset may be named. A malformed value stops the boot while the switch is on |

## The swap (`action/gearexchange.go`)

The trader lists the clothing and jewelry in the bag that the character's race or gender cannot wear, with or without a
seal. Jewelry has no gender, so only the race counts. Equipped pieces, weapons and shields are not listed. A click asks
yes or no with the fee; yes takes the gold and changes the piece in the same bag slot.

Only the item's reference changes, as with the Armor Switch Scroll ([SWITCH-SCROLLS.md](SWITCH-SCROLLS.md)). Plus, blue
options, white stat rolls and binding stay. The clothing kinds pair as the scroll pairs them: garment with robe,
protector with light armor, armor with heavy armor.

The two races author slightly different base stats for one piece, so the same roll gives slightly different numbers after
a race swap. A gender swap changes none. Durability is lowered to the new piece's maximum when it is above it.

The swap is refused, and nothing is taken, when the gold is short, the piece moved or changed since the question, or a
trade or stall is open.

## The fee (`game/gearexchange`)

The Star fee of a level 101 piece is a share (10 %) of the gold the middle active account holds, its warehouse included,
between a floor (5,000,000) and a ceiling (1,000,000,000). An account is active when it entered the world in the last 14
days. The reading comes from the economy snapshot, which runs every `SRO_ECONOMY_SNAPSHOT_HOURS` (6 by default), so the
price moves when the shard's gold total does.

- The median is used so that one hoard does not move everybody's price.
- A fixed base (20,000,000) stands in while fewer than 20 accounts are active, and when the snapshots are off.
- After a start the traders offer nothing until the first snapshot is taken (a minute, or the next interval if it
  fails). Otherwise every restart would open a time in which the base undercuts the real fee.
- Moon costs two times and Sun four times the Star fee.
- A piece without a seal costs a part of the Star fee (`normal`, 50 %).
- Jewelry costs a part of what clothing of the same seal and level costs (`jewelry`, 100 %).
- A lower level pays in proportion to the gold a normal monster of its level drops.
- The fee a question names is the fee taken, even when a snapshot moves the price meanwhile.

The gold leaves the game. The ledger books it as `gear_exchange_fee`, a burn.
