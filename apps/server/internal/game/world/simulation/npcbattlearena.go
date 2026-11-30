/*
===========================================================================

npcbattlearena.go - the Battle Arena exchanger joins the town roster

Port-only, not native (#3910). The v1.150 tables carry neither the arena
exchanger nor its coin store. While SRO_BATTLE_ARENA is on, the exchanger
stands at the one stand the later client's npcpos authors for it
(region 23687, beside that town's arena manager), and its talk offers
the coin store's two tabs (battlearena.StoreTabs) at the ids the shop
catalogue gives them (commerce/arenastore.go): the largest authored tab
id plus each tab's offset, the numbering the Jangan alchemy shop uses
(npcjanganshop.go). Its row is resolved by codename (npcarenakinds.go):
the variant build stages it at an identity of its own allocation, so no
identity is assumed here. The manager is npcstyria.go's.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/world/battlearena"
)

// arenaExchangerGID sits in the arena officer band above the six
// manager stands (arenaManagerGIDBase + 0..5).
const arenaExchangerGID uint32 = arenaManagerGIDBase + 10

// arenaExchangerStand is the later client's npcpos row for the
// exchanger (its characterdata 26791): region 23687 at (1241.35,
// 245.43, 469.28), the only stand it authors.
var arenaExchangerStand = Spawn{RegionID: 23687, X: 1241.35, Y: 245.43, Z: 469.28}

/*
================
arenaExchangerStoreGroups

One store group per race tab group, each holding its one goods tab.
The tab ids and group ids sit above the largest authored ones by the
tab's offset, so the roster and the shop catalogue derive the same id
from their own tables. The group names the exchanger's own reference,
as every authored store group names its NPC's.
================
*/
func arenaExchangerStoreGroups(exchanger uint32, maxTabID int32, maxGroupID int32) []NpcTalkStoreGroup {
	groups := make([]NpcTalkStoreGroup, 0, len(battlearena.StoreTabs))
	for _, tab := range battlearena.StoreTabs {
		groups = append(groups, NpcTalkStoreGroup{
			StoreGroupID: exchanger,
			Tabs: []NpcTalkStoreTab{{
				TabID:            maxTabID + tab.Offset,
				LabelSymbol:      tab.LabelSymbol,
				GroupID:          maxGroupID + tab.Offset,
				GroupLabelSymbol: tab.GroupLabelSymbol,
			}},
		})
	}
	return groups
}

/*
================
appendArenaExchanger

Appends the exchanger at its authored stand while the Battle Arena
switch is on; off, the roster is exactly as authored, and with no
exchanger row resolved nothing is appended (the boot refuses that case
first). An authored row of the exchanger at that stand serves instead.
Its services and talk capability resolve from its codename and the
store groups, like every authored shop's.
================
*/
func appendArenaExchanger(roster []NpcDef, byCodename map[string]npcWorldRef, lookups worldNpcLookups,
	maxTabID int32, maxGroupID int32) []NpcDef {
	if !battlearena.Enabled() {
		return roster
	}
	ref, ok := byCodename[battlearena.ExchangerCodename]
	if !ok || standOccupied(roster, ref.codename, arenaExchangerStand) {
		return roster
	}
	npc := newWorldNpc(ref, arenaExchangerGID, arenaExchangerStand, lookups)
	npc.NpcTalkStoreGroups = arenaExchangerStoreGroups(ref.refObjID, maxTabID, maxGroupID)
	npc.Services = ResolveNpcServices(npc)
	npc.TalkFlags = ResolveNpcTalkFlags(npc)
	return append(roster, npc)
}
