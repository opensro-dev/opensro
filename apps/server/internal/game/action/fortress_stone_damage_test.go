/*
===========================================================================

fortress_stone_damage_test.go - the fort stone's damage per guild

The stone's damage is credited to the hitter's guild at hit time, in
first-hit order, and the stone's break hands the fortress to the row with
strictly greater damage, guild 0 included (#5331).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
janganID
================
*/
func janganID(t *testing.T, rt *Runtime) uint32 {
	t.Helper()
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			return record.ID
		}
	}
	t.Fatal("Jangan fortress missing")
	return 0
}

/*
================
standingStone
================
*/
func standingStone(t *testing.T, rt *Runtime) uint32 {
	t.Helper()
	lease, _ := rt.Monsters.PopulationLease(testDivision, instance.Pack(2, 1))
	for _, row := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{0x62aa}) {
		if row.Ref.TypeID4 == structureKindFortStone && row.CurrentHP != 0 {
			return row.Gid
		}
	}
	t.Fatal("no standing fort stone")
	return 0
}

/*
================
strikeStone

A hit of damage on the stone as the basic attack's commit lands it: the
monster HP door, then the hit-time credit to c's guild as it is now.
================
*/
func strikeStone(t *testing.T, rt *Runtime, c *enterworld.Character, damage uint32) bool {
	t.Helper()
	gid := standingStone(t, rt)
	row, _ := rt.Monsters.Get(testDivision, gid)
	results, ok := rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{
		GID: gid, ExpectedHP: row.CurrentHP, Damage: damage, CreditGID: enterworld.ObjectIDForCharacter(c),
	}})
	if !ok || len(results) != 1 {
		t.Fatal("the stone refused the hit")
	}
	rt.creditStoneHit(testDivision, c, row, results)
	return results[0].Fatal
}

/*
================
breakStone

The last hit on the stone by c and the death the combat owners queue.
================
*/
func breakStone(t *testing.T, rt *Runtime, c *enterworld.Character, nowMs int64) {
	t.Helper()
	gid := standingStone(t, rt)
	row, _ := rt.Monsters.Get(testDivision, gid)
	if !strikeStone(t, rt, c, row.CurrentHP) {
		t.Fatal("the stone survived its last hit")
	}
	rt.queueMonsterDefeat(testDivision, gid, nowMs)
	rt.drainStructureDeaths(nowMs)
}

/*
================
openStone

The capture fixture at war with its guard tower down, so the stone takes
hits.
================
*/
func openStone(t *testing.T) (*Runtime, *enterworld.Character, int64) {
	t.Helper()
	rt, c, clock, _ := captureFixture(t)
	now := clock.NowMs()
	rt.FortressWarChanged(testDivision, now, true)
	killStructure(t, rt, c, structureKindGuardTower, now)
	return rt, c, now + 1000
}

/*
================
withGuild
================
*/
func withGuild(c *enterworld.Character, guild int64) {
	c.GuildID = &guild
}

/*
================
TestStoneDamageStaysWithTheGuildItWasDealtFor

Damage counts for the guild the hitter was in when the hit landed: a
hitter who then leaves for another guild (or logs out) takes nothing with
them, and the guild that dealt the most captures.
================
*/
func TestStoneDamageStaysWithTheGuildItWasDealtFor(t *testing.T) {
	rt, c, now := openStone(t)
	jangan := janganID(t, rt)
	withGuild(c, 31)
	strikeStone(t, rt, c, 500)
	// The hitter changes guild; guild 31's 500 stays with it.
	withGuild(c, 32)
	strikeStone(t, rt, c, 100)
	breakStone(t, rt, c, now)
	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.Holder() != 31 {
		t.Fatalf("holder = %d, want 31 (the guild the 500 was dealt for)", record.Holder())
	}
}

/*
================
TestStoneDamageOfAPlayerWhoLoggedOutStillCounts

The ledger never asks who is online: a guild whose only hitter left the
game before the break still captures with its damage.
================
*/
func TestStoneDamageOfAPlayerWhoLoggedOutStillCounts(t *testing.T) {
	rt, c, now := openStone(t)
	jangan := janganID(t, rt)
	gone := *c
	gone.ID, gone.Name = 99, "GoneHome"
	withGuild(&gone, 41)
	// Not in the division's roster: the hitter is offline at the break.
	strikeStone(t, rt, &gone, 500)
	withGuild(c, 42)
	breakStone(t, rt, c, now)
	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.Holder() != 41 {
		t.Fatalf("holder = %d, want the offline hitter's guild 41", record.Holder())
	}
}

/*
================
TestStoneDamageTieGoesToTheFirstGuildToHit

The reference server keeps a row only on strictly greater damage, walking
its rows in first-hit order: on a tie the guild that hit first captures.
================
*/
func TestStoneDamageTieGoesToTheFirstGuildToHit(t *testing.T) {
	rt, c, now := openStone(t)
	jangan := janganID(t, rt)
	row, _ := rt.Monsters.Get(testDivision, standingStone(t, rt))
	half := row.CurrentHP / 2
	// The higher guild id hits first, so object or id order would pick 51.
	withGuild(c, 52)
	strikeStone(t, rt, c, half)
	withGuild(c, 51)
	breakStone(t, rt, c, now)
	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.Holder() != 52 {
		t.Fatalf("holder = %d, want 52 (first to hit on a %d-%d tie)", record.Holder(), half, row.CurrentHP-half)
	}
}

/*
================
TestGuildlessStoneDamageLeadsWithNoCapture

Guild 0 is a row like any other and can lead. Natively its temporary
ownership comes to nothing (no temporary holder), while the break itself
runs: the old holder keeps the fortress, the structures are reinstalled
and the shard hears the conquest notice; the ledger starts again.
================
*/
func TestGuildlessStoneDamageLeadsWithNoCapture(t *testing.T) {
	rt, c, now := openStone(t)
	jangan := janganID(t, rt)
	rt.Fortresses.Occupy(testDivision, jangan, 7)
	var noGuild *int64
	c.GuildID = noGuild
	strikeStone(t, rt, c, 600)
	guilded := *c
	withGuild(&guilded, 61)
	var conquest bool
	gid := standingStone(t, rt)
	row, _ := rt.Monsters.Get(testDivision, gid)
	if !strikeStone(t, rt, &guilded, row.CurrentHP) {
		t.Fatal("the stone survived its last hit")
	}
	rt.queueMonsterDefeat(testDivision, gid, now)
	for _, out := range rt.drainStructureDeaths(now) {
		for _, frame := range out.Frames {
			if frame.Opcode == opFortressWarState && len(frame.Payload) > 0 && frame.Payload[0] == 8 {
				conquest = true
			}
		}
	}
	record, _ := rt.Fortresses.Get(testDivision, jangan)
	if record.Holder() != 7 || record.TempGuildID != 0 {
		t.Fatalf("after a guildless lead %+v, want the old holder 7 and no temporary holder", record)
	}
	if !conquest {
		t.Fatal("the break sent no conquest notice")
	}
	if rt.Monsters.StandingStructures(testDivision, instance.Pack(2, 1), structureKindFortStone) != 1 {
		t.Fatal("the break did not reinstall the stone")
	}
	if guild := rt.fortressStoneDamage.take(stoneDamageKey{testDivision, jangan}); guild != 0 {
		t.Fatalf("the ledger kept guild %d after the break", guild)
	}
}
