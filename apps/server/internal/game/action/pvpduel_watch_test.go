/*
===========================================================================

pvpduel_watch_test.go - the ranked duel's spectators

Owner, 2026-12-12: the active matches in a paged column, a double-click
watches one from a free camera, a HUD button leaves. The rig's third
character watches its first two's match (pvpduel_watch.go).

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

// watchRigSpectator is the rig character that watches.
const watchRigSpectator = 2

// watchRigBystander is a rig character outside every match.
const watchRigBystander = 3

// watchRigFar is a stand past the watch leash, in world units.
const watchRigFar = 3 * pvpDuelLeashRadius

// watchRigAskGap clears the request pacing between two asks.
const watchRigAskGap = (pvpDuelAskGapMs + 1) * time.Millisecond

/*
================
watchRequest
================
*/
func watchRequest(id uint32) []byte {
	return binary.LittleEndian.AppendUint32([]byte{wire.PvpDuelWatch}, id)
}

/*
================
duelRig.stand

Where a rig character stands now.
================
*/
func (r *duelRig) stand(i int) simulation.Spawn {
	return r.rt.LiveSpawnFor(testDivision, r.chars[i])
}

/*
================
watchRigWatching

A started 1v1 with the spectator watching it.
================
*/
func watchRigWatching(t *testing.T) (*duelRig, *pvpDuelMatch) {
	t.Helper()
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	spectator := r.chars[watchRigSpectator]
	if result := r.request(spectator, watchRequest(match.id)...); len(result.Frames) != 0 {
		t.Fatalf("watch refused: %x", result.Frames[0].Payload)
	}
	return r, match
}

/*
================
TestPvpDuelMatchesListsTheRunningMatches
================
*/
func TestPvpDuelMatchesListsTheRunningMatches(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	result := r.request(r.chars[watchRigSpectator], wire.PvpDuelMatches, 0, 0)
	want := wire.EncodePvpDuelMatches(wire.PvpDuelLivePage{Pages: 1, Matches: []wire.PvpDuelLive{pvpDuelLiveRow(match)}})
	if len(result.Frames) != 1 || string(result.Frames[0].Payload) != string(want) {
		t.Fatalf("matches %+v, want %x", result.Frames, want)
	}
	if match.id == 0 || len(pvpDuelLiveRow(match).Fighters) != 2 {
		t.Fatalf("match id %d fighters %+v, want an id and both fighters", match.id, pvpDuelLiveRow(match).Fighters)
	}
}

/*
================
TestPvpDuelSpectatorIsHiddenAtTheSpotAndSealed
================
*/
func TestPvpDuelSpectatorIsHiddenAtTheSpotAndSealed(t *testing.T) {
	r, match := watchRigWatching(t)
	spectator := r.chars[watchRigSpectator]
	if spectator.NativeBodyStatus != pvpDuelWatchBody {
		t.Fatalf("body %d, want the invisible mode", spectator.NativeBodyStatus)
	}
	if d := simulation.WorldDistance2D(r.stand(watchRigSpectator), pvpDuelSpots[match.spot]); d > 1 {
		t.Fatalf("spectator %.1f from the spot, want at its centre", d)
	}
	watch := r.events(spectator.Name, wire.PvpDuelEventWatch)
	if len(watch) != 1 || binary.LittleEndian.Uint32(watch[0][1:]) != match.id || len(r.events(spectator.Name, wire.PvpDuelEventDuel)) == 0 {
		t.Fatalf("watch events %x, want the match id and its state", watch)
	}
	// The fighters, and a bystander outside every match: an invisible
	// spectator must not reach one either.
	for _, other := range []int{0, 1, watchRigBystander} {
		peer := r.chars[other]
		if code, decided := r.rt.pvpDuelAttackRefusal(spectator, peer); !decided || code != pvpDuelSealedRefusal {
			t.Fatalf("spectator on %s: %#x %v, want sealed", peer.Name, code, decided)
		}
		if code, decided := r.rt.pvpDuelAttackRefusal(peer, spectator); !decided || code != pvpDuelSealedRefusal {
			t.Fatalf("%s on the spectator: %#x %v, want sealed", peer.Name, code, decided)
		}
	}
	if !r.rt.PlayerSealedFromMonsters(testDivision, enterworld.ObjectIDForCharacter(spectator)) {
		t.Fatal("a monster may see the spectator")
	}
	r.clock.Advance(watchRigAskGap)
	join := r.request(spectator, wire.PvpDuelJoin, pvprating.Mode1v1)
	if len(join.Frames) != 1 || join.Frames[0].Payload[1] != wire.PvpDuelRefuseBusy {
		t.Fatalf("join while watching %+v, want refused busy", join.Frames)
	}
}

/*
================
TestPvpDuelUnwatchGoesHomeShown
================
*/
func TestPvpDuelUnwatchGoesHomeShown(t *testing.T) {
	r, _ := watchRigWatching(t)
	spectator := r.chars[watchRigSpectator]
	r.request(spectator, wire.PvpDuelUnwatch)
	if spectator.NativeBodyStatus != 0 || r.rt.pvpDuelWatching(spectator) {
		t.Fatalf("body %d watching %v after leaving, want shown and done", spectator.NativeBodyStatus, r.rt.pvpDuelWatching(spectator))
	}
	if d := simulation.WorldDistance2D(r.stand(watchRigSpectator), r.homes[watchRigSpectator]); d > 1 {
		t.Fatalf("spectator %.1f from home, want back where they stood", d)
	}
	watch := r.events(spectator.Name, wire.PvpDuelEventWatch)
	if len(watch) != 2 || binary.LittleEndian.Uint32(watch[1][1:]) != 0 {
		t.Fatalf("watch events %x, want the end told", watch)
	}
}

/*
================
TestPvpDuelSpectatorGoesHomeWithTheMatch
================
*/
func TestPvpDuelSpectatorGoesHomeWithTheMatch(t *testing.T) {
	r, match := watchRigWatching(t)
	spectator := r.chars[watchRigSpectator]
	r.fight(t, match)
	for match.phase != wire.PvpDuelPhaseOver {
		r.winRound(t, match)
	}
	if !r.rt.pvpDuelWatching(spectator) {
		t.Fatal("the verdict ended the watch; want it shown first")
	}
	r.tick(pvpDuelOverMs * time.Millisecond)
	if spectator.NativeBodyStatus != 0 || r.rt.pvpDuelWatching(spectator) {
		t.Fatal("the spectator stayed when the match went home")
	}
	if d := simulation.WorldDistance2D(r.stand(watchRigSpectator), r.homes[watchRigSpectator]); d > 1 {
		t.Fatalf("spectator %.1f from home, want back where they stood", d)
	}
}

/*
================
TestPvpDuelSpectatorAwayStopsWatchingWhereTheyAre
================
*/
func TestPvpDuelSpectatorAwayStopsWatchingWhereTheyAre(t *testing.T) {
	r, match := watchRigWatching(t)
	spectator := r.chars[watchRigSpectator]
	away := pvpDuelSpots[match.spot]
	away.X += watchRigFar
	away = simulation.NormalizeSpawnFrame(away)
	r.rt.Worlds.Update(simulation.WorldKey(testDivision, spectator.Name), func() simulation.WorldState { return simulation.SeedWorldState(spectator) },
		func(w *simulation.WorldState) { w.Spawn = away })
	r.tick(duelRigStepMs * time.Millisecond)
	if spectator.NativeBodyStatus != 0 || r.rt.pvpDuelWatching(spectator) {
		t.Fatal("a spectator past the watch leash still watches hidden")
	}
	if d := simulation.WorldDistance2D(r.stand(watchRigSpectator), away); d > 1 {
		t.Fatalf("spectator moved %.1f, want left where they stood", d)
	}
}

/*
================
TestPvpDuelWatchRefusals
================
*/
func TestPvpDuelWatchRefusals(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	spectator := r.chars[watchRigSpectator]
	gone := r.request(spectator, watchRequest(match.id+1)...)
	if len(gone.Frames) != 1 || gone.Frames[0].Payload[1] != wire.PvpDuelRefuseMatchGone {
		t.Fatalf("watch of no match %+v, want the gone refusal", gone.Frames)
	}
	r.clock.Advance(watchRigAskGap)
	fighter := r.request(r.chars[0], watchRequest(match.id)...)
	if len(fighter.Frames) != 1 || fighter.Frames[0].Payload[1] != wire.PvpDuelRefuseBusy || r.chars[0].NativeBodyStatus != 0 {
		t.Fatalf("a fighter's watch %+v, want refused busy", fighter.Frames)
	}
}

/*
================
TestPvpDuelSpectatorLogoutSavesHome
================
*/
func TestPvpDuelSpectatorLogoutSavesHome(t *testing.T) {
	r, _ := watchRigWatching(t)
	spectator := r.chars[watchRigSpectator]
	r.rt.pvpDuelLogoutLeave(testDivision, spectator.Name)
	if r.rt.pvpDuelWatching(spectator) {
		t.Fatal("the logout kept the spectator's seat")
	}
	saved := simulation.SeedWorldState(spectator).Spawn
	if d := simulation.WorldDistance2D(saved, r.homes[watchRigSpectator]); d > 1 {
		t.Fatalf("saved %.1f from home, want saved where they stood", d)
	}
}

/*
================
TestPvpDuelCapedPlayerMayWatch

Owner, 2026-12-12: "couldn't spectate when I was in PVP cape". A sealed
spectator reaches nobody, so a free-battle cape is no reason to refuse
the watch; the queue still refuses it (TestPvpDuelJoinRefusals).
================
*/
func TestPvpDuelCapedPlayerMayWatch(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	spectator := r.chars[watchRigSpectator]
	r.wearCape(spectator)
	if result := r.request(spectator, watchRequest(match.id)...); len(result.Frames) != 0 {
		t.Fatalf("a caped player's watch refused: %x", result.Frames[0].Payload)
	}
	if !r.rt.pvpDuelWatching(spectator) {
		t.Fatal("the caped player is not watching")
	}
}

/*
================
TestPvpDuelSpectatorHearsEveryPhase

Owner, 2026-12-12: the spectator saw "Protected - buff up" and 0:00 for
the whole match. Every state the fighters hear reaches the spectator
too: the warmup's end puts the round in front of them with its clock.
================
*/
func TestPvpDuelSpectatorHearsEveryPhase(t *testing.T) {
	r, match := watchRigWatching(t)
	name := r.chars[watchRigSpectator].Name
	before := len(r.events(name, wire.PvpDuelEventDuel))
	r.fight(t, match)
	states := r.events(name, wire.PvpDuelEventDuel)
	if len(states) <= before {
		t.Fatalf("the spectator heard %d states, %d at the watch", len(states), before)
	}
	last := states[len(states)-1]
	if last[2] != wire.PvpDuelPhaseFight {
		t.Fatalf("the spectator's last state is phase %d, want the round", last[2])
	}
	if left := binary.LittleEndian.Uint32(last[6:10]); left == 0 {
		t.Fatal("the round's clock reached the spectator at 0")
	}
}

func TestPvpDuelMeterByViewer(t *testing.T) {
	r, m := watchRigWatching(t)
	if r.chars[watchRigSpectator].WatchingDuel != m.id || r.chars[0].EventMembership.Duel != m.id {
		t.Fatal("missing audience")
	}
	m.phase = wire.PvpDuelPhaseFight
	m.phaseEndMs = 1000
	r.rt.noteDuelEffort(r.chars[0], r.chars[1], 1234, duelAttack)
	r.rt.pvpDuelRoundWinner(m, 0)
	side := m.fighters[0].side
	other := pvpDuelStateFrame(m, m.fighters[1], 0).Payload
	eye := pvpDuelStateFrame(m, pvpDuelFirstSide, 0).Payload
	if len(eye) != len(other)+16 || binary.LittleEndian.Uint32(other[len(other)-8:]) != 1234 || binary.LittleEndian.Uint32(eye[len(eye)-28+side*4:]) != 1234 || binary.LittleEndian.Uint32(eye[len(eye)-4:]) == 0 {
		t.Fatalf("bad meters %x %x", other, eye)
	}
	r.rt.pvpDuelBeginPhase(m, wire.PvpDuelPhaseCountdown, 1000, 0)
	if m.roundDamage != [2]uint32{} || m.fighters[0].damage != 1234 {
		t.Fatal("round reset must preserve match effort")
	}
}

/*
================
TestPvpDuelAreaHitMeter

Exercise the area publication path with the spectator watching the second
side strike the first. Only the applied HP counts, even on overkill.
================
*/
func TestPvpDuelAreaHitMeter(t *testing.T) {
	r, m := watchRigWatching(t)
	r.fight(t, m)
	caster, victim := r.chars[1], r.chars[0]
	side := m.fighters[1].side
	hit := playerHit{activeCast: true, target: combatTarget{player: victim, gid: enterworld.ObjectIDForCharacter(victim)}}
	hit.strike.killer.player = caster
	hit.strike.formulas = []combat.Result{{Damage: 320}, {Damage: 900}}
	hit.struck = playerStruck{before: []uint32{1000, 680}, impacts: []wire.SkillCastTargetImpact{{Damage: 320}, {Damage: 900}}}
	plan := areaStrikePlan{
		players: []playerHit{hit},
		victims: []areaVictimPlan{{target: hit.target, player: 0, cos: -1}},
	}
	now := r.clock.NowMs()
	r.rt.publishArea(m.division, caster, enterworld.SkillRow{}, 2, plan, areaCommit{}, now, r.rt.tickDoors())
	eye := pvpDuelStateFrame(m, pvpDuelFirstSide, now).Payload
	if got := binary.LittleEndian.Uint32(eye[len(eye)-28+side*4:]); got != 1000 || m.roundDamage[1-side] != 0 || !m.meterDirty {
		t.Fatalf("spectator saw %d on side %d, totals %v", got, side, m.roundDamage)
	}
	// Automatic damage reaches the HUD but cannot farm participation.
	hit.activeCast = false
	r.rt.publishPlayerHit(m.division, hit, now)
	if m.roundDamage[side] != 2000 || m.fighters[1].damage != 1000 {
		t.Fatalf("damage %v, effort %d", m.roundDamage, m.fighters[1].damage)
	}
}
