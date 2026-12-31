# Awaken Stones

Later-native content behind one switch (#4574): the v1.696 client's Awaken Stones, which turn a piece of gear into one of
the next degree. v1.150 has nothing of the kind, so off is native.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_AWAKEN_STONES` | Build and server | off | The build stages the stones, the upgrade and chance tables and their texts. The server upgrades, and the Alchemy window has an Upgrade page. |
| `SRO_MAX_ITEM_DEGREE=12` | Build | empty (11th) | With `SRO_CAP110_ITEMS` on, the build also stages the 12th degree gear the upgrades make. |

The build refuses the stones when it holds no gear to upgrade to. The lowest upgrade goes from the 11th to the 12th degree,
so the stones need the second setting too.

## The 12th degree gear

`scripts/content/later_gear_import.py` stages the 282 pieces an 11th degree piece can become, from the v1.696 client: the
A, B and C piece of every weapon, shield, garment and accessory of both races, with their models. They need level 101. No
shop, monster or reward gives one, so an upgrade is the only way to them. The later client's elixirs and stones of the 12th
degree are not in the build.

## An upgrade

- The gear is of the 11th degree or higher, and the stone of the same degree and gear type: weapon, protector, accessory
  or shield.
- The later client's table (`refupgradeequipitem`) names what each piece becomes. A few sets also need +3 first.
- An ordinary stone succeeds in 30% of the tries, a special one always. The 15th and 16th degree stones have chances of
  their own (`refitemupgradenreinforceratio`).
- It takes four seconds and can be stopped. Nothing is used up before the end. Dying, leaving or moving a piece ends it.
- A success makes the new piece: +0, no blue options, whole again. Its sockets stay.
- A failure uses up the stone. The gear is unharmed. The later client's line for it, "Upgrade failed. Upgrade item
  destroyed.", means the stone.
- Gear that cannot be repaired, or whose repairs are used up, is refused.

The rules are in `internal/game/item/alchemy/awaken.go` and `awakenrules.go`, the attempt in `internal/game/action/awaken.go`.

## The Upgrade page

The Alchemy window has one more tab on a shard that runs the switch (`runtime/ui/hud/awaken-page.ts`). A piece of gear goes in
first, then the stone: by a drop or a double click. A click takes it out. After a failure both stay for the next try, as
long as stones are left. `runtime/ui/hud/alchemy-pages.ts` owns the pages this window has beyond the original ones.

## Port choices

- The new piece's stat percentages start at 0%. The later client only says that every option except the sockets goes.
- An upgrade takes the four seconds the other alchemy takes. The later client does not show the server's own time.
- The later client switches its sections with buttons beside the window. Here they are tabs, like the original pages.

## Still open

- **Where the stones come from.** The later client's Item Mall sold the four special 11th degree stones for 999 Silk each.
  For the ordinary ones its tables hold only rows that are switched off, and a client does not list what monsters drop.
  A source has to be decided before the switch is used (#4574).
- **A run in a game.** No shard has run the stones yet, and the gear needs a level cap of 101 or more to be worn (#4574).
