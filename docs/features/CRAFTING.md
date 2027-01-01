# Crafting

Later-native content behind one switch (#4575): the v1.696 client's Craft window and its recipes for socket stones.
v1.150 crafts nothing, so off is native.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_CRAFTING` | Build and server | off | The build stages the recipe tables, their texts and the Artisan's Magic Stone. The server teaches the recipes, sells the stone and crafts. Needs `SRO_SOCKET_ALCHEMY`; the build refuses without it. |

## Recipes

- The three accessory shops of Jangan, Constantinople and Hotan each teach 24 recipes: four grades of six kinds of
  socket stone. The three lower grades are free, the fourth costs 80,000 gold.
- A recipe asks for a character level: 20, 24, 64 and 101. The last one waits for a higher level cap.
- The later client also has recipes for a gold stone that no NPC teaches. They are left out.

## Making a stone

- A piece takes one alchemy element of the recipe's grade and some Artisan's Magic Stones. The same shops sell the
  stones for 10,000 gold.
- Each piece takes its materials and rolls its own chance after one second. A failed piece uses its materials up.
- One request makes up to 250 pieces. Stopping keeps the finished ones and takes nothing for the piece in hand.
- Dying, leaving, a full bag or a missing material ends the batch. So does putting another material in a chosen slot.

## The windows

`runtime/ui/hud/craft-windows.ts` draws the later client's three layouts on either interface.

- **An NPC's lessons** (`making_npc_ui4_treeview`): "Learn Recipe" in its talk menu. The price is asked first.
- **Recipes** (`making_recipe_treeview`): what the character knows, a title for each page. The Features menu opens it, and the Craft row of
  the v1.696 menu.
- **Craft** (`making_item`): with the bag beside it. A material goes in by a drop, a double click or Ctrl+click, and a
  click takes it out. Closing the window stops the batch.

## Port choices

- The three lower grades take the ordinary Artisan's Magic Stone. The later client sold another one for coins this game
  does not have.
- Elements of one degree share a line, which counts the kind the bag has the most of. The later client adds all four
  together, though a piece takes only one kind.
- Closing the Craft window stops the batch.

Two more crafts use the same window, each on its own switch: hunters' and thieves' gear
([JOB_EQUIPMENT.md](JOB_EQUIPMENT.md)) and the siege engines ([SIEGE_ENGINES.md](SIEGE_ENGINES.md)), whose recipes wait
between two pieces.
