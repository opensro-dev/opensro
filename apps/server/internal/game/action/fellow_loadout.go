/*
===========================================================================

fellow_loadout.go - later-native Fellow item and readied-skill transactions

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT, #4797). The v1.150
port extends the owned-COS command with a tagged tail (0xF1): a query, an
equipment swap, a readied book's install or removal, a slot's toggle and
the stored skill EXP's withdrawal. Swaps and installs commit through the
same inventory authority as growth-pet gear, and the loadout lives in the
scroll's own record (domain.CharacterCOS.Fellow), so it goes wherever the
scroll goes; fellowLoadBound says when it holds the scroll back.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// EnvFellowLoadout switches the loadout on; unset is v1.150's attack pet.
	EnvFellowLoadout = "SRO_FELLOW_LOADOUT"
	// fellowLoadoutTag marks the owned-COS command's loadout tail
	// (port-only, custom: v1.150 has no Fellow command to borrow).
	fellowLoadoutTag = 0xf1
	// fellowLoadoutCommandSize: gid (4), tag, operation, position, bag slot.
	fellowLoadoutCommandSize = 8
	// The tail's byte offsets after the gid and tag.
	fellowLoadoutOpAt  = 5
	fellowLoadoutPosAt = 6
	fellowLoadoutBagAt = 7
	// opFellowLoadout is the port-only answer carrying the loadout view
	// (port-only, custom; doc.go lists it).
	opFellowLoadout uint16 = 0x3fe2
	// fellowRemovalRondo is the item a readied book's removal consumes.
	fellowRemovalRondo = "ITEM_ETC_ARCHEMY_RONDO_01"
	// fellowGearMarker is in every Fellow piece's codename.
	fellowGearMarker = "_PET2_EQUIP_"
	// fellowGearKindTattoo is the last TID4 kind: both tattoo positions
	// take it.
	fellowGearKindTattoo = 7
	// fellowStarterPieces and fellowStarterParamFirst: a Fellow scroll
	// names its five starter pieces in ParamDescriptions[13..17]
	// (copy_starter_gear stages them into columns 145 and on).
	fellowStarterPieces     = 5
	fellowStarterParamFirst = 13
	// fellowSkillFamilyParts: P2SKILL_<ROLE>_<LEVEL>_<GRADE> splits into
	// four; a family is its role and grade.
	fellowSkillFamilyParts = 4
)

// fellowGearTypeIDs and fellowBookTypeIDs are the later items' TIDs: a
// piece is 3/1/15/kind, a readied book 3/3/15/31.
var (
	fellowGearTypeIDs = [3]int64{3, 1, 15}
	fellowBookTypeIDs = [4]int64{3, 3, 15, 31}
)

// The loadout command's operations (the client's FELLOW_OP_*).
const (
	fellowQuery byte = iota
	fellowEquip
	fellowUnequip
	fellowReady
	fellowForget
	fellowWithdrawSP
	fellowToggle
)

/*
================
FellowLoadoutFromEnv
================
*/
func FellowLoadoutFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFellowLoadout))) {
	case "on", "true", "1":
		return true
	}
	return false
}

/*
================
fellowLoadoutRequirement

Whether a later item fits the Fellow's role and level.
================
*/
func fellowLoadoutRequirement(ref *enterworld.ItemRef, pet *domain.CharacterCOS) bool {
	role := companion.FellowRoleOf(pet.Codename)
	return ref != nil && role != 0 && ref.NativeFields.Get(fellowColRole) == float64(role) &&
		ref.ReqQuadTypes[0] == 1 && ref.ReqQuadValues[0] >= 1 && ref.ReqQuadValues[0] <= int64(pet.Level)
}

/*
================
fellowGearPosition

Whether ref is a Fellow piece worn at pos: kind pos+1, with both tattoo
positions taking the tattoo kind.
================
*/
func fellowGearPosition(ref *enterworld.ItemRef, pos byte) bool {
	if ref == nil || !strings.Contains(ref.Codename, fellowGearMarker) ||
		[3]int64(ref.TypeIDs[:3]) != fellowGearTypeIDs || pos >= domain.FellowGearSlots {
		return false
	}
	return ref.TypeIDs[3] == int64(min(pos+1, fellowGearKindTattoo))
}

/*
================
fellowBook

Whether ref is a readied book of one of the three roles.
================
*/
func fellowBook(ref *enterworld.ItemRef) bool {
	if ref == nil || ref.TypeIDs != fellowBookTypeIDs {
		return false
	}
	code := ref.AssociatedSkillCodename
	return strings.HasPrefix(code, "P2SKILL_ASS_") || strings.HasPrefix(code, "P2SKILL_PRO_") ||
		strings.HasPrefix(code, "P2SKILL_ENC_")
}

/*
================
fellowUnlocked

How many readied slots a Fellow of level has open: one per
fellowSkillUnlockLevels (v1.696 client 0x6e3980).
================
*/
func fellowUnlocked(level byte) byte {
	return min(level/fellowSkillUnlockLevels, domain.FellowSkillSlots)
}

/*
================
fellowSlotView

One worn piece or readied book, as the client's window names it.
================
*/
type fellowSlotView struct {
	ID   uint32 `json:"id"`
	Name string `json:"name"`
}

/*
================
fellowLoadoutView

The opFellowLoadout answer (the client's decodeFellowLoadout).
================
*/
type fellowLoadoutView struct {
	DisabledSkills uint8                                    `json:"disabledSkills"`
	Ref            uint32                                   `json:"ref"`
	GID            uint32                                   `json:"gid"`
	Role           companion.FellowRole                     `json:"role"`
	Unlocked       byte                                     `json:"unlocked"`
	Gear           [domain.FellowGearSlots]*fellowSlotView  `json:"gear"`
	Skills         [domain.FellowSkillSlots]*fellowSlotView `json:"skills"`
	StoredSP       uint32                                   `json:"storedSp"`
}

/*
================
fellowLoadoutFrame

The loadout view of pet, for its owner's window.
================
*/
func (rt *Runtime) fellowLoadoutFrame(pet *domain.CharacterCOS) wire.Frame {
	v := fellowLoadoutView{GID: pet.GID, Ref: pet.RefObjID, Role: companion.FellowRoleOf(pet.Codename), Unlocked: fellowUnlocked(pet.Level)}
	if pet.Fellow != nil {
		rt.fillFellowLoadoutView(&v, pet.Fellow)
	}
	body, _ := json.Marshal(v)
	return wire.Frame{Opcode: opFellowLoadout, Payload: body}
}

/*
================
fillFellowLoadoutView

The worn pieces and readied books by name; a row whose reference is gone
shows as empty.
================
*/
func (rt *Runtime) fillFellowLoadoutView(v *fellowLoadoutView, loadout *domain.FellowLoadout) {
	items := rt.deps.ItemReferences()
	v.StoredSP = loadout.StoredSP
	v.DisabledSkills = loadout.DisabledSkills
	for i, row := range loadout.Equipment {
		if row == nil {
			continue
		}
		if ref, ok := items.ItemRefByID(row.RefObjID); ok && ref != nil {
			v.Gear[i] = &fellowSlotView{ref.RefObjID, ref.Name}
		}
	}
	for i, code := range loadout.Readied {
		if code == "" {
			continue
		}
		if ref, ok := items.ItemRefByCodename(code); ok && ref != nil {
			v.Skills[i] = &fellowSlotView{ref.RefObjID, ref.Name}
		}
	}
}

/*
================
initializeFellowLoadout

Gives a Fellow its scroll's five authored starter pieces, once, bound to
the character. A Fellow saved before the switch was on takes the same
path the first time its owner opens the window.
================
*/
func (rt *Runtime) initializeFellowLoadout(pet *domain.CharacterCOS, scroll *enterworld.ItemRef) {
	if !rt.FellowLoadout || scroll == nil || companion.FellowRoleOf(pet.Codename) == 0 || pet.Fellow != nil {
		return
	}
	loadout := &domain.FellowLoadout{}
	items := rt.deps.ItemReferences()
	for pos := byte(0); pos < fellowStarterPieces; pos++ {
		ref, ok := items.ItemRefByCodename(scroll.ParamDescriptions[fellowStarterParamFirst+pos])
		if !ok || !fellowGearPosition(ref, pos) || !fellowLoadoutRequirement(ref, pet) {
			continue
		}
		loadout.Equipment[pos] = &domain.InventoryRow{RefObjID: ref.RefObjID, Codename: ref.Codename,
			TypeFlags: ref.TypeFlags(), Slot: int64(pos), StackCount: 1, VarianceBits: "0",
			Durability: int64(fellowItemDurability(ref)), CharacterBound: true}
	}
	pet.Fellow = loadout
}

/*
================
fellowItemDurability

A new piece's durability: its row's authored minimum, at least 1.
================
*/
func fellowItemDurability(ref *enterworld.ItemRef) uint32 {
	return uint32(max(1, ref.NativeFields.Get(fellowColDurability)))
}

/*
================
handleFellowLoadout

The loadout command: a query answers the view, every change commits in
one character update and answers the view with the bag's frames. A
refusal answers the pet-training receipt, as the growth pet's gear does.
================
*/
func (rt *Runtime) handleFellowLoadout(division string, c *enterworld.Character, payload []byte) OpResult {
	gid := binary.LittleEndian.Uint32(payload)
	op, pos, bag := payload[fellowLoadoutOpAt], payload[fellowLoadoutPosAt], payload[fellowLoadoutBagAt]
	if !rt.FellowLoadout || op > fellowToggle {
		return OpResult{}
	}
	snapshot, _ := rt.commandCOSSnapshot(division, c, gid)
	if snapshot == nil {
		return OpResult{}
	}
	pet := snapshot.CompanionByGID(gid)
	if pet == nil || companion.FellowRoleOf(pet.Codename) == 0 || pet.BroodStage != 0 {
		return OpResult{}
	}
	if op == fellowForget && !rt.fellowEvolutionAtStable(division, c) {
		return petTrainingReceipt("Select a nearby stable keeper to use a Removal Rondo.")
	}
	if op == fellowQuery {
		return OpResult{Frames: []wire.Frame{rt.fellowLoadoutFrame(rt.queriedFellow(c, gid, pet))}}
	}
	if pet.Mounted || pet.CurrentHP == 0 || rt.Stalls.Keeping(division, c.Name) ||
		rt.Exchanges.Trading(division, c.Name) {
		return petTrainingReceipt("Dismount your Fellow and close trade before changing its loadout.")
	}
	var frames []wire.Frame
	refusal := errors.New("the Fellow loadout could not be saved")
	if !rt.deps.Update(c, "fellow-loadout", func() bool {
		frames, refusal = rt.changeFellowLoadout(division, c, gid, op, pos, bag)
		return refusal == nil
	}) {
		if refusal == nil {
			return petTrainingReceipt("The Fellow loadout could not be saved.")
		}
		message := refusal.Error()
		return petTrainingReceipt(strings.ToUpper(message[:1]) + message[1:] + ".")
	}
	return OpResult{Frames: frames}
}

/*
================
queriedFellow

The Fellow a query answers: pet, with its starter pieces given first if
it has no loadout yet.
================
*/
func (rt *Runtime) queriedFellow(c *enterworld.Character, gid uint32, pet *domain.CharacterCOS) *domain.CharacterCOS {
	if pet.Fellow != nil {
		return pet
	}
	if initialized := rt.initializeOwnedFellow(c, gid); initialized != nil {
		return initialized
	}
	return pet
}

/*
================
initializeOwnedFellow

Brings forward a standing Fellow saved before the loadout switch was on.
Its own scroll remains the starter source.
================
*/
func (rt *Runtime) initializeOwnedFellow(c *enterworld.Character, gid uint32) *domain.CharacterCOS {
	var initialized *domain.CharacterCOS
	if !rt.deps.Update(c, "fellow-starter-loadout", func() bool {
		pet := c.CompanionByGID(gid)
		if pet == nil || !pet.Summoned || pet.Fellow != nil {
			return false
		}
		summoner, ok := inventoryRowAt(c, pet.InventorySlot)
		if !ok {
			return false
		}
		ref, _ := rt.deps.ItemReferences().ItemRefByID(summoner.RefObjID)
		rt.initializeFellowLoadout(pet, ref)
		if pet.Fellow == nil {
			return false
		}
		initialized = domain.CloneCOS(pet)
		return true
	}) {
		return nil
	}
	return initialized
}

/*
================
changeFellowLoadout

One change inside the character update: a toggle or a withdrawal works
on the loadout alone; a swap, install or removal moves a bag row too.
================
*/
func (rt *Runtime) changeFellowLoadout(division string, c *enterworld.Character, gid uint32, op, pos, bag byte) ([]wire.Frame, error) {
	pet := c.CompanionByGID(gid)
	if pet == nil || !pet.Summoned || pet.Mounted || pet.CurrentHP == 0 {
		return nil, errors.New("your Fellow is unavailable")
	}
	if pet.Fellow == nil {
		pet = domain.CloneCOS(pet)
		summoner, _ := inventoryRowAt(c, pet.InventorySlot)
		ref, _ := rt.deps.ItemReferences().ItemRefByID(summoner.RefObjID)
		rt.initializeFellowLoadout(pet, ref)
	}
	loadout := domain.FellowLoadout{}
	if pet.Fellow != nil {
		loadout = *pet.Fellow
	}
	if op == fellowToggle {
		if pos >= fellowUnlocked(pet.Level) || loadout.Readied[pos] == "" {
			return nil, errors.New("choose an installed Fellow skill")
		}
		loadout.DisabledSkills ^= 1 << pos
		loadout.Effects[pos] = domain.FellowEffect{}
		pet.Fellow = &loadout
		return []wire.Frame{rt.fellowOwnerVitals(division, c), rt.fellowLoadoutFrame(pet)}, nil
	}
	if op == fellowWithdrawSP {
		return rt.withdrawFellowSP(c, pet, &loadout)
	}
	rows, frames, err := rt.planBagChange(c, func(inv *inventory.Inventory) error {
		if op == fellowEquip || op == fellowUnequip {
			return rt.changeFellowGear(pet, &loadout, inv, op, pos, bag)
		}
		return rt.changeFellowSkill(pet, &loadout, inv, op, pos, bag)
	})
	if err != nil {
		return nil, err
	}
	c.MissionInventory = rows
	pet = c.CompanionByGID(gid)
	if pet == nil {
		return nil, errors.New("your Fellow is unavailable")
	}
	pet.Fellow = &loadout
	if op == fellowForget {
		frames = append(frames, rt.fellowOwnerVitals(division, c))
	}
	return append(frames, rt.fellowLoadoutFrame(pet)), nil
}

/*
================
changeFellowGear

Wears the bag row at bag in position pos, or takes the worn piece off;
a piece it replaces goes back to the bag.
================
*/
func (rt *Runtime) changeFellowGear(pet *domain.CharacterCOS, loadout *domain.FellowLoadout, inv *inventory.Inventory, op, pos, bag byte) error {
	if pos >= domain.FellowGearSlots {
		return errors.New("choose a Fellow equipment position")
	}
	previous := loadout.Equipment[pos]
	if op != fellowEquip && previous == nil {
		return errors.New("this position is empty")
	}
	loadout.Equipment[pos] = nil
	if op == fellowEquip {
		if err := rt.wearFellowGear(pet, loadout, inv, pos, bag); err != nil {
			return err
		}
	}
	if previous == nil {
		return nil
	}
	returned := invItemsFromRowsWithin([]domain.InventoryRow{*previous}, domain.FellowGearSlots)
	if len(returned) != 1 {
		return errors.New("this saved equipment position is invalid")
	}
	item := returned[0]
	if grant, fault := inv.GrantStack(item, 1); fault != nil || grant.GroundRemainder != 0 {
		return errors.New("make room in your bag to return the equipment")
	}
	return nil
}

/*
================
wearFellowGear

Takes the piece at bag out of the bag and wears it at pos, when it fits
the position, the role and the level, and is a plain owned piece.
================
*/
func (rt *Runtime) wearFellowGear(pet *domain.CharacterCOS, loadout *domain.FellowLoadout, inv *inventory.Inventory, pos, bag byte) error {
	if bag < inventory.EquipmentSlotEnd {
		return errors.New("choose equipment in your bag")
	}
	item, fault := inv.DropQuantity(bag, 1)
	if fault != nil {
		return errors.New("choose equipment in your bag")
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByID(item.RefObjID)
	if !fellowGearPosition(ref, pos) || !fellowLoadoutRequirement(ref, pet) ||
		item.Durability == 0 || item.RentExpiresUnix != 0 || item.Summon != nil || item.LinkedStorage != nil {
		return errors.New("this item does not fit the role, level, or equipment position")
	}
	row := rowsFromInvItems([]inventory.Item{item})[0]
	row.Slot = int64(pos)
	loadout.Equipment[pos] = &row
	return nil
}

/*
================
changeFellowSkill

Installs the book at bag in readied slot pos, or spends a Removal Rondo
to clear it. Two ranks of one family never stand readied together.
================
*/
func (rt *Runtime) changeFellowSkill(pet *domain.CharacterCOS, loadout *domain.FellowLoadout, inv *inventory.Inventory, op, pos, bag byte) error {
	if pos >= fellowUnlocked(pet.Level) || bag < inventory.EquipmentSlotEnd {
		return errors.New("choose an unlocked skill position and a bag item")
	}
	item, fault := inv.DropQuantity(bag, 1)
	if fault != nil {
		return errors.New("the skill item or Removal Rondo is missing")
	}
	if op == fellowForget {
		if item.Codename != fellowRemovalRondo || loadout.Readied[pos] == "" {
			return errors.New("choose a Removal Rondo and an installed skill")
		}
		loadout.Readied[pos] = ""
		loadout.DisabledSkills &^= 1 << pos
		loadout.Effects[pos] = domain.FellowEffect{}
		return nil
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByID(item.RefObjID)
	if loadout.Readied[pos] != "" || !fellowBook(ref) || !fellowLoadoutRequirement(ref, pet) {
		return errors.New("this skill needs a free position and a matching Fellow role and level")
	}
	skill, ok := rt.skillByCodename(ref.AssociatedSkillCodename)
	if !ok || skill.ID == 0 {
		return errors.New("this skill is unavailable")
	}
	for _, existing := range loadout.Readied {
		other, found := rt.deps.ItemReferences().ItemRefByCodename(existing)
		if found && fellowBook(other) && fellowSkillFamily(other.AssociatedSkillCodename) == fellowSkillFamily(ref.AssociatedSkillCodename) {
			return errors.New("remove the other rank of this readied skill first")
		}
	}
	loadout.Readied[pos] = item.Codename
	return nil
}

/*
================
fellowSkillFamily

A book skill's role and grade, without its level.
================
*/
func fellowSkillFamily(code string) string {
	parts := strings.Split(code, "_")
	if len(parts) != fellowSkillFamilyParts {
		return code
	}
	return parts[1] + "_" + parts[3]
}

/*
================
fellowCarriesLoad

Whether a scroll's Fellow wears any gear or holds stored skill EXP: the
load lives inside the scroll (CharacterCOS.Fellow), so it goes wherever
the scroll goes.
================
*/
func fellowCarriesLoad(summon *domain.CharacterCOS) bool {
	if summon == nil || summon.Fellow == nil {
		return false
	}
	if summon.Fellow.StoredSP > 0 {
		return true
	}
	for _, worn := range summon.Fellow.Equipment {
		if worn != nil {
			return true
		}
	}
	return false
}

/*
================
fellowLoadBound

Whether a scroll's Fellow load holds the scroll to its character, as a
character-bound copy is held: stored skill EXP is the owner's own
progress, and a bound worn piece (the starter set) is bound wherever it
rides. Tradeable worn gear travels with the scroll, as a pet's bag does.
================
*/
func fellowLoadBound(summon *domain.CharacterCOS) bool {
	if summon == nil || summon.Fellow == nil {
		return false
	}
	if summon.Fellow.StoredSP > 0 {
		return true
	}
	for _, worn := range summon.Fellow.Equipment {
		if worn != nil && (worn.CharacterBound || worn.ForgeBound) {
			return true
		}
	}
	return false
}
