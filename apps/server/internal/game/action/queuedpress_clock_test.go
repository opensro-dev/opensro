/*
===========================================================================

queuedpress_clock_test.go - a replayed queued press starts on its tick

The action queue replays a held skill press in the tick that closes the
previous action. That press must start on the tick's instant: a loaded
tick runs its hooks after the ticker fired, and a press started on the
wall clock then closed one tick past start + casting + duration. The
rows here are synthetic so the test needs no built game data.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// lateTickLagMs is how far behind its scheduled instant each tick runs
	// its hooks: on a loaded server the wall clock the handlers read has
	// moved on by tens of milliseconds.
	lateTickLagMs = 30
	// The synthetic spells' authored timing: a wizard bolt's 1000 ms
	// release and 1500 ms recovery.
	testSpellCastingMs  = 1000
	testSpellDurationMs = 1500
	// The two synthetic spell ids, clear of the fixture's basic attack (2).
	testPrimarySpellID = 900
	testQueuedSpellID  = 901
	// testQueuedActivity is _RefSkill's activity 2: an action the command
	// queue holds a press behind (SkillRow.QueuedActivity).
	testQueuedActivity = 2
	// The queued press arrives while the primary spell is still charging.
	testQueuedPressAtMs = 500
	// Ticks stepped past the queued spell's expected close.
	testTickSlackMs = 1000
)

/*
================
installTestSpell

A learned single-target spell built from the fixture's sword row: a
positive casting time, so it prepares and the queue holds a press behind
it. Its codename is not a base attack, so the press takes the skill lane.
================
*/
func installTestSpell(rt *Runtime, c *enterworld.Character, id uint32) enterworld.SkillRow {
	skills := rt.deps.SkillData().(staticSkillSource)
	spell := skills[2]
	spell.ID = id
	spell.Codename = "SKILL_CH_SWORD_TEST_SPELL"
	// Its own one-row offensive sequence (enterworld.OffensiveSequence).
	spell.Group = id
	spell.OffensiveStagePinned = true
	spell.ActionKind = testQueuedActivity
	// A parsed, free MP cost: admission refuses a row without one (0x3003).
	spell.Consumption = enterworld.SkillConsumption{Pinned: true}
	spell.ActionCastingTimeMs = testSpellCastingMs
	spell.ActionDurationMs = testSpellDurationMs
	skills[id] = spell
	c.Skills = append(c.Skills, id)
	return spell
}

/*
================
castOpenTokenInBursts

The instance token of skillID's cast open (B245 mode 1) in one tick's bursts.
================
*/
func castOpenTokenInBursts(routed []simulation.DivisionFrames, skillID uint32) (uint32, bool) {
	for _, burst := range routed {
		for _, f := range burst.Frames {
			if f.Opcode == wire.OpSkillCastResult && len(f.Payload) >= 14 &&
				f.Payload[0] == 1 && binary.LittleEndian.Uint32(f.Payload[2:6]) == skillID {
				return binary.LittleEndian.Uint32(f.Payload[10:14]), true
			}
		}
	}
	return 0, false
}

/*
================
TestQueuedPressStartsOnItsTickInstant

Every tick runs its hooks lateTickLagMs after its scheduled instant. The
queued spell's close must still land on its start tick + casting +
duration.
================
*/
func TestQueuedPressStartsOnItsTickInstant(t *testing.T) {
	rt, clock, c, target := newCombatTestRuntime(t, 1_000_000)
	primary := installTestSpell(rt, c, testPrimarySpellID)
	queued := installTestSpell(rt, c, testQueuedSpellID)

	startMs := clock.NowMs()
	open := rt.HandleTargetInteract(testDivision, c, wire.SkillAction{
		ActionId: primary.ID, HasTarget: true, TargetGid: target.Gid,
	}.Encode())
	if _, ok := extractSkillCastOpenToken(t, open.Frames, primary.ID); !ok {
		t.Fatalf("primary spell did not open: %+v", open)
	}

	lifecycle, _ := queued.ActionLifecycleMs()
	horizon := startMs + 2*int64(lifecycle) + testTickSlackMs
	var openTick, closeTick int64
	for tick := startMs + 100; tick <= horizon && closeTick == 0; tick += 100 {
		if tick == startMs+testQueuedPressAtMs {
			clock.now = time.UnixMilli(tick)
			assertQueuedAction(t, rt.HandleTargetInteract(testDivision, c, wire.SkillAction{
				ActionId: queued.ID, HasTarget: true, TargetGid: target.Gid,
			}.Encode()))
		}
		clock.now = time.UnixMilli(tick + lateTickLagMs)
		routed := rt.TickHook()(tick)
		if _, ok := castOpenTokenInBursts(routed, queued.ID); ok && openTick == 0 {
			openTick = tick
		}
		// The natural end publishes nothing (normalEnd): the bracket retires.
		if openTick != 0 && tick > openTick && !rt.hasOpenSkillCast(testDivision, c.Name) {
			closeTick = tick
		}
	}

	if openTick == 0 || closeTick == 0 {
		t.Fatalf("queued spell open/close ticks = %d/%d, want both", openTick, closeTick)
	}
	if want := openTick + int64(lifecycle); closeTick != want {
		t.Fatalf("queued spell closed at %d, want %d (start tick %d + casting + duration %d)",
			closeTick, want, openTick, lifecycle)
	}
}
