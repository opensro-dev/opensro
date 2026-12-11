/*
===========================================================================

fellow_loadout.go - saved later-native Fellow equipment and readied skills

The summoner owns the loadout. An installed item is immutable and is
replaced as a whole after a successful inventory transaction.

===========================================================================
*/
package domain

const (
	FellowGearSlots  = 8
	FellowSkillSlots = 6
)

type FellowLoadout struct {
	DisabledSkills uint8                              `json:"disabledSkills,omitempty"`
	Equipment      [FellowGearSlots]*InventoryRow     `json:"equipment,omitzero"`
	Readied        [FellowSkillSlots]string           `json:"readied,omitzero"`
	ReadyAt        [FellowSkillSlots + 3]int64        `json:"readyAt,omitzero"`
	Effects        [FellowSkillSlots + 3]FellowEffect `json:"effects,omitzero"`
	StoredSP       uint32                             `json:"storedSp,omitempty"`
}

type FellowEffect struct {
	ID    uint32 `json:"id"`
	Until int64  `json:"until"`
	Pet   bool   `json:"pet,omitempty"`
}

// cloneFellowLoadout detaches the saved items from the source record.
func cloneFellowLoadout(source *FellowLoadout) *FellowLoadout {
	if source == nil {
		return nil
	}
	out := *source
	for slot, item := range source.Equipment {
		if item != nil {
			copied := *item
			copied.MagicOptions = cloneSlice(item.MagicOptions)
			out.Equipment[slot] = &copied
		}
	}
	return &out
}
