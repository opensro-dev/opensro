/*
===========================================================================

store.go - the Battle Arena exchanger and its coin store: identities

Port-only, not native to v1.150 (#3910). The later client's arena
exchanger (characterdata 26791, NPC_BATTLE_ARENA_EXCHANGER, TID 1/2/2)
runs one store, GROUP_STORE_BATTLE_ARENA: a tab group per race
(STORE_BATTLE_ARENA_CH_GROUP1 / _EU_GROUP1), each with one goods tab
(STORE_BATTLE_ARENA_CH_TAB1 / _EU_TAB1) of thirty degree 9-11 rings,
earrings and necklaces (v1.696 refshopgroup 2498, refshoptabgroup
2586/2587, refshoptab 5848/5850, refshopgoods_150.txt).

The shipped tables have neither the exchanger nor the store. The shop
catalogue (commerce/arenastore.go) stocks the two tabs while
SRO_BATTLE_ARENA is on, at tab ids above every authored tab:
ArenaStoreTabs' Offset is added to the largest authored tab id, the
way the Jangan alchemy tabs are numbered (simulation/npcjanganshop.go,
which takes +1..+3), so the roster and the catalogue derive the same id
from their own tables. This leaf owns only the names and offsets both
sides read.

===========================================================================
*/
package battlearena

// The exchanger (the later client's characterdata 26791; the variant
// build stages its row at an identity of its own allocation, and the
// roster resolves it by codename, simulation.ArenaKinds). Its talk
// service is the arena exchanger's (simulation.NpcServiceArenaExchanger,
// 0x22); the store groups below are what it sells.
const ExchangerCodename = "NPC_BATTLE_ARENA_EXCHANGER"

// CoinCodename is the store's currency: the item the v1.188 server
// counts for payment device 1024 (bit 10: its shop token-slot finder
// maps bit index 10 to ITEM_ETC_ARENA_COIN). The v1.696 client
// authors it as itemdata 27465, TID 3/3/5/1 (a shop token).
const CoinCodename = "ITEM_ETC_ARENA_COIN"

// The store group and tab group labels (the v1.696 refshopgroup and
// refshoptabgroup rows' string symbols).
const (
	StoreGroupCodename          = "GROUP_STORE_BATTLE_ARENA"
	ChineseTabName              = "STORE_BATTLE_ARENA_CH_TAB1"
	EuropeanTabName             = "STORE_BATTLE_ARENA_EU_TAB1"
	ChineseGroupLabelSymbol     = "SN_STORE_BATTLE_ARENA_CH_GROUP1"
	EuropeanGroupLabelSymbol    = "SN_STORE_BATTLE_ARENA_EU_GROUP1"
	accessoryTabLabelSymbol     = "SN_TAB_ACCESSORY"
	arenaStoreChineseTabOffset  = 101
	arenaStoreEuropeanTabOffset = 102
)

/*
================
StoreTab

One synthesized goods tab: its authored name (the commerce catalogue's
key), its label, its tab group's label, and its id's distance above
the largest authored tab id.
================
*/
type StoreTab struct {
	Name             string
	LabelSymbol      string
	GroupLabelSymbol string
	Offset           int32
}

// StoreTabs are the exchanger's two goods tabs in store order: the
// Chinese group first, as the v1.696 refshoptabgroup rows number them
// (2586, 2587). The offsets sit clear of the Jangan alchemy tabs'
// +1..+3 so both features can be on together.
var StoreTabs = []StoreTab{
	{Name: ChineseTabName, LabelSymbol: accessoryTabLabelSymbol,
		GroupLabelSymbol: ChineseGroupLabelSymbol, Offset: arenaStoreChineseTabOffset},
	{Name: EuropeanTabName, LabelSymbol: accessoryTabLabelSymbol,
		GroupLabelSymbol: EuropeanGroupLabelSymbol, Offset: arenaStoreEuropeanTabOffset},
}
