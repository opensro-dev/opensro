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
refuses a malformed setting before this page serves, and no such Sun drops
while the drops above degree 9 are off.
================
*/
func fieldSunPublicRule() publicstats.Rule {
	kills, _ := progression.FieldSunKillsFromEnv()
	return publicstats.Rule{Flag: progression.EnvFieldSunKills, On: kills > 0 && !progression.AboveDegree9DropsFromEnv().Off(),
		Native: fmt.Sprintf("Ordinary monsters never drop a degree-%d Seal of Sun.", action.FieldSunDegree),
		Now: fmt.Sprintf("Any ordinary monster of level %d or more can drop a degree-%d Seal of Sun: on average one in %d kills across the whole server. It can be traded and sold like any other item.",
			action.FieldSunFirstLevel, action.FieldSunDegree, kills),
		Why: "Owner-chosen (2026-12-24) so hunting can pay the top seal too, at about five a week for the whole server; off leaves it to the uniques."}
}
