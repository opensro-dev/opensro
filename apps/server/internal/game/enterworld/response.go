/*
===========================================================================

response.go - the world entry's request and result

BootstrapRequest is what a client asks to enter with; BootstrapResult is
everything the entry answers, with the reference rows it carries
(RefObjRow, RefItemRow and the rest) and the Failure builders. How the
result is encoded for the browser lives in bootstrap_views.go.

===========================================================================
*/

package enterworld

import (
	"encoding/json"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
ChatPermissions

ChatPermissions describes the chat lanes available to the character.
================
*/
type ChatPermissions struct {
	CanPartyChat bool `json:"canPartyChat"`
	CanGuildChat bool `json:"canGuildChat"`
	CanUnionChat bool `json:"canUnionChat"`
}

/*
================
RefObjRow

RefObjRow is one refObjSnapshot row.
================
*/
type RefObjRow struct {
	Teleport  *simulation.TeleportGateBounds `json:"teleport,omitempty"`
	RefObjID  uint32                         `json:"refObjId"`
	TidWord   uint16                         `json:"tidWord"`
	Codename  string                         `json:"codename"`
	NameStrID string                         `json:"nameStrId,omitempty"`
	Name      string                         `json:"name,omitempty"`
	Level     uint8                          `json:"level,omitempty"`
	MaxHP     uint32                         `json:"maxHp,omitempty"`
	// FortressUpgradeRef is the client's default structure variant (7E14E0,
	// type -1). Nil means no row, which resolves to this reference; zero is
	// a named target with no character reference, not a fallback.
	FortressUpgradeRef *uint32 `json:"fortressUpgradeRef,omitempty"`
	// FortressID is an NPC's bound fortress (the reference row's column 55
	// codename; a gate carries its own in Teleport). The client reads its
	// select grant's tax word by it (client 764EF0) and prints the tax line.
	FortressID uint32 `json:"fortressId,omitempty"`
	// BodyRadius is the row's RefObjChar BCRadius: the body combat spacing
	// adds around the action's reach. A monster's instance grades it (the
	// client applies the grade from the live spawn's rarity byte); a
	// character's body is this value ungraded. Absent where no spacing
	// reads the row (NPCs, teleports), which keeps the client's predicted
	// run-up on its unpinned aim there.
	BodyRadius float64 `json:"bodyRadius,omitempty"`
	// MonsterType is a monster row's static type byte (client record +0xA0):
	// /LOADMONSTER sends it when no type token is typed.
	MonsterType uint8 `json:"monsterType,omitempty"`
	// ModelRefObjID and ModelScale dress an Enraged unique or a Treasure
	// Rush chest (port-only, custom, SRO_SERVER_MISSIONS): a synthetic
	// reference the presentation catalog has no model for wears another
	// row's model at ModelScale times its size. Absent on every other row.
	ModelRefObjID uint32  `json:"modelRefObjId,omitempty"`
	ModelScale    float32 `json:"modelScale,omitempty"`
	// CCharacterData+0x210, parsed from characterdata column 88. Despite
	// older host names calling the slot a skill id, client 692CB0 consumes it
	// as the nonzero mounted-attack capability gate.
	MountedAttackCapability210 uint32 `json:"mountedAttackCapability210,omitempty"`
	Kind                       string `json:"kind"`
	// Player-character rows carry the two RefObjData selectors that the
	// CICUser construction/default-wear path reads. Pointers preserve a
	// meaningful zero while keeping the fields absent on NPC/monster rows.
	CountryByte9C  *uint8 `json:"countryByte9c,omitempty"`
	SexSelector1AC *uint8 `json:"sexSelector1ac,omitempty"`
	// Pointer-to-slice keeps RefObjRow comparable for the pinned monster
	// fixture while JSON still emits the exact array shape for NPC rows.
	NpcTalkStoreGroups *[]simulation.NpcTalkStoreGroup `json:"npcTalkStoreGroups,omitempty"`
	// GroundRing is port-only, custom: a coloured ring the reference's
	// entities stand on while they live (client ground-rings.ts). Nil on
	// every native row; a pointer keeps RefObjRow comparable.
	GroundRing *RefGroundRing `json:"groundRing,omitempty"`
	// NameEmblem is port-only, custom: the icon beside the reference's
	// overhead name and target grade (client monster-nameplate.ts,
	// target-status.ts). Nil on every native row.
	NameEmblem *RefNameEmblem `json:"nameEmblem,omitempty"`
	// Aura is port-only, custom: the permanent effect the reference's entities
	// wear, with its RGB tint (client entity-aura.ts). Nil on every native row.
	Aura *RefAura `json:"aura,omitempty"`
	// MinimapHidden is port-only, custom (SRO_SERVER_MISSIONS, Treasure
	// Rush): the reference's entities get no minimap or world-map dot
	// (client minimap-markers.ts). False on every native row.
	MinimapHidden bool `json:"minimapHidden,omitempty"`
}

/*
================
RefNameEmblem

A reference row's name emblem, port-only, custom: Texture, a client
archive image path (Media/...ddj), drawn 16 pixels left of the overhead
name where the Party Monster mark sits; Name, the overhead and target
window name shown beside it (the row's Name keeps its full form for
every other reader); Label, the short text drawn after the target
window's grade in LabelColor (RGB in [0, 1]). While the texture is not
loaded the client shows the row's Name and no emblem.
================
*/
type RefNameEmblem struct {
	Texture    string     `json:"texture"`
	Name       string     `json:"name"`
	Label      string     `json:"label"`
	LabelColor [3]float64 `json:"labelColor"`
}

/*
================
RefAura

A reference row's permanent aura, port-only, custom: Effect is a client
effect resource (for example monster/skill_nachal_attack1_motion_wait.efp)
and Tint is the RGB factor in [0, 1] the client applies to its particles.
================
*/
type RefAura struct {
	Effect string     `json:"effect"`
	Tint   [3]float64 `json:"tint"`
}

/*
================
RefGroundRing

A reference row's ground ring, port-only, custom: the native selection
ring texture of Slot (Media/effect/select_0<Slot+1>: 0 grey, 1 green,
2 blue, 3 orange) multiplied by Tint (RGB, each channel in [0, 1]) and
Size world units wide (the native selection ring is 12). The client
refuses a catalog whose ring breaks any of these rules.
================
*/
type RefGroundRing struct {
	Slot uint8      `json:"slot"`
	Tint [3]float64 `json:"tint"`
	Size float64    `json:"size"`
}

/*
================
RefItemRow

RefItemRow is one refItemSnapshot row.
================
*/
type RefItemRow struct {
	DescriptionSymbol          string       `json:"descriptionSymbol,omitempty"`
	Icon                       string       `json:"icon,omitempty"`
	SummonedCharacterTypeFlags *uint16      `json:"summonedCharacterTypeFlags,omitempty"`
	RefObjID                   uint32       `json:"refObjId"`
	TypeFlags                  uint16       `json:"typeFlags"`
	Codename                   string       `json:"codename"`
	Kind                       string       `json:"kind"`
	Name                       string       `json:"name"`
	NativeFields               NativeFields `json:"nativeFields,omitempty"`
	// Rent names a rental kind (native _RefRentItem, #4240): an owned
	// row of this reference carries a rent deadline leg in its item
	// body, which the client's decoder reads only for these refs.
	Rent bool `json:"rent,omitempty"`
}

/*
================
EquipItemRow

EquipItemRow is one equipped item's browser view.
================
*/
type EquipItemRow struct {
	RefObjID uint32 `json:"refObjId"`
	Slot     int64  `json:"slot"`
	Body     []int  `json:"body"`
	// LinkedStorage is a Magic Cube's elixir rows (#3906); absent otherwise.
	LinkedStorage *LinkedStorageRow `json:"linkedStorage,omitempty"`
}

/*
================
LinkedStorageRow

A Magic Cube's linked elixir bag as the browser bootstrap publishes it.
================
*/
type LinkedStorageRow struct {
	Capacity uint8          `json:"capacity"`
	Rows     []EquipItemRow `json:"rows"`
}

/*
================
SiegeItemForgeGroupRow

SiegeItemForgeGroupRow is one v1.150 siegefortressitemforge.txt group.
The two vectors are the exact client 64B440 (+0x00) and 64B450 (+0x10)
projections consumed by the fortress NPC manager-hire menu.
================
*/
type SiegeItemForgeGroupRow struct {
	GroupID         uint32               `json:"groupId"`
	SmithItemRefs   []uint32             `json:"smithItemRefs"`
	TrainerItemRefs []uint32             `json:"trainerItemRefs"`
	Items           []SiegeItemForgeItem `json:"items"`
}

/*
================
SiegeItemForgeItem

One row's price and time per item (the native record:
+0xC gold, +0x10 guild points, +0x14 minutes). The production
window (CIFFortressMakeItemWnd 65A280) counts count * minutes * 60 down.
================
*/
type SiegeItemForgeItem struct {
	RefObjID uint32 `json:"refObjId"`
	Gold     uint32 `json:"gold"`
	GP       uint32 `json:"gp"`
	Minutes  uint32 `json:"minutes"`
}

/*
================
SiegeFortressDataRow

SiegeFortressDataRow is the native case-0x36 siegefortress.txt projection
consumed by the fortress-id/name/NPC-code lookup family at manager+0x488.
================
*/
type SiegeFortressDataRow struct {
	Icon            string `json:"icon"`
	FortressID      uint32 `json:"fortressId"`
	CodeName        string `json:"codeName"`
	NameStrID       string `json:"nameStrId"`
	OfficialNpcCode string `json:"officialNpcCode"`
	// RequestFee is the row's +0x80 gold, which the official's application
	// question quotes (client 6649C0 box 0x64, 7E16A0).
	RequestFee uint64 `json:"requestFee"`
	// TaxTargets is column 10 (+0x96): bits 0..6 tick the tax management
	// window's smith, armor, grocery, potion, portal, specialty and warp
	// boxes (CIFTaxManagement_Refresh 665470).
	TaxTargets uint8 `json:"taxTargets"`
	// Scale is column 6 (+0x90, read by the client's row parser at 64B2E4):
	// 0 for a big fortress, 1 for a small one, as the client world map's
	// fortress tooltip names it (client 5773C3).
	Scale uint8 `json:"scale"`
	// OfficialRefObjID resolves OfficialNpcCode for the browser, which
	// knows NPCs by RefObjID (client 662E80 matches the official in conversation).
	OfficialRefObjID uint32 `json:"officialRefObjId,omitempty"`
}

/*
================
GameWorldDataRow

GameWorldDataRow is the case-0x38 gameworlddata.txt projection consumed by
manager+0x4d0's id/code/first-war-name lookup family.
================
*/
type GameWorldDataRow struct {
	GameWorldID uint16 `json:"gameWorldId"`
	CodeName    string `json:"codeName"`
	WarName     string `json:"warName"`
}

/*
================
BootstrapRequest

BootstrapRequest is the /mission/bootstrap request body.
================
*/
type BootstrapRequest struct {
	DivisionID    string
	CharacterName string
	// SessionConstants is the session-constants digest (bootstrap.go
	// sessionConstantsDigest) the requesting client already holds,
	// stated on re-entry so the answer can omit the constant sections
	// (#4421). Empty states nothing.
	SessionConstants string
	// hold times the build's parts when a re-entry runs it under a
	// publication-gate hold (ReentryPackets); nil times nothing.
	hold *simulation.HoldBreakdown
}

/*
================
UnmarshalJSON

UnmarshalJSON accepts divisionId as either a string or a number.
================
*/
func (r *BootstrapRequest) UnmarshalJSON(data []byte) error {
	var raw struct {
		DivisionID    json.RawMessage `json:"divisionId"`
		CharacterName string          `json:"characterName"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	r.CharacterName = raw.CharacterName
	r.DivisionID = ""
	if len(raw.DivisionID) == 0 {
		return nil
	}

	var asString string
	if err := json.Unmarshal(raw.DivisionID, &asString); err == nil {
		r.DivisionID = asString
		return nil
	}

	var asNumber json.Number
	if err := json.Unmarshal(raw.DivisionID, &asNumber); err == nil {
		r.DivisionID = asNumber.String()
	}
	return nil
}

/*
================
BootstrapResult

BootstrapResult is the /mission/bootstrap response.
================
*/
type BootstrapResult struct {
	// inventoryOwner stays private to entry preparation: its live capacity
	// adopts Character's presented size only after browser encoding succeeds.
	// liveOwner holds the live character record so HandleEnterWorld stamps
	// LastLoginAtMs after browser encoding succeeds.
	inventoryOwner      *Character
	liveOwner           *Character
	DiagnosticSessionID string
	NativeResult        int
	NativeErrorCode     int
	NativeError         *NativeAgentError
	Reason              string
	// cause is a refusal's detail for the server log (Build logs every
	// refusal): which row or companion failed and why. It never reaches
	// the client, whose blob views name their fields.
	cause string

	DivisionID           string
	Character            *Character
	AcademyMember        bool
	EventGuideStateMask  uint32
	BubbleGuideStateMask uint64
	RefObjSnapshot       []RefObjRow
	RefSkillSnapshot     []SpawnSkillRow
	SpiritSkills         []uint32
	SkillCooldowns       []EntrySkillCooldown
	ItemCooldowns        []EntryItemCooldown
	RefItemSnapshot      []RefItemRow
	MagicOptionSnapshot  []MagicOptionRow
	// SessionConstants is the digest the bootstrap's constant sections
	// travel under (#4421), named in every browser answer so the client
	// can state it on re-entry. OmitSessionConstants is Build's verdict
	// that the request already stated it: the browser views then omit
	// RefObjSnapshot and MagicOptionSnapshot. The detached views keep
	// the rows for fixtures.
	SessionConstants     string
	OmitSessionConstants bool
	AvatarMagicOptions   []AvatarMagicOptionRow
	SiegeItemForgeGroups []SiegeItemForgeGroupRow
	SiegeFortressData    []SiegeFortressDataRow
	SiegeStructUpgrades  []SiegeStructUpgradeRow
	GameWorldData        []GameWorldDataRow
	AvatarItems          []EquipItemRow
	EquipItems           []EquipItemRow
	LocalPlayerEntry     *LocalPlayerEntry
	ChatPermissions      ChatPermissions
	ChatMessages         []string
	SystemMessages       interface{}
	Packets              []Packet
	// UnlimitedItems are the RefObjIDs the beta starter kit never spends, so
	// the client can show them as unlimited rather than a stack of one.
	UnlimitedItems       []uint32
	MasteryTotalOverride int64
	// LevelCap is the shard's configured character level cap, published
	// so the client's party-matching and quest-guide windows follow it
	// (port-only plumbing for the expansion; zero is the native cap and
	// is not published).
	LevelCap int64
	// EquipmentSets are the set groups the item tooltip lists (port-only,
	// not native; empty unless SRO_CAP110_SET_BONUSES is on).
	EquipmentSets []SetPublication
	// SocketStones are the stones an item's sockets can name (port-only,
	// not native; empty unless SRO_SOCKET_ALCHEMY is on).
	SocketStones []SocketStonePublication
	// CraftRecipes are the recipes the Craft windows list (port-only,
	// not native; empty unless SRO_CRAFTING is on).
	CraftRecipes []CraftRecipePublication
	// AwakenStones offers the Alchemy window's Upgrade page (port-only, not
	// native; false unless SRO_AWAKEN_STONES is on).
	AwakenStones bool
	// StorageAutoStack tells the client's storage quick move to prefer a
	// matching stack (port-only, not native; false is native).
	StorageAutoStack bool
	// ChatItemLinks tells the client how many item links one chat line
	// may carry (port-only, not native: SRO_CHAT_ITEM_LINKS; 0 is native).
	ChatItemLinks int64
	// FastDenReturn tells the client's delay bar that the Bandit Den scroll
	// counts down half its Param1 (port-only, not native; false is native).
	FastDenReturn bool
	// TradeTiers tells the client's TRADESCALE combo to rate a purchase by
	// gold against the shard's tiers (port-only, not native; false is native).
	TradeTiers bool
	// Consignment tells the client the shard runs the consignment market, so
	// the storage keeper's menu offers it (port-only, not native; false is native).
	Consignment bool
	// JobSuitHidesArmor tells the client that trader and hunter suits hide
	// worn armour as thief suits do (port-only, not native; false is native).
	JobSuitHidesArmor bool
	// FellowRiding tells the client the shard admits riding a Fellow pet
	// (later-native v1.696, #4796; false is the v1.150 baseline).
	FellowRiding bool
	// FellowLoadout tells the client the shard runs the Fellow loadout
	// (later-native v1.696, #4797; false is the v1.150 baseline).
	FellowLoadout bool
	// AttackPetExpansion tells the client the shard runs the attack-pet
	// expansion (SRO_ATTACK_PET_EXPANSION, port-only, not native; false is native).
	AttackPetExpansion bool
	// AlchemyBox tells the client to draw the tabbed Alchemy box and
	// charge the Advanced Destroyer Rondo for a degree-12 dismantle
	// (later-native v1.696, #3915; false is the v1.150 baseline).
	AlchemyBox bool
	// QuickFuse tells the client's alchemy window to send Fuse at once and
	// not wait out its effects (action/quickfuse.go; port-only, not native;
	// false is native).
	QuickFuse bool
	// MoonlitThiefSuit tells the client to draw the level-20 thief suits as
	// Moonlit Ash (port-only, not native; false is native).
	MoonlitThiefSuit bool
	// InventorySort tells the client to put a sort button on the bag, the
	// warehouses and companion bags (port-only, not native; false is
	// native).
	InventorySort bool
	// StorageTakeAll tells the client to put Withdraw All / Deposit All
	// buttons beside an open warehouse's own sort button (port-only,
	// custom; false is native).
	StorageTakeAll bool
	// ReverseReturnParty offers the independent party destination.
	ReverseReturnParty bool
	// ShipwreckFrom90 tells the client the shard admits level 90 to the
	// 91-100 Shipwreck Holes, whose tooltip band then prints from 90
	// (port-only, not native; false is native).
	ShipwreckFrom90 bool
	// ActivityHonor tells the client the shard runs Activity Honor
	// (SRO_ACTIVITY_HONOR, port-only, not native; false is native): the buy
	// confirm then lists one price row per currency.
	ActivityHonor bool

	// JobWarGuide tells the client the shard runs the Job War (SRO_JOB_WAR,
	// port-only, not native; false is native): the H guide then lists the
	// Job War articles.
	JobWarGuide bool
	ShardHelp   []string
	// Alexandria tells the client the shard runs the Alexandria area
	// (SRO_ALEXANDRIA, port-only, not native; false is native): the M window
	// then uses the published wider overview and town pages.
	Alexandria bool
	// BattleArena tells the client the shard runs the Battle Arena
	// (SRO_BATTLE_ARENA, port-only, not native; false is native): the
	// client then reads the arena's notices and shows its manager row,
	// windows and coin store. The server switch alone decides it.
	BattleArena bool
	// MainMenu tells the client the shard runs the Main Menu entries
	// (SRO_MAIN_MENU, port-only, not native; false is native): beside
	// its Experimental row the client then offers Event Schedule,
	// Achievements and Changelog. The server switch alone decides it.
	MainMenu bool
	// PvpQueue tells the client the shard runs the ranked duel queue
	// (SRO_PVP_QUEUE, port-only, custom; false is native): beside its
	// Experimental row the client then shows the queue's icon and the PvP
	// Kings board. The server switch alone decides it.
	PvpQueue bool
	// GrantName tells the client the shard runs the Main Menu's Grant
	// Name entry (SRO_GRANT_NAME, port-only, not native; false is
	// native): beside its Experimental row the client then lists it,
	// opening the Title window. The server switch alone decides it.
	GrantName bool
	// RaisedGoldCaps tells the client's stall price editor and warehouse
	// deposit dialog to raise their native caps (port-only, not native;
	// false is native).
	RaisedGoldCaps bool
	// StorageGoldDepositLimit is the effective warehouse deposit cap the
	// dialog clamps to, beside RaisedGoldCaps (action/goldcaps.go); zero
	// omits it and the client keeps the native cap.
	StorageGoldDepositLimit uint64
	// WideTradeGold lets the exchange window's gold pass the u32 range
	// in the wide gold move (port-only, not native; false is native).
	WideTradeGold bool
	// UiTuning is the shard's client tuning (port-only, uituning.go); nil
	// while every value is its default, so the blob stays as before.
	UiTuning *UiTuning
}

/*
================
FailureCause

A failed bootstrap result whose log line carries cause: the record that
failed, which Reason alone does not name (#4019).
================
*/
func FailureCause(nativeErrorCode int, reason string, cause error) *BootstrapResult {
	result := Failure(nativeErrorCode, reason)
	if cause != nil {
		result.cause = cause.Error()
	}
	return result
}

/*
================
Failure

Failure builds a failed bootstrap result.
================
*/
func Failure(nativeErrorCode int, reason string) *BootstrapResult {
	errorCode := nativeErrorCode & 0xff
	described := DescribeNativeAgentError(errorCode)
	return &BootstrapResult{
		NativeResult:    nativeResultFailure,
		NativeErrorCode: errorCode,
		NativeError:     &described,
		Reason:          reason,
		Packets:         []Packet{},
	}
}
