/*
===========================================================================

baekryoung12_conversion.go - Baekryoung 12's gem-to-tear conversion

Step 12 of the white-snake chain (baekryoung.go): Baekryong hands
over 100 Ash Gems, and each Sarin Cheon kill burns one held gem
into one Tear of the Sarin Tribe until 100 tears stand. The native
class runs exactly that in its item check, gated on its kill
mission standing: while the tear count is under the goal and a gem
remains, a kill takes one of each side. This file is the port's two
ends of that machine: the acceptance stock (the accept line's own
"Here, take 100 Ash Gems" - it replaces the stock step 11's
completion swept, and abandoning keeps what is left, as the native
bag does) and the kill lane's burn, one gem for one tear per Sarin
Cheon kill for a holder whose tears stand short.

===========================================================================
*/
package quest

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
baekryoung12AcceptanceItems

The gem stock step 12's acceptance grants: none for any other quest.
================
*/
func baekryoung12AcceptanceItems(def *Definition) []inventory.ItemAmount {
	if def.Codename != baekryoung12QuestCodename {
		return nil
	}
	return []inventory.ItemAmount{{Codename: baekryoungItemAshGems, Count: baekryoung12GemStock}}
}

/*
================
noteBaekryoung12Kill

One Sarin Cheon kill for a step-12 holder: burn one held Ash Gem
into one Tear of the Sarin Tribe, while the tears stand under the
goal and a gem remains. The inventory plan and the collection
recompute answer with their frames.
================
*/
func (rt *Runtime) noteBaekryoung12Kill(c *enterworld.Character, codename string) []wire.Frame {
	if codename != baekryoung12MonsterCodename || rt.PlanInventory == nil {
		return nil
	}
	def, ok := rt.Defs.ByCodename(baekryoung12QuestCodename)
	if !ok || activeQuestIndex(c, def.RefID) < 0 {
		return nil
	}
	if captureItemCount(c, baekryoungItemSarinTears) >= baekryoung12CollectCount ||
		captureItemCount(c, baekryoungItemAshGems) == 0 {
		return nil
	}
	rows, updates, err := rt.PlanInventory(c,
		[]inventory.ItemAmount{{Codename: baekryoungItemAshGems, Count: 1}},
		[]inventory.ItemAmount{{Codename: baekryoungItemSarinTears, Count: 1}})
	if err != nil {
		return nil
	}
	c.MissionInventory = rows
	frames := updates
	if refreshed, _ := rt.InventoryUpdater()(c); len(refreshed) > 0 {
		frames = append(frames, refreshed...)
	}
	return frames
}
