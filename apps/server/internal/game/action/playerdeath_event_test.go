/*
===========================================================================

playerdeath_event_test.go - the death settlement's game-log hook

Every settled player death reports once through RecordCharacterDeath
(#5750): the victim, the settled kind, and the killer where one dealt
the blow (a player's name, else a monster's codename, else nothing).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// deathReport is one recorded RecordCharacterDeath call.
type deathReport struct {
	division string
	victim   string
	kind     uint8
	killer   string
}

/*
================
TestSettlePlayerDeathReportsTheDeath
================
*/
func TestSettlePlayerDeathReportsTheDeath(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	var reports []deathReport
	rt.RecordCharacterDeath = func(division string, victim *enterworld.Character, deathKind uint8, killerName string) {
		reports = append(reports, deathReport{division: division, victim: victim.Name, kind: deathKind, killer: killerName})
	}
	rt.settlePlayerDeathInDoor(testDivision, c, deathKiller{}, clock.Now().UnixMilli())
	if len(reports) != 1 {
		t.Fatalf("death reports = %+v, want exactly one", reports)
	}
	if reports[0].division != testDivision || reports[0].victim != c.Name || reports[0].killer != "" {
		t.Fatalf("death report %+v, want the fixture's trader in %s with no killer", reports[0], testDivision)
	}
	if reports[0].kind != c.DeathKind {
		t.Fatalf("death report kind %d, want the settled kind %d", reports[0].kind, c.DeathKind)
	}
}
