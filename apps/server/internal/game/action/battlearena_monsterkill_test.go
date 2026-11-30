/*
===========================================================================

battlearena_monsterkill_test.go - tests for a Score match's monster kills

The reference server hands a Score arena only the deaths of its own
spots' monsters, and none from the verdict on: a kill then scores
nothing, owes its spot no respawn and rolls no ticket, and a monster of
no spot never scores.
The kill goes to the player whose blow was fatal, countdown or not; a
death with no player behind it changes nothing.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaMonsterKillBy

The rig's red fighter lands a fatal hit on the monster gid, the only
contributor; returns the kill's frames.
================
*/
func (r *arenaTicketRig) arenaMonsterKillBy(gid uint32) []byte {
	frames := r.rt.battleArenaMonsterKill(testDivision, r.red, simulation.MonsterDamageResult{
		Fatal: true, Population: r.match.lease, Instance: monster.Instance{Gid: gid},
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(r.red), Damage: 10},
		},
	}, simulation.Spawn{RegionID: r.match.world.Gates[0].RegionID, X: 500, Z: 500}, r.clock.NowMs())
	if len(frames) == 0 {
		return nil
	}
	return frames[0].Payload
}

/*
================
TestArenaMonsterKillAfterTheVerdictCountsNothing

From the clock's verdict to the close a spot monster's kill scores no
points, schedules no respawn, keeps the monster on its spot's books and
rolls no ticket (the death dispatch tests the ended flags first).
================
*/
func TestArenaMonsterKillAfterTheVerdictCountsNothing(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 100, 0)
	if len(r.match.spawns) == 0 {
		t.Fatal("fixture: the Score world has no monster spots")
	}
	const spotGid = 900
	r.match.mu.Lock()
	r.match.monsters[spotGid] = 0
	r.match.mu.Unlock()

	r.clock.now = r.clock.now.Add(time.Duration(battlearena.PlayMs) * time.Millisecond)
	r.rt.advanceBattleArenaMatches(r.clock.NowMs())
	if !r.match.verdictGiven() {
		t.Fatal("fixture: the clock gave no verdict")
	}
	respawnsBefore := len(r.match.respawns)
	scoreBefore := r.match.score

	if r.arenaMonsterKillBy(spotGid) != nil {
		t.Fatal("a kill after the verdict sent a drop")
	}
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	if r.match.score != scoreBefore || r.match.participants[r.red.ID].points != 0 {
		t.Fatalf("score %v (scorer %d) after the verdict, want %v unchanged",
			r.match.score, r.match.participants[r.red.ID].points, scoreBefore)
	}
	if len(r.match.respawns) != respawnsBefore {
		t.Fatalf("respawns %d after the verdict kill, want %d", len(r.match.respawns), respawnsBefore)
	}
	if _, kept := r.match.monsters[spotGid]; !kept {
		t.Fatal("the verdict kill took the monster off its spot's books")
	}
	if r.draws != 0 || len(r.tickets()) != 0 {
		t.Fatalf("a kill after the verdict rolled a ticket (draws %d)", r.draws)
	}
}

/*
================
TestArenaMonsterOfNoSpotScoresNothing

Only the arena's own spots' monsters carry points: a monster in the
match's layer that no spot raised scores nothing, whatever its rarity.
================
*/
func TestArenaMonsterOfNoSpotScoresNothing(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 0, 0)
	const strayGid = 901
	r.arenaMonsterKillBy(strayGid)
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	if r.match.score != [2]int{0, 0} || r.match.participants[r.red.ID].points != 0 {
		t.Fatalf("a monster of no spot scored: score %v, scorer %d", r.match.score, r.match.participants[r.red.ID].points)
	}
}

/*
================
arenaSpotMonster

Books gid as a monster of the match's first spot worth points, as the
spot's raise would; returns the gid.
================
*/
func arenaSpotMonster(t *testing.T, match *battleArenaMatch, gid uint32, points int) uint32 {
	t.Helper()
	match.mu.Lock()
	defer match.mu.Unlock()
	for spot, row := range match.spawns {
		if row.Points == points {
			match.monsters[gid] = spot
			return gid
		}
	}
	t.Fatalf("fixture: no spot of %s is worth %d points", match.world.CodeName, points)
	return 0
}

/*
================
arenaSpotKill

The fatal hit on a booked spot monster gid: killer (nil for a monster's
own or another monster's hit) lands it, after red dealt redDamage and
blue blueDamage in all.
================
*/
func (r *arenaTicketRig) arenaSpotKill(gid uint32, killer *enterworld.Character, redDamage, blueDamage uint32) {
	r.rt.battleArenaMonsterKill(testDivision, killer, simulation.MonsterDamageResult{
		Fatal: true, Population: r.match.lease, Instance: monster.Instance{Gid: gid},
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(r.red), Damage: redDamage},
			{CreditGID: enterworld.ObjectIDForCharacter(r.blue), Damage: blueDamage},
		},
	}, simulation.Spawn{RegionID: r.match.world.Gates[0].RegionID, X: 500, Z: 500}, r.clock.NowMs())
}

/*
================
TestArenaMonsterKillScoresTheFatalBlow

The monster's death event names the attacker of the hit that emptied
its HP: red's fatal blow scores the spot's points although blue dealt
far more damage, and the spot is owed its respawn.
================
*/
func TestArenaMonsterKillScoresTheFatalBlow(t *testing.T) {
	r := newArenaTicketRig(t, false, false, 0, 0)
	gid := arenaSpotMonster(t, r.match, 902, 8)
	r.arenaSpotKill(gid, r.red, 10, 90)
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	red, blue := r.match.participants[r.red.ID], r.match.participants[r.blue.ID]
	if red.points != 8 || blue.points != 0 || r.match.score[red.side] != 8 || r.match.score[blue.side] != 0 {
		t.Fatalf("red %d, blue %d, score %v; want the fatal blow's 8 to red's side alone",
			red.points, blue.points, r.match.score)
	}
	if _, kept := r.match.monsters[gid]; kept || len(r.match.respawns) == 0 {
		t.Fatalf("the kill left the monster booked (%v) or owed no respawn (%d)", kept, len(r.match.respawns))
	}
}

/*
================
TestArenaMonsterKillByADeadKillerStillScores

The arena asks only whether the killer is a player on a side, not
whether they still live: a fatal blow whose dealer died before it
was settled scores for them.
================
*/
func TestArenaMonsterKillByADeadKillerStillScores(t *testing.T) {
	r := newArenaTicketRig(t, false, false, 0, 0)
	gid := arenaSpotMonster(t, r.match, 903, 8)
	zero := int64(0)
	r.red.CurrentHP = &zero
	r.arenaSpotKill(gid, r.red, 10, 90)
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	if p := r.match.participants[r.red.ID]; p.points != 8 {
		t.Fatalf("dead killer scored %d, want 8", p.points)
	}
}

/*
================
TestArenaMonsterKillWithNoPlayerKillerChangesNothing

A fatal blow with no player behind it (a monster's own or another
monster's hit, a companion without an owner) is dropped by the arena's
death handler before the rule: nothing scores, however much the
fighters dealt, no ticket rolls, the monster stays on its spot's books
and the spot is owed no respawn.
================
*/
func TestArenaMonsterKillWithNoPlayerKillerChangesNothing(t *testing.T) {
	r := newArenaTicketRig(t, false, true, 100, 0)
	gid := arenaSpotMonster(t, r.match, 904, 8)
	respawnsBefore := len(r.match.respawns)
	r.arenaSpotKill(gid, nil, 50, 10)
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	if r.match.score != [2]int{0, 0} || r.match.participants[r.red.ID].points != 0 {
		t.Fatalf("a kill with no player killer scored: score %v", r.match.score)
	}
	if _, kept := r.match.monsters[gid]; !kept || len(r.match.respawns) != respawnsBefore {
		t.Fatalf("booked %v, respawns %d; want the monster kept and %d respawns", kept, len(r.match.respawns), respawnsBefore)
	}
	if r.draws != 0 {
		t.Fatalf("a kill with no player killer rolled a ticket (%d draws)", r.draws)
	}
}

/*
================
TestArenaMonsterKillInTheCountdownScores

The monster-death path asks only the ended flag and the killer's team,
not whether the countdown has run out: a spot monster felled before
the begin scores its points and is owed its respawn.
================
*/
func TestArenaMonsterKillInTheCountdownScores(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	r := &arenaTicketRig{rt: rt, match: onlyArenaMatch(t, rt), clock: clock}
	for _, c := range fighters {
		if side := r.match.participants[c.ID].side; side == 0 && r.red == nil {
			r.red = c
		} else if side == 1 && r.blue == nil {
			r.blue = c
		}
	}
	rt.advanceBattleArenaMatches(clock.NowMs())
	if r.match.begun {
		t.Fatal("fixture: the match began without its countdown")
	}
	gid := arenaSpotMonster(t, r.match, 905, 8)
	respawnsBefore := len(r.match.respawns)
	r.arenaSpotKill(gid, r.red, 10, 0)
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	red := r.match.participants[r.red.ID]
	if red.points != 8 || r.match.score[red.side] != 8 {
		t.Fatalf("countdown kill: red %d, score %v; want 8 to red's side", red.points, r.match.score)
	}
	if len(r.match.respawns) != respawnsBefore+1 {
		t.Fatalf("countdown kill owed %d respawns, want %d", len(r.match.respawns), respawnsBefore+1)
	}
}
