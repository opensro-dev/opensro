/*
===========================================================================

equiproster.go - item references and the equipment roster

===========================================================================
*/

package enterworld

import (
	"opensro.online/server/internal/domain"
	"strconv"

	"opensro.online/server/internal/game/world/monster"

	log "github.com/sirupsen/logrus"
)

// ItemRef is the typed server projection of one v1.150 itemdata row.
/*
================
ItemRef
================
*/
type ItemRef struct {
	DescriptionSymbol string
	Icon              string
	RefObjID          uint32
	Codename          string
	TypeIDs           [4]int64
	NameStrID         string
	Name              string
	// NativeFields is the numeric RefItemData field projection consumed by
	// the browser's native item mirror. Keys are the offset-stable names in
	// itemdataRecordColumns; malformed or absent source cells are omitted.
	NativeFields NativeFields
	// ParamDescriptions retains the twenty authored (Param, Desc) string fields.
	// Native item families interpret these at their own admission boundary.
	ParamDescriptions [20]string
	// AssociatedCharacterCodename is itemdata column 119. For the
	// ITEM_COS_* summoner family it names the characterdata row the server
	// must instantiate. It is a natural-key join, never a client-supplied
	// RefObj id.
	AssociatedCharacterCodename string
	// RefItem+0x530 byte set from Desc2, including native 1/255 sentinels.
	// Nil preserves the exact associated reference without a level suffix.
	SummonLevelThresholds []uint8
	// Skill consumables resolve the same authored Param1 reference as a skill.
	AssociatedSkillCodename string
	// Return-scroll Param3 text (column 123), consumed by the server's
	// return-scroll use.
	ReturnDestination string
	// ReturnTeleport is a THIEFDEN scroll's Param4 text (column 125): the
	// teleport building whose gate it returns to (STORE_TD_GATE).
	ReturnTeleport string
	// Combat is the typed v1.150 RefItemData stat source consumed by the
	// server damage plane. It is separate from NativeFields because Combat has
	// a strict all-or-none
	// loader contract and may not silently coerce a missing combat column.
	Combat *ItemCombatRef
	// VarianceIntMin1c0 is record.varianceIntMin1c0, the fresh-item
	// durability derivation input (client 78BD00 case 0 collapses to it at
	// variance 0, so current = max and the tooltip reads N/N like retail).
	// Pointer so an absent column takes the Node coercion fallback (100)
	// while a present zero clamps to 1.
	VarianceIntMin1c0 *int64
	// NativeMaxStack is the itemdata MaxStack when SRO_STACK_SIZES raised
	// this row's cap (port-only, stacksizes.go); 0 when the row keeps its
	// native cap. Read it through NativeStackCap.
	NativeMaxStack uint16
	// Rent marks an item the Item Mall rents by period (native
	// _RefRentItem: a delivered instance carries a deletion time,
	// issue #4240). TextdataItems joins the built tree's refrentitem
	// onto the row; the native tree writes no such table, so no
	// shipped item is a rental.
	Rent bool
	// SetID is itemdata column 62 (RefItem+0x1ac): the refsetitemgroup id
	// a set piece belongs to, 0 for a piece in no set. The v1.150 rows
	// carry no set ids; only the port-only cap-110 overlay rows do, and
	// the set owner (setgroups.go) reads this only while its flag is on.
	SetID int64
	// DecayTimeMs is itemdata column 13, RefObjCommon DecayTime: how long
	// the item lies on the ground before it vanishes, in milliseconds
	// (180000 on almost every v1.150 row, 1800000 on the trade goods).
	// 0 when the cell is absent or not positive.
	DecayTimeMs int64

	// Equip requirement columns, typed for the server-side equip gates (the
	// native client's full-mask CSOItem_Query_789C60 bits compare the same
	// RefItemData bytes). Absent columns default to their pass values so a
	// degraded textdata load never invents a refusal.

	// Country is media column 14 (native ref[0x27]): 0 China, 1 Europe,
	// 3 = every character (the client 789C60 bit 0x200 wildcard). Default 3.
	Country int64
	// CashItem (column 7), Rarity (column 15) and the CanDrop bits feed
	// the server's drop gates.
	// CanDrop is RefObj m_dwAvailableOPs bit 4 and CanDropOnDeath is
	// bit 14, which the native loader takes from bits 0 and 1 of
	// CanDrop (column 20) after one clamp: a row with CanTrade
	// (column 16) 0 and CanDrop exactly 1 is cleared first, which
	// leaves bit 1 clear either way. CanDrop gates the player's
	// ground drop (action/itemmove.go); CanDropOnDeath gates the
	// death-penalty drop.
	CashItem       bool
	Rarity         int64
	CanDrop        bool
	CanDropOnDeath bool
	// ReqQuadTypes/ReqQuadValues are the four typed requirement pairs
	// (media columns 32/34/36/38 types + 33/35/37/39 values; native
	// +0xc8..+0xd4 types and +0xd8..+0xe4 values). Semantics per the
	// Client 789C60 legs:
	//   type 1     = character level (bit 0x020 vs player +0x820);
	//   type > 0xa = a masterydata ID (bit 0x100 vs the trained level;
	//                EU armor carries 513..518);
	//   types 2/3/4 (job grades) and 0xa (guild level) are tooltip-only -
	//                neither native bit tests them;
	//   -1         = empty slot.
	// Both native legs are ANY-of with an early exit: the first selected
	// slot that passes clears the whole bit. Defaults: types -1, values 0.
	// All four pairs also ride NativeFields as
	// reqLevelType1/requiredLevel + reqLevelType2..4/requiredLevel2..4
	// (itemdataRecordColumns).
	ReqQuadTypes  [4]int64
	ReqQuadValues [4]int64
	// RequiredSex is media column 58 (native ref[0x6b] / +0x1ac, bit
	// 0x040): 0 female, 1 male, 2 = unisex (verified against the shipped
	// itemdata: _W_ avatar rows carry 0, _M_ rows 1, weapons 2). Default 2.
	RequiredSex int64
	// RequiredStr / RequiredInt are media columns 59/60 (native
	// +0x1b0/+0x1b4, bits 0x008/0x010 vs the player STR/INT words
	// +0x834/+0x836). Zero across the entire shipped itemdata; default 0
	// (no requirement).
	RequiredStr int64
	RequiredInt int64
	// MaxDurability is media column 64 (Dur_U / varianceIntMax1c4): the
	// class-level "this item HAS a durability attribute" marker the razed
	// gate (client 789C60 bit 0x004) is conditioned on - native tests the
	// instance attribute blob (+0xc0)[5], which only durability-bearing
	// classes carry. Shipped data: weapons/armor N > 0, accessories 0.
	// Default 0 (no durability concept, gate never fires).
	MaxDurability int64
	// Potion recovery inputs from v1.150 itemdata columns 118/120/122/124.
	// Kept typed and server-only because the browser RefItemData mirror does
	// not consume potion recovery semantics.
	RecoveryHP        float64
	RecoveryHPPercent float64
	RecoveryMP        float64
	RecoveryMPPercent float64
	// Cure fields are the same param stride as itemParamN (column 118+i*2
	// is RefItem+0x29C+i*4). The universal pill (TID4 1) passes
	// +0x2A0, +0x2E0, +0x2C0 as the mask, the chance numerator and the
	// grade base. A level cure reads six words at +0x2A0/+0x2C0/+0x2E0/
	// +0x300/+0x320/+0x340. The loaded param window ends at
	// +0x2E8, so the last three words stay 0.
	CureMask     int64
	CureChance   int64
	CureGradeSub int64
	CureLevels   [6]int64
	// FortressRoleMask is Param5, itemdata column 126 (client ref +0x2AC,
	// LOW BYTE compared): the fortress-guild role bits allowed to equip
	// and use a fortress siege weapon. The 14 TID-(3,1,6,16) hammer/axe
	// rows all carry 35 = 0x23 (commander 1 | deputy 2 | engineer 0x20).
	// Default 0 - non-fortress items never reach the compare (the TID
	// gate refuses the leg first).
	FortressRoleMask int64
}

// TypeFlags packs TypeID1..4 as the native RefItemData word does: TID1<<2 |
// TID2<<5 | TID3<<7 | TID4<<11. The stored word differs from native in its
// low two bits: natively bit 0 is CashItem (column 7) and bit 1 Bionic
// (column 8) (SRO_Client CRefObjCommon_ParseTextRow 808AD0); the port
// keeps both clear, because the word is saved on every inventory row and
// compared exactly, and a cash rule reads CashItem from the reference
// instead (issue #933). scripts/build/data/buildMissionPresentationAsset.mjs
// itemTypeFlags packs the browser's copy the same way; change both together.
/*
================
TypeFlags
================
*/
func (r *ItemRef) TypeFlags() uint16 {
	return uint16(((r.TypeIDs[0] << 2) | (r.TypeIDs[1] << 5) | (r.TypeIDs[2] << 7) | (r.TypeIDs[3] << 11)) & 0xffff)
}

/*
================
itemDropPermissions

The two drop permissions read off one itemdata row: bits 0 and 1 of
CanDrop (column 20) after the native loader's clamp - the byte is
cleared first when CanTrade (column 16) is 0 and CanDrop is exactly
1, so a non-tradable row authored droppable-only is neither player-
nor death-droppable. No shipped v1.150 row hits the clamp; it is
kept so the two bits can never disagree with the loader.
================
*/
func itemDropPermissions(fields []string) (canDrop, canDropOnDeath bool) {
	trade, _ := textdataInt(fields[16])
	drop, _ := textdataInt(fields[20])
	if trade == 0 && drop == 1 {
		drop = 0
	}
	return drop&1 != 0, drop&2 != 0
}

/*
==================
ItemRefSource

ItemRefSource resolves itemdata rows by codename and reference id. The
itemdata extraction is shared cross-lane state; the bootstrap only reads it.
A nil source behaves like the Node server with MISSION_EQUIP_ITEMS=0
(no wire items).
==================
*/
// A fresh item's durability bounds (FreshItemDurability): the native u32
// durability word, and the value a row without a variance minimum gets.
const (
	maxItemDurability           = 0xffffffff
	freshItemDurabilityFallback = 100
)

type ItemRefSource interface {
	ItemRefByCodename(codename string) (*ItemRef, bool)
	ItemRefByID(id uint32) (*ItemRef, bool)
}

/*
==================
CharacterRef

CharacterRef is the exact characterdata projection required to create a
COS and seed its RefObj mirror before a 0x30D7 spawn arrives. In
particular, MountedAttackCapability210 is media column 88: Rizin proves
Client 808670 stores that parsed dword at CCharacterData+0x210, and
client 692CB0 treats a nonzero value as the mounted-attack gate.
==================
*/
type CharacterRef struct {
	// Parameters shares the RefObjChar tail with monsters, not the rider's
	// player keeper. The enclosing reference owns identity and movement.
	Parameters monster.MonsterRef
	RefObjID   uint32
	TidWord    uint16
	Codename   string
	// Characterdata column 4 groups the level rows used by guild scrolls.
	GroupCodename string
	// NextCodename is column 6: the reference an attack pet becomes at its
	// next level; the server's attack-pet level advance walks it.
	NextCodename string
	NameStrID    string
	Name         string
	WalkSpeed    float32
	RunSpeed     float32
	// Transport capacity uses the original class word even when movement is boosted.
	transportClassRun          float32
	Scale                      float32
	Level                      uint8
	MaxHP                      uint32
	MaxMP                      uint32
	MountedAttackCapability210 uint32
	// RefObjChar parameter 4: minutes per percentage point of attack-pet HGP.
	SatietyMinutes    uint32
	InventoryCapacity uint8
	// Client column 72, server RefObjCommon+8C bit 0x400: vehicle use permission.
	CanRide bool
	// Characterdata column 17 (CanSell) and column 31 (SellPrice): the
	// stable keeper buys a standing transport back for its SellPrice.
	// Only the trade transports carry CanSell 1 (donkey 240 up to the
	// behemoth's 1620); every ride and pet authors 0.
	CanSell   bool
	SellPrice int64
}

/*
==================
CharacterRefSource

CharacterRefSource resolves the itemdata -> characterdata COS join and
exposes the complete set of rows summonable by enabled ITEM_COS_* items.
It is intentionally a separate facet from ItemRefSource so existing
item-only fixtures do not have to fabricate character media.
==================
*/
type CharacterRefSource interface {
	CharacterRefByCodename(codename string) (*CharacterRef, bool)
	SummonableCharacterRefs() []CharacterRef
}

/*
==================
WireItem

WireItem is one wire-armed inventory row (the Node missionInventoryWireItems
output): the persisted row with varianceBits re-armed as a real u64 for the
binary writer, plus the semantic item identity and stat record.
==================
*/
type WireItem struct {
	TradeOwner   string
	Summon       *domain.CharacterCOS
	Icon         string
	Slot         int64
	RefObjID     uint32
	TypeFlags    uint16
	Codename     string
	Name         string
	NativeFields NativeFields
	// ParamDescriptions retains the twenty authored (Param, Desc) string fields.
	// Native item families interpret these at their own admission boundary.
	ParamDescriptions [20]string
	Kind              string
	Plus              int64
	VarianceBits      uint64
	Durability        int64
	StackCount        int64
	// MagicOptions are the encoded magic-option u64 params the CSOItem body
	// emits after its count byte (see InventoryRow.MagicOptions for the
	// wire grammar and content authority).
	MagicOptions []uint64
	// Sockets mirrors InventoryRow.Sockets.
	Sockets domain.ItemSockets
	Data    uint32 // item record data word (+0x38): capsule monster, Spirit clock
	// LinkedStorage is a Magic Cube's elixir rows (#3906). Absent on
	// every other item; the browser bootstrap publishes it beside the
	// CSOItem body (StoredItemCount alone).
	LinkedStorage *domain.COSContainer
	// ForgeBound mirrors InventoryRow.ForgeBound for the roster path
	// (port only, issue #1980); never set for starter items.
	ForgeBound bool
	// EarnedBought mirrors InventoryRow.EarnedBought (port only,
	// issue #4133); never set for starter items.
	EarnedBought bool
	// CharacterBound mirrors InventoryRow.CharacterBound (port-only,
	// custom); among starter items only the starter skin scroll carries
	// it (starterskinscroll.go).
	CharacterBound bool
	RewardSale     bool
	AccountSupply  bool
	// RentExpiresUnix mirrors InventoryRow.RentExpiresUnix (native
	// _RentItemInfo, #4240); never set for starter items.
	RentExpiresUnix int64
}

/*
==================
ResolveEquipRoster

The wire rows of the starter items a character's creation choice grants
(CreationStarterItems). Rows missing from itemdata are skipped with a
warning, never fabricated.
==================
*/
/*
================
FreshItemDurability

A freshly granted item's durability: the itemdata variance minimum
(record.varianceIntMin1c0), or freshItemDurabilityFallback for a row
without one.
================
*/
func FreshItemDurability(row *ItemRef) int64 {
	return coerceInt(row.VarianceIntMin1c0, 1, maxItemDurability, freshItemDurabilityFallback)
}

func ResolveEquipRoster(character *Character, modelCodename string, items ItemRefSource, equipItemsEnabled bool) []WireItem {
	if !equipItemsEnabled || items == nil {
		return []WireItem{}
	}
	type want struct {
		codename     string
		slot         int64
		varianceBits uint64
	}
	wanted := []want{}
	for _, item := range CreationStarterItems(character, modelCodename) {
		wanted = append(wanted, want{codename: item.Codename, slot: item.Slot})
	}
	// Diagnostic inventory witnesses belong in test fixtures, never starter grants.

	roster := []WireItem{}
	for _, entry := range wanted {
		row, ok := items.ItemRefByCodename(entry.codename)
		if !ok || row == nil {
			log.Warnf("bootstrap: starter item %s missing from itemdata", entry.codename)
			continue
		}
		name := row.Name
		durability := FreshItemDurability(row)
		roster = append(roster, WireItem{
			Slot:         entry.slot,
			RefObjID:     row.RefObjID,
			TypeFlags:    row.TypeFlags(),
			Codename:     row.Codename,
			Name:         name,
			NativeFields: ItemWireFields(row.NativeFields),
			Icon:         row.Icon,
			Kind:         "equipment",
			Plus:         0,
			VarianceBits: entry.varianceBits,
			Durability:   durability,
			StackCount:   1,
		})
	}
	// The native creation procedure has an independent @DefaultArrow branch:
	// 250 starter arrows/bolts in the secondary socket. They are not garments
	// and cannot be recovered by the visual-loadout overlay after admission.
	for _, item := range roster {
		if item.Slot != 6 {
			continue
		}
		weapon, ok := items.ItemRefByCodename(item.Codename)
		if !ok || weapon == nil {
			continue
		}
		code := ""
		switch weapon.TypeIDs[3] {
		case 6:
			code = "ITEM_ETC_AMMO_ARROW_01_DEF"
		case 12:
			code = "ITEM_ETC_AMMO_BOLT_01_DEF"
		}
		if code == "" {
			continue
		}
		ammo, ok := items.ItemRefByCodename(code)
		if !ok || ammo == nil {
			log.Warnf("bootstrap: starter ammunition %s missing from itemdata", code)
			continue
		}
		roster = append(roster, WireItem{Slot: 7, RefObjID: ammo.RefObjID, Codename: ammo.Codename, TypeFlags: ammo.TypeFlags(), NativeFields: ItemWireFields(ammo.NativeFields), Name: ammo.Name, Icon: ammo.Icon, Kind: "item", StackCount: 250})
		break
	}
	return roster
}

/*
==================
EnsureMissionInventory

EnsureMissionInventory ports ensureMissionInventory: the character's
AUTHORITATIVE inventory, initialized once from the equip roster (first-ever
bootstrap) and persisted with the record so item moves survive re-login.
Rows persisted before the stack column existed default to a single unit.
==================
*/
func EnsureMissionInventory(character *Character, equipRoster []WireItem) []InventoryRow {
	if character.MissionInventory == nil {
		rows := make([]InventoryRow, 0, len(equipRoster))
		for _, item := range equipRoster {
			slot := item.Slot
			if slot < 0 || slot > 0xff {
				slot = 6
			}
			stackCount := item.StackCount
			if stackCount < 0 {
				stackCount = 0
			}
			if stackCount > 0xffff {
				stackCount = 0xffff
			}
			rows = append(rows, InventoryRow{
				Slot:         slot,
				RefObjID:     item.RefObjID,
				Codename:     item.Codename,
				TypeFlags:    item.TypeFlags,
				Plus:         coercePlainInt(item.Plus, 0, 0xff),
				VarianceBits: strconv.FormatUint(item.VarianceBits, 10),
				Durability:   coercePlainInt(item.Durability, 0, 0xffffffff),
				StackCount:   stackCount,
				MagicOptions: copyMagicOptions(item.MagicOptions),
				Sockets:      item.Sockets,
				Data:         item.Data, Summon: domain.CloneCOS(item.Summon),
				ForgeBound:     item.ForgeBound,
				EarnedBought:   item.EarnedBought,
				CharacterBound: item.CharacterBound,
				RewardSale:     item.RewardSale, AccountSupply: item.AccountSupply,
				RentExpiresUnix: item.RentExpiresUnix,
			})
		}
		character.MissionInventory = rows
	}
	for index := range character.MissionInventory {
		if character.MissionInventory[index].StackCount == 0 {
			character.MissionInventory[index].StackCount = 1
		}
	}
	return character.MissionInventory
}

/*
==================
StarterEquipRoster

The starter item rows of a character's creation choice, for its resolved
model. Reads only the roster and itemdata, so callers resolve it outside
the authority write lock.
==================
*/
func StarterEquipRoster(character *Character, roster *Roster, items ItemRefSource, equipItemsEnabled bool) []WireItem {
	entry := ResolveLocalPlayerEntry(character, roster)
	return ResolveEquipRoster(character, entry.VisualLoadout.ModelCodename, items, equipItemsEnabled)
}

// creationExternGrant is one extern bag grant of the creation
// procedure: the item's codename and its stack count.
type creationExternGrant struct {
	codename string
	count    int64
}

/*
================
creationExternGrants

The creation procedure's extern bag grants, in its order: a 60%
experience help item, a 100% experience help item and twenty
beginner's return scrolls. Each lands in the first free bag slot
inside the same creation that installs the equipment, and a grant
that cannot be made refuses only itself, never the creation.
================
*/
var creationExternGrants = []creationExternGrant{
	{codename: "ITEM_ETC_E060118_60EXP_HELP", count: 1},
	{codename: "ITEM_ETC_E060118_100EXP_HELP", count: 1},
	{codename: "ITEM_ETC_SCROLL_RETURN_NEWBIE_01", count: 20},
}

/*
================
CreationExternItems

The creation grant's extern bag items, resolved from itemdata. A
codename missing from itemdata is a data defect: it is logged and
left out, never replaced by a guess - the native extern grant is
best-effort in the same way.
================
*/
func CreationExternItems(items ItemRefSource) []WireItem {
	if items == nil {
		return nil
	}
	externs := make([]WireItem, 0, len(creationExternGrants))
	for _, grant := range creationExternGrants {
		row, ok := items.ItemRefByCodename(grant.codename)
		if !ok || row == nil {
			log.Warnf("bootstrap: creation item %s missing from itemdata", grant.codename)
			continue
		}
		externs = append(externs, WireItem{
			RefObjID:     row.RefObjID,
			TypeFlags:    row.TypeFlags(),
			Codename:     row.Codename,
			Name:         row.Name,
			NativeFields: ItemWireFields(row.NativeFields),
			Icon:         row.Icon,
			Kind:         "item",
			StackCount:   grant.count,
		})
	}
	return appendStarterGifts(appendStarterSkinScroll(externs, items), items)
}

/*
================
grantCreationExterns

Adds the resolved creation externs to a just-seeded inventory, each
at the first free bag slot - the extern grant's own placement. The
equipment and its arrow stack ride the roster above; these are bag
rows, placed after them in grant order.
================
*/
func grantCreationExterns(character *Character, externs []WireItem) {
	for _, item := range externs {
		slot, ok := firstFreeBagSlot(character)
		if !ok {
			log.Warnf("bootstrap: %s has no free bag slot for creation item %s", character.Name, item.Codename)
			continue
		}
		character.MissionInventory = append(character.MissionInventory, InventoryRow{
			Slot:         slot,
			RefObjID:     item.RefObjID,
			Codename:     item.Codename,
			TypeFlags:    item.TypeFlags,
			VarianceBits: strconv.FormatUint(item.VarianceBits, 10),
			Durability:   coercePlainInt(item.Durability, 0, 0xffffffff),
			StackCount:   item.StackCount,
			MagicOptions: copyMagicOptions(item.MagicOptions),
			Sockets:      item.Sockets,
			Data:         item.Data,
			// The starter skin scroll (starterskinscroll.go).
			CharacterBound: item.CharacterBound,
			RewardSale:     item.RewardSale, AccountSupply: item.AccountSupply,
		})
	}
}

/*
==================
GrantStarterInventory

The creation grant: the starter items as the authoritative inventory,
the creation externs in their bag slots, and the starting gold when
the record holds none. It applies once; a character that already has
an inventory is left unchanged.
==================
*/
func GrantStarterInventory(character *Character, starter []WireItem, externs []WireItem) {
	if character.MissionInventory != nil {
		return
	}
	EnsureMissionInventory(character, starter)
	grantCreationExterns(character, externs)
	countStarterSkinScrolls(character)
	gold := int64(0)
	if character.Gold != nil {
		gold = coerceInt(character.Gold, 0, 1<<53-1, 0)
	}
	if gold == 0 {
		gold = defaultStartingGold
	}
	character.Gold = &gold
}

/*
==================
StarterInventorySeeder

The store's creation seed (store.Options.DefaultInventory), so a new
character is dressed in the character list before its first entry.
==================
*/
func StarterInventorySeeder(roster *Roster, items ItemRefSource, equipItemsEnabled bool) func(*Character) {
	return func(character *Character) {
		GrantStarterInventory(character, StarterEquipRoster(character, roster, items, equipItemsEnabled), CreationExternItems(items))
	}
}

/*
==================
copyMagicOptions

copyMagicOptions returns an owned copy, nil staying nil (empty and absent
emit the same zero count byte; nil keeps the persisted record's omitempty
shape round-trippable).
==================
*/
func copyMagicOptions(options []uint64) []uint64 {
	if options == nil {
		return nil
	}
	out := make([]uint64, len(options))
	copy(out, options)
	return out
}

/*
================
coercePlainInt
================
*/
func coercePlainInt(value, min, max int64) int64 {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

// InventoryWireItems ports missionInventoryWireItems: the persisted rows
// re-armed for the binary writer (decimal-string variance -> u64).
/*
================
InventoryWireItems
================
*/
func InventoryWireItems(rows []InventoryRow) []WireItem {
	out := make([]WireItem, 0, len(rows))
	for _, row := range rows {
		variance, err := strconv.ParseUint(row.VarianceBits, 10, 64)
		if err != nil {
			variance = 0
		}
		out = append(out, WireItem{
			TradeOwner:     row.TradeOwner,
			Slot:           row.Slot,
			RefObjID:       row.RefObjID,
			TypeFlags:      row.TypeFlags,
			Codename:       row.Codename,
			Plus:           row.Plus,
			VarianceBits:   variance,
			Durability:     row.Durability,
			StackCount:     row.StackCount,
			MagicOptions:   copyMagicOptions(row.MagicOptions),
			Sockets:        row.Sockets,
			Data:           row.Data,
			Summon:         domain.CloneCOS(row.Summon),
			LinkedStorage:  domain.CloneCOSContainer(row.LinkedStorage),
			ForgeBound:     row.ForgeBound,
			EarnedBought:   row.EarnedBought,
			CharacterBound: row.CharacterBound,
			RewardSale:     row.RewardSale, AccountSupply: row.AccountSupply,
			RentExpiresUnix: row.RentExpiresUnix,
		})
	}
	return out
}
