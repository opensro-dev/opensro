/*
===========================================================================

bootstrap_views.go - the encoded shapes of a bootstrap result

The world entry reaches the browser as JSON in three views: the full
envelope (BootstrapResult.MarshalJSON), the plain blob (blobView) and the
reference blob that names its references file (referenceBlobView). This
file owns those view types and the builders that fill them from a
BootstrapResult; response.go owns the request and result themselves.

===========================================================================
*/

package enterworld

import (
	"encoding/json"

	"opensro.online/server/internal/game/item/inventory"
)

/*
================
bootstrapFailureView
================
*/
type bootstrapFailureView struct {
	NativeResult    int               `json:"nativeResult"`
	NativeErrorCode int               `json:"nativeErrorCode"`
	NativeError     *NativeAgentError `json:"nativeError"`
	Packets         []Packet          `json:"packets"`
	Reason          string            `json:"reason,omitempty"`
}

/*
================
bootstrapSuccessView
================
*/
type bootstrapSuccessView struct {
	DiagnosticSessionID       string                 `json:"diagnosticSessionId,omitempty"`
	InventorySlotCount        uint8                  `json:"inventorySlotCount"`
	EquipmentSlotCount        uint8                  `json:"equipmentSlotCount"`
	SimulationProtocolVersion int                    `json:"simulationProtocolVersion"`
	NativeResult              int                    `json:"nativeResult"`
	ProtocolVersion           int                    `json:"protocolVersion"`
	DivisionID                string                 `json:"divisionId"`
	Character                 *characterSnapshotView `json:"character"`
	BootstrapMode             string                 `json:"bootstrapMode"`
	AcademyMember             bool                   `json:"academyMember"`
	EventGuideStateMask       uint32                 `json:"eventGuideStateMask"`
	BubbleGuideStateMask      uint64                 `json:"bubbleGuideStateMask"`
	RefObjSnapshot            []RefObjRow            `json:"refObjSnapshot"`
	RefSkillSnapshot          []SpawnSkillRow        `json:"refSkillSnapshot"`
	// SpiritSkills are the skills a worn, awake Devil's Spirit grants
	// (port-only, SRO_NASRUN; wire.OpSpiritSkills keeps them current).
	SpiritSkills        *[]uint32            `json:"spiritSkills,omitempty"`
	SkillCooldowns      []EntrySkillCooldown `json:"skillCooldowns"`
	ItemCooldowns       []EntryItemCooldown  `json:"itemCooldowns,omitempty"`
	RefItemSnapshot     []RefItemRow         `json:"refItemSnapshot"`
	MagicOptionSnapshot []MagicOptionRow     `json:"magicOptionSnapshot,omitempty"`
	// SessionConstants names the digest the constant sections
	// (RefObjSnapshot, MagicOptionSnapshot, the commerce seed) travel
	// under (#4421); a re-entry stating it omits them.
	SessionConstants        string                   `json:"sessionConstants,omitempty"`
	AvatarMagicOptions      []AvatarMagicOptionRow   `json:"avatarMagicOptions,omitempty"`
	SiegeItemForgeGroups    []SiegeItemForgeGroupRow `json:"siegeItemForgeGroups"`
	SiegeFortressData       []SiegeFortressDataRow   `json:"siegeFortressData"`
	SiegeStructUpgrades     []SiegeStructUpgradeRow  `json:"siegeStructureUpgrades"`
	GameWorldData           []GameWorldDataRow       `json:"gameWorldData"`
	AvatarItems             []EquipItemRow           `json:"avatarItems"`
	JobGear                 []EquipItemRow           `json:"jobGear,omitzero"`
	JobGearOff              bool                     `json:"jobGearOff,omitempty"`
	EquipItems              []EquipItemRow           `json:"equipItems"`
	LocalPlayerEntry        *LocalPlayerEntry        `json:"localPlayerEntry"`
	ChatPermissions         ChatPermissions          `json:"chatPermissions"`
	ChatMessages            []string                 `json:"chatMessages"`
	SystemMessages          interface{}              `json:"systemMessages"`
	Packets                 []Packet                 `json:"packets"`
	UnlimitedItems          []uint32                 `json:"unlimitedItems,omitempty"`
	MasteryTotalOverride    int64                    `json:"masteryTotalOverride,omitempty"`
	LevelCap                int64                    `json:"levelCap,omitempty"`
	EquipmentSets           []SetPublication         `json:"equipmentSets,omitempty"`
	SocketStones            []SocketStonePublication `json:"socketStones,omitempty"`
	CraftRecipes            []CraftRecipePublication `json:"craftRecipes,omitempty"`
	AwakenStones            bool                     `json:"awakenStones,omitempty"`
	StorageAutoStack        bool                     `json:"storageAutoStack,omitempty"`
	ChatItemLinks           int64                    `json:"chatItemLinks,omitempty"`
	FastDenReturn           bool                     `json:"fastDenReturn,omitempty"`
	TradeTiers              bool                     `json:"tradeTiers,omitempty"`
	Consignment             bool                     `json:"consignment,omitempty"`
	JobSuitHidesArmor       bool                     `json:"jobSuitHidesArmor,omitempty"`
	FellowRiding            bool                     `json:"fellowRiding,omitempty"`
	FellowLoadout           bool                     `json:"fellowLoadoutRule,omitempty"`
	AttackPetExpansion      bool                     `json:"attackPetExpansion,omitempty"`
	AlchemyBox              bool                     `json:"alchemyBox,omitempty"`
	QuickFuse               bool                     `json:"quickFuse,omitempty"`
	MoonlitThiefSuit        bool                     `json:"moonlitThiefSuit,omitempty"`
	InventorySort           bool                     `json:"inventorySort,omitempty"`
	ReverseReturnParty      bool                     `json:"reverseReturnParty,omitempty"`
	StorageTakeAll          bool                     `json:"storageTakeAll,omitempty"`
	ShipwreckFrom90         bool                     `json:"shipwreckFrom90,omitempty"`
	ActivityHonor           bool                     `json:"activityHonor,omitempty"`
	JobWarGuide             bool                     `json:"jobWarGuide,omitempty"`
	ShardHelp               []string                 `json:"shardHelp,omitempty"`
	Alexandria              bool                     `json:"alexandria,omitempty"`
	BattleArena             bool                     `json:"battleArena,omitempty"`
	MainMenu                bool                     `json:"mainMenu,omitempty"`
	PvpQueue                bool                     `json:"pvpQueue,omitempty"`
	GrantName               bool                     `json:"grantName,omitempty"`
	RaisedGoldCaps          bool                     `json:"raisedGoldCaps,omitempty"`
	StorageGoldDepositLimit uint64                   `json:"storageGoldDepositLimit,omitempty"`
	Boat                    uint8                    `json:"boat,omitempty"`
	BoatOwned               bool                     `json:"boatOwned,omitempty"`
	WideTradeGold           bool                     `json:"wideTradeGold,omitempty"`
	UiTuning                *UiTuning                `json:"uiTuning,omitempty"`
}

/*
================
characterSnapshotView

characterSnapshotView adds derived values without polluting persistence.
================
*/
type characterSnapshotView struct {
	*Character
	MaxHP int64 `json:"maxHp"`
	MaxMP int64 `json:"maxMp"`
}

/*
================
browserCharacterView

browserCharacterView carries the clamped hp/mp and derived maxHp/maxMp fields
the browser expects on OpEnterWorldResult without a map round-trip.
================
*/
type browserCharacterView struct {
	*Character
	HP    int64 `json:"hp"`
	MP    int64 `json:"mp"`
	MaxHP int64 `json:"maxHp"`
	MaxMP int64 `json:"maxMp"`
}

/*
================
bootstrapBlobFailureView
================
*/
type bootstrapBlobFailureView struct {
	NativeResult    int               `json:"nativeResult"`
	NativeErrorCode int               `json:"nativeErrorCode"`
	NativeError     *NativeAgentError `json:"nativeError"`
	Reason          string            `json:"reason,omitempty"`
}

/*
================
bootstrapBlobSuccessView
================
*/
type bootstrapBlobSuccessView struct {
	DiagnosticSessionID       string                `json:"diagnosticSessionId,omitempty"`
	InventorySlotCount        uint8                 `json:"inventorySlotCount"`
	EquipmentSlotCount        uint8                 `json:"equipmentSlotCount"`
	SimulationProtocolVersion int                   `json:"simulationProtocolVersion"`
	NativeResult              int                   `json:"nativeResult"`
	ProtocolVersion           int                   `json:"protocolVersion"`
	DivisionID                string                `json:"divisionId"`
	Character                 *browserCharacterView `json:"character"`
	BootstrapMode             string                `json:"bootstrapMode"`
	AcademyMember             bool                  `json:"academyMember"`
	EventGuideStateMask       uint32                `json:"eventGuideStateMask"`
	BubbleGuideStateMask      uint64                `json:"bubbleGuideStateMask"`
	RefObjSnapshot            []RefObjRow           `json:"refObjSnapshot"`
	RefSkillSnapshot          []SpawnSkillRow       `json:"refSkillSnapshot"`
	// SpiritSkills are the skills a worn, awake Devil's Spirit grants
	// (port-only, SRO_NASRUN; wire.OpSpiritSkills keeps them current).
	SpiritSkills        *[]uint32            `json:"spiritSkills,omitempty"`
	SkillCooldowns      []EntrySkillCooldown `json:"skillCooldowns"`
	ItemCooldowns       []EntryItemCooldown  `json:"itemCooldowns,omitempty"`
	RefItemSnapshot     []RefItemRow         `json:"refItemSnapshot"`
	MagicOptionSnapshot []MagicOptionRow     `json:"magicOptionSnapshot,omitempty"`
	// SessionConstants names the digest the constant sections
	// (RefObjSnapshot, MagicOptionSnapshot, the commerce seed) travel
	// under (#4421); a re-entry stating it omits them.
	SessionConstants        string                   `json:"sessionConstants,omitempty"`
	AvatarMagicOptions      []AvatarMagicOptionRow   `json:"avatarMagicOptions,omitempty"`
	SiegeItemForgeGroups    []SiegeItemForgeGroupRow `json:"siegeItemForgeGroups"`
	SiegeFortressData       []SiegeFortressDataRow   `json:"siegeFortressData"`
	SiegeStructUpgrades     []SiegeStructUpgradeRow  `json:"siegeStructureUpgrades"`
	GameWorldData           []GameWorldDataRow       `json:"gameWorldData"`
	AvatarItems             []EquipItemRow           `json:"avatarItems"`
	JobGear                 []EquipItemRow           `json:"jobGear,omitzero"`
	JobGearOff              bool                     `json:"jobGearOff,omitempty"`
	EquipItems              []EquipItemRow           `json:"equipItems"`
	LocalPlayerEntry        *LocalPlayerEntry        `json:"localPlayerEntry"`
	ChatPermissions         ChatPermissions          `json:"chatPermissions"`
	ChatMessages            []string                 `json:"chatMessages"`
	SystemMessages          interface{}              `json:"systemMessages"`
	UnlimitedItems          []uint32                 `json:"unlimitedItems,omitempty"`
	MasteryTotalOverride    int64                    `json:"masteryTotalOverride,omitempty"`
	LevelCap                int64                    `json:"levelCap,omitempty"`
	EquipmentSets           []SetPublication         `json:"equipmentSets,omitempty"`
	SocketStones            []SocketStonePublication `json:"socketStones,omitempty"`
	CraftRecipes            []CraftRecipePublication `json:"craftRecipes,omitempty"`
	AwakenStones            bool                     `json:"awakenStones,omitempty"`
	StorageAutoStack        bool                     `json:"storageAutoStack,omitempty"`
	ChatItemLinks           int64                    `json:"chatItemLinks,omitempty"`
	FastDenReturn           bool                     `json:"fastDenReturn,omitempty"`
	TradeTiers              bool                     `json:"tradeTiers,omitempty"`
	Consignment             bool                     `json:"consignment,omitempty"`
	JobSuitHidesArmor       bool                     `json:"jobSuitHidesArmor,omitempty"`
	FellowRiding            bool                     `json:"fellowRiding,omitempty"`
	FellowLoadout           bool                     `json:"fellowLoadoutRule,omitempty"`
	AttackPetExpansion      bool                     `json:"attackPetExpansion,omitempty"`
	AlchemyBox              bool                     `json:"alchemyBox,omitempty"`
	QuickFuse               bool                     `json:"quickFuse,omitempty"`
	MoonlitThiefSuit        bool                     `json:"moonlitThiefSuit,omitempty"`
	InventorySort           bool                     `json:"inventorySort,omitempty"`
	ReverseReturnParty      bool                     `json:"reverseReturnParty,omitempty"`
	StorageTakeAll          bool                     `json:"storageTakeAll,omitempty"`
	ShipwreckFrom90         bool                     `json:"shipwreckFrom90,omitempty"`
	ActivityHonor           bool                     `json:"activityHonor,omitempty"`
	JobWarGuide             bool                     `json:"jobWarGuide,omitempty"`
	ShardHelp               []string                 `json:"shardHelp,omitempty"`
	Alexandria              bool                     `json:"alexandria,omitempty"`
	BattleArena             bool                     `json:"battleArena,omitempty"`
	MainMenu                bool                     `json:"mainMenu,omitempty"`
	PvpQueue                bool                     `json:"pvpQueue,omitempty"`
	GrantName               bool                     `json:"grantName,omitempty"`
	RaisedGoldCaps          bool                     `json:"raisedGoldCaps,omitempty"`
	StorageGoldDepositLimit uint64                   `json:"storageGoldDepositLimit,omitempty"`
	Boat                    uint8                    `json:"boat,omitempty"`
	BoatOwned               bool                     `json:"boatOwned,omitempty"`
	WideTradeGold           bool                     `json:"wideTradeGold,omitempty"`
	UiTuning                *UiTuning                `json:"uiTuning,omitempty"`
}

/*
================
bootstrapReferenceBlobSuccessView
================
*/
type bootstrapReferenceBlobSuccessView struct {
	DiagnosticSessionID       string                `json:"diagnosticSessionId,omitempty"`
	InventorySlotCount        uint8                 `json:"inventorySlotCount"`
	EquipmentSlotCount        uint8                 `json:"equipmentSlotCount"`
	SimulationProtocolVersion int                   `json:"simulationProtocolVersion"`
	NativeResult              int                   `json:"nativeResult"`
	ProtocolVersion           int                   `json:"protocolVersion"`
	DivisionID                string                `json:"divisionId"`
	Character                 *browserCharacterView `json:"character"`
	BootstrapMode             string                `json:"bootstrapMode"`
	AcademyMember             bool                  `json:"academyMember"`
	EventGuideStateMask       uint32                `json:"eventGuideStateMask"`
	BubbleGuideStateMask      uint64                `json:"bubbleGuideStateMask"`
	RefObjSnapshot            []RefObjRow           `json:"refObjSnapshot"`
	// SpiritSkills: as bootstrapSuccessView's (#4384).
	SpiritSkills        *[]uint32            `json:"spiritSkills,omitempty"`
	SkillCooldowns      []EntrySkillCooldown `json:"skillCooldowns"`
	ItemCooldowns       []EntryItemCooldown  `json:"itemCooldowns,omitempty"`
	RefItemSnapshot     []RefItemRow         `json:"refItemSnapshot"`
	MagicOptionSnapshot []MagicOptionRow     `json:"magicOptionSnapshot,omitempty"`
	// SessionConstants names the digest the constant sections
	// (RefObjSnapshot, MagicOptionSnapshot, the commerce seed) travel
	// under (#4421); a re-entry stating it omits them.
	SessionConstants        string                   `json:"sessionConstants,omitempty"`
	AvatarMagicOptions      []AvatarMagicOptionRow   `json:"avatarMagicOptions,omitempty"`
	SiegeItemForgeGroups    []SiegeItemForgeGroupRow `json:"siegeItemForgeGroups"`
	SiegeFortressData       []SiegeFortressDataRow   `json:"siegeFortressData"`
	SiegeStructUpgrades     []SiegeStructUpgradeRow  `json:"siegeStructureUpgrades"`
	GameWorldData           []GameWorldDataRow       `json:"gameWorldData"`
	AvatarItems             []EquipItemRow           `json:"avatarItems"`
	JobGear                 []EquipItemRow           `json:"jobGear,omitzero"`
	JobGearOff              bool                     `json:"jobGearOff,omitempty"`
	EquipItems              []EquipItemRow           `json:"equipItems"`
	LocalPlayerEntry        *LocalPlayerEntry        `json:"localPlayerEntry"`
	ChatPermissions         ChatPermissions          `json:"chatPermissions"`
	ChatMessages            []string                 `json:"chatMessages"`
	SystemMessages          interface{}              `json:"systemMessages"`
	UnlimitedItems          []uint32                 `json:"unlimitedItems,omitempty"`
	MasteryTotalOverride    int64                    `json:"masteryTotalOverride,omitempty"`
	LevelCap                int64                    `json:"levelCap,omitempty"`
	EquipmentSets           []SetPublication         `json:"equipmentSets,omitempty"`
	SocketStones            []SocketStonePublication `json:"socketStones,omitempty"`
	CraftRecipes            []CraftRecipePublication `json:"craftRecipes,omitempty"`
	AwakenStones            bool                     `json:"awakenStones,omitempty"`
	StorageAutoStack        bool                     `json:"storageAutoStack,omitempty"`
	ChatItemLinks           int64                    `json:"chatItemLinks,omitempty"`
	FastDenReturn           bool                     `json:"fastDenReturn,omitempty"`
	TradeTiers              bool                     `json:"tradeTiers,omitempty"`
	Consignment             bool                     `json:"consignment,omitempty"`
	JobSuitHidesArmor       bool                     `json:"jobSuitHidesArmor,omitempty"`
	FellowRiding            bool                     `json:"fellowRiding,omitempty"`
	FellowLoadout           bool                     `json:"fellowLoadoutRule,omitempty"`
	AttackPetExpansion      bool                     `json:"attackPetExpansion,omitempty"`
	AlchemyBox              bool                     `json:"alchemyBox,omitempty"`
	QuickFuse               bool                     `json:"quickFuse,omitempty"`
	MoonlitThiefSuit        bool                     `json:"moonlitThiefSuit,omitempty"`
	InventorySort           bool                     `json:"inventorySort,omitempty"`
	ReverseReturnParty      bool                     `json:"reverseReturnParty,omitempty"`
	StorageTakeAll          bool                     `json:"storageTakeAll,omitempty"`
	ShipwreckFrom90         bool                     `json:"shipwreckFrom90,omitempty"`
	ActivityHonor           bool                     `json:"activityHonor,omitempty"`
	JobWarGuide             bool                     `json:"jobWarGuide,omitempty"`
	ShardHelp               []string                 `json:"shardHelp,omitempty"`
	Alexandria              bool                     `json:"alexandria,omitempty"`
	BattleArena             bool                     `json:"battleArena,omitempty"`
	MainMenu                bool                     `json:"mainMenu,omitempty"`
	PvpQueue                bool                     `json:"pvpQueue,omitempty"`
	GrantName               bool                     `json:"grantName,omitempty"`
	RaisedGoldCaps          bool                     `json:"raisedGoldCaps,omitempty"`
	StorageGoldDepositLimit uint64                   `json:"storageGoldDepositLimit,omitempty"`
	Boat                    uint8                    `json:"boat,omitempty"`
	BoatOwned               bool                     `json:"boatOwned,omitempty"`
	WideTradeGold           bool                     `json:"wideTradeGold,omitempty"`
	UiTuning                *UiTuning                `json:"uiTuning,omitempty"`
}

/*
================
BootstrapResult.browserCharacter
================
*/
func (r *BootstrapResult) browserCharacter() *browserCharacterView {
	if r.Character == nil {
		return nil
	}
	return &browserCharacterView{
		Character: r.Character,
		HP:        CurrentHP(r.Character),
		MP:        CurrentMP(r.Character),
		MaxHP:     DerivedMaxHP(r.Character),
		MaxMP:     DerivedMaxMP(r.Character),
	}
}

/*
================
BootstrapResult.blobView
================
*/
func (r *BootstrapResult) blobView() any {
	if r.NativeResult == nativeResultFailure {
		return bootstrapBlobFailureView{
			NativeResult:    r.NativeResult,
			NativeErrorCode: r.NativeErrorCode,
			NativeError:     r.NativeError,
			Reason:          r.Reason,
		}
	}
	cooldowns := r.SkillCooldowns
	if cooldowns == nil {
		cooldowns = []EntrySkillCooldown{}
	}
	view := bootstrapBlobSuccessView{
		DiagnosticSessionID:       r.DiagnosticSessionID,
		InventorySlotCount:        inventory.BagEnd(r.Character),
		EquipmentSlotCount:        inventory.EquipmentSlotEnd,
		SimulationProtocolVersion: 1,
		NativeResult:              r.NativeResult,
		ProtocolVersion:           BootstrapProtocolVersion,
		DivisionID:                r.DivisionID,
		Character:                 r.browserCharacter(),
		BootstrapMode:             BootstrapMode,
		AcademyMember:             r.AcademyMember,
		EventGuideStateMask:       r.EventGuideStateMask,
		BubbleGuideStateMask:      r.BubbleGuideStateMask,
		RefObjSnapshot:            r.RefObjSnapshot,
		RefSkillSnapshot:          r.RefSkillSnapshot,
		SpiritSkills:              spiritSkillsField(r.SpiritSkills),
		SkillCooldowns:            cooldowns,
		ItemCooldowns:             r.ItemCooldowns,
		RefItemSnapshot:           r.RefItemSnapshot,
		MagicOptionSnapshot:       r.MagicOptionSnapshot,
		SessionConstants:          r.SessionConstants,
		AvatarMagicOptions:        r.AvatarMagicOptions,
		SiegeItemForgeGroups:      r.SiegeItemForgeGroups,
		SiegeFortressData:         r.SiegeFortressData,
		SiegeStructUpgrades:       r.SiegeStructUpgrades,
		GameWorldData:             r.GameWorldData,
		AvatarItems:               r.AvatarItems,
		JobGear:                   r.JobGear,
		JobGearOff:                r.JobGearOff,
		EquipItems:                r.EquipItems,
		LocalPlayerEntry:          r.LocalPlayerEntry,
		ChatPermissions:           r.ChatPermissions,
		ChatMessages:              r.ChatMessages,
		SystemMessages:            r.SystemMessages,
		UnlimitedItems:            r.UnlimitedItems,
		MasteryTotalOverride:      r.MasteryTotalOverride,
		LevelCap:                  r.LevelCap,
		EquipmentSets:             r.EquipmentSets,
		SocketStones:              r.SocketStones,
		CraftRecipes:              r.CraftRecipes,
		AwakenStones:              r.AwakenStones,
		StorageAutoStack:          r.StorageAutoStack,
		ChatItemLinks:             r.ChatItemLinks,
		FastDenReturn:             r.FastDenReturn,
		TradeTiers:                r.TradeTiers,
		Consignment:               r.Consignment,
		JobSuitHidesArmor:         r.JobSuitHidesArmor,
		FellowRiding:              r.FellowRiding,
		FellowLoadout:             r.FellowLoadout,
		AttackPetExpansion:        r.AttackPetExpansion,
		AlchemyBox:                r.AlchemyBox,
		QuickFuse:                 r.QuickFuse,
		MoonlitThiefSuit:          r.MoonlitThiefSuit,
		InventorySort:             r.InventorySort,
		ReverseReturnParty:        r.ReverseReturnParty,
		StorageTakeAll:            r.StorageTakeAll,
		ShipwreckFrom90:           r.ShipwreckFrom90,
		ActivityHonor:             r.ActivityHonor,
		JobWarGuide:               r.JobWarGuide,
		ShardHelp:                 r.ShardHelp,
		Alexandria:                r.Alexandria,
		BattleArena:               r.BattleArena,
		MainMenu:                  r.MainMenu,
		PvpQueue:                  r.PvpQueue,
		GrantName:                 r.GrantName,
		RaisedGoldCaps:            r.RaisedGoldCaps,
		StorageGoldDepositLimit:   r.StorageGoldDepositLimit,
		Boat:                      r.Boat,
		BoatOwned:                 r.BoatOwned,
		WideTradeGold:             r.WideTradeGold,
		UiTuning:                  r.UiTuning,
	}
	// A re-entry that stated the constants digest keeps its tables:
	// the two constant sections stay home (#4421).
	if r.OmitSessionConstants {
		view.RefObjSnapshot = nil
		view.MagicOptionSnapshot = nil
	}
	return view
}

/*
================
BootstrapResult.referenceBlobView
================
*/
func (r *BootstrapResult) referenceBlobView() any {
	if r.NativeResult == nativeResultFailure {
		return bootstrapBlobFailureView{
			NativeResult:    r.NativeResult,
			NativeErrorCode: r.NativeErrorCode,
			NativeError:     r.NativeError,
			Reason:          r.Reason,
		}
	}
	cooldowns := r.SkillCooldowns
	if cooldowns == nil {
		cooldowns = []EntrySkillCooldown{}
	}
	view := bootstrapReferenceBlobSuccessView{
		DiagnosticSessionID:       r.DiagnosticSessionID,
		InventorySlotCount:        inventory.BagEnd(r.Character),
		EquipmentSlotCount:        inventory.EquipmentSlotEnd,
		SimulationProtocolVersion: 1,
		NativeResult:              r.NativeResult,
		ProtocolVersion:           BootstrapProtocolVersion,
		DivisionID:                r.DivisionID,
		Character:                 r.browserCharacter(),
		BootstrapMode:             BootstrapMode,
		AcademyMember:             r.AcademyMember,
		EventGuideStateMask:       r.EventGuideStateMask,
		BubbleGuideStateMask:      r.BubbleGuideStateMask,
		RefObjSnapshot:            r.RefObjSnapshot,
		SpiritSkills:              spiritSkillsField(r.SpiritSkills),
		SkillCooldowns:            cooldowns,
		ItemCooldowns:             r.ItemCooldowns,
		RefItemSnapshot:           r.RefItemSnapshot,
		MagicOptionSnapshot:       r.MagicOptionSnapshot,
		SessionConstants:          r.SessionConstants,
		AvatarMagicOptions:        r.AvatarMagicOptions,
		SiegeItemForgeGroups:      r.SiegeItemForgeGroups,
		SiegeFortressData:         r.SiegeFortressData,
		SiegeStructUpgrades:       r.SiegeStructUpgrades,
		GameWorldData:             r.GameWorldData,
		AvatarItems:               r.AvatarItems,
		JobGear:                   r.JobGear,
		JobGearOff:                r.JobGearOff,
		EquipItems:                r.EquipItems,
		LocalPlayerEntry:          r.LocalPlayerEntry,
		ChatPermissions:           r.ChatPermissions,
		ChatMessages:              r.ChatMessages,
		SystemMessages:            r.SystemMessages,
		UnlimitedItems:            r.UnlimitedItems,
		MasteryTotalOverride:      r.MasteryTotalOverride,
		LevelCap:                  r.LevelCap,
		EquipmentSets:             r.EquipmentSets,
		SocketStones:              r.SocketStones,
		CraftRecipes:              r.CraftRecipes,
		AwakenStones:              r.AwakenStones,
		StorageAutoStack:          r.StorageAutoStack,
		ChatItemLinks:             r.ChatItemLinks,
		FastDenReturn:             r.FastDenReturn,
		TradeTiers:                r.TradeTiers,
		Consignment:               r.Consignment,
		JobSuitHidesArmor:         r.JobSuitHidesArmor,
		FellowRiding:              r.FellowRiding,
		FellowLoadout:             r.FellowLoadout,
		AttackPetExpansion:        r.AttackPetExpansion,
		AlchemyBox:                r.AlchemyBox,
		QuickFuse:                 r.QuickFuse,
		MoonlitThiefSuit:          r.MoonlitThiefSuit,
		InventorySort:             r.InventorySort,
		ReverseReturnParty:        r.ReverseReturnParty,
		StorageTakeAll:            r.StorageTakeAll,
		ShipwreckFrom90:           r.ShipwreckFrom90,
		ActivityHonor:             r.ActivityHonor,
		JobWarGuide:               r.JobWarGuide,
		ShardHelp:                 r.ShardHelp,
		Alexandria:                r.Alexandria,
		BattleArena:               r.BattleArena,
		MainMenu:                  r.MainMenu,
		PvpQueue:                  r.PvpQueue,
		GrantName:                 r.GrantName,
		RaisedGoldCaps:            r.RaisedGoldCaps,
		StorageGoldDepositLimit:   r.StorageGoldDepositLimit,
		Boat:                      r.Boat,
		BoatOwned:                 r.BoatOwned,
		WideTradeGold:             r.WideTradeGold,
		UiTuning:                  r.UiTuning,
	}
	// A re-entry that stated the constants digest keeps its tables:
	// the two constant sections stay home (#4421).
	if r.OmitSessionConstants {
		view.RefObjSnapshot = nil
		view.MagicOptionSnapshot = nil
	}
	return view
}

/*
================
spiritSkillsField

The views' spirit skills field (port-only, SRO_NASRUN). Off, the list is
nil and the field stays absent: the native entry. On, the field is named
even when nothing is lent, since the browser follows the switch by the
field's presence (#5933). encoding/json's omitempty drops an empty slice
as it drops nil, so the views hold a pointer, which it drops only when
nil; a plain slice hid the fifth avatar socket from every player whose
Spirit lent nothing (#6207).
================
*/
func spiritSkillsField(skills []uint32) *[]uint32 {
	if skills == nil {
		return nil
	}
	return &skills
}

/*
================
MarshalJSON

MarshalJSON emits the native failure or success envelope.
================
*/
func (r *BootstrapResult) MarshalJSON() ([]byte, error) {
	if r.NativeResult == nativeResultFailure {
		return json.Marshal(bootstrapFailureView{
			NativeResult:    r.NativeResult,
			NativeErrorCode: r.NativeErrorCode,
			NativeError:     r.NativeError,
			Packets:         r.Packets,
			Reason:          r.Reason,
		})
	}

	var characterView *characterSnapshotView
	if r.Character != nil {
		characterView = &characterSnapshotView{
			Character: r.Character,
			MaxHP:     DerivedMaxHP(r.Character),
			MaxMP:     DerivedMaxMP(r.Character),
		}
	}
	cooldowns := r.SkillCooldowns
	if cooldowns == nil {
		cooldowns = []EntrySkillCooldown{}
	}
	return json.Marshal(bootstrapSuccessView{
		DiagnosticSessionID:       r.DiagnosticSessionID,
		InventorySlotCount:        inventory.BagEnd(r.Character),
		EquipmentSlotCount:        inventory.EquipmentSlotEnd,
		SimulationProtocolVersion: 1,
		NativeResult:              r.NativeResult,
		ProtocolVersion:           BootstrapProtocolVersion,
		DivisionID:                r.DivisionID,
		Character:                 characterView,
		BootstrapMode:             BootstrapMode,
		AcademyMember:             r.AcademyMember,
		EventGuideStateMask:       r.EventGuideStateMask,
		BubbleGuideStateMask:      r.BubbleGuideStateMask,
		RefObjSnapshot:            r.RefObjSnapshot,
		RefSkillSnapshot:          r.RefSkillSnapshot,
		SpiritSkills:              spiritSkillsField(r.SpiritSkills),
		SkillCooldowns:            cooldowns,
		ItemCooldowns:             r.ItemCooldowns,
		RefItemSnapshot:           r.RefItemSnapshot,
		MagicOptionSnapshot:       r.MagicOptionSnapshot,
		SessionConstants:          r.SessionConstants,
		AvatarMagicOptions:        r.AvatarMagicOptions,
		SiegeItemForgeGroups:      r.SiegeItemForgeGroups,
		SiegeFortressData:         r.SiegeFortressData,
		SiegeStructUpgrades:       r.SiegeStructUpgrades,
		GameWorldData:             r.GameWorldData,
		AvatarItems:               r.AvatarItems,
		JobGear:                   r.JobGear,
		JobGearOff:                r.JobGearOff,
		EquipItems:                r.EquipItems,
		LocalPlayerEntry:          r.LocalPlayerEntry,
		ChatPermissions:           r.ChatPermissions,
		ChatMessages:              r.ChatMessages,
		SystemMessages:            r.SystemMessages,
		Packets:                   r.Packets,
		UnlimitedItems:            r.UnlimitedItems,
		MasteryTotalOverride:      r.MasteryTotalOverride,
		LevelCap:                  r.LevelCap,
		EquipmentSets:             r.EquipmentSets,
		SocketStones:              r.SocketStones,
		CraftRecipes:              r.CraftRecipes,
		AwakenStones:              r.AwakenStones,
		StorageAutoStack:          r.StorageAutoStack,
		ChatItemLinks:             r.ChatItemLinks,
		FastDenReturn:             r.FastDenReturn,
		TradeTiers:                r.TradeTiers,
		Consignment:               r.Consignment,
		JobSuitHidesArmor:         r.JobSuitHidesArmor,
		FellowRiding:              r.FellowRiding,
		FellowLoadout:             r.FellowLoadout,
		AttackPetExpansion:        r.AttackPetExpansion,
		AlchemyBox:                r.AlchemyBox,
		QuickFuse:                 r.QuickFuse,
		MoonlitThiefSuit:          r.MoonlitThiefSuit,
		InventorySort:             r.InventorySort,
		ReverseReturnParty:        r.ReverseReturnParty,
		StorageTakeAll:            r.StorageTakeAll,
		ShipwreckFrom90:           r.ShipwreckFrom90,
		ActivityHonor:             r.ActivityHonor,
		JobWarGuide:               r.JobWarGuide,
		ShardHelp:                 r.ShardHelp,
		Alexandria:                r.Alexandria,
		BattleArena:               r.BattleArena,
		MainMenu:                  r.MainMenu,
		PvpQueue:                  r.PvpQueue,
		GrantName:                 r.GrantName,
		RaisedGoldCaps:            r.RaisedGoldCaps,
		StorageGoldDepositLimit:   r.StorageGoldDepositLimit,
		Boat:                      r.Boat,
		BoatOwned:                 r.BoatOwned,
		WideTradeGold:             r.WideTradeGold,
		UiTuning:                  r.UiTuning,
	})
}
