/*
===========================================================================

battlearena_flag.go - the Battle Arena Flag rule's match lane

Port-only, not native (#3910 slice 5). The rule's state is
world/battlearena/flag.go; this file stands it in a running match: the
poles and dropped flags as match-owned objects, the touches, the five
second takes and placements, the drops and the score frames.

  - The poles stand as match-owned NPC-band objects from the match's
    open: the reference server spawns them with the arena instance, as
    the world's own NPCs. They join the world's NPC roster
    (battleArenaFlagNpcs, through WorldNpcs), so the ticker's scope pass
    publishes each one in sight range as any NPC, with the appear byte,
    and takes it back out of range. Each shape of a pole has its own
    identity, as the reference server spawns a new NPC when a pole
    changes shape: the shape not standing is a hidden def, which the
    scope pass despawns. A dropped flag stands where it fell until taken.
  - A select of one of them is a touch, run before the select measures
    its range (the NPC class range, code 4 beyond it): the actor hears
    the rule's refusal, or {0xFF, 0x82} as their take or placement
    begins, ahead of the select result. The rule's reach
    (battleArenaFlagReach) is each touch's last test, after every
    refusal: from farther a touch begins nothing and answers nothing,
    and walks the toucher toward the object instead: a movement
    request of their own, posted behind the select's answer, to the
    point battleArenaFlagApproach from the object on the line toward
    them (battleArenaFlagApproachGoal). Only their next touch, from
    there, begins anything: the walk carries no touch of its own.
    An untouchable actor (body mode 2) touches nothing: the reference
    server's touch handler returns before it looks at the object. A
    ground flag's take is refused {0xFF, 0x87} when the movement query
    from the flag to the taker comes back clipped
    (battleArenaFlagWalkClipped), before reach is asked. When the five
    seconds end, an actor still in the match's layer finishes it,
    wherever they stand: a take tells the taker's side their name
    ({0xFF, 0x80}) and the other side {0xFF, 0x81}; a placement tells
    everyone who placed for which side ({0xFF, 0x84}). A take or
    placement is the pole's: an actor may run one on each of several
    poles. A death, a leave and a carry's timeout drop end the first
    one the actor runs; moving, being hit or casting end none.
  - The begin stops its actor's actions (battleArenaFlagStopActions:
    the walk settles, the attack or skill command and a pickup
    approach end, the conditional effects retire) and raises their
    busy count (battleArenaFlagBusy): while it is above zero their
    moves are dropped and their selects and action commands refused.
    A take's or placement's end stops them again before it finishes,
    and so does a carry's timeout drop; a dropped flag's take stops
    its taker before the carrier buff. The count outlives a take whose
    buff failed and the actions the verdict leaves running, until a
    clear, the evacuation or a relog (FlagField.Acting).
  - A carrier past sixty seconds, one who dies and one who leaves drop
    the flag ({0xFF, 0x83} to everyone). A carrier who logs out drops
    it too, at the sixty seconds or at their relog, whichever comes first: a
    deliberate port deviation (battleArenaFlagTick).
  - Every death scores a kill for the other side; every change marks the
    score frame ({0xFF, 0x88}), paced like the Score rule's.
  - A carrier attacks, casts and uses items as anyone does: the
    reference server's skill admission has no carrier gate (#3910).

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// The Flag objects' identities: a block of the NPC band per match,
// above the Capture the Flag event's slots (NPCGIDBase+90000) and below
// the ground items (GroundItemGIDBase). A block holds the 32-player
// world's 27 poles in both shapes (two identities a pole, from the
// block's start) and up to 32 dropped flags (from the ground offset).
// A slot names a pole by index, or a dropped flag by its index past
// the ground slot.
const (
	battleArenaFlagGIDBase      = domain.NPCGIDBase + 91_000
	battleArenaFlagBlockSize    = 128
	battleArenaFlagBlocks       = 62
	battleArenaFlagGroundSlot   = 32
	battleArenaFlagGroundOffset = 2 * battleArenaFlagGroundSlot
)

// The touch's distances. battleArenaFlagApproach is the object
// distance the rule names, and battleArenaFlagReach the touch's reach:
// that distance plus five units of slack, measured flat in the same
// world (the Capture the Flag event's channel range). A touch from
// farther begins nothing and answers nothing of its own; it walks the
// toucher to battleArenaFlagApproach from the object.
const (
	battleArenaFlagApproach   = 10.0
	battleArenaFlagReachSlack = 5.0
	battleArenaFlagReach      = battleArenaFlagApproach + battleArenaFlagReachSlack
)

/*
================
battleArenaPush

Frames owed one participant, gathered under the match lock and pushed
off it.
================
*/
type battleArenaPush struct {
	name   string
	frames []wire.Frame
}

/*
================
battleArenaPushAll
================
*/
func (rt *Runtime) battleArenaPushAll(division string, pushes []battleArenaPush) {
	if rt.PushCharacterFrames == nil {
		return
	}
	for _, push := range pushes {
		if len(push.frames) > 0 {
			rt.PushCharacterFrames(division, push.name, push.frames)
		}
	}
}

/*
================
battleArenaFlagBlock

The next Flag match's identity block, round the band's blocks.
================
*/
func (rt *Runtime) battleArenaFlagBlock() uint32 {
	rt.battleArena.matches.mu.Lock()
	defer rt.battleArena.matches.mu.Unlock()
	block := rt.battleArena.matches.flagSeq % battleArenaFlagBlocks
	rt.battleArena.matches.flagSeq++
	return battleArenaFlagGIDBase + block*battleArenaFlagBlockSize
}

/*
================
battleArenaFlagObject

The standing Flag object in one slot: a pole in its current shape, or a
dropped flag still lying. False for a slot outside the match's poles
and drops, or a flag no longer lying. The caller holds mu.
================
*/
func (rt *Runtime) battleArenaFlagObject(match *battleArenaMatch, slot int) (simulation.NpcDef, bool) {
	field := match.flag
	switch {
	case slot >= 0 && slot < len(field.Poles):
		return rt.battleArenaFlagPoleDef(match, slot, field.Poles[slot].Flying), true
	case slot >= battleArenaFlagGroundSlot && slot-battleArenaFlagGroundSlot < len(field.Grounds):
		def := rt.battleArenaFlagGroundDef(match, slot-battleArenaFlagGroundSlot)
		return def, !def.Hidden
	}
	return simulation.NpcDef{}, false
}

/*
================
battleArenaFlagPoleDef

One shape of a pole, standing or not: its own identity in the block,
hidden while the pole stands in the other shape.
================
*/
func (rt *Runtime) battleArenaFlagPoleDef(match *battleArenaMatch, slot int, flying bool) simulation.NpcDef {
	pole := match.flag.Poles[slot]
	shape := uint32(0)
	if flying {
		shape = 1
	}
	return rt.battleArenaFlagDef(simulation.NpcDef{
		Codename: battlearena.PoleCodename(pole.Spot.Owner, flying),
		Spawn:    simulation.Spawn{RegionID: pole.Spot.RegionID, X: pole.Spot.X, Y: pole.Spot.Y, Z: pole.Spot.Z},
		ObjectID: match.flagBase + 2*uint32(slot) + shape,
		Hidden:   pole.Flying != flying,
	})
}

/*
================
battleArenaFlagGroundDef

One dropped flag, hidden once taken.
================
*/
func (rt *Runtime) battleArenaFlagGroundDef(match *battleArenaMatch, index int) simulation.NpcDef {
	ground := match.flag.Grounds[index]
	return rt.battleArenaFlagDef(simulation.NpcDef{
		Codename: battlearena.GroundFlagCodename,
		Spawn:    simulation.Spawn{RegionID: ground.RegionID, X: ground.X, Y: ground.Y, Z: ground.Z},
		ObjectID: match.flagBase + battleArenaFlagGroundOffset + uint32(index),
		Hidden:   !ground.Live,
	})
}

/*
================
battleArenaFlagDef

A Flag object's kind and name. The kind's identity and name are the
tables' own, resolved by codename at boot (simulation.ArenaKinds): the
variant stages the rows at identities of its allocation. The name comes
from the NPC row ("Flagpole (Red)", "Flag"), not the monster catalogue,
which holds no NPC rows and would leave the codename over the pole.
================
*/
func (rt *Runtime) battleArenaFlagDef(def simulation.NpcDef) simulation.NpcDef {
	kinds := rt.NpcSpawn.ArenaKinds
	def.RefObjID = kinds.ID(def.Codename)
	def.Name, def.NameStrID = kinds.Name(def.Codename)
	def.AuthoredSpawn = true
	return def
}

/*
================
battleArenaFlagSlot

The slot a selected identity names while its object stands: a pole's
shape not standing, or a flag taken, names none. The caller holds mu.
================
*/
func (rt *Runtime) battleArenaFlagSlot(match *battleArenaMatch, gid uint32) (int, bool) {
	offset := int(gid - match.flagBase)
	slot := battleArenaFlagGroundSlot + offset - battleArenaFlagGroundOffset
	if offset < battleArenaFlagGroundOffset {
		slot = offset / 2
	}
	def, ok := rt.battleArenaFlagObject(match, slot)
	return slot, ok && def.ObjectID == gid
}

/*
================
battleArenaFlagNpcs

Every Flag object of the division's matches standing in this world, in
every shape: the ticker's scope pass spawns the standing ones in sight
range and despawns a hidden one a session still holds.
================
*/
func (rt *Runtime) battleArenaFlagNpcs(division string, world uint32) []simulation.NpcDef {
	if rt.battleArena == nil {
		return nil
	}
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	var out []simulation.NpcDef
	for _, match := range matches {
		if match.flag == nil || match.division != division || uint32(match.lease.ID) != world {
			continue
		}
		match.mu.Lock()
		for slot := range match.flag.Poles {
			out = append(out, rt.battleArenaFlagPoleDef(match, slot, false), rt.battleArenaFlagPoleDef(match, slot, true))
		}
		for index := range match.flag.Grounds {
			out = append(out, rt.battleArenaFlagGroundDef(match, index))
		}
		match.mu.Unlock()
	}
	return out
}

/*
================
battleArenaMatch.everyoneLocked

The same frames to every participant still on the match's list
(battleArenaParticipant.listedLocked), wherever they stand. The caller
holds mu.
================
*/
func (match *battleArenaMatch) everyoneLocked(frames []wire.Frame) []battleArenaPush {
	var pushes []battleArenaPush
	for _, id := range match.order {
		if p := match.participants[id]; p.listedLocked() {
			pushes = append(pushes, battleArenaPush{name: p.fighter.Name, frames: frames})
		}
	}
	return pushes
}

/*
================
battleArenaMatch.sidesLocked

One side's frames and the other side's, to every participant still on
the match's list. The caller holds mu.
================
*/
func (match *battleArenaMatch) sidesLocked(side int, ours, theirs []wire.Frame) []battleArenaPush {
	var pushes []battleArenaPush
	for _, id := range match.order {
		p := match.participants[id]
		// The take notices walk the side seats: an unseated fighter
		// (battleArenaParticipant.unseated) hears none.
		if !p.listedLocked() || p.unseated {
			continue
		}
		frames := theirs
		if p.side == side {
			frames = ours
		}
		pushes = append(pushes, battleArenaPush{name: p.fighter.Name, frames: frames})
	}
	return pushes
}

/*
================
battleArenaFlagWalkClipped

The ground-flag take's walk test, as the reference server runs it: the
region manager's movement query walks from where the flag lies to where
the taker stands, and a result of exactly monster.NavResultClipped (a
blocked terrain edge or a one-way object edge stopped the walk) refuses
the take with 0x87. Every other result, a failing leg
(monster.NavResultBlocked) included, lets the take through. Without
movement data (rt.MovementQuery nil) every walk is clear.
================
*/
func (rt *Runtime) battleArenaFlagWalkClipped(flag, taker simulation.Spawn) bool {
	if rt.MovementQuery == nil {
		return false
	}
	return rt.MovementQuery(flag, taker).Result == monster.NavResultClipped
}

/*
================
battleArenaFlagSelect

A select of a Flag object: a touch, then the select's own range test,
answered by the match owner as the Capture the Flag event's objects are
(select.go).
================
*/
func (rt *Runtime) battleArenaFlagSelect(division string, character *enterworld.Character, gid uint32) (SelectOutcome, bool) {
	if gid < battleArenaFlagGIDBase || gid >= battleArenaFlagGIDBase+battleArenaFlagBlocks*battleArenaFlagBlockSize {
		return SelectOutcome{}, false
	}
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || match.flag == nil || gid < match.flagBase || gid >= match.flagBase+battleArenaFlagBlockSize {
		return SelectOutcome{}, false
	}
	nowMs := rt.Now().UnixMilli()
	pose := rt.LiveSpawnFor(division, character)

	match.mu.Lock()
	slot, ok := rt.battleArenaFlagSlot(match, gid)
	def, _ := rt.battleArenaFlagObject(match, slot)
	p := match.participants[character.ID]
	if !ok || p == nil || !p.entered {
		match.mu.Unlock()
		return SelectOutcome{}, false
	}
	// The touch runs first, from the select's own event, before the
	// select measures its range: its notices go out ahead of the select
	// result, and the rule's reach is the touch's last test.
	var touch []wire.Frame
	inReach := simulation.WorldDistance2D(pose, def.Spawn) <= battleArenaFlagReach
	var pushes []battleArenaPush
	// An untouchable fighter (the arrival's or a revival's grace)
	// neither takes nor places a flag: the reference server's touch
	// handler returns at once for a toucher in body mode 2, before it
	// tells a dropped flag from a pole, and answers nothing; the select
	// itself still stands.
	//
	// The match's phase gates nothing until the close: the reference
	// server hands the rule every touch in the arena, in the countdown
	// and after the verdict alike. A take or placement begun then
	// finishes only on the rule's tick (battleArenaFlagTick), which runs
	// from the begin to the verdict, so one begun in the countdown
	// finishes on the begin and one begun after the verdict holds its
	// pole until the close; a dropped flag is still taken at once, which
	// changes no score. From the close the arena is gone.
	closed := match.closeMs != 0 && nowMs >= match.closeMs
	var move []byte
	begun, taken := false, false
	if !closed && character.NativeBodyStatus != untouchableBodyStatus {
		var refusal uint8
		var result battlearena.TouchResult
		if slot < battleArenaFlagGroundSlot {
			refusal, result = match.flag.TouchPole(character.ID, p.side, slot, inReach, nowMs)
			if result == battlearena.TouchBegun {
				begun = true
				touch = append(touch, wire.Frame{Opcode: wire.OpBattleArenaNotice,
					Payload: wire.EncodeBattleArenaFlagEvent(wire.BattleArenaFlagActionBegun)})
			}
		} else {
			refusal, result = match.flag.TouchGround(character.ID, slot-battleArenaFlagGroundSlot,
				rt.battleArenaFlagWalkClipped(def.Spawn, pose), inReach, nowMs)
			if result == battlearena.TouchTaken {
				taken = true
				pushes = rt.battleArenaFlagTakenLocked(match, p)
			}
		}
		if result == battlearena.TouchApproach {
			goal := battleArenaFlagApproachGoal(def.Spawn, pose)
			move = simulation.EncodeClientMovementRequest(simulation.MovementRequest{
				Mode: simulation.MovementAckDestinationMode, RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z})
		}
		if refusal != 0 {
			touch = append(touch, wire.Frame{Opcode: wire.OpBattleArenaNotice,
				Payload: wire.EncodeBattleArenaFlagEvent(refusal)})
		}
	}
	match.mu.Unlock()
	// A dropped flag's take stops its taker first, as the reference
	// server's ground take does once reach passes, then engages the
	// carrier buff before its notices (battleArenaFlagEngageBuff); when
	// the engage fails the take did not happen: the flag lies again and
	// nobody hears a take. A settled take lowers the taker's busy count.
	if taken {
		rt.battleArenaFlagStop(division, character)
		engaged := rt.battleArenaFlagEngageBuff(division, character, nowMs)
		match.mu.Lock()
		if engaged {
			match.flag.TakeSettled(character.ID)
		} else {
			match.flag.RevokeTake(character.ID, slot-battleArenaFlagGroundSlot, nowMs)
		}
		match.mu.Unlock()
		if !engaged {
			pushes = nil
		}
	}
	// The begin stops its actor after the {0xFF, 0x82} notice and marks
	// them busy (the begin raised their busy count, battleArenaFlagBusy):
	// the actor hears the stop ahead of the select result, their viewers
	// at once.
	if begun {
		actor, public := rt.battleArenaFlagStopActions(division, character)
		touch = append(append(touch, actor...), public...)
		if len(public) > 0 && rt.PushDivisionPeerFrames != nil {
			rt.PushDivisionPeerFrames(division, character.Name, public)
		}
	}
	// The select's own hit-range test, after the touch: the NPC class
	// range (npcHitRange), as for any NPC. Beyond it the select is
	// refused with code 4 and nothing is selected; the touch stands.
	if !rt.npcWithinHitRange(division, character, def) {
		rt.battleArenaPushAll(division, pushes)
		return SelectOutcome{
			Refusal: "battle arena flag object beyond interaction range",
			Frames: append(touch, wire.Frame{Opcode: wire.OpObjectSelectResult,
				Payload: wire.EncodeObjectSelectRefusal(hitRangeTooFar)}),
			Move: move,
		}, true
	}
	outcome := SelectOutcome{
		Selected: gid,
		Frames: append(touch, wire.Frame{Opcode: wire.OpObjectSelectResult,
			Payload: wire.EncodeNpcObjectSelectResult(gid, 0, 0)}),
		Move: move,
	}
	rt.Selected.Set(division, character.Name, gid)
	rt.NpcDialogs.Clear(division, character.Name)
	rt.battleArenaPushAll(division, pushes)
	return outcome, true
}

/*
================
battleArenaFlagApproachGoal

Where an out-of-reach touch walks its toucher: battleArenaFlagApproach
from the object, on the flat line from the object toward the toucher,
in the object's region and at its height. A toucher standing on the
object's own spot walks to the object itself (the direction is zero).
The movement request carries whole region-local units, cut toward zero
as the reference server converts them.
================
*/
func battleArenaFlagApproachGoal(object, toucher simulation.Spawn) simulation.Spawn {
	at := simulation.RegionLocalToSeedLocal(object.RegionID, toucher.RegionID,
		simulation.Vec3{X: toucher.X, Y: toucher.Y, Z: toucher.Z}, simulation.NativeRegionSize)
	dx, dz := at.X-object.X, at.Z-object.Z
	goal := object
	if length := math.Hypot(dx, dz); length > 0 {
		goal.X += dx / length * battleArenaFlagApproach
		goal.Z += dz / length * battleArenaFlagApproach
	}
	return goal
}

/*
================
battleArenaFlagTakenLocked

A participant became the carrier: their side hears their name (their
job alias in the job arena, battleArenaShownName), the other side that a flag was taken. A take marks no score: the flag
score counts only the poles each side flies and the kills, and the
reference server's ground take never touches the score's dirty mark
(only the kill and the finished take or placement do). The caller
holds mu.
================
*/
func (rt *Runtime) battleArenaFlagTakenLocked(match *battleArenaMatch, taker *battleArenaParticipant) []battleArenaPush {
	ours := []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaFlagTakenOurs(battleArenaShownName(match.plan.Mode, taker.fighter))}}
	theirs := []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaFlagEvent(wire.BattleArenaFlagTakenTheirs)}}
	return match.sidesLocked(taker.side, ours, theirs)
}

/*
================
battleArenaFlagDropLocked

A participant's carried flag falls where they last stood; nothing for
a participant who carries none. The caller holds mu.
================
*/
func (rt *Runtime) battleArenaFlagDropLocked(match *battleArenaMatch, p *battleArenaParticipant) []battleArenaPush {
	if match.flag == nil {
		return nil
	}
	at := p.pose
	if !p.hasPose {
		at = battleArenaGateSpawn(match.world, p.side)
	}
	return rt.battleArenaFlagDropAtLocked(match, p, at)
}

/*
================
battleArenaFlagDropAtLocked
================
*/
func (rt *Runtime) battleArenaFlagDropAtLocked(match *battleArenaMatch, p *battleArenaParticipant, at simulation.Spawn) []battleArenaPush {
	ground := match.flag.Drop(p.fighter.CharacterID, at.RegionID, at.X, at.Y, at.Z)
	if ground < 0 {
		return nil
	}
	// A drop marks no score: the flag score does not count a carried
	// or fallen flag, and the reference server's drops leave the
	// score's dirty mark alone.
	return match.everyoneLocked([]wire.Frame{{Opcode: wire.OpBattleArenaNotice,
		Payload: wire.EncodeBattleArenaFlagEvent(wire.BattleArenaFlagDropped)}})
}

/*
================
battleArenaFlagTick

The Flag rule's tick: takes and placements whose five seconds ended
finish, and carriers past sixty seconds drop. The reference server
finishes a pole's action once it still finds its actor, asking nothing
of where they stand or whether they live; the port's actor is found
while their scene stands in the match's layer (battleArenaOnline). One
logged out or gone ends unfinished and frees the pole. Presence is read
under the division lane, which nests outside the match lock, so the due
poles are gathered first and each is checked again under the lock.

A finishing action stops its actor first, as the reference server's end
does before the take or placement, and a carry's timeout drop stops the
carrier after the drop, as its clear does (battleArenaFlagStopActions).
The stops run under the division lane once the match lock is released,
ahead of the notices, so each actor hears their stop first.
================
*/
func (rt *Runtime) battleArenaFlagTick(match *battleArenaMatch, nowMs int64) {
	if match.flag == nil {
		return
	}
	match.mu.Lock()
	if !match.begun || match.closeMs != 0 {
		match.mu.Unlock()
		return
	}
	var due []battlearena.FlagAction
	names := map[int64]string{}
	for _, pole := range match.flag.Due(nowMs) {
		action, _ := match.flag.Action(pole)
		due = append(due, action)
		if p := match.participants[action.Actor]; p != nil && p.entered {
			names[action.Actor] = p.fighter.Name
		}
	}
	match.mu.Unlock()

	present := make(map[int64]bool, len(names))
	for actor, name := range names {
		unlock := rt.lockDivision(match.division)
		present[actor] = rt.battleArenaOnline(match, rt.findCharacter(match.division, name))
		unlock()
	}

	match.mu.Lock()
	if !match.begun || match.closeMs != 0 {
		match.mu.Unlock()
		return
	}
	var pushes []battleArenaPush
	var stops []string
	var buffs []battleArenaFlagBuffStep
	finished := false
	for _, want := range due {
		if action, ok := match.flag.Action(want.Pole); !ok || action != want {
			continue // ended or replaced while presence was read
		}
		p := match.participants[want.Actor]
		if p == nil || !p.entered || !present[want.Actor] {
			match.flag.CancelPole(want.Pole)
			continue
		}
		stops = append(stops, p.fighter.Name)
		done, _, announced := match.flag.Complete(want.Pole, nowMs)
		finished = true
		step := battleArenaFlagBuffStep{name: p.fighter.Name, actor: p.fighter.CharacterID,
			kind: done.Kind, from: len(pushes)}
		if announced {
			switch done.Kind {
			case battlearena.FlagActionTake:
				pushes = append(pushes, rt.battleArenaFlagTakenLocked(match, p)...)
			case battlearena.FlagActionPlace:
				pushes = append(pushes, match.everyoneLocked([]wire.Frame{{Opcode: wire.OpBattleArenaNotice,
					Payload: wire.EncodeBattleArenaFlagPlaced(uint8(p.side), battleArenaShownName(match.plan.Mode, p.fighter))}})...)
			}
		}
		step.to = len(pushes)
		buffs = append(buffs, step)
	}
	// One score change for the whole pass, after every finished
	// action and before the carry sweep, as the reference server's
	// completion pass decides the team send once at its end.
	if finished {
		pushes = append(pushes, match.scoreChangedLocked(nowMs)...)
	}
	for _, actor := range match.flag.Overdue(nowMs) {
		// DELIBERATE PORT DEVIATION, not native (owner decision
		// 2026-11-28): a carrier who logs out drops the flag at the
		// logout itself (battleArenaLogoutLeave), so this sweep finds
		// only a carrier still in the match. Natively a logout drops nothing:
		// the logout's leave runs no drop and no clear, and the carry
		// sweep, finding no actor for the carrier, erases the carry
		// without a drop or a notice, so that flag is lost to both
		// sides. The owner keeps the drop.
		if p := match.participants[actor]; p != nil {
			pushes = append(pushes, rt.battleArenaFlagDropLocked(match, p)...)
			stops = append(stops, p.fighter.Name)
		}
	}
	match.mu.Unlock()
	for _, name := range stops {
		unlock := rt.lockDivision(match.division)
		if c := rt.findCharacter(match.division, name); rt.battleArenaOnline(match, c) {
			rt.battleArenaFlagStop(match.division, c)
		}
		unlock()
	}
	pushes = rt.battleArenaFlagBuffSteps(match, buffs, pushes, nowMs)
	rt.battleArenaPushAll(match.division, pushes)
}

/*
================
battleArenaFlagBuffStep

One finished take or placement's buff work, run once the match lock is
released: its actor, its kind and the range of the pass's pushes that
are its notices.
================
*/
type battleArenaFlagBuffStep struct {
	name     string
	actor    int64
	kind     int
	from, to int
}

/*
================
battleArenaFlagBuffSteps

The finished actions' buffs, after their actors' stops and before their
notices, as the reference server's end stops its actor before the take
engages the carrier buff and the placement cancels it. A take whose
engage fails did not happen: it makes no carrier (RevokeTake; the pole
keeps its new shape) and its notices are withheld. Returns the pushes
still owed. Runs under no lock; takes the division lane per actor and
the match lock for a revoke.
================
*/
func (rt *Runtime) battleArenaFlagBuffSteps(match *battleArenaMatch, steps []battleArenaFlagBuffStep, pushes []battleArenaPush, nowMs int64) []battleArenaPush {
	var failed, settled []battleArenaFlagBuffStep
	for _, step := range steps {
		unlock := rt.lockDivision(match.division)
		if c := rt.findCharacter(match.division, step.name); rt.battleArenaOnline(match, c) {
			switch step.kind {
			case battlearena.FlagActionTake:
				if rt.battleArenaFlagEngageBuff(match.division, c, nowMs) {
					settled = append(settled, step)
				} else {
					failed = append(failed, step)
				}
			case battlearena.FlagActionPlace:
				rt.battleArenaFlagCancelBuff(match.division, c, nowMs)
			}
		}
		unlock()
	}
	// A settled take lowers its actor's busy count; a failed one returns
	// before the decrement, so its actor stays busy until a clear.
	if len(settled) > 0 {
		match.mu.Lock()
		for _, step := range settled {
			match.flag.TakeSettled(step.actor)
		}
		match.mu.Unlock()
	}
	if len(failed) == 0 {
		return pushes
	}
	withheld := map[int]bool{}
	match.mu.Lock()
	for _, step := range failed {
		match.flag.RevokeTake(step.actor, -1, nowMs)
		for index := step.from; index < step.to; index++ {
			withheld[index] = true
		}
	}
	match.mu.Unlock()
	kept := pushes[:0]
	for index, push := range pushes {
		if !withheld[index] {
			kept = append(kept, push)
		}
	}
	return kept
}

/*
================
battleArenaFlagDeath

Someone died in a running Flag match's layer, the countdown included
(the reference server's kill handler has no begin test): a
participant's carried flag falls where they fell and the other side
scores a kill. A victim on neither side books no kill, but the handler
still makes its score-send decision (scoreChangedLocked): the team
lookup's miss skips only the booking. Runs under the fatal-hit publish
(the division lane); the match lock nests inside it and the frames are
queued through PushCharacterFrames.
================
*/
func (rt *Runtime) battleArenaFlagDeath(division string, match *battleArenaMatch, victim *enterworld.Character) {
	at := rt.LiveSpawnFor(division, victim)
	match.mu.Lock()
	if match.closeMs != 0 {
		match.mu.Unlock()
		return
	}
	// The drop's notice, then the kill's team score: the reference
	// server's kill drops the carried flag before it books the kill.
	var pushes []battleArenaPush
	if p := match.participants[victim.ID]; p != nil && p.entered {
		match.flag.Death(p.side)
		pushes = rt.battleArenaFlagDropAtLocked(match, p, at)
	}
	pushes = append(pushes, match.scoreChangedLocked(rt.Now().UnixMilli())...)
	match.mu.Unlock()
	rt.battleArenaPushAll(division, pushes)
}

/*
================
battleArenaFlagCarrier

Whether a character carries a flag in a running Flag match. No skill
or item rule asks it: the reference server gates no carrier's cast.
================
*/
func (rt *Runtime) battleArenaFlagCarrier(division string, character *enterworld.Character) bool {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || match.flag == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return match.flag.Carrying(character.ID)
}

/*
================
battleArenaFlagBusy

Whether a fighter is held busy by the Flag rule: the reference
server's per-player busy count, raised at a take's or placement's start
and lowered at a placement's end, a settled take and each clear, sets
the player's busy byte while above zero (FlagField.Acting). While it is
set the reference server skips the player's command tick and sends
each request through a busy dispatcher (battlearena_busy.go), which
answers six of them and drops every other one; other players' party
and academy invites to them are refused, and their pickups and their
COS's are refused at the grant. The close lowers no count: the
evacuation's teleport makes a new player object, whose count starts
at zero, so a fighter left busy stays busy until they leave the match's
layer. A relog makes a new object too (battleArenaLetGo).
================
*/
func (rt *Runtime) battleArenaFlagBusy(division string, character *enterworld.Character) bool {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || match.flag == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return match.flag.Acting(character.ID)
}

/*
================
battleArenaFlagStopActions

The flag actions' stop of their actor, the player's action cancel that
keeps every effect but the conditional ones: the reference server's
start, end and clear each call it. It is the abnormal owner's
CancelActions(false), the same cancel a freeze runs: the walk settles at
the live point, the attack or skill command and its pursuit end, a
preparing cast closes and the conditional effects retire. A pickup
approach is an action command too, so it ends with them. Returns the
fighter's private frames and the frames for them and their viewers,
for the caller to publish; nothing for a record being deleted. The
caller holds the division door, not the match lock.
================
*/
func (rt *Runtime) battleArenaFlagStopActions(division string, c *enterworld.Character) (actor, public []wire.Frame) {
	var owner *playerAbnormalOwner
	if !rt.deps.Update(c, "battle-arena-flag-stop", func() bool {
		if c.DeletePending {
			return false
		}
		owner = rt.newPlayerAbnormalOwner(division, c, rt.Now().UnixMilli())
		owner.CancelActions(false)
		owner.commit()
		return true
	}) {
		return nil, nil
	}
	rt.Pending.Clear(grounditem.PendingKey(division, c.Name))
	publication := rt.playerAbnormalPublication(division, c, owner)
	return publication.actor, publication.public
}

/*
================
battleArenaFlagStop

battleArenaFlagStopActions, published: the private frames to the
fighter, the rest to them and their viewers. The caller holds the
division door, not the match lock.
================
*/
func (rt *Runtime) battleArenaFlagStop(division string, c *enterworld.Character) {
	actor, public := rt.battleArenaFlagStopActions(division, c)
	if len(actor) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, actor)
	}
	rt.publishBodyStatus(division, c.Name, public)
}
