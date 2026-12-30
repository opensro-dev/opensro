# Job equipment

Later-native content behind one switch (#4575): the v1.696 client's own gear for hunters and thieves. v1.150 gives a
job a suit and nothing else, so off is native.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
<<<<<<< HEAD
| `SRO_JOB_EQUIPMENT` | Build and server | off | The build stages the gear, its materials and its recipes. The server serves the recipes, sells the Stone of Dismantling and lets a hunter or thief wear the gear. Needs no other switch. |

**Not finished:** the client has no window to wear a piece in yet, and nothing gives Shining Stones yet. Both follow
under #4575. Keep the switch off until then.
=======
| `SRO_JOB_EQUIPMENT` | Build and server | off | The build stages the gear, its materials and its recipes. The server serves the recipes and sells the Stone of Dismantling. Needs no other switch. |

**Not finished:** a piece cannot be worn yet, and nothing gives Shining Stones yet. Both follow under #4575. Keep the
switch off until then.
>>>>>>> origin/main

## The gear

- Hunters and thieves each have ten kinds of piece: a weapon, six of armour, an earring, a necklace and a ring. Two
  rings are worn, so a full set is eleven pieces. Traders have none.
- Five grades ask for a job level. The later client's levels go to 120 and this game's to 7.
- A piece strengthens physical, magical or both kinds of fighting, in three qualities. That makes 900 items.
- The later client gives them an item class of their own, 3/4. This game's packed type word has no room for it, so the
  build stages them as 3/1/8, a type neither client uses: 1-10 for hunters and 11-20 for thieves.
- The later client calls them manuals, handles, beads and books. They have an icon and no model on the body.

<<<<<<< HEAD
## Wearing it

- A piece has eleven places of its own beside the character's equipment, and a worn one leaves the bag. A new piece
  changes places with the one it replaces; one taken off goes to the first free place in the bag.
- It can be put on and taken off at any time by a member of its job with the job level it asks for. Its stats count
  only while its wearer has the job suit on, so it does nothing outside the caravan trade.
- Its attack, defence and absorption add to the ordinary equipment's. The job weapon is never the weapon in hand: it
  changes neither the attack range nor which skills work.
- It does not wear out, others cannot see it, and nobody can leave a job while wearing its gear.
- Turning the switch off keeps every piece: it can still be taken off, but not put on.

=======
>>>>>>> origin/main
## Making a piece

- The Craft window ([CRAFTING.md](CRAFTING.md)) lists 100 recipes, one for each piece of each grade, on six pages.
- A piece costs Shining Stones of its grade: 10 for a weapon, 5 for armour, 3 for jewellery. It always succeeds.
- What comes out is one of nine kinds: 60% plain, 30% of the second quality and 10% of the best. Physical and magical
  are equally likely; the kind with both is one in ten.
<<<<<<< HEAD
- Its stats are rolled inside the range of its kind, as a dropped item's are.
=======
>>>>>>> origin/main

## Dismantling

- Three more recipes turn any piece back into Shining Stones: 5 for a weapon, 3 for armour, 1 for jewellery.
- The stones' grade is drawn, not the piece's: 35%, 30%, 20%, 10% and 5% from the lowest to the highest.
- Each takes a Stone of Dismantling. The accessory shops of Jangan, Constantinople and Hotan sell it for 3,000,000
  gold, its price in the later client's item table.

## Port choices

<<<<<<< HEAD
- The later server is not available, so the rules for wearing a piece are this port's. The places, the two movement
  types and the job level come from the later client.
- A later job level of 20, 50, 80, 100 and 120 asks for 2, 3, 5, 6 and 7 here.
=======
>>>>>>> origin/main
- The later client's recipes also ask for a plain piece that its target trading paid. This game has no target trading,
  so a piece costs Shining Stones alone.
- No NPC of the later client teaches these recipes. Everyone knows them.
- The later client's Item Mall had the Stone of Dismantling. Here it costs gold.
- Recipes for a token's stones and the same recipes at a higher job rank are left out.
