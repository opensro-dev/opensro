/*
===========================================================================

pillar.go - the seven Forgotten World kill triggers, without a trigger engine

Values: forgotten-world-entry-v1188.md claims 1.1-1.3 (the seven
TRI_GOD_PILLAR_* condition and action rows). The caller rolls only after
this table admits the kill.

===========================================================================
*/
package temple

const PillarProbability = 0.001

/*
================
PillarTrigger
================
*/
type PillarTrigger struct {
	MonsterMin, MonsterMax int
	KillerMin, KillerMax   int
	Codename               string
}

var pillarTriggers = [...]PillarTrigger{
	{35, 50, 35, 57, "MOB_GOD_PILLAR_TOGUI_35_50"},
	{51, 60, 47, 67, "MOB_GOD_PILLAR_TOGUI_51_60"},
	{61, 70, 57, 77, "MOB_GOD_PILLAR_TOGUI_61_70"},
	{71, 80, 67, 87, "MOB_GOD_PILLAR_FLAME_71_80"},
	{81, 90, 77, 97, "MOB_GOD_PILLAR_FLAME_81_90"},
	{91, 100, 77, 107, "MOB_GOD_PILLAR_WRECK_91_100"},
	{101, 110, 97, 117, "MOB_GOD_PILLAR_WRECK_100_110"},
}

/*
================
PillarForKill

Claim 1.2 preserves the authored 77 lower bound for the 91..100 band.
================
*/
func PillarForKill(monsterLevel, killerLevel int) (string, bool) {
	for _, row := range pillarTriggers {
		if monsterLevel >= row.MonsterMin && monsterLevel <= row.MonsterMax &&
			killerLevel >= row.KillerMin && killerLevel <= row.KillerMax {
			return row.Codename, true
		}
	}
	return "", false
}

/*
================
PillarCodenames
================
*/
func PillarCodenames() []string {
	out := make([]string, 0, len(pillarTriggers))
	for _, row := range pillarTriggers {
		out = append(out, row.Codename)
	}
	return out
}
