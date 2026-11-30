/*
===========================================================================

battlearena_e2e_restart_test.go - a server restart in the middle of a
Battle Arena match (#3910)

The rig is battlearena_e2e_test.go's. The reference server's stop runs
nothing of the arena: an orderly stop drops the running match with no
notice, no reward and no move, as a crash does, and either way the next
boot's entries are the recovery, for a record left on the arena field
and for one already home whose return anchor the crash kept. Nothing of
the arena remains on the character and they can play the arena again.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaE2EEndCode is the arena end notice's code ({5, mode}).
const arenaE2EEndCode = 0x05

// arenaE2EResultCode is the result notice's code ({9, ...}).
const arenaE2EResultCode = 0x09

/*
================
arenaE2E.heard

Whether a character heard an arena notice with a code.
================
*/
func (e *arenaE2E) heard(name string, code byte) bool {
	for _, payload := range e.pushes.payloads(name) {
		if len(payload) > 0 && payload[0] == code {
			return true
		}
	}
	return false
}

/*
================
arenaE2EAssertHome

The character stands in the open world at the manager's stand they
entered from, with no return anchor and no event team.
================
*/
func arenaE2EAssertHome(t *testing.T, e *arenaE2E, c *enterworld.Character) {
	t.Helper()
	if world := domain.CharacterWorldInstance(c); world != domain.DefaultWorldInstance {
		t.Fatalf("%s stands in world %08x, want the default world", c.Name, world)
	}
	if c.World.InstanceReturn != nil {
		t.Fatalf("%s kept the return anchor %+v", c.Name, c.World.InstanceReturn)
	}
	if team := c.EventTeam(); team != 0xff {
		t.Fatalf("%s kept the event team %d", c.Name, team)
	}
	pose := e.rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, e.clock.NowMs())
	if pose.RegionID != e.manager.Spawn.RegionID {
		t.Fatalf("%s stands in region %d, want the manager's %d", c.Name, pose.RegionID, e.manager.Spawn.RegionID)
	}
}

/*
================
arenaE2EPlaysAgain

Every character applies for random Score and the next window's close
fields them all into one new match: no state left by the restart keeps
any of them out.
================
*/
func arenaE2EPlaysAgain(t *testing.T, e *arenaE2E, fighters []*enterworld.Character) {
	t.Helper()
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[0])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches after the close = %d, want 1", len(matches))
	}
	for _, c := range fighters {
		if p := matches[0].participants[c.ID]; p == nil || !p.entered {
			t.Fatalf("%s was not fielded into the new match", c.Name)
		}
	}
}

/*
================
TestBattleArenaE2EShutdownMidMatchTellsNobody

The server stops while a match runs, after a kill (so a side leads)
and with one fighter logged out holding their seat. The reference stop
sends nothing and moves nobody: no fighter hears the end, a result or
anything else, the online ones still stand in the layer, the match and
the book are gone, and nobody is paid. Each fighter's next entry, the
online ones' after their session ends, admits them at home.
================
*/
func TestBattleArenaE2EShutdownMidMatchTellsNobody(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	fighters := append(append([]*enterworld.Character(nil), sides[0]...), sides[1]...)
	scorer, victim, away := sides[0][0], sides[1][0], sides[1][1]
	e.rt.battleArenaRecordDeath(testDivision, victim, scorer)
	e.logOut(away)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	if !e.rt.battleArena.book.Add(battlearena.Entry{Division: testDivision, Name: "Queued", Mode: battlearena.ModeParty}) {
		t.Fatal("the queued application was refused")
	}
	before := map[string]int{}
	for _, c := range fighters {
		before[c.Name] = len(e.pushes.payloads(c.Name))
	}

	e.rt.ShutdownBattleArena()

	if left := e.matches(); len(left) != 0 {
		t.Fatalf("matches after the stop = %d, want none", len(left))
	}
	if e.rt.battleArena.book.Has(testDivision, "Queued") {
		t.Fatal("an application survived the stop")
	}
	for _, c := range fighters {
		if heard := len(e.pushes.payloads(c.Name)); heard != before[c.Name] {
			t.Fatalf("%s heard %d arena notices from the stop, want none", c.Name, heard-before[c.Name])
		}
		if c == away {
			continue
		}
		if instance.ID(domain.CharacterWorldInstance(c)) != match.lease.ID {
			t.Fatalf("%s was moved by the stop", c.Name)
		}
	}
	e.tick(battlearena.PlayMs + battlearena.EvacuateAfterMs)
	for _, c := range fighters {
		if e.heard(c.Name, arenaE2EResultCode) || e.heard(c.Name, arenaE2EEndCode) {
			t.Fatalf("%s heard a result or an end for the stopped match", c.Name)
		}
		if coins := arenaE2ECoins(t, c); coins != 0 {
			t.Fatalf("%s was paid %d coins for the stopped match", c.Name, coins)
		}
	}
	for index, c := range fighters {
		if c != away {
			e.logOut(c)
		}
		if err := e.rt.AdmitCharacterSession(testDivision, c.Name, arenaReentrySession+uint64(index)); err != nil {
			t.Fatalf("%s's entry after the stop was refused: %v", c.Name, err)
		}
		arenaE2EAssertHome(t, e, c)
	}
	if answer := e.rt.HandleBattleArenaRequest(testDivision, scorer, []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore}); answer.DiagnosticRefusal == "" {
		t.Fatalf("an application after the stop was answered %+v, want refused", answer)
	}
}

/*
================
TestBattleArenaE2ECrashMidMatchEntersAtHome

The process dies mid-match with no stop: the records still name the
match's layer and the return anchor. A freshly booted runtime admits
each fighter at home with every arena field clear, and they can play
the arena again.
================
*/
func TestBattleArenaE2ECrashMidMatchEntersAtHome(t *testing.T) {
	_, match, sides := arenaE2ERunningMatch(t)
	fighters := append(append([]*enterworld.Character(nil), sides[0]...), sides[1]...)
	for _, c := range fighters {
		if uint32(domain.CharacterWorldInstance(c)) != uint32(match.lease.ID) || c.World.InstanceReturn == nil {
			t.Fatalf("%s's record before the crash does not name the match layer and anchor", c.Name)
		}
	}
	// The first runtime is the dead process: nothing of it runs again.
	e := newArenaE2ERig(t, fighters...)
	for index, c := range fighters {
		if err := e.rt.AdmitCharacterSession(testDivision, c.Name, uint64(index+1)); err != nil {
			t.Fatalf("%s's entry after the crash was refused: %v", c.Name, err)
		}
		arenaE2EAssertHome(t, e, c)
	}
	arenaE2EPlaysAgain(t, e, fighters)
}

/*
================
TestBattleArenaE2ECrashAfterTheEvacuationClearsTheAnchor

The process dies between an evacuation's move home and its anchor
clear (the close commits the move at once and the clear on the tick's
batch): the records stand at home but keep the return anchor. The next
entry drops it; before, every arena (and every other programme) took
the fighter for one still inside, and the window's close never fielded
them.
================
*/
func TestBattleArenaE2ECrashAfterTheEvacuationClearsTheAnchor(t *testing.T) {
	fighters := arenaE2EFighters(4, 45, 1, "Anchor")
	probe := newArenaE2ERig(t)
	for _, c := range fighters {
		c.World.InstanceReturn = &domain.InstanceReturnAnchor{
			PackedInstance: domain.DefaultWorldInstance, RegionID: probe.manager.Spawn.RegionID,
			X: float32(probe.manager.Spawn.X), Y: float32(probe.manager.Spawn.Y), Z: float32(probe.manager.Spawn.Z),
		}
	}

	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		arenaE2EAssertHome(t, e, c)
	}
	arenaE2EPlaysAgain(t, e, fighters)
}
