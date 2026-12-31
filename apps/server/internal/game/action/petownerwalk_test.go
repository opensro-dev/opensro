/*
===========================================================================

petownerwalk_test.go - a pet's tick never steps its owner's walk

The tick steps every walking player once, at the tick's own time. The pets
come later, in their own turn and when a monster strikes, and read their
owner at that same time, so they find the walk where the tick left it. A
read at the wall clock instead, a few milliseconds on, ran the collision
clip again for every pet, every tick (#4587).

===========================================================================
*/
package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// ownerWalkLength is far enough that the owner still walks at the end.
	ownerWalkLength = 900
	// ownerWalkTicks lasts past a plume's first pulse, one second in.
	ownerWalkTicks = 12
	// prepareLag and petsLag are how late into the tick the walk is stepped,
	// and how much later the pets have their turn.
	prepareLag = 5 * time.Millisecond
	petsLag    = 7 * time.Millisecond

	// The books that make a pet look for its owner (companion.D.Skills).
	wolfExecuteBook  = 9
	wolfHuntBook     = 15
	bearRoarBook     = 18
	bearShieldBook   = 19
	bearSpiritBook   = 24
	bearBondBook     = 26
	bearCounterBook  = 30
	crowPlumeBook    = 48
	crowBroodBook    = 49
	crowTailwindBook = 57
)

/*
================
checkOwnerWalk

Puts c on a long ground walk, then runs turn, what the pets do in one tick,
after the tick's own step of some ticks. The collision clip must be asked for
that one step and no other.
================
*/
func checkOwnerWalk(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, turn func(tickMs int64)) {
	t.Helper()
	steps := 0
	rt.Worlds.ConfigureGroundWalk(simulation.GroundWalkConfig{Now: clock.NowMs,
		Step: func(_ simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavOwner, bool) {
			steps++
			return to, owner, false
		}})
	key := simulation.WorldKey(testDivision, c.Name)
	seed := func() simulation.WorldState { return simulation.SeedWorldState(c) }
	rt.Worlds.Update(key, seed, func(w *simulation.WorldState) {
		from := w.Spawn
		w.Spawn.X += ownerWalkLength
		w.MoveSegment = w.TravelSegment(from, w.Spawn, simulation.RunMode, clock.NowMs())
	})
	for tick := 1; tick <= ownerWalkTicks; tick++ {
		clock.Advance(simulation.DefaultTickInterval)
		tickMs := clock.NowMs()
		clock.Advance(prepareLag)
		rt.Worlds.Snapshot(key, seed)
		if steps != tick {
			t.Fatalf("tick %d: the walk was stepped %d times, want one for each tick", tick, steps)
		}
		clock.Advance(petsLag)
		turn(tickMs)
		if steps != tick {
			t.Fatalf("tick %d: the pets stepped their owner's walk %d more time(s)", tick, steps-tick)
		}
	}
}

/*
================
walkPet

One kind of pet beside a walking owner: the books it learned and what sets it
to work.
================
*/
type walkPet struct {
	name, codename string
	books          []uint8
	begin          func(rt *Runtime, c *enterworld.Character, prey monster.Instance, now int64)
}

/*
================
checkPetTurn

Sets pet to work and checks its turns. copied takes the paths that judge the
owner on a detached copy, as a tick does when the live record cannot answer.
================
*/
func checkPetTurn(t *testing.T, pet walkPet, copied bool) {
	t.Helper()
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, pet.codename, 90)
	rt.AttackPetExpansion = true
	if copied {
		rt.companionCopy = func(_ string, owner *enterworld.Character) *enterworld.Character { return owner.SnapshotCompanion() }
	}
	prey := roarField(t, rt, c, clock)
	c.MissionInventory = nil
	for _, book := range pet.books {
		learnPetBook(t, c, book)
	}
	// The crow's first turn gives its owner a new speed. That is a
	// write to the walk, and a write steps it to the present.
	rt.advancePets(clock.NowMs())
	pet.begin(rt, c, prey, clock.NowMs())
	checkOwnerWalk(t, rt, clock, c, func(tickMs int64) { rt.advancePets(tickMs) })
}

/*
================
TestPetTickNeverStepsTheOwnersWalk
================
*/
func TestPetTickNeverStepsTheOwnersWalk(t *testing.T) {
	for _, pet := range []walkPet{
		{"wolf that hunts", "COS_P_WOLF_040", []uint8{wolfExecuteBook, wolfHuntBook},
			func(rt *Runtime, c *enterworld.Character, prey monster.Instance, _ int64) {
				rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, prey.Gid))
			}},
		{"bear that roars", "COS_P_BEAR_090", []uint8{bearSpiritBook, bearRoarBook},
			func(rt *Runtime, c *enterworld.Character, _ monster.Instance, now int64) {
				rt.gainPetSpirit(testDivision, c, c.ActiveCOS, now)
				rt.manualPetSkill(testDivision, c, c.Snapshot(), c.ActiveCOS.GID, bearRoarBook, 0, now)
			}},
		{"crow that heals its party", "COS_P_RAVEN_040", []uint8{crowTailwindBook, crowPlumeBook},
			func(rt *Runtime, c *enterworld.Character, _ monster.Instance, now int64) {
				rt.RewardParties = func(string) []RewardParty {
					return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c)}}}
				}
				plume, _ := companion.PetSkill(c.ActiveCOS, crowPlumeBook)
				rt.castCrowPlume(testDivision, c, c.ActiveCOS.GID, plume, now)
			}},
		{"bear that shields its owner", "COS_P_BEAR_090", []uint8{bearShieldBook},
			func(rt *Runtime, c *enterworld.Character, _ monster.Instance, now int64) {
				shield, _ := companion.PetSkill(c.ActiveCOS, bearShieldBook)
				rt.castPetShield(testDivision, c, c.Snapshot(), c.ActiveCOS, shield, now)
			}},
		{"crow whose egg is out", "COS_P_RAVEN_040", []uint8{crowBroodBook},
			func(rt *Runtime, c *enterworld.Character, _ monster.Instance, now int64) {
				brood, _ := companion.PetSkill(c.ActiveCOS, crowBroodBook)
				rt.castCrowBrood(testDivision, c, c.ActiveCOS.GID, brood, now)
			}},
	} {
		t.Run(pet.name, func(t *testing.T) { checkPetTurn(t, pet, false) })
		t.Run(pet.name+", judged on a copy", func(t *testing.T) { checkPetTurn(t, pet, true) })
	}
}

/*
================
TestStruckBearNeverStepsItsOwnersWalk

What a monster's blow asks of the victim's bear: the bond that shares the
damage, the spirit the bear gains and the hit its counter counts.
================
*/
func TestStruckBearNeverStepsItsOwnersWalk(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	prey := roarField(t, rt, c, clock)
	c.MissionInventory = nil
	for _, book := range []uint8{bearSpiritBook, bearBondBook, bearCounterBook} {
		learnPetBook(t, c, book)
	}
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	checkOwnerWalk(t, rt, clock, c, func(tickMs int64) {
		state.trained.counterHits[0] = 0
		bond := rt.planPetBond(testDivision, c, tickMs)
		spirit := rt.gainPetSpirit(testDivision, c, c.ActiveCOS, tickMs)
		rt.petCounterStun(petCounterHit{division: testDivision, owner: c, victim: c.ActiveCOS.GID, attacker: prey.Gid,
			formulas: []combat.Result{{Damage: 1}}, now: tickMs})
		if bond == nil || len(spirit) == 0 || state.trained.counterHits[0] != 1 {
			t.Fatalf("the blow asked nothing: bond %v, %d spirit frames, %d counted hits", bond, len(spirit), state.trained.counterHits[0])
		}
	})
}

/*
================
TestSeparatedCartNeverStepsItsTradersWalk

A cart left behind asks every tick whether its trader is back in reach.
================
*/
func TestSeparatedCartNeverStepsItsTradersWalk(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	rt.TransportReviveRecovery = true
	dismountedTransportApart(rt, c)
	town := simulation.Spawn{RegionID: 0x5c87, X: 1169, Y: 244, Z: 223}
	rt.relocateRevivingPets(testDivision, c, town)
	rideCaravanTo(rt, c, town)
	state := rt.petSessions[petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: c.ActiveCOS.GID}]
	checkOwnerWalk(t, rt, clock, c, func(tickMs int64) { rt.advancePets(tickMs) })
	if !state.awaitingTrader {
		t.Fatal("the cart found its trader, so it asked for nothing")
	}
}
