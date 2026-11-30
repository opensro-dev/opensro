/*
===========================================================================

battlearena_revival_test.go - tests for the Battle Arena's queued revival

A fallen fighter's revival request is answered {0xFF, 0xF1} and queued;
ten seconds later they revive at their side's gate with full HP and MP.
A request while queued says nothing more; less than 25 s before the
define's end the queue revives nobody, and the close moves the dead out
as they lie. A logged-out fighter leaves the queue.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaRevivalRig

A running random Score match of four with the clock at the arm.
================
*/
type arenaRevivalRig struct {
	rt      *Runtime
	clock   *fakeClock
	pushes  *arenaPushes
	match   *battleArenaMatch
	fighter *enterworld.Character
	armed   time.Time
}

/*
================
newArenaRevivalRig
================
*/
func newArenaRevivalRig(t *testing.T) *arenaRevivalRig {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.TeleportGrace = false
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)
	return &arenaRevivalRig{rt: rt, clock: clock, pushes: pushes, match: match, fighter: fighters[0], armed: clock.now}
}

/*
================
arenaRevivalRig.at

Moves the clock to ms after the arm and ticks the matches, returning
the tick's frames.
================
*/
func (r *arenaRevivalRig) at(ms int64) []simulation.DivisionFrames {
	r.clock.now = r.armed.Add(time.Duration(ms) * time.Millisecond)
	return r.rt.advanceBattleArenaMatches(r.clock.NowMs())
}

/*
================
arenaRevivalRig.kill

The fighter dies where they stand, away from their gate, with nothing
left in HP or MP.
================
*/
func (r *arenaRevivalRig) kill(t *testing.T) {
	t.Helper()
	rt, c := r.rt, r.fighter
	unlock := rt.lockDivision(testDivision)
	defer unlock()
	rt.deps.Update(c, "arena-revival-test-death", func() bool {
		c.CurrentHP, c.CurrentMP = testInt64(0), testInt64(0)
		state := rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState {
			return simulation.SeedWorldState(c)
		}, func(w *simulation.WorldState) {
			gate := r.match.world.Gates[1-r.match.participants[c.ID].side]
			w.Spawn = simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z}
			w.MoveSegment = nil
			w.SettleDeath(r.clock.NowMs())
		})
		writeBackWorld(c, state)
		return true
	})
	if enterworld.CharacterAlive(c) {
		t.Fatal("fixture: the fighter did not die")
	}
}

/*
================
arenaRevivalRig.request

The fighter's revival request (0x3053 {1}).
================
*/
func (r *arenaRevivalRig) request() OpResult {
	return r.rt.HandleLocalRebirth(testDivision, r.fighter, []byte{wire.RebirthAtSpecifiedPoint})
}

/*
================
arenaRevivalNotices

How many {0xFF, 0xF1} a character heard, pushed or answered.
================
*/
func arenaRevivalNotices(frames []wire.Frame) int {
	count := 0
	for _, frame := range frames {
		if frame.Opcode == wire.OpBattleArenaNotice && len(frame.Payload) == 2 &&
			frame.Payload[0] == 0xFF && frame.Payload[1] == 0xF1 {
			count++
		}
	}
	return count
}

/*
================
arenaRevivalStandsAtGate

Whether the character stands at their side's gate in the match layer.
================
*/
func (r *arenaRevivalRig) standsAtGate() bool {
	c := r.fighter
	gate := r.match.world.Gates[r.match.participants[c.ID].side]
	spawn := r.rt.LiveSpawnFor(testDivision, c)
	return instance.ID(domain.CharacterWorldInstance(c)) == r.match.lease.ID &&
		spawn.RegionID == gate.RegionID && spawn.X == gate.X && spawn.Z == gate.Z
}

/*
================
TestArenaRevivalRequestIsQueuedTenSeconds

The request answers {0xFF, 0xF1} and revives nobody at once; a second
request while queued answers nothing; at +9,999 ms the fighter is still
dead, and on the rule pacer's first firing from +10,000 ms they stand
at their side's gate in the match layer with full HP and MP, the
revival's frames going out from the tick.
================
*/
func TestArenaRevivalRequestIsQueuedTenSeconds(t *testing.T) {
	r := newArenaRevivalRig(t)
	const requestAt = 60 * 1000
	r.at(requestAt)
	r.kill(t)

	first := r.request()
	if arenaRevivalNotices(first.Frames) != 1 || len(first.Frames) != 1 {
		t.Fatalf("request answered %+v, want only {0xFF, 0xF1}", opcodesOf(first.Frames))
	}
	if enterworld.CharacterAlive(r.fighter) {
		t.Fatal("the request revived the fighter at once")
	}
	if again := r.request(); len(again.Frames) != 0 {
		t.Fatalf("a request while queued answered %+v, want nothing", opcodesOf(again.Frames))
	}

	r.at(requestAt + battlearena.ReviveAfterMs - 1)
	if enterworld.CharacterAlive(r.fighter) {
		t.Fatal("the fighter revived before ten seconds")
	}
	// The queue runs in the rule's tick: the revival due at +10,000 ms
	// comes on the pacer's next firing.
	r.at(requestAt + battlearena.ReviveAfterMs)
	out := arenaRuleFiring(r.rt, r.clock, r.match)
	if !enterworld.CharacterAlive(r.fighter) {
		t.Fatal("the fighter was not revived ten seconds after the request")
	}
	if !r.standsAtGate() {
		t.Fatalf("revived at %+v, want their side's gate in the match layer", r.rt.LiveSpawnFor(testDivision, r.fighter))
	}
	hp, mp, _, _ := r.rt.playerKeeperVitals(testDivision, r.fighter)
	if enterworld.CurrentHP(r.fighter) != hp || enterworld.CurrentMP(r.fighter) != mp {
		t.Fatalf("revived with %d/%d HP/MP, want the full %d/%d",
			enterworld.CurrentHP(r.fighter), enterworld.CurrentMP(r.fighter), hp, mp)
	}
	own := false
	for _, frames := range out {
		if frames.OnlyCharacterID == r.fighter.ID && len(frames.Frames) > 0 {
			own = true
		}
	}
	if !own {
		t.Fatal("the tick's revival sent the fighter no frames")
	}
	// The queue is spent: a later tick revives nothing more, and a new
	// death queues anew.
	r.kill(t)
	r.at(requestAt + 2*battlearena.ReviveAfterMs)
	if enterworld.CharacterAlive(r.fighter) {
		t.Fatal("a spent queue entry revived a second death")
	}
}

/*
================
TestArenaNoRevivalInTheLast25Seconds

A request with less than 25 s of the define left is still answered and
queued, but nobody revives: the fighter lies dead until the close moves
them out of the arena.
================
*/
func TestArenaNoRevivalInTheLast25Seconds(t *testing.T) {
	r := newArenaRevivalRig(t)
	// Queued 30 s before the define's end, due 20 s before it: past the stop.
	requestAt := battlearena.PlayMs - battlearena.StopRevivalBeforeMs - 5000
	r.at(requestAt)
	r.kill(t)
	if got := r.request(); arenaRevivalNotices(got.Frames) != 1 {
		t.Fatalf("request answered %+v, want {0xFF, 0xF1}", opcodesOf(got.Frames))
	}
	for ms := requestAt + battlearena.ReviveAfterMs; ms < battlearena.PlayMs; ms += 1000 {
		r.at(ms)
		if enterworld.CharacterAlive(r.fighter) {
			t.Fatalf("revived %d ms before the define's end, inside the last 25 s", battlearena.PlayMs-ms)
		}
	}
	// The define's end sends the end; the next tick closes the layer.
	r.at(battlearena.PlayMs)
	r.at(battlearena.PlayMs)
	if instance.ID(domain.CharacterWorldInstance(r.fighter)) == r.match.lease.ID {
		t.Fatal("the dead fighter still stands in the arena after the close")
	}
	if enterworld.CharacterAlive(r.fighter) {
		t.Fatal("the close revived the dead fighter")
	}
}

/*
================
TestArenaRevivalJustBeforeTheStop

A revival due one millisecond before the stop still happens.
================
*/
func TestArenaRevivalJustBeforeTheStop(t *testing.T) {
	r := newArenaRevivalRig(t)
	requestAt := battlearena.PlayMs - battlearena.StopRevivalBeforeMs - battlearena.ReviveAfterMs - 1
	r.at(requestAt)
	r.kill(t)
	r.request()
	r.at(requestAt + battlearena.ReviveAfterMs)
	if !enterworld.CharacterAlive(r.fighter) || !r.standsAtGate() {
		t.Fatal("a revival due before the stop did not happen at the gate")
	}
}

/*
================
TestArenaRevivalDroppedOnLogout

A queued fighter who logs out leaves the queue: back online before the
instant, they are not revived by it.
================
*/
func TestArenaRevivalDroppedOnLogout(t *testing.T) {
	r := newArenaRevivalRig(t)
	const requestAt = 60 * 1000
	r.at(requestAt)
	r.kill(t)
	r.request()
	r.rt.ForgetCharacterSession(testDivision, r.fighter.Name, uint64(r.fighter.ID))
	r.at(requestAt + 1000)
	r.match.mu.Lock()
	_, queued := r.match.revivals[r.fighter.ID]
	r.match.mu.Unlock()
	if queued {
		t.Fatal("a logged-out fighter kept their queued revival")
	}
}

/*
================
TestArenaRequestNeverRevivesInTown

After the verdict (and for anyone in an arena world who is not a
fighter) the request is consumed: no town revival, no answer.
================
*/
func TestArenaRequestNeverRevivesInTown(t *testing.T) {
	r := newArenaRevivalRig(t)
	r.at(battlearena.PlayMs - battlearena.EndPlayBeforeMs)
	if r.match.outcome == battleArenaOutcomeOpen {
		t.Fatal("fixture: no verdict yet")
	}
	r.kill(t)
	r.request()
	r.at(battlearena.PlayMs - 1)
	if enterworld.CharacterAlive(r.fighter) {
		t.Fatal("a request after the verdict revived the fighter")
	}
	if instance.ID(domain.CharacterWorldInstance(r.fighter)) != r.match.lease.ID {
		t.Fatal("a request after the verdict moved the fighter out of the arena")
	}
}
