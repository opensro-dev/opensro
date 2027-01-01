/*
===========================================================================

petwolftick_test.go - tests for petwolftick.go

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// The wolf's books of the two kit skills (companion design).
const (
	bloodscentBook = 10
	bloodHuntBook  = 15
)

/*
================
skilledWolf

A wolf beside its owner in the field, with the three skills the tick reads.
================
*/
func skilledWolf(t *testing.T) (*Runtime, *fakeClock, *enterworld.Character) {
	t.Helper()
	rt, clock, c, _ := wolfFieldFixture(t, wolfSweepOption)
	learnPetBook(t, c, bloodscentBook)
	learnPetBook(t, c, bloodHuntBook)
	return rt, clock, c
}

/*
================
TestWolfTickFactsAgreeWithTheCopy

What the facts answer is what a copy of the owner answers, for a wolf that
may fight and for each reason it may not.
================
*/
func TestWolfTickFactsAgreeWithTheCopy(t *testing.T) {
	cases := map[string]func(rt *Runtime, c *enterworld.Character, state *petSession, now int64){
		"eligible":   func(*Runtime, *enterworld.Character, *petSession, int64) {},
		"dead":       func(_ *Runtime, c *enterworld.Character, _ *petSession, _ int64) { c.ActiveCOS.CurrentHP = 0 },
		"unsummoned": func(_ *Runtime, c *enterworld.Character, _ *petSession, _ int64) { c.ActiveCOS.Summoned = false },
		"not ready":  func(_ *Runtime, _ *enterworld.Character, state *petSession, _ int64) { state.ready = false },
		"raven": func(_ *Runtime, c *enterworld.Character, _ *petSession, _ int64) {
			c.ActiveCOS.Codename = "COS_P_RAVEN_040"
		},
		"no books": func(_ *Runtime, c *enterworld.Character, _ *petSession, _ int64) {
			clear(c.ActiveCOS.Training.Levels[:])
		},
		"far": func(rt *Runtime, c *enterworld.Character, state *petSession, _ int64) {
			at := rt.LiveSpawnFor(testDivision, c)
			at.X += 201
			state.mover.FollowFrom(c.ActiveCOS.GID, at)
		},
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			rt, clock, c := skilledWolf(t)
			now := clock.NowMs()
			key := petOwnerKey{division: testDivision, name: c.Name, gid: c.ActiveCOS.GID}
			state := rt.petSessionFor(testDivision, c.Name, key.gid)
			change(rt, c, state, now)
			fromCopy, copyOK := rt.wolfTick(key, state, now)
			defer rt.clearElementalFacts(rt.armElementalFacts(key, now))
			fromFacts, eligible, answered := rt.wolfTickOnFacts(key, state, now)
			if !answered || eligible != copyOK || fromFacts != fromCopy {
				t.Fatalf("facts %+v %v (answered %v), copy %+v %v", fromFacts, eligible, answered, fromCopy, copyOK)
			}
			if eligible != (name == "eligible" || name == "no books") {
				t.Fatalf("eligible = %v", eligible)
			}
			skilled := fromFacts.sweepBook != 0 && fromFacts.bloodscent != 0 && fromFacts.hunting
			if skilled != (name == "eligible") {
				t.Fatalf("skills = %+v", fromFacts)
			}
		})
	}
}

/*
================
TestWolfTickCopiesNoOwner

With the tick's facts armed, the counter's reset and the kit allocate nothing:
a copy of the owner is hundreds of allocations.
================
*/
func TestWolfTickCopiesNoOwner(t *testing.T) {
	rt, clock, c := skilledWolf(t)
	now := clock.NowMs()
	key := petOwnerKey{division: testDivision, name: c.Name, gid: c.ActiveCOS.GID}
	state := rt.petSessionFor(testDivision, c.Name, key.gid)
	defer rt.clearElementalFacts(rt.armElementalFacts(key, now))
	const lowered = 4 // the map keys' lower-case names
	if allocated := testing.AllocsPerRun(20, func() {
		rt.resetWolfExecutionSession(key, state, now)
		rt.advanceWolfKitSession(key, state, now)
	}); allocated > lowered {
		t.Fatalf("a wolf's tick allocates %v times", allocated)
	}
}
