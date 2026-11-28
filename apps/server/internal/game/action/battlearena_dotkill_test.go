/*
===========================================================================

battlearena_dotkill_test.go - a Score spot monster felled by a status tick

The reference server's status ticks (burn, bleeding, the time bomb) land
through the same hit processing as a blow, naming the record's source as
the attacker, so the monster's death event names the source of the tick
that emptied its HP. When several ticks land in one update, the kill
goes to the fatal tick's source, not to the first tick's; a fatal tick
that carries no attacker scores for nobody.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaDotMonsterHP is the spot monster's HP: blue's burn tick leaves
// it alive, red's bleeding tick empties it.
const arenaDotMonsterHP = 100

// arenaDotBleedDamage is red's bleeding tick, more than the monster has.
const arenaDotBleedDamage = 1000

// arenaDotTickWait is past the burn's 2000 ms tick period.
const arenaDotTickWait = 2500 * time.Millisecond

/*
================
newArenaDotRig

A running Score match of four, as newArenaTicketRig builds it, whose
monster data holds one 100 HP kind (the arena rig's own has none, so
its spots raise nothing).
================
*/
func newArenaDotRig(t *testing.T) *arenaTicketRig {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{arenaDotRef.RefObjID: arenaDotRef}, nil))
	rt.Monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	r := &arenaTicketRig{rt: rt, match: onlyArenaMatch(t, rt), clock: clock}
	rt.battleArenaTicketRoll = func() int { r.draws++; return 0 }
	for _, c := range fighters {
		switch side := r.match.participants[c.ID].side; {
		case side == 0 && r.red == nil:
			r.red = c
		case side == 1 && r.blue == nil:
			r.blue = c
		}
	}
	// The match begins, so kills score.
	clock.now = clock.now.Add(time.Duration(battlearena.StartCountdownMs) * time.Millisecond)
	rt.advanceBattleArenaMatches(clock.NowMs())
	return r
}

// arenaDotRef is the dot rig's one monster kind.
var arenaDotRef = monster.MonsterRef{RefObjID: 1933, TidWord: 0x00c6, Codename: "MOB_CH_MANGNYANG", Level: 1,
	MaxHP: arenaDotMonsterHP, BodyRadius: 6, ExpToGive: 24}

/*
================
arenaDotSpotMonster

Raises one monster of the dot rig's kind in the match's layer at red's
feet and books it on a spot worth points; returns it.
================
*/
func (r *arenaTicketRig) arenaDotSpotMonster(t *testing.T, points int) monster.Instance {
	t.Helper()
	at := r.rt.LiveSpawnFor(testDivision, r.red)
	gids := r.rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{Division: testDivision, Population: r.match.lease,
		RefObjID: arenaDotRef.RefObjID, Count: 1, Position: at, NowMs: r.clock.NowMs()})
	if len(gids) != 1 {
		t.Fatalf("fixture: spawned %d monsters, want 1", len(gids))
	}
	arenaSpotMonster(t, r.match, gids[0], points)
	live, _ := r.rt.Monsters.Get(testDivision, gids[0])
	return live
}

/*
================
arenaDotRecords

Blue's burn (a small tick, admitted first, so its slot ticks first) and
red's bleeding (a tick larger than the monster's HP).
================
*/
func arenaDotRecords(burner, bleeder *enterworld.Character) (abnormal.Record, abnormal.Record) {
	burn := playerBurnRecord(burner)
	bleed := abnormal.Record{Status: abnormal.Bleeding, Level: 100, DurationMs: 60000, PeriodMs: 1000,
		Param38: arenaDotBleedDamage, SourceGID: enterworld.ObjectIDForCharacter(bleeder), SourceName: bleeder.Name}
	return burn, bleed
}

/*
================
TestArenaDotKillScoresTheFatalTicksSource

Blue's burn ticks first and leaves the monster alive; red's bleeding
ticks next in the same update and kills it. The death event names the
fatal tick's source, so red scores the spot's points and blue none.
Crediting the update's first credited tick (blue) fails.
================
*/
func TestArenaDotKillScoresTheFatalTicksSource(t *testing.T) {
	r := newArenaDotRig(t)
	mob := r.arenaDotSpotMonster(t, 8)
	burn, bleed := arenaDotRecords(r.blue, r.red)
	seedMonsterAbnormal(t, r.rt, mob.Gid, burn, burn.SourceGID)
	seedMonsterAbnormal(t, r.rt, mob.Gid, bleed, bleed.SourceGID)
	r.clock.now = r.clock.now.Add(arenaDotTickWait)
	r.rt.advanceMonsterAbnormal(testDivision, mob.Gid, r.clock.NowMs())
	if after, _ := r.rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP != 0 {
		t.Fatalf("fixture: the monster survived the update (%d HP)", after.CurrentHP)
	}
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	red, blue := r.match.participants[r.red.ID], r.match.participants[r.blue.ID]
	if red.points != 8 || blue.points != 0 {
		t.Fatalf("red %d, blue %d; want the fatal bleeding's 8 to red alone", red.points, blue.points)
	}
	if _, kept := r.match.monsters[mob.Gid]; kept {
		t.Fatal("the scored kill left the monster on its spot's books")
	}
}

/*
================
TestArenaDotKillWithNoAttackerScoresNothing

Blue's burn ticks first and leaves the monster alive; the fatal
bleeding's source is gone from the world, so the tick lands with no
attacker and the arena's death handler drops the kill: nobody scores
and the monster stays on its spot's books.
================
*/
func TestArenaDotKillWithNoAttackerScoresNothing(t *testing.T) {
	r := newArenaDotRig(t)
	mob := r.arenaDotSpotMonster(t, 8)
	var gone *enterworld.Character
	source := r.rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)
	for _, c := range source[testDivision] {
		if c != r.red && c != r.blue {
			gone = c
			break
		}
	}
	burn, bleed := arenaDotRecords(r.blue, gone)
	seedMonsterAbnormal(t, r.rt, mob.Gid, burn, burn.SourceGID)
	seedMonsterAbnormal(t, r.rt, mob.Gid, bleed, bleed.SourceGID)
	// The bleeder leaves the world after the bleeding took hold.
	var stay []*enterworld.Character
	for _, c := range source[testDivision] {
		if c != gone {
			stay = append(stay, c)
		}
	}
	source[testDivision] = stay
	r.clock.now = r.clock.now.Add(arenaDotTickWait)
	r.rt.advanceMonsterAbnormal(testDivision, mob.Gid, r.clock.NowMs())
	if after, _ := r.rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP != 0 {
		t.Fatalf("fixture: the monster survived the update (%d HP)", after.CurrentHP)
	}
	r.match.mu.Lock()
	defer r.match.mu.Unlock()
	if blue := r.match.participants[r.blue.ID]; blue.points != 0 || r.match.score != [2]int{0, 0} {
		t.Fatalf("blue %d, score %v; an attackerless fatal tick scores nothing", blue.points, r.match.score)
	}
	if _, kept := r.match.monsters[mob.Gid]; !kept {
		t.Fatal("an attackerless kill took the monster off its spot's books")
	}
}
