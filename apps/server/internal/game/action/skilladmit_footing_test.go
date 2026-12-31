/*
===========================================================================

skilladmit_footing_test.go - native Ao/Pw footing-motion admission tests

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestSkillAdmissionFootingMotions

ao and pw are refused while the caster sits, changes posture, lies knocked
down or holds motion 0xF, and pass on foot.
================
*/
func TestSkillAdmissionFootingMotions(t *testing.T) {
	for _, tc := range []struct {
		name  string
		apply func(*Runtime, *enterworld.Character, int64)
	}{
		{"sitting", func(rt *Runtime, c *enterworld.Character, now int64) {
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) { world.Sitting = true })
		}},
		{"posture", func(rt *Runtime, c *enterworld.Character, now int64) {
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) { world.PostureTransitionUntilMs = now + 1000 })
		}},
		{"knockdown", func(rt *Runtime, c *enterworld.Character, now int64) {
			rt.playerDisplacements.Store(simulation.WorldKey(testDivision, c.Name),
				playerDisplacement{down: true, untilMs: now + 1000})
		}},
		{"motion 0xF", func(rt *Runtime, c *enterworld.Character, now int64) {
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) {
					world.AbnormalMotion = monster.MotionHold{State: simulation.MotionRestricted, UntilMs: now + 1000}
				})
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, _ := newCombatTestRuntime(t, 100000)
			now := clock.NowMs()
			gates := []struct {
				name string
				row  enterworld.SkillCastGate
			}{{"ao", enterworld.SkillCastGate{Ao: true}}, {"pw", enterworld.SkillCastGate{Pw: true}}}
			for _, gate := range gates {
				skill := enterworld.SkillRow{ID: 7003, RequiredWeaponKinds: [2]uint8{0xff, 0xff}, CastGate: gate.row}
				if got := rt.skillAdmission(testDivision, c, skill, now, nil, nil, admitExecution); got != 0 {
					t.Fatalf("%s on foot: %#x", gate.name, got)
				}
			}
			tc.apply(rt, c, now)
			for _, gate := range gates {
				skill := enterworld.SkillRow{ID: 7003, RequiredWeaponKinds: [2]uint8{0xff, 0xff}, CastGate: gate.row}
				if got := rt.skillAdmission(testDivision, c, skill, now, nil, nil, admitExecution); got != 0x3009 {
					t.Fatalf("%s in %s: %#x, want 0x3009", gate.name, tc.name, got)
				}
			}
		})
	}
}
