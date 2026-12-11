/*
===========================================================================
petskillcounter_test.go - private stack snapshots use actual combat memory.
===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPetSkillCounterFrame
================
*/
func TestPetSkillCounterFrame(t *testing.T) {
	for _, ready := range []bool{false, true} {
		frame := (petCounterCounts{gid: 33554433, huntReady: ready}).frame()
		source := binary.LittleEndian.Uint32(frame.Payload[13:])
		if (frame.Payload[12] != 0) != ready || (source != 0) != ready {
			t.Fatalf("inconsistent hunt readiness: %x", frame.Payload)
		}
	}
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	roarField(t, rt, c, clock)
	learnPetBook(t, c, 24)
	learnPetBook(t, c, 30)
	pet := c.ActiveCOS
	state := rt.petSessionFor(testDivision, c.Name, pet.GID)
	if state == nil {
		t.Fatal("missing session")
	}
	for range 9 {
		rt.gainPetSpirit(testDivision, c, pet, clock.NowMs())
	}
	// The regular hit-door tests verify admission; this checks publication of
	// both independent counters and eight/ten-attack cycles without truncation.
	state.trained.attacks = 79
	state.trained.counterHits = [2]int{9, 8}
	f := petSkillCounterFrame(state, pet.GID)
	if f.Opcode != petSkillCounterOpcode || len(f.Payload) != 17 || f.Payload[4] != 39 || f.Payload[5] != 9 || f.Payload[6] != 8 || f.Payload[7] != 9 {
		t.Fatalf("counters: %x", f.Payload)
	}
	key := petOwnerKey{division: testDivision, name: c.Name, gid: pet.GID}
	for _, check := range []struct {
		enabled bool
		count   int
	}{{false, 0}, {true, 1}, {true, 0}} {
		rt.AttackPetExpansion = check.enabled
		_, frames, _, _, _, _, _ := rt.advancePetInDivision(key, state, clock.NowMs())
		count := 0
		for _, frame := range frames {
			if frame.Opcode == petSkillCounterOpcode {
				count++
			}
		}
		if count != check.count {
			t.Fatalf("counter pushes enabled=%v: %d, want %d", check.enabled, count, check.count)
		}
	}
	pet.CurrentHP = 0
	f = petSkillCounterFrame(state, pet.GID)
	if string(f.Payload[4:]) != string(make([]byte, 13)) {
		t.Fatalf("dead pet retained counters: %x", f.Payload)
	}
	if len(petSkillCounterFrame(state, pet.GID+1).Payload) != 0 || len(petSkillCounterFrame(nil, pet.GID).Payload) != 0 {
		t.Fatal("wrong pet was published")
	}
}

/*
================
TestPetCounterJudgeAllocatesNothing

The steady pet tick judges its counter view from the counts behind
the read guard and composes the frame only when a count moved, so
an unchanged tick allocates nothing at all: no door closure, no
captured frame cell, no payload composed just to be compared away
(#2030).
================
*/
func TestPetCounterJudgeAllocatesNothing(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	pet := c.ActiveCOS
	state := rt.petSessionFor(testDivision, c.Name, pet.GID)
	if state == nil {
		t.Fatal("pet session missing")
	}
	state.trained.attacks = 79
	state.trained.counterHits = [2]int{9, 8}
	key := petOwnerKey{division: testDivision, name: c.Name, gid: pet.GID}
	restore := enterworld.SuspendRefusalAudit(t)
	defer restore()
	if _, send := rt.judgePetCounter(key, state); !send {
		t.Fatal("first judged tick did not publish the counters")
	}
	steady := func() {
		if _, send := rt.judgePetCounter(key, state); send {
			t.Error("unchanged counters published again")
		}
	}
	if allocs := testing.AllocsPerRun(50, steady); allocs != 0 {
		t.Fatalf("steady counter judge allocates %.0f per call, want 0 (a door closure or a composed-then-discarded payload is back)", allocs)
	}
}

/*
================
TestPetCounterJudgeMatchesComposedFrame

The judged publication is the composed one, byte for byte. The
judge reads the counts and composes only on a change, while
petSkillCounterFrame composes unconditionally for the training
door; over a trained bear, a penguin with its stacked tail and a
pet that dies between ticks, both agree, and an unchanged tick or
an unresolved pet publishes nothing.
================
*/
func TestPetCounterJudgeMatchesComposedFrame(t *testing.T) {
	judged := func(t *testing.T, codename string, dress func(state *petSession)) (*Runtime, petOwnerKey, *petSession) {
		t.Helper()
		rt, _, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
		makeTrainedPet(rt, c, codename, 90)
		rt.AttackPetExpansion = true
		pet := c.ActiveCOS
		state := rt.petSessionFor(testDivision, c.Name, pet.GID)
		if state == nil {
			t.Fatal("pet session missing")
		}
		if dress != nil {
			dress(state)
		}
		return rt, petOwnerKey{division: testDivision, name: c.Name, gid: pet.GID}, state
	}
	agree := func(t *testing.T, rt *Runtime, key petOwnerKey, state *petSession, wantSend bool) {
		t.Helper()
		frame, send := rt.judgePetCounter(key, state)
		if send != wantSend {
			t.Fatalf("judge send = %v, want %v", send, wantSend)
		}
		full := petSkillCounterFrame(state, key.gid)
		if !wantSend {
			// Silence is earned only by an unchanged view: the bytes
			// the composer rebuilt are the remembered ones.
			var view [22]byte
			copy(view[:], full.Payload)
			if len(full.Payload) == 0 || !state.counterSent || view != state.counterView {
				t.Fatalf("judge silent but the view moved: payload %x, remembered %x (sent %v)", full.Payload, state.counterView, state.counterSent)
			}
			return
		}
		if frame.Opcode != full.Opcode || string(frame.Payload) != string(full.Payload) {
			t.Fatalf("judged frame %x (%04x) != composed %x (%04x)", frame.Payload, frame.Opcode, full.Payload, full.Opcode)
		}
	}

	t.Run("bear", func(t *testing.T) {
		rt, key, state := judged(t, "COS_P_BEAR_090", func(state *petSession) {
			state.trained.attacks = 79
			state.trained.counterHits = [2]int{9, 8}
		})
		agree(t, rt, key, state, true)
		agree(t, rt, key, state, false)
		state.trained.counterHits[0]++
		agree(t, rt, key, state, true)
	})

	t.Run("penguin", func(t *testing.T) {
		rt, key, state := judged(t, "COS_P_PENGUIN_090", func(state *petSession) {
			state.penguin.stacks = [2]uint8{3, 4}
			state.penguin.hourglass = 5
		})
		frame, send := rt.judgePetCounter(key, state)
		if !send || len(frame.Payload) != 20 {
			t.Fatalf("penguin frame: send=%v payload=%x", send, frame.Payload)
		}
		full := petSkillCounterFrame(state, key.gid)
		if string(frame.Payload) != string(full.Payload) {
			t.Fatalf("judged penguin frame %x != composed %x", frame.Payload, full.Payload)
		}
	})

	t.Run("death zeroes the counts", func(t *testing.T) {
		rt, key, state := judged(t, "COS_P_BEAR_090", func(state *petSession) {
			state.trained.attacks = 12
		})
		agree(t, rt, key, state, true)
		state.character.ActiveCOS.CurrentHP = 0
		agree(t, rt, key, state, true)
		agree(t, rt, key, state, false)
	})

	t.Run("unresolved pet", func(t *testing.T) {
		rt, key, state := judged(t, "COS_P_BEAR_090", nil)
		key.gid++
		if _, send := rt.judgePetCounter(key, state); send {
			t.Fatal("unresolved pet published a counter frame")
		}
		if state.counterSent {
			t.Fatal("unresolved pet marked the counter sent")
		}
	})
}

/*
================
TestPetSkillPreviewIncludesGear
================
*/
func TestPetSkillPreviewIncludesGear(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	skill := learnPetBook(t, c, 23) // book II still has a next rank to preview
	c.ActiveCOS.Training.Levels[skill.Index()] = 1
	c.ActiveCOS.Training.Gear[2].RefObjID = companion.D.Gear[7].Items[2].ID
	c.ActiveCOS.Training.Gear[2].Options[0] = companion.EncodeAffix(65, 2) // of the Bulwark: +2 Bear skills.
	for _, f := range rt.petTrainingStateFrames(c.ActiveCOS, 0, nil) {
		if f.Opcode != wire.OpPetTrainingState {
			continue
		}
		p, at := f.Payload, 9
		for range 2 {
			at += 7 + int(p[at+6])
		}
		at += 3
		n := int(p[at])
		at++
		for range n {
			if p[at] == skill.ID {
				if p[at+2] != 3 {
					t.Fatalf("gear bonus not applied: %d", p[at+2])
				}
				want := uint16(skill.ValueAt(4) * 10)
				if got := binary.LittleEndian.Uint16(p[at+7:]); got != want {
					t.Fatalf("preview %d, want %d", got, want)
				}
				return
			}
			at += 9
		}
	}
	t.Fatal("missing skill preview")
}
