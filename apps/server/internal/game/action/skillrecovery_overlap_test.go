/*
===========================================================================

skillrecovery_overlap_test.go - heals over time that exclude each other

Healing Cycle and Healing Orbit share one overlap state, Mana Cycle and
Mana Orbit another. The synthetic pair runs without game data; the shipped
rows prove the authored states.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
)

const (
	healOverTimeStateCleric  = 36 // 0x24: Healing Cycle / Healing Orbit overlap state
	healOverTimeStateBard    = 37 // 0x25: Mana Cycle / Mana Orbit overlap state
	healOverTimeDurationMs   = 16000
	healOverTimePulseMs      = 2000
	healOverTimeOrbitCastMs  = 500
	healOverTimeCastRefused  = 2    // B070 result byte of a refused cast
	healOverTimeOverlapCode  = 0x0c // low byte of 0x300C
	healOverTimeCategoryBuff = 3
	healOverTimeRodKind      = 15
)

/*
================
syntheticHealOverTimePair

Builds a Cycle (targeted, instant) and Orbit (party efr, 500 ms cast)
pair sharing packedState, matching the shipped Cleric (state 36) and
Bard (state 37) rows so the overlap rules run without game archives.
================
*/
func syntheticHealOverTimePair(packedState uint32) (cycle, orbit enterworld.SkillRow) {
	base := enterworld.SkillRow{
		ActionKind:              2,
		ActionDurationMs:        100,
		ActionDurationPinned:    true,
		ActionCastingTimePinned: true,
		TimingPinned:            true,
		CoolTimeMs:              100,
		ActionRange:             300,
		ActionRangePinned:       true,
		EffectDurationPresent:   true,
		EffectDurationMs:        healOverTimeDurationMs,
		RequiredRace:            3,
		RequiredWeaponKinds:     [2]uint8{healOverTimeRodKind, healOverTimeRodKind},
		Consumption:             enterworld.SkillConsumption{Pinned: true, MP: 10},
		Heal:                    enterworld.SkillHeal{Present: true, HP: 287},
		Recovery:                enterworld.SkillRecovery{HealOverTimePinned: true, PulseMs: healOverTimePulseMs},
		ReplacementPinned:       true,
	}

	cycle = base
	cycle.ID, cycle.Group, cycle.Level = 10173, 649, 1
	cycle.Codename = "SYNTH_HEALA_CYCLE_A_01"
	cycle.TargetRequired = true
	cycle.Targets = enterworld.SkillTargets{Present: true, Required: true, Animal: true, Self: true, Ally: true, Party: true}
	cycle.Replacement = statuseffect.ReplacementDescriptor{
		Activity:     2,
		Category:     healOverTimeCategoryBuff,
		Group:        cycle.Group,
		Rank:         1,
		BasicCode:    cycle.Codename,
		PackedStates: packedState,
	}

	orbit = base
	orbit.ID, orbit.Group, orbit.Level = 10189, 650, 1
	orbit.Codename = "SYNTH_HEALA_CYCLE_B_01"
	orbit.ActionCastingTimeMs = healOverTimeOrbitCastMs
	orbit.Targets = enterworld.SkillTargets{Present: true, Self: true, Party: true}
	orbit.Abnormal.EffectArea = abnormal.EffectArea{
		Present:    true,
		Kind:       1,
		Shape:      1,
		Radius:     300,
		MaxTargets: 8,
		Select:     enterworld.SelectCaster | 4,
	}
	orbit.Replacement = statuseffect.ReplacementDescriptor{
		Activity:     2,
		Category:     healOverTimeCategoryBuff,
		Group:        orbit.Group,
		Rank:         1,
		BasicCode:    orbit.Codename,
		PackedStates: packedState,
	}
	return cycle, orbit
}

/*
================
assertOverlapRefused

Fails unless r is a 0x300C buff-replacement refusal.
================
*/
func assertOverlapRefused(t *testing.T, r OpResult, label string) {
	t.Helper()
	if len(r.Frames) == 0 || len(r.Frames[0].Payload) < 2 ||
		r.Frames[0].Payload[0] != healOverTimeCastRefused ||
		r.Frames[0].Payload[1] != healOverTimeOverlapCode {
		t.Fatalf("%s: got %q %+v, want refusal 0x300C", label, r.DiagnosticRefusal, r.Frames)
	}
}

/*
================
countSkillEffects

Counts active effect instances matching skillID on name.
================
*/
func countSkillEffects(rt *Runtime, name string, skillID uint32) int {
	n := 0
	for _, effect := range rt.effects.Snapshot(testDivision, name) {
		if effect.SkillID == skillID {
			n++
		}
	}
	return n
}

/*
==================
TestHealOverTimeOverlapMutuallyExclusive

Healing Cycle and Healing Orbit (state 36), and Mana Cycle and Mana Orbit
(state 37), share an overlap state byte: neither may be cast onto a
character that already holds the other, and neither may leave both active
simultaneously. Once the active instance expires its state clears and the
sibling skill is admitted again; recasting the same skill still refreshes
cleanly and continues to block the sibling.
==================
*/
func TestHealOverTimeOverlapMutuallyExclusive(t *testing.T) {
	t.Run("cycle-blocks-orbit-until-expired", func(t *testing.T) {
		cycle, orbit := syntheticHealOverTimePair(healOverTimeStateCleric)
		p := newSupportPair(t, cycle, orbit)
		casterGID := enterworld.ObjectIDForCharacter(p.c)

		p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID, HasTarget: true, TargetGid: casterGID})
		if !hasSkillEffect(p.rt, p.c.Name, cycle.ID) {
			t.Fatal("caster holds no Healing Cycle")
		}
		p.clock.Advance(time.Duration(cycle.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		mpBefore := *p.c.CurrentMP
		refused := p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: orbit.ID}.Encode())
		assertOverlapRefused(t, refused, "orbit over active cycle")
		if *p.c.CurrentMP != mpBefore {
			t.Fatalf("refused orbit spent MP: %d -> %d", mpBefore, *p.c.CurrentMP)
		}
		if hasSkillEffect(p.rt, p.c.Name, orbit.ID) || !hasSkillEffect(p.rt, p.c.Name, cycle.ID) {
			t.Fatal("caster must keep only Healing Cycle after refused Healing Orbit")
		}

		// Expire Healing Cycle; state 36 must clear so Healing Orbit succeeds.
		p.clock.Advance(time.Duration(healOverTimeDurationMs+1000) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())
		if hasSkillEffect(p.rt, p.c.Name, cycle.ID) {
			t.Fatal("Healing Cycle did not expire")
		}

		p.castReleased(t, orbit, wire.SkillAction{ActionId: orbit.ID})
		if !hasSkillEffect(p.rt, p.c.Name, orbit.ID) || !hasSkillEffect(p.rt, p.m.Name, orbit.ID) {
			t.Fatal("Healing Orbit did not install after Healing Cycle expired")
		}
	})

	t.Run("orbit-blocks-cycle-on-self-and-mate", func(t *testing.T) {
		cycle, orbit := syntheticHealOverTimePair(healOverTimeStateCleric)
		p := newSupportPair(t, cycle, orbit)
		casterGID := enterworld.ObjectIDForCharacter(p.c)
		mateGID := enterworld.ObjectIDForCharacter(p.m)

		p.castReleased(t, orbit, wire.SkillAction{ActionId: orbit.ID})
		p.clock.Advance(time.Duration(healOverTimeOrbitCastMs+1000) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		selfRefused := p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{
			ActionId: cycle.ID, HasTarget: true, TargetGid: casterGID,
		}.Encode())
		assertOverlapRefused(t, selfRefused, "self cycle over active orbit")

		untargetedRefused := p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: cycle.ID}.Encode())
		assertOverlapRefused(t, untargetedRefused, "untargeted self cycle over active orbit")

		mateRefused := p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{
			ActionId: cycle.ID, HasTarget: true, TargetGid: mateGID,
		}.Encode())
		assertOverlapRefused(t, mateRefused, "mate cycle over active orbit")

		if hasSkillEffect(p.rt, p.c.Name, cycle.ID) || hasSkillEffect(p.rt, p.m.Name, cycle.ID) {
			t.Fatal("Healing Cycle installed alongside active Healing Orbit")
		}
		if !hasSkillEffect(p.rt, p.c.Name, orbit.ID) || !hasSkillEffect(p.rt, p.m.Name, orbit.ID) {
			t.Fatal("active Healing Orbit was lost after refused Healing Cycle")
		}
	})

	t.Run("orbit-skips-mate-holding-cycle", func(t *testing.T) {
		cycle, orbit := syntheticHealOverTimePair(healOverTimeStateCleric)
		p := newSupportPair(t, cycle, orbit)
		mateGID := enterworld.ObjectIDForCharacter(p.m)

		p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID, HasTarget: true, TargetGid: mateGID})
		p.clock.Advance(time.Duration(cycle.CoolTimeMs+cycle.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		p.castReleased(t, orbit, wire.SkillAction{ActionId: orbit.ID})
		if !hasSkillEffect(p.rt, p.c.Name, orbit.ID) {
			t.Fatal("caster did not receive Healing Orbit")
		}
		if hasSkillEffect(p.rt, p.m.Name, orbit.ID) || !hasSkillEffect(p.rt, p.m.Name, cycle.ID) {
			t.Fatal("mate holding Healing Cycle must keep only Healing Cycle")
		}
	})

	t.Run("same-skill-recast-replaces-and-keeps-blocking", func(t *testing.T) {
		cycle, orbit := syntheticHealOverTimePair(healOverTimeStateCleric)
		p := newSupportPair(t, cycle, orbit)
		casterGID := enterworld.ObjectIDForCharacter(p.c)

		p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID, HasTarget: true, TargetGid: casterGID})
		p.clock.Advance(time.Duration(cycle.CoolTimeMs+cycle.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID, HasTarget: true, TargetGid: casterGID})
		if countSkillEffects(p.rt, p.c.Name, cycle.ID) != 1 {
			t.Fatalf("cycle recast count %d, want 1", countSkillEffects(p.rt, p.c.Name, cycle.ID))
		}
		p.clock.Advance(time.Duration(cycle.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())
		assertOverlapRefused(
			t,
			p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: orbit.ID}.Encode()),
			"orbit over refreshed cycle",
		)

		p.clock.Advance(time.Duration(healOverTimeDurationMs+1000) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		p.castReleased(t, orbit, wire.SkillAction{ActionId: orbit.ID})
		p.clock.Advance(time.Duration(healOverTimeOrbitCastMs+orbit.CoolTimeMs+orbit.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())

		p.castReleased(t, orbit, wire.SkillAction{ActionId: orbit.ID})
		if countSkillEffects(p.rt, p.c.Name, orbit.ID) != 1 {
			t.Fatalf("orbit recast count %d, want 1", countSkillEffects(p.rt, p.c.Name, orbit.ID))
		}
		p.clock.Advance(time.Duration(healOverTimeOrbitCastMs+orbit.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())
		assertOverlapRefused(
			t,
			p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: cycle.ID}.Encode()),
			"cycle over refreshed orbit",
		)
	})

	t.Run("mana-cycle-and-orbit-state-37", func(t *testing.T) {
		cycle, orbit := syntheticHealOverTimePair(healOverTimeStateBard)
		p := newSupportPair(t, cycle, orbit)
		p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID})
		p.clock.Advance(time.Duration(cycle.ActionDurationMs+100) * time.Millisecond)
		p.rt.TickHook()(p.clock.NowMs())
		assertOverlapRefused(
			t,
			p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: orbit.ID}.Encode()),
			"mana orbit over active mana cycle",
		)
	})
}

/*
==================
TestShippedHealOverTimeOverlapMutuallyExclusive

Verifies the shipped Cleric (Healing Cycle / Healing Orbit, state 36) and
Bard (Mana Cycle / Mana Orbit, state 37) rows carry the overlap state and
refuse each other with 0x300C through the real action handler.
==================
*/
func TestShippedHealOverTimeOverlapMutuallyExclusive(t *testing.T) {
	for _, tc := range []struct {
		name      string
		cycleCode string
		orbitCode string
		state     uint32
		harp      bool
	}{
		{"cleric", "SKILL_EU_CLERIC_HEALA_CYCLE_A_01", "SKILL_EU_CLERIC_HEALA_CYCLE_B_01", healOverTimeStateCleric, false},
		{"bard", "SKILL_EU_BARD_RECOVERA_MPHEAL_A_01", "SKILL_EU_BARD_RECOVERA_MPHEAL_B_01", healOverTimeStateBard, true},
	} {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			cycle := shippedOffense(t, tc.cycleCode)
			orbit := shippedOffense(t, tc.orbitCode)
			if !cycle.ReplacementPinned || !orbit.ReplacementPinned ||
				cycle.Replacement.PackedStates != tc.state || orbit.Replacement.PackedStates != tc.state {
				t.Fatalf("shipped overlap states: cycle=%+v orbit=%+v", cycle.Replacement, orbit.Replacement)
			}
			affordable(&cycle)
			affordable(&orbit)
			p := newSupportPair(t, cycle, orbit)
			if tc.harp {
				equipHarp(p)
			}

			p.castReleased(t, cycle, wire.SkillAction{ActionId: cycle.ID})
			p.clock.Advance(time.Duration(int64(cycle.ActionCastingTimeMs)+int64(cycle.ActionDurationMs)+100) * time.Millisecond)
			p.rt.TickHook()(p.clock.NowMs())
			assertOverlapRefused(
				t,
				p.rt.HandleTargetInteract(testDivision, p.c, wire.SkillAction{ActionId: orbit.ID}.Encode()),
				tc.orbitCode+" over "+tc.cycleCode,
			)
			if hasSkillEffect(p.rt, p.c.Name, orbit.ID) {
				t.Fatalf("%s installed alongside %s", tc.orbitCode, tc.cycleCode)
			}
		})
	}
}
