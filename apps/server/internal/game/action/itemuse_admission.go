/*
===========================================================================

itemuse_admission.go - which item families may be used at all

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

/*
==================
itemUseFamily

New usable families must enter this closed dispatch only after their effect,
prerequisites, cooldown and native receipt are implemented together. A name,
recovery-looking parameter or client type word never grants use permission.
==================
*/
type itemUseFamily uint8

const (
	itemUseUnsupported itemUseFamily = iota
	itemUseRecovery
	itemUseSummoner
	itemUsePetSkill
	itemUseSkill
	itemUseReturn
	itemUseBerserk
	itemUseCure
	itemUsePetPotion
	itemUsePetCure
	itemUsePetRevive
	itemUseFellowEvolution
	itemUsePetFeed
	itemUseMonsterCapsule
	itemUseQuestTool
	itemUseComposite
	itemUsePersistentSummoner
	itemUsePetExtension
	itemUseResurrection
	itemUseStatRecall
	itemUseSkillRecall
	itemUseFirework
	itemUseRepairHammer
	itemUseWarehouseTicket
	itemUseSkinChange
	itemUseGenderTool
	itemUsePremiumTicket
	itemUseSkillTimeTicket
	itemUseStructureRepair
	itemUseMercenary
	itemUseGlobalChat
	itemUseStallDecoration
	itemUseReverseReturn
	itemUseNameChange
	itemUseCrestDelete
	itemUseGuildRecall
	itemUseSummonScroll
	itemUseModelSwitcher
	itemUseSpiritWake
	itemUseSpiritExtension
	itemUsePartySummonScroll
	itemUsePandoraBox
	itemUseEquipSwitch
	itemUseMonsterSummonScroll
	itemUseExpScroll
	itemUseBerserkLook
	itemUseExpansion
	itemUseTempleHole
	itemUseSummonFlower
	itemUseCollectionBook
	itemUseSiegeManual
	itemUseSiegeTablet
	itemUseShockBomb
	itemUseCraftScroll
)

/*
================
admittedItemUseFamily

Classify the reference family only. Quest tools still require a matching
active native handler before inventory consumption can be authorized.
================
*/
func admittedItemUseFamily(ref *enterworld.ItemRef) itemUseFamily {
	if ref == nil {
		return itemUseUnsupported
	}
	// #1689 (port-only, not native): the name-change scroll reuses this
	// shipped mall item, which no native family claims (TypeIDs
	// 3/3/13/11), so admission is by codename and the family's handler
	// re-checks the SRO_NAME_CHANGE_SCROLL flag before any effect
	// (namechange.go). The classification alone grants nothing.
	if ref.Codename == NameChangeScrollItem {
		return itemUseNameChange
	}
	// Port-only, not native: the equipment switch scrolls reuse shipped
	// items no native family claims, so admission is by codename too and
	// the handler re-checks each scroll's own flag (commerce/equipswitch.go).
	if _, ok := commerce.EquipSwitchScrollByCodename(ref.Codename); ok {
		return itemUseEquipSwitch
	}
	// The reference server's expendable-use switch sends 3/3/12/7 to the
	// Hole handler (forgotten-world-entry-v1188.md claim 4.1).
	if ref.TypeIDs == templeHoleTypeIDs && monster.ForgottenWorldEntryEnabled() {
		return itemUseTempleHole
	}
	// The Collection Book's talismans (3/3/12/5) are ordinary item uses
	// (forgotten-world-collection-book-v1188.md, section 1): the server
	// reads the theme and slot from the item's codename, never from the
	// request. The v1.188 book ships behind SRO_CAP110_TEMPLE; v1.150 has
	// no book.
	if ref.TypeIDs == collectionBookTypeIDs && monster.TempleEnabled() {
		return itemUseCollectionBook
	}
	if ref.TypeIDs == [4]int64{3, 3, 12, 1} {
		return itemUseMercenary
	}
	// Native expendable dispatch case 3 (type 4 = 3): the Guild Member
	// Summon Scroll (guildrecall.go), beside the mercenary (1) and the
	// crest deletes (2) in the same type block.
	if ref.TypeIDs == [4]int64{3, 3, 12, 3} {
		return itemUseGuildRecall
	}
	// Native item use case 4 (type 4 = 5): the Global Chatting item (globalchat.go).
	if ref.TypeIDs == globalChatTypeIDs {
		return itemUseGlobalChat
	}
	// #3257 (port-only, not native): the three mall summon scrolls
	// reuse the shipped quest-tool type (3/3/9/0), so admission is by
	// codename and the family's handler re-checks SRO_MALL_CATEGORIES
	// before any effect (summonscroll.go). The classification alone
	// grants nothing.
	if SummonScrollCount(ref.Codename) != 0 {
		return itemUseSummonScroll
	}
	// Port-only, not native to v1.150 (partysummonscroll.go): the
	// v1.188 party Monster Summon Scroll and the sibling scroll the
	// attendance tiers pay, admitted by codename; the handler
	// re-checks the source that hands the used one out before any effect.
	if ref.Codename == PartySummonScrollItem || ref.Codename == PartySummonScrollAttendanceItem {
		return itemUsePartySummonScroll
	}
	// Port-only, likewise: Pandora's Box opened from the bag (pandorabox.go).
	if ref.Codename == PandoraBoxItem {
		return itemUsePandoraBox
	}
	// The Magic POP summon flowers (3/3/3/20, summonflower.go): the family
	// is the TypeID, never a RefObjID. The handler resolves the kind from
	// the item's Desc1 codename and leaves flower 01 refused.
	if ref.TypeIDs == [4]int64{3, 3, 3, 20} {
		return itemUseSummonFlower
	}
	// The monster summon scrolls, admitted by codename: the later-native
	// Rigid L2 scrolls (3/3/3/23, #3785) and the native anti-bot stone
	// (3/3/3/2, #4530). The handler needs no switch: the use path is
	// the later server's (monstersummonscroll.go).
	if _, ok := MonsterSummonScrollMonster(ref.Codename); ok {
		return itemUseMonsterSummonScroll
	}
	if ref.TypeIDs == [4]int64{3, 3, 9, 0} {
		return itemUseQuestTool
	}
	if ref.TypeIDs == [4]int64{3, 3, 3, 1} && (ref.ReturnDestination == "RESURRECT" || ref.ReturnDestination == "THIEFDEN") {
		return itemUseReturn
	}
	// The monster capsule (TID 3/2/2): the monster mask.
	if wire.IsMonsterCapsule(ref.TypeFlags()) {
		return itemUseMonsterCapsule
	}
	// Port-only (SRO_NASRUN, #3456 step 2): using a Devil's Spirit wakes
	// its clock, as the v1.188 server's use path does for its 3/1/14/1
	// rows; the handler re-checks the switch (spiritwake.go).
	if ref.TypeIDs == [4]int64{3, 1, 14, 1} {
		return itemUseSpiritWake
	}
	// Port-only (SRO_NASRUN, #3456 slice 4): the extension gear, the
	// v1.188 server's 3/3/13/16 case (spiritextend.go). v1.150 has no
	// row of this type.
	if ref.TypeIDs == [4]int64{3, 3, 13, 16} {
		return itemUseSpiritExtension
	}
	if ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 3 && ref.TypeIDs[2] == 13 && ref.TypeIDs[3] >= 1 && ref.TypeIDs[3] <= 3 {
		return itemUseSkill
	}
	if ref.TypeIDs == [4]int64{3, 3, 1, 10} {
		return itemUseStructureRepair
	}
	if ref.TypeIDs == [4]int64{3, 3, 1, 8} {
		return itemUseBerserk
	}
	if ref.TypeIDs == [4]int64{3, 3, 13, 12} {
		return itemUsePetExtension
	}
	// Native special consumable case 5 (type 4 = 6): the resurrection scroll, usable only dead.
	if ref.TypeIDs == [4]int64{3, 3, 13, 6} {
		return itemUseResurrection
	}
	// Native family 6: a firework only needs a living user; its whole effect
	// is the item visual every use publishes. Type 4 = 2 is the fortress shock
	// bomb, a siege item (shock_bomb.go).
	if ref.TypeIDs == [4]int64{3, 3, 6, 1} {
		return itemUseFirework
	}
	// Port-only, later-native: a recipe scroll (craftscroll.go).
	if ref.TypeIDs == craftScrollTypeIDs {
		return itemUseCraftScroll
	}
	if ref.TypeIDs == shockBombTypeIDs {
		return itemUseShockBomb
	}
	// The barricade and camp manuals: the server's expendable case for
	// TID4 8, its siege summon check (siege_manual.go).
	if ref.TypeIDs == siegeManualTypeIDs {
		return itemUseSiegeManual
	}
	// The fortress tablets, guard scrolls and flags: the server's
	// expendable cases for TID4 6, 7 and 9 (siege_tablet.go).
	if ref.TypeIDs == siegeTabletTypeIDs || ref.TypeIDs == siegeGuardTypeIDs || ref.TypeIDs == siegeFlagTypeIDs {
		return itemUseSiegeTablet
	}
	// The reverse return scroll (reversereturn.go), spent from the bag.
	if ref.TypeIDs == [4]int64{3, 3, 3, 3} {
		return itemUseReverseReturn
	}
	// Native item use case 3 (type 4 = 4): a stall booth decoration, kept for good.
	if ref.TypeIDs == [4]int64{3, 3, 3, 4} {
		return itemUseStallDecoration
	}
	// Native special consumable case 6 (type 4 = 7): the repair hammer (npcrepair.go).
	if ref.TypeIDs == [4]int64{3, 3, 13, 7} {
		return itemUseRepairHammer
	}
	// Native special consumable cases 3 and 4 (type 4 = 4 and 5): the premium time tickets.
	if ref.TypeIDs == [4]int64{3, 3, 13, 4} {
		return itemUsePremiumTicket
	}
	if ref.TypeIDs == [4]int64{3, 3, 13, 5} {
		return itemUseSkillTimeTicket
	}
	// #3257 (port-only, not native): the mall model switchers ship as
	// the gender tool's 3/3/13/8, so admission is by codename ahead of
	// the tool's arm, and the family's handler re-checks
	// SRO_MALL_CATEGORIES before any effect (modelswitcher.go). The
	// classification alone grants nothing.
	if IsModelSwitcher(ref.Codename) {
		return itemUseModelSwitcher
	}
	// Native special consumable case 7 (type 4 = 8): the armour gender change (gendertool.go).
	if ref.TypeIDs == [4]int64{3, 3, 13, 8} {
		return itemUseGenderTool
	}
	// Native special consumable case 8 (type 4 = 9): the character skin change (skinchange.go).
	if ref.TypeIDs == [4]int64{3, 3, 13, 9} {
		return itemUseSkinChange
	}
	// Type 4 = 10: the remote warehouse ticket (storage.go).
	if ref.TypeIDs == [4]int64{3, 3, 13, 10} {
		return itemUseWarehouseTicket
	}
	// Type 4 = 13 splits on Param1 (itemdata column 29c): 1 is the Hwan
	// scroll, which fills the berserk gauge like the type 3/3/1/8 item
	// above (ITEM_MALL_HWAN 9259); 2 is the stat point recall
	// (ITEM_MALL_(STR|INT)_RECALL 9253..9258, progression/statrecall.go);
	// 5 is the port's skill reset scroll.
	// Param1 3 (ITEM_MALL_AUTO_POTION_TICKET 9260) and 4
	// (ITEM_MALL_FRIEND_RETURN_SCROLL 9261) ship with the same type. The
	// v1.188 server has no handler for them: its special-consumable
	// switch answers every TID4 13 with a refusal before it reads Param1
	// (research/findings/item-use-13-13-param1.md has the trail). They
	// stay unsupported (refused, nothing
	// spent), as does any other Param1. Only Param1 2 reaches the
	// recall, which spends the scroll resetting a player's stat points.
	if ref.TypeIDs == [4]int64{3, 3, 13, 13} {
		param1, _ := ref.NativeFields.Lookup("itemParam1_29c")
		switch param1 {
		case 1:
			return itemUseBerserk
		case 2:
			return itemUseStatRecall
		case 5:
			// The v1.696 skill reset (port-only, not native:
			// progression/skillrecall.go).
			return itemUseSkillRecall
		case berserkLookKind:
			// The v1.696 Berserk looks (port-only, berserklook.go); the use
			// re-checks its switch.
			return itemUseBerserkLook
		}
		return itemUseUnsupported
	}
	// The composite scroll (UIU1 param jobs).
	if ref.TypeIDs == [4]int64{3, 3, 13, 14} {
		return itemUseComposite
	}
	// Later-native (#4240 part 3): the EXP/SP increase scrolls (3/3/13/21)
	// start a timed param-job keeper (expscroll.go); no v1.150 row
	// carries the type.
	if ref.TypeIDs == [4]int64{3, 3, 13, 21} {
		return itemUseExpScroll
	}
	// Later-native (#4240 part 3): the inventory and warehouse addition
	// items (3/3/13/17) grow a capacity once their limits allow
	// (expansion.go); no v1.150 row carries the type.
	if ref.TypeIDs == [4]int64{3, 3, 13, 17} {
		return itemUseExpansion
	}
	// The crest delete items (#2282, crestdelete.go): the four crest
	// items share type 3/3/12/2 and split on their params - param1
	// 1 guild / 2 union, param2 1 register / 2 delete. Only a delete
	// is admitted here; a register's image cannot ride this packet,
	// so the register rows stay refused on the use lane and stand
	// their crests through the upload lane instead
	// (crestregister.go).
	if ref.TypeIDs == [4]int64{3, 3, 12, 2} {
		if param2, _ := ref.NativeFields.Lookup("itemParam2_2a0"); param2 == 2 {
			return itemUseCrestDelete
		}
	}
	// The native COS item use, and the v1.150 client appends the COS gid for TID4 4/5/7
	// (client 6963CF) and for the TID3 2 TID4 7 cure (696336). TID4 6 is the
	// revival scroll (696490 / server case 6).
	if ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 3 && ref.TypeIDs[2] == 1 {
		switch ref.TypeIDs[3] {
		case 4, 5, 7:
			return itemUsePetPotion
		case 6:
			return itemUsePetRevive
		case 9:
			return itemUsePetFeed
		}
	}
	if ref.TypeIDs == [4]int64{3, 3, 2, 7} {
		return itemUsePetCure
	}
	if isFellowEvolutionPotion(ref) {
		return itemUseFellowEvolution
	}
	// TID3 2 is the player cure family; TID4 1 is the universal pill.
	// TID4 7 is the pet cure, which the native COS item use applies to the owner's COS, not
	// the player, so it never enters the player cure path.
	if ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 3 && ref.TypeIDs[2] == 2 && ref.TypeIDs[3] != 7 {
		return itemUseCure
	}
	if _, ok := potionType(ref.TypeIDs); ok {
		return itemUseRecovery
	}
	if wire.IsCosSummoner(ref.TypeFlags()) && (ref.TypeIDs[3] == 1 || ref.TypeIDs[3] == 2) {
		return itemUsePersistentSummoner
	}
	if cosSummonerType(ref.TypeIDs) {
		return itemUseSummoner
	}
	if petSkillItemType(ref.TypeIDs) {
		return itemUsePetSkill
	}
	return itemUseUnsupported
}

/*
================
itemUseRequirements

The reference's use flag, country and typed requirements admit every family.
================
*/
func itemUseRequirements(character *enterworld.Character, ref *enterworld.ItemRef) uint8 {
	permission, present := ref.NativeFields.Lookup("canUse")
	if !present || math.IsNaN(permission) || math.IsInf(permission, 0) ||
		permission < 0 || permission > 255 || math.Trunc(permission) != permission {
		return wire.ErrCodeInvalidRequest
	}
	// Only the two disabled style fireworks may override an explicit zero.
	// The shop flag changes no other requirement or item family.
	styleFirework := permission == 0 && commerce.StyleFireworkUse(ref.Codename) && admittedItemUseFamily(ref) == itemUseFirework
	if uint8(permission)&1 == 0 && !styleFirework {
		return wire.ErrCodeInvalidRequest
	}
	if ref.Country != 3 && ref.Country != int64(enterworld.NativeCountryByte9C(character)) {
		return wire.ErrCodeCountryMismatch
	}
	if ref.RequiredStr < 0 || ref.RequiredInt < 0 {
		return wire.ErrCodeInvalidRequest
	}
	if enterworld.CharacterStrength(character) < ref.RequiredStr {
		return wire.ErrCodeStrengthRequired
	}
	if enterworld.CharacterIntellect(character) < ref.RequiredInt {
		return wire.ErrCodeIntellectRequired
	}
	// Reuse the native typed requirement walk rather than testing only the
	// first pair or mistaking a mastery ID for a character level.
	requirements := characterEquipRequirements{character: character}
	if quadWalk(ref, func(kind int64) (int64, bool) {
		if kind == 1 {
			return requirements.characterLevel(), true
		}
		return 0, false
	}) {
		return wire.ErrCodeItemUseLevelRequired
	}
	if quadWalk(ref, func(kind int64) (int64, bool) {
		if kind <= 10 || kind > math.MaxUint32 {
			return 0, false
		}
		level, ok := enterworld.MasteryLevel(character, uint32(kind))
		return clampToU8(level), ok
	}) {
		return wire.ErrCodeInvalidRequest
	}
	return 0
}

/*
==================
recoveryCooldownDuration

The reference server's recovery use starts the reuse lock from the recovery amount's
arm. Absolute potions lock 1.1 s in China and 15.1 s in Europe; percentage
potions lock 4.1 s in both. The native server guard outlasts the client
icon by 100 ms. The native reuse check tests independent category reuse bits, so changing
stack/grade cannot evade a lane, and HP must not block MP.
==================
*/
func recoveryCooldownDuration(character *enterworld.Character, absolute bool) (int64, bool) {
	if !absolute {
		return 4100, true
	}
	switch enterworld.NativeCountryByte9C(character) {
	case 0:
		return 1100, true
	case 1:
		return 15100, true
	default:
		return 0, false
	}
}

/*
================
petSkillWindowHasCapacity

Expiry belongs to the sweep; admission cannot silently evict a live window.
================
*/
func petSkillWindowHasCapacity(character *enterworld.Character, ref *enterworld.ItemRef) bool {
	// The sweep owns expiry and its removal receipt. Do not silently discard
	// expired entries here: the client board still needs that publication.
	if len(character.PetSkillWindows) < petSkillWindowCapacity {
		return true
	}
	if len(character.PetSkillWindows) > petSkillWindowCapacity {
		return false
	}
	for _, window := range character.PetSkillWindows {
		if window.ItemRefObjID == ref.RefObjID {
			return true
		}
	}
	return false
}

/*
================
ItemUseSupported

Whether the server has a use handler for ref's family: the catalogue
export reads this registry instead of keeping its own list.
================
*/
func ItemUseSupported(ref *enterworld.ItemRef) bool {
	return admittedItemUseFamily(ref) != itemUseUnsupported
}
