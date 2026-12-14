/*
===========================================================================

cavesun.go - Ordinary Jangan Cave spawns at cap 90 (beta, port-only)

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/tombbox"
	"opensro.online/server/internal/game/world/monster"
)

const (
	caveSunCap      = 90
	caveFirstFloor  = 0x8007
	caveFourthFloor = 0x8004
)

/*
================
CaveSunHabitat

Only the four open floors. Some of these very same references also
spawn in the field. The nest region, never the killer's position or
the monster's current position, decides which selector to use.
================
*/
/*
================
CaveSunHabitat
================
*/
func CaveSunHabitat(capLevel int64, level uint8, codename string, region uint16) bool {
	return capLevel == caveSunCap && level > caveSunCap &&
		region >= caveFourthFloor && region <= caveFirstFloor && tombbox.IsTombMonster(codename)
}

/*
================
rareRules

The nest must belong to this natural spawn. Kill credit, party size,
equipment passes, retries, seal admission and item caps stay upstream
or downstream of this one selector.
================
*/
func (rt *Runtime) rareRules(mob *monster.Instance) loot.RareRules {
	rules := loot.RareRules{Band: rt.SealRates.Enabled(), SunMultiplier: rt.SunRate.MassMultiplier(), SunCurveFix: rt.SunCurveFix}
	if !rules.Band || rt.SunEventOnly.Enabled() || !CaveSunHabitat(rt.LevelCap, mob.Ref.Level, mob.Ref.Codename, mob.Nest.RegionID) {
		return rules
	}
	rules.CaveSun = mob.Nest.RetailEvidence && mob.Nest.MaxCount > 0 && mob.Nest.RefObjID == mob.Ref.RefObjID &&
		mob.Ref.MonsterType == 0 && !mob.IsUnique() && !mob.GMSpawned && !mob.Arena && mob.SummonerGID == 0 &&
		mob.Owner == nil && !mob.Ref.EventActor && !mob.Ref.TrainingDummy
	return rules
}
