/*
===========================================================================
wolf.go - port-only Execute thresholds shared by wolf and owner attacks.
===========================================================================
*/
package companion

// ExecuteMaxPercent is the strict HP threshold for every execution path.
const ExecuteMaxPercent = 10.0

/*
================
ExecutionThreshold

Bleeding adds one percentage point to eligible earlier books.
================
*/
func ExecutionThreshold(skill SkillDef, level uint8, bleeding bool) float64 {
	value := skill.ValueAt(level)
	if bleeding && skill.Option != 3 && (level >= D.Rules.Rank2Level || skill.Family != "" && skill.Option > 1) {
		value += 1
	}
	return min(ExecuteMaxPercent, value)
}
