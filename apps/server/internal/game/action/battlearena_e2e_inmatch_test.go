/*
===========================================================================

battlearena_e2e_inmatch_test.go - the Battle Arena's in-match rules (#3910)

Port-only, not native to v1.150; the rig is battlearena_e2e_test.go's.
The reference server's rules a fielded fighter lives under: the team
byte their character data and spawns carry while they stand in the
match, dropped the moment they leave, and the return scroll's refusal
inside an arena world (0x187A).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/battlearena"
)

// arenaNoTeam is the team byte of a character in no event.
const arenaNoTeam uint8 = 0xff

/*
================
TestBattleArenaE2EFightersCarryTheirTeam

Every fighter of a begun match carries their side as the event team
(the byte the client reads for red enemy names, the team uniform and the
attack admission), and the close's evacuation takes it away again: home,
nobody is on a team.
================
*/
func TestBattleArenaE2EFightersCarryTheirTeam(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	for side, fighters := range sides {
		for _, c := range fighters {
			if got := c.EventTeam(); got != uint8(side) {
				t.Fatalf("%s on side %d carries team %#x", c.Name, side, got)
			}
		}
	}
	e.tick(battlearena.PlayMs)
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	if live, open := e.rt.Monsters.PopulationLease(testDivision, match.lease.ID); open && live == match.lease {
		t.Fatal("the closed match still holds its layer")
	}
	for _, fighters := range sides {
		for _, c := range fighters {
			if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
				t.Fatalf("%s was not evacuated", c.Name)
			}
			if got := c.EventTeam(); got != arenaNoTeam {
				t.Fatalf("%s came home on team %#x", c.Name, got)
			}
		}
	}
}

/*
================
TestBattleArenaE2ERelogLosesTheTeam

A fighter who logs out inside the running match and back in is no
longer one of its fighters: the relog brings no team back, so their
name is not drawn red to the other side and the sides do not fight
them as an enemy.
================
*/
func TestBattleArenaE2ERelogLosesTheTeam(t *testing.T) {
	e, _, sides := arenaE2ERunningMatch(t)
	fighter := sides[1][0]
	e.logOut(fighter)
	if err := e.rt.AdmitCharacterSession(testDivision, fighter.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	if got := fighter.EventTeam(); got != arenaNoTeam {
		t.Fatalf("the relogged fighter carries team %#x, want none", got)
	}
}

/*
================
TestBattleArenaE2EReturnScrollIsRefused

A fighter's return scroll is refused 0x7A inside the arena world; the
same player in town may return.
================
*/
func TestBattleArenaE2EReturnScrollIsRefused(t *testing.T) {
	e, _, sides := arenaE2ERunningMatch(t)
	fighter := sides[0][0]
	var result OpResult
	if e.rt.returnScrollAdmission(testDivision, fighter, &result) {
		t.Fatal("a return scroll was admitted inside the arena")
	}
	if got := itemUseFailureCode(result); got != errCodeArenaReturn {
		t.Fatalf("the arena refusal = %#x, want %#x", got, errCodeArenaReturn)
	}

	e.tick(battlearena.PlayMs)
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	result = OpResult{}
	if !e.rt.returnScrollAdmission(testDivision, fighter, &result) {
		t.Fatalf("a return scroll at home was refused: %#x", itemUseFailureCode(result))
	}
}
