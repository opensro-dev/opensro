/*
===========================================================================

public_rules_fieldsun.go - the field Sun's row on the public rules page

===========================================================================
*/
package main

import (
	"fmt"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
)

/*
================
fieldSunPublicRule

The degree-10 Sun of ordinary monsters (action/fieldsun.go). The boot
refuses a malformed setting before this page serves. While it is off, or the
drops above degree 9 are, the row says only what the original does.
================
*/
func fieldSunPublicRule() publicstats.Rule {
	kills, _ := progression.FieldSunKillsFromEnv()
	rule := publicstats.Rule{Flag: progression.EnvFieldSunKills, On: kills > 0 && !progression.AboveDegree9DropsFromEnv().Off(),
		Native: fmt.Sprintf("Ordinary monsters never drop a degree-%d Seal of Sun.", action.FieldSunDegree)}
	if !rule.On {
		rule.Now = rule.Native
		return rule
	}
	rule.Now = fmt.Sprintf("An ordinary monster of level %d or more can drop a degree-%d Seal of Sun: on average one in %s eligible kills. "+
		"A kill far below your own level counts less often, as for any drop. It can be traded and sold like any other item.",
		action.FieldSunFirstLevel, action.FieldSunDegree, groupedGold(int64(kills)))
	rule.Why = "Owner-chosen (2026-12-24) so hunting can pay the top seal too, very rarely; off leaves it to the uniques."
	return rule
}
