/*
===========================================================================

stall_create.go - opening a stall: the create lane

Split from stall.go on the responsibility boundary (the file passed
1000 lines): this half admits a new stall - the title's length check
and the chat sanction's replacement title, the place rules, and the
walking host's halt - while stall.go keeps the running stall (visit,
edit, buy, close). Both halves work on the one registry (rt.Stalls);
the registry owns the stalls, these files own the conversations.

===========================================================================
*/
package action

import (
	"math/rand/v2"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/stall"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
stallSanctionTitles

The stock phrases a chat-sanctioned host's stall title takes: the
character's name plus one of these, chosen at random (the native
mechanism picks one entry of its stock phrase list the same way). The phrases
are the port's own neutral words, not retail text (owner 2026-12-06,
#5746: the mechanism is native, the phrase list was waived excavation).
Each is short enough that name + phrase stays under stall.TextLimit
for any legal character name.
================
*/
var stallSanctionTitles = []string{
	"'s shop",
	"'s stall",
	"'s market",
	"'s goods",
	"'s store",
	"'s wares",
}

/*
================
sanctionedStallTitle

The title a chat-sanctioned host's stall opens under.
================
*/
func sanctionedStallTitle(name string) string {
	return name + stallSanctionTitles[rand.IntN(len(stallSanctionTitles))]
}

/*
================
HandleStallCreate

0x7049 [wstr title]. The unsanctioned entry: the production lane goes
through stallCreateHandler (register.go), which weighs the session's
chat restriction and calls handleStallCreate with it.
================
*/
func (rt *Runtime) HandleStallCreate(division string, c *enterworld.Character, payload []byte) OpResult {
	return rt.handleStallCreate(division, c, payload, false)
}

/*
================
handleStallCreate

The create itself. A chat-sanctioned host (chatSanctioned: the session
carries the chat restriction) keeps the stall but loses the title: the
native mechanism (recorded on #5746) replaces the
typed title with the character's name plus one stock phrase, and the
replacement happens after the typed title's length check, so an
over-long typed title still refuses.
================
*/
func (rt *Runtime) handleStallCreate(division string, c *enterworld.Character, payload []byte, chatSanctioned bool) OpResult {
	r := wire.NewReader(payload)
	title, err := r.WStr()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	refuse := func(code uint8) OpResult { return stallAnswer(wire.OpStallCreateResult, code) }
	if n := stallTextUnits(title); n == 0 || n > stall.TextLimit {
		return refuse(wire.StallErrNameLength)
	}
	if chatSanctioned {
		title = sanctionedStallTitle(c.Name)
	}
	if rt.Stalls.Keeping(division, c.Name) {
		return refuse(wire.StallErrHasStall)
	}
	if rt.stallBusy(division, c.Name) {
		return refuse(wire.StallErrBusy)
	}
	if code := rt.stallPlaceRefusal(division, c); code != 0 {
		return refuse(code)
	}
	now := rt.Now().UnixMilli()
	// The original admits a walking host and stops it: its pending command
	// ends and its walk settles at the live point, the stop reaching the
	// host and everyone around before the stall opens. The client then
	// refuses ground moves while the stall window is up.
	rt.ClearCombatIntent(division, c.Name)
	halted := rt.haltForStall(division, c, now)
	decoration := c.StallDecorationAt(now)
	if err := rt.Stalls.Open(division, c.Name, title, decoration); err != nil {
		return prependOpResult(halted, refuse(wire.StallErrHasStall))
	}
	// Natively setting the stall state writes the interaction state 4.
	rt.endStorageInteraction(division, c.Name)
	opened := wire.Frame{Opcode: wire.OpStallOpened, Payload: wire.EncodeStallOpened(enterworld.ObjectIDForCharacter(c), title, decoration)}
	rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{opened})
	return prependOpResult(halted,
		OpResult{Frames: []wire.Frame{{Opcode: wire.OpStallCreateResult, Payload: wire.EncodeStallResult(0)}, opened}})
}

/*
================
haltForStall

Settles a walking host at its live point before its stall opens and
returns the stop for the host and its viewers. A host already standing
gets nothing. The caller holds the division door.
================
*/
func (rt *Runtime) haltForStall(division string, c *enterworld.Character, now int64) OpResult {
	if rt.Worlds == nil {
		return OpResult{}
	}
	key := simulation.WorldKey(division, c.Name)
	world := rt.Worlds.Snapshot(key, func() simulation.WorldState { return simulation.SeedWorldState(c) })
	if !world.MovingAt(now) {
		return OpResult{}
	}
	var committed simulation.Spawn
	halted := false
	accepted := rt.deps.Update(c, "stall-open-halt", func() bool {
		if c.DeletePending {
			return false
		}
		state := rt.Worlds.Update(key,
			func() simulation.WorldState { return simulation.SeedWorldState(c) },
			func(current *simulation.WorldState) {
				if !current.MovingAt(now) {
					return
				}
				current.SettleLive(now)
				committed = current.Spawn
				halted = true
			})
		writeBackWorld(c, state)
		return true
	})
	if !accepted || !halted {
		return OpResult{}
	}
	rt.bindResidentRegion(key, now)
	stop := sourceCorrectionFrame(c, committed)
	return OpResult{Frames: []wire.Frame{stop}, Broadcast: []wire.Frame{stop}}
}

/*
================
stallPlaceRefusal

The native stall create's state tests: a living world, not riding, no job suit.
================
*/
func (rt *Runtime) stallPlaceRefusal(division string, c *enterworld.Character) uint8 {
	snapshot := rt.characterSnapshot(division, c)
	if snapshot == nil {
		return wire.StallErrBusy
	}
	if here, ok := instance.Lookup(instance.ID(domain.CharacterWorldInstance(snapshot)).Definition()); !ok || here.NativeType != 0 {
		return wire.StallErrBusy
	}
	if rt.jobDressed(snapshot) {
		return wire.StallErrJob
	}
	if rt.characterRiding(division, snapshot) {
		return wire.StallErrRideState
	}
	return 0
}
