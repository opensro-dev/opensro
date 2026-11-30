/*
===========================================================================

battlearena_e2e_reentry_test.go - a Battle Arena fighter logging back in (#3910)

Native; the rig is battlearena_e2e_test.go's. A fighter whose session
closes inside the arena logs in again on the field point the transfer
took them from, whether the match still runs or has closed, and is no
longer one of its fighters: no seat, no team, no revival, no later
notice or result. Never on the released (or reused) arena field.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaReentrySession is the relogging fighter's new session.
const arenaReentrySession uint64 = 99

/*
================
arenaE2ERunningMatch

Four level-45 fighters apply for random Score; the close fields a 2v2
and the countdown runs out, so the match has begun.
================
*/
func arenaE2ERunningMatch(t *testing.T) (*arenaE2E, *battleArenaMatch, [2][]*enterworld.Character) {
	t.Helper()
	fighters := arenaE2EFighters(4, 45, 1, "Relog")
	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[0])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches after the close = %d, want 1", len(matches))
	}
	e.tick(battlearena.StartCountdownMs)
	return e, matches[0], arenaE2ESides(matches[0], fighters)
}

/*
================
arenaE2E.logOut

The session close: the transport's teardown of the fighter's session.
================
*/
func (e *arenaE2E) logOut(c *enterworld.Character) {
	e.rt.ForgetCharacterSession(testDivision, c.Name, uint64(c.ID))
}

/*
================
TestBattleArenaE2ERelogMidMatchGoesHome

A scorer logs out mid-match and back in while the clock runs. The
reference server never saved the arena into the record and its logout
took the fighter off the match, so the entry admits them in the open
world at the manager's stand they were transferred from, with no team
and no seat. The match goes on without them: a later kill's scores, the
verdict and its pay never reach them.
================
*/
func TestBattleArenaE2ERelogMidMatchGoesHome(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	scorer, mate, victim := sides[0][0], sides[0][1], sides[1][0]
	e.rt.battleArenaRecordDeath(testDivision, victim, scorer)
	if match.participants[scorer.ID].points == 0 {
		t.Fatal("the kill scored nothing")
	}

	e.logOut(scorer)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	if err := e.rt.AdmitCharacterSession(testDivision, scorer.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	arenaE2EAssertHome(t, e, scorer)
	if lease, ok := e.rt.EntryPopulationLease(testDivision, scorer.Name); ok && lease == match.lease {
		t.Fatal("the relog joined the running match's layer")
	}
	p := match.participants[scorer.ID]
	if p == nil || p.entered || p.listedLocked() {
		t.Fatalf("participant after the relog = %+v, want off the match and its list", p)
	}
	if e.rt.battleArenaMatchOf(testDivision, scorer) != nil {
		t.Fatal("the relogged fighter still stands in the match")
	}

	heardBefore := len(e.pushes.payloads(scorer.Name))
	e.rt.battleArenaRecordDeath(testDivision, sides[1][1], mate)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	e.tick(battlearena.PlayMs)
	if heard := e.pushes.payloads(scorer.Name)[heardBefore:]; len(heard) != 0 {
		t.Fatalf("the fighter home after a relog heard the match: % X", heard)
	}
	if e.result(t, mate.Name).mode != battlearena.ModeRandom {
		t.Fatal("the fighter who stayed heard no result")
	}
}

/*
================
TestBattleArenaE2ERelogDropsTheQueuedRevival

A fallen fighter asks for the arena revival, logs out and back in
before it is due: the logout took their queued revival, so they stay
where the relog placed them, never teleported to their gate.
================
*/
func TestBattleArenaE2ERelogDropsTheQueuedRevival(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	fallen := sides[0][0]
	if !match.queueRevival(fallen.ID, e.clock.NowMs()) {
		t.Fatal("the revival was not queued")
	}

	e.logOut(fallen)
	if err := e.rt.AdmitCharacterSession(testDivision, fallen.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	match.mu.Lock()
	_, queued := match.revivals[fallen.ID]
	match.mu.Unlock()
	if queued {
		t.Fatal("the relog kept the queued revival")
	}
	e.tick(battlearena.ReviveAfterMs)
	arenaE2EAssertHome(t, e, fallen)
}

/*
================
TestBattleArenaE2ERelogAfterTheMatchGoesHome

A fighter logs out mid-match and stays out until the arena has closed
and its layer is released: the entry admits them in the default world
at the manager's stand they entered from, with the anchor cleared, not
on the arena field.
================
*/
func TestBattleArenaE2ERelogAfterTheMatchGoesHome(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	leaver := sides[0][0]
	e.logOut(leaver)
	e.tick(battlearena.PlayMs)
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	if live, open := e.rt.Monsters.PopulationLease(testDivision, match.lease.ID); open && live == match.lease {
		t.Fatal("the closed match still holds its layer")
	}

	if err := e.rt.AdmitCharacterSession(testDivision, leaver.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	if world := domain.CharacterWorldInstance(leaver); world != domain.DefaultWorldInstance {
		t.Fatalf("relogged into world %08x, want the default world", world)
	}
	if leaver.World.InstanceReturn != nil {
		t.Fatalf("the return anchor survived the relog: %+v", leaver.World.InstanceReturn)
	}
	pose := e.rt.liveSpawn(simulation.WorldKey(testDivision, leaver.Name), leaver, e.clock.NowMs())
	if pose.RegionID != e.manager.Spawn.RegionID {
		t.Fatalf("relogged into region %d, want the manager's %d", pose.RegionID, e.manager.Spawn.RegionID)
	}
	for _, gate := range match.world.Gates {
		if pose.RegionID == gate.RegionID {
			t.Fatalf("relogged onto the arena field (region %d)", pose.RegionID)
		}
	}
}

/*
================
TestBattleArenaE2ERelogIntoAReusedLayerGoesHome

The layer a closed match held is opened again for another match (the
same world identity under a new lease) while the fighter is away: the
entry still sends them home, not onto the new match's field.
================
*/
func TestBattleArenaE2ERelogIntoAReusedLayerGoesHome(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	leaver := sides[0][0]
	e.logOut(leaver)
	e.tick(battlearena.PlayMs)
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	reused := openInstanceWorldOrFail(t, e.rt, match.lease.ID.Definition(), 0)
	if reused.ID != match.lease.ID || reused == match.lease {
		t.Fatalf("reopened %+v, want the closed match's layer %08x under a new lease", reused, uint32(match.lease.ID))
	}

	if err := e.rt.AdmitCharacterSession(testDivision, leaver.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	if world := domain.CharacterWorldInstance(leaver); world != domain.DefaultWorldInstance {
		t.Fatalf("relogged into world %08x, want the default world", world)
	}
	if lease, ok := e.rt.EntryPopulationLease(testDivision, leaver.Name); ok && lease == reused {
		t.Fatal("the relog joined the reused layer")
	}
}

/*
================
arenaE2E.relog

The fighter's session closes and a new one enters while the match runs.
================
*/
func (e *arenaE2E) relog(t *testing.T, c *enterworld.Character) {
	t.Helper()
	e.logOut(c)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	if err := e.rt.AdmitCharacterSession(testDivision, c.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
}

/*
================
TestBattleArenaE2ERelogDropsTheCarriedFlag

Flag rule: a carrier logs out and back in before the carry's sixty
seconds have run. The relog lets them go and, by the owner's deliberate
port deviation (not native: natively the flag is lost), their flag
falls where they last stood and their side hears the drop.
================
*/
func TestBattleArenaE2ERelogDropsTheCarriedFlag(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Carry")
	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleFlag)
	}
	e.closeWindow(arenaE2ESlots[0])
	match := e.matches()[0]
	sides := arenaE2ESides(match, fighters)
	carrier, mate := sides[0][0], sides[0][1]
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	e.tick(battlearena.StartCountdownMs)
	arenaStandAt(e.rt, carrier, arenaPoleSpawn(match, white))
	e.tick(1)
	if outcome, _ := e.rt.battleArenaFlagSelect(testDivision, carrier, arenaFlagGID(t, e.rt, match, white)); outcome.Refusal != "" {
		t.Fatalf("the take was refused: %q", outcome.Refusal)
	}
	e.tick(battlearena.FlagActionMs)
	if !match.flag.Carrying(carrier.ID) {
		t.Fatal("no carrier to log out")
	}

	e.relog(t, carrier)
	if match.flag.Carrying(carrier.ID) {
		t.Fatal("the relogged carrier kept the flag")
	}
	if len(match.flag.Grounds) != 1 || !match.flag.Grounds[0].Live {
		t.Fatalf("the relogged carrier's flag lies %+v, want one live ground flag", match.flag.Grounds)
	}
	if !e.pushes.has(mate.Name, 0xFF, wire.BattleArenaFlagDropped) {
		t.Fatal("the carrier's side heard no drop {0xFF, 0x83}")
	}
}

/*
================
TestBattleArenaE2ELogoutLeavesTheMatchAtOnce

The logout itself takes a fighter off their match, before any relog
or tick: off the list and the side seats, no longer standing in it,
their queued revival gone. Their points stay in the side's score.
================
*/
func TestBattleArenaE2ELogoutLeavesTheMatchAtOnce(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	scorer, fallen := sides[0][0], sides[0][1]
	e.rt.battleArenaRecordDeath(testDivision, sides[1][0], scorer)
	if !match.queueRevival(fallen.ID, e.clock.NowMs()) {
		t.Fatal("the revival was not queued")
	}

	e.logOut(scorer)
	e.logOut(fallen)
	match.mu.Lock()
	defer match.mu.Unlock()
	for _, c := range []*enterworld.Character{scorer, fallen} {
		if p := match.participants[c.ID]; p == nil || p.entered || p.listedLocked() {
			t.Fatalf("%s after the logout = %+v, want off the match and its list", c.Name, p)
		}
	}
	if _, queued := match.revivals[fallen.ID]; queued {
		t.Fatal("the logout kept the queued revival")
	}
	if match.score[0] != battlearena.PointsPlayerKill {
		t.Fatalf("side score after the logout = %d, want %d", match.score[0], battlearena.PointsPlayerKill)
	}
}

/*
================
arenaE2ERankRow

One row of a Score team score frame {0xFF, 0x41, ...}.
================
*/
type arenaE2ERankRow struct {
	side   uint8
	name   string
	points uint32
}

/*
================
arenaE2ELastRanks

The rank rows of the last team score frame a character heard.
================
*/
func arenaE2ELastRanks(t *testing.T, e *arenaE2E, name string) []arenaE2ERankRow {
	t.Helper()
	var last []byte
	for _, payload := range e.pushes.payloads(name) {
		if len(payload) >= 2 && payload[0] == 0xFF && payload[1] == 0x41 {
			last = payload
		}
	}
	if last == nil {
		t.Fatalf("%s heard no team score", name)
	}
	r := wire.NewReader(last[2:])
	_, _ = r.U32()
	_, _ = r.U32()
	count, err := r.U8()
	if err != nil {
		t.Fatal(err)
	}
	rows := make([]arenaE2ERankRow, 0, count)
	for index := 0; index < int(count); index++ {
		var row arenaE2ERankRow
		var errs [3]error
		row.side, errs[0] = r.U8()
		row.name, errs[1] = r.Str()
		row.points, errs[2] = r.U32()
		for _, err := range errs {
			if err != nil {
				t.Fatalf("rank row %d: %v", index, err)
			}
		}
		rows = append(rows, row)
	}
	return rows
}

/*
================
TestBattleArenaE2ELoggedOutScorerKeepsANamelessRow

A top scorer who logs out keeps their row in the rank list with their
points, as the reference rank list keeps each scorer's id and points
and no leave touches them; but the row's side reads the side seats the
logout left (0xFF) and its name the scorer's live object, which is
gone (empty). Back on the server, the row has their name again, still
seatless.
================
*/
func TestBattleArenaE2ELoggedOutScorerKeepsANamelessRow(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	scorer, mate := sides[0][0], sides[0][1]
	e.rt.battleArenaRecordDeath(testDivision, sides[1][0], scorer)
	e.logOut(scorer)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	e.rt.battleArenaRecordDeath(testDivision, sides[1][1], mate)
	e.tick(battlearena.ScoreBroadcastEveryMs)

	want := arenaE2ERankRow{side: 0xFF, name: "", points: battlearena.PointsPlayerKill}
	rows := arenaE2ELastRanks(t, e, mate.Name)
	found := false
	for _, row := range rows {
		if row.name == scorer.Name {
			t.Fatalf("the logged-out scorer's row kept their name: %+v", rows)
		}
		found = found || row == want
	}
	if !found {
		t.Fatalf("rank rows = %+v, want the logged-out scorer's %+v", rows, want)
	}

	if err := e.rt.AdmitCharacterSession(testDivision, scorer.Name, arenaReentrySession); err != nil {
		t.Fatalf("the relog was refused: %v", err)
	}
	// The next paced send reads the names afresh.
	match.mu.Lock()
	match.scoresDirty = true
	match.mu.Unlock()
	e.tick(battlearena.ScoreBroadcastEveryMs + battlearena.RulePaceMs + 1)
	want.name = scorer.Name
	found = false
	for _, row := range arenaE2ELastRanks(t, e, mate.Name) {
		found = found || row == want
	}
	if !found {
		t.Fatalf("rank rows after the relog = %+v, want %+v", arenaE2ELastRanks(t, e, mate.Name), want)
	}
}
