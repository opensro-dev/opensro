/*
===========================================================================

fellow_loadout.go - later-native Fellow item and readied-skill transactions

The v1.150 port extends the owned-COS command. Equipment swaps and book
installation commit through the same inventory authority as growth-pet gear.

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
	EnvFellowLoadout                = "SRO_FELLOW_LOADOUT"
	fellowLoadoutTag                = 0xf1
	fellowLoadoutCommandSize        = 8
	opFellowLoadout          uint16 = 0x3fe2
	fellowRemovalRondo              = "ITEM_ETC_ARCHEMY_RONDO_01"
)

const (
	fellowQuery byte = iota
	fellowEquip
	fellowUnequip
	fellowReady
	fellowForget
	fellowWithdrawSP
	fellowToggle
)

func FellowLoadoutFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFellowLoadout))) {
	case "on", "true", "1":
		return true
	}
	return false
}

// fellowLoadoutRequirement checks the later item's companion role and level.
func fellowLoadoutRequirement(ref *enterworld.ItemRef, pet *domain.CharacterCOS) bool {
	role := companion.FellowRoleOf(pet.Codename)
	return ref != nil && role != 0 && ref.NativeFields.Get("reqGender") == float64(role) &&
		ref.ReqQuadTypes[0] == 1 && ref.ReqQuadValues[0] >= 1 && ref.ReqQuadValues[0] <= int64(pet.Level)
}

func fellowGearPosition(ref *enterworld.ItemRef, pos byte) bool {
	if ref == nil || !strings.Contains(ref.Codename, "_PET2_EQUIP_") || ref.TypeIDs[0] != 3 ||
		ref.TypeIDs[1] != 1 || ref.TypeIDs[2] != 15 || pos >= domain.FellowGearSlots {
		return false
	}
	return ref.TypeIDs[3] == int64(min(pos+1, 7))
}

func fellowBook(ref *enterworld.ItemRef) bool {
	if ref == nil || ref.TypeIDs != [4]int64{3, 3, 15, 31} {
		return false
	}
	code := ref.AssociatedSkillCodename
	return strings.HasPrefix(code, "P2SKILL_ASS_") || strings.HasPrefix(code, "P2SKILL_PRO_") ||
		strings.HasPrefix(code, "P2SKILL_ENC_")
}

func fellowUnlocked(level byte) byte { return min(level/30, domain.FellowSkillSlots) }

type fellowSlotView struct {
	ID   uint32 `json:"id"`
	Name string `json:"name"`
}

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

func (rt *Runtime) fellowLoadoutFrame(pet *domain.CharacterCOS) wire.Frame {
	v := fellowLoadoutView{GID: pet.GID, Ref: pet.RefObjID, Role: companion.FellowRoleOf(pet.Codename), Unlocked: fellowUnlocked(pet.Level)}
	items := rt.deps.ItemReferences()
	if pet.Fellow != nil {
		v.StoredSP = pet.Fellow.StoredSP
		v.DisabledSkills = pet.Fellow.DisabledSkills
		for i, row := range pet.Fellow.Equipment {
			if row != nil {
				if ref, ok := items.ItemRefByID(row.RefObjID); ok && ref != nil {
					v.Gear[i] = &fellowSlotView{ref.RefObjID, ref.Name}
				}
			}
		}
		for i, code := range pet.Fellow.Readied {
			if code != "" {
				if ref, ok := items.ItemRefByCodename(code); ok && ref != nil {
					v.Skills[i] = &fellowSlotView{ref.RefObjID, ref.Name}
				}
			}
		}
	}
	body, _ := json.Marshal(v)
	return wire.Frame{Opcode: opFellowLoadout, Payload: body}
}

// initializeFellowLoadout uses the original summoner's five authored defaults
// once. Existing Fellows use the same path the first time they enter this feature.
func (rt *Runtime) initializeFellowLoadout(pet *domain.CharacterCOS, scroll *enterworld.ItemRef) {
	if !rt.FellowLoadout || scroll == nil || companion.FellowRoleOf(pet.Codename) == 0 || pet.Fellow != nil {
		return
	}
	loadout := &domain.FellowLoadout{}
	items := rt.deps.ItemReferences()
	for pos := byte(0); pos < 5; pos++ {
		ref, ok := items.ItemRefByCodename(scroll.ParamDescriptions[13+pos])
		if !ok || !fellowGearPosition(ref, pos) || !fellowLoadoutRequirement(ref, pet) {
			continue
		}
		loadout.Equipment[pos] = &domain.InventoryRow{RefObjID: ref.RefObjID, Codename: ref.Codename,
			TypeFlags: ref.TypeFlags(), Slot: int64(pos), StackCount: 1, VarianceBits: "0",
			Durability: int64(fellowItemDurability(ref)), CharacterBound: true}
	}
	pet.Fellow = loadout
}

func fellowItemDurability(ref *enterworld.ItemRef) uint32 {
	return uint32(max(1, ref.NativeFields.Get("varianceIntMin1c0")))
}

func (rt *Runtime) handleFellowLoadout(division string, c *enterworld.Character, payload []byte) OpResult {
	gid := binary.LittleEndian.Uint32(payload)
	op, pos, bag := payload[5], payload[6], payload[7]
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
		if pet.Fellow == nil {
			if initialized := rt.initializeOwnedFellow(c, gid); initialized != nil {
				pet = initialized
			}
		}
		return OpResult{Frames: []wire.Frame{rt.fellowLoadoutFrame(pet)}}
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

// initializeOwnedFellow brings forward a standing Fellow saved before the
// loadout flag was enabled. Its own scroll remains the starter source.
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

func (rt *Runtime) changeFellowGear(pet *domain.CharacterCOS, loadout *domain.FellowLoadout, inv *inventory.Inventory, op, pos, bag byte) error {
	if pos >= domain.FellowGearSlots {
		return errors.New("choose a Fellow equipment position")
	}
	previous := loadout.Equipment[pos]
	if op == fellowEquip {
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
	} else {
		if previous == nil {
			return errors.New("this position is empty")
		}
		loadout.Equipment[pos] = nil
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

func fellowSkillFamily(code string) string {
	parts := strings.Split(code, "_")
	if len(parts) != 4 {
		return code
	}
	return parts[1] + "_" + parts[3]
}
