# The catapult and the battering ram

Later-native content behind one switch (#4982): the v1.696 client's two siege engines. v1.150 ships their characters,
models, scrolls and icons, but no way to get one and no server rule for it, so off is native.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_FORTRESS_SIEGE_ENGINES` | Build and server | off | The build stages the two recipe scrolls, the five materials, the recipes, and the engines' attack effects and sounds. The server sells them, crafts the engines and lets them into a fortress war. |

## Getting one

- The fortress officials of Jangan and Hotan sell the two recipe scrolls for 500,000 gold each. A scroll is used once
  and teaches its recipe for good. It asks for level 75.
- The guild shops of Jangan, Constantinople and Hotan sell the five materials for 20,000 gold a piece. An engine takes
  ten of each, so 1,000,000 gold.
- The engine is made in the [Craft window](CRAFTING.md), in five seconds and without a chance to fail. Its recipe then
  waits three hours, also while the player is offline. The window shows the time left.
- What is made is a scroll. Using it calls the engine with its player in the saddle.

## In the war

| | Battering ram | Catapult |
| --- | --- | --- |
| Strikes | a fortress's gate | a guard tower |
| Damage | 11,295 - 13,020 | 6,777 - 7,812 |
| Reach | 40 | 400 |
| One hit every | 3 s | 6 s |
| HP | 886,365 | 506,494 |
| Speed, walking and running | 20 / 40 | 30 / 50 |

- Everything else is refused: players, monsters, guards, the fort stone, barricades and headquarters. The catapult also
  spares its own side's towers, and an open gate is left alone.
- An engine can only be called inside a fortress during its war. The scroll stays in the bag when it is refused.
- It is gone when the war ends, when its player leaves the fortress, and when it is destroyed.
- The other side can attack it. In the client it counts as its owner does: an enemy guild's engine needs no Alt.

## How they look

v1.150 has no effect row for either engine, so the build takes the swing, the flying stone, the impact and the sounds
from v1.696 (`scripts/content/siege_engine_effects.py`). Neither model has a stand motion. A stopped engine fades its
walk out and rests in its bind pose, as in the native client.

## Port choices

No later server is available, so these three are inferences. The header of `action/siege_engine.go` keeps them too.

- A hit is a plain draw from the engine's own attack values, as a fortress weapon's is. The usual formula reads a
  character's attributes, and an engine has none.
- The rule that an engine belongs to a fortress at war comes from the later client's refusal texts.
- An engine stays where its rider steps off, like a trade transport.

Two differences from the later client are on purpose. It also takes 1,000 of a coin this game does not have for a
material, so only the gold price is sold. Constantinople's official has no such tab here, so the recipes are
sold in Jangan and Hotan; Hotan's tab comes with its fortress (`SRO_FORT_HOTAN`).

## Turning it off again

With the switch off no engine can be called, and one that stands is gone at once. The recipes a character learned stay
saved. Once players own the scrolls or materials, keep building with the switch on: a client cannot read an item it has
no data for.

`apps/server/internal/game/action/siege_engine_test.go` plays both engines through one Hotan war on a tree built with it.
