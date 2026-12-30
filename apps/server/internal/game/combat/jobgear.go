/*
===========================================================================

jobgear.go - the worn job gear's stats in the keeper

Port-only, later-native (v1.696), behind SRO_JOB_EQUIPMENT (#4575). A piece
has the stats of an ordinary weapon, armour or jewel (jobgear.StatFlags) and
adds them to the equipment's while the switch is on. It is never the weapon in hand: it gives no
reach and no weapon kind.

INFERENCE: the later server is not available. Its gear exists for the caravan
trade alone, so a piece counts only while its wearer is dressed for its job.

===========================================================================
*/
package combat

import (
	"fmt"
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/jobgear"
	"opensro.online/server/internal/game/paramkeeper"
)

// jobGearSourceBase keys each worn piece's writes to its slot, clear of the
// equipment from 1024, the avatars from 1088 and the passives from 2048.
const jobGearSourceBase = 1152

/*
================
jobGearWrites

A row that does not match its reference is a broken record and refuses the
projection, as an equipped row does.
================
*/
func jobGearWrites(character *domain.Character, catalogs Catalogs) ([]paramkeeper.Write, error) {
	rows := character.WornJobGear()
	if len(rows) == 0 || !catalogs.JobGear {
		return nil, nil
	}
	job := enterworld.DressedJob(character)
	var writes []paramkeeper.Write
	for i := range rows {
		row := &rows[i]
		if piece, ok := jobgear.Of(row.TypeFlags); !ok || piece.Job != job {
			continue
		}
		ref, ok := catalogs.Items.ItemRefByCodename(row.Codename)
		if !ok || ref == nil || ref.RefObjID != row.RefObjID || ref.TypeFlags() != row.TypeFlags {
			return nil, fmt.Errorf("combat: worn job gear %q has no matching reference row", row.Codename)
		}
		variance, err := strconv.ParseUint(row.VarianceBits, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("combat: worn job gear %q has invalid variance bits: %w", row.Codename, err)
		}
		stats, _, err := deriveItemStats(ref, variance, uint8(row.Plus))
		if err != nil {
			return nil, err
		}
		writes = append(writes, statWrites(stats, uint32(jobGearSourceBase+row.Slot))...)
	}
	return writes, nil
}
