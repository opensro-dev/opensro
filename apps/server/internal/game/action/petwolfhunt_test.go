/*
===========================================================================
petwolfhunt_test.go - Blood Hunt through kill settlement, pet orders and shields.
===========================================================================
*/
package action

import (
	"encoding/binary"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
wolfHuntOwnerKill
================
*/
func wolfHuntOwnerKill(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character) monster.Instance {
	t.Helper()
	at := rt.LiveSpawnFor(testDivision, c)
	at.X += 3
	victim := wolfSpawnAt(t, rt, c, at, clock.NowMs())
	wolfWeaken(t, rt, victim, 1)
	rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: victim.Gid}.Encode())
	tickPetCombat(t, rt, clock, 100, func() bool {
		live, _ := rt.Monsters.Get(testDivision, victim.Gid)
		return live.CurrentHP == 0
	})
	return victim
}

/*
================
wolfHuntWeapon
================
*/
func wolfHuntWeapon(t *testing.T, rt *Runtime) {
	t.Helper()
	armed, _, _, _ := newCombatTestRuntime(t, 100000)
	weapon, _ := armed.deps.ItemReferences().ItemRefByCodename("ITEM_CH_SWORD_01_A")
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[weapon.Codename] = weapon
}

/*
================
TestWolfBloodHuntKillAdmissionAndSlow
================
*/
func TestWolfBloodHuntKillAdmissionAndSlow(t *testing.T) {
	for tier := uint8(1); tier <= 3; tier++ {
		rt, clock, c, _ := wolfFieldFixture(t, 1)
		wolfHuntWeapon(t, rt)
		rt.Monsters.SetAbnormalContext(monsterAbnormalContext{rt})
		learnPetBook(t, c, 12+tier)
		state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
		state.wolf.hunt.reuseAt = clock.NowMs() + wolfHuntReuseMs
		wolfHuntOwnerKill(t, rt, clock, c)
		if (state.wolf.hunt.reuseAt == 0) != (tier >= 2) {
			t.Fatalf("tier %d owner kill refresh: %+v", tier, state.wolf.hunt)
		}
		clock.now = clock.now.Add(10 * time.Second)
		at := state.mover.AnyFollower().Position(clock.NowMs())
		at.X += 60
		if tier == 3 {
			at.X += 40 // out of reach for books I and II
		}
		prey := wolfSpawnAt(t, rt, c, at, clock.NowMs())
		token := uint32(123)
		rt.pendingMonsterCasts = append(rt.pendingMonsterCasts, pendingMonsterCast{
			division: testDivision, instance: prey, token: token, releaseAtMs: clock.NowMs() + 10000,
		})
		rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, prey.Gid))
		frames := tickPetCombat(t, rt, clock, 20, func() bool { return state.wolf.hunt.reuseAt > clock.NowMs() })
		if !slices.ContainsFunc(frames, func(frame simulation.Frame) bool {
			return frame.Opcode == wire.OpObjectSourceCorrection && binary.LittleEndian.Uint32(frame.Payload) == c.ActiveCOS.GID
		}) {
			t.Fatalf("tier %d: no lunge movement", tier)
		}
		live, _ := rt.Monsters.Get(testDivision, prey.Gid)
		if live.CurrentHP >= prey.CurrentHP {
			t.Fatalf("tier %d did not land an opening bite", tier)
		}
		slow := live.Abnormal != nil && live.Abnormal.Has(abnormal.Slow)
		if slow != (tier >= 2) || slow && (live.Abnormal.Slots[abnormal.Slow].DurationMs != wolfHuntSlowMs ||
			live.Abnormal.Slots[abnormal.Slow].MoveSlowPercent != wolfHuntSlowPercent) {
			t.Fatalf("tier %d slow: %v", tier, slow)
		}
		if (len(rt.pendingMonsterCasts) == 0) != (tier == 3) {
			t.Fatalf("tier %d interrupt", tier)
		}
	}
}

/*
================
TestWolfBloodHuntLungeKillsStackRemainingShield
================
*/
func TestWolfBloodHuntLungeKillsStackRemainingShield(t *testing.T) {
	rt, clock, c, _ := wolfFieldFixture(t, 1)
	wolfHuntWeapon(t, rt)
	rt.Monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	learnPetBook(t, c, 15)
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	gid := enterworld.ObjectIDForCharacter(c)
	key := petShieldKey{testDivision, gid}
	lungeKill := func() {
		t.Helper()
		wolfHuntOwnerKill(t, rt, clock, c)
		previousReuse := state.wolf.hunt.reuseAt
		at := state.mover.AnyFollower().Position(clock.NowMs())
		at.X += 60
		prey := wolfSpawnAt(t, rt, c, at, clock.NowMs())
		wolfWeaken(t, rt, prey, 2)
		rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, prey.Gid))
		tickPetCombat(t, rt, clock, 20, func() bool {
			live, _ := rt.Monsters.Get(testDivision, prey.Gid)
			return live.CurrentHP == 0
		})
		if state.wolf.hunt.reuseAt == previousReuse {
			t.Fatalf("kill did not use a lunge: %+v", state.wolf.hunt)
		}
	}
	lungeKill()
	first := rt.petShields.huntRows[key]
	if first.amount != 2 || first.until != clock.NowMs()+wolfHuntShieldMs {
		t.Fatalf("no damage-sized shield on first lunge kill: %+v at %d", first, clock.NowMs())
	}
	if got := rt.absorbPetShield(testDivision, gid, 1, clock.NowMs()); got != 0 {
		t.Fatal("shield did not absorb damage", got)
	}
	clock.now = clock.now.Add(wolfHuntReuseMs * time.Millisecond)
	lungeKill()
	second := rt.petShields.huntRows[key]
	if second.amount != first.amount*2-1 || second.until != clock.NowMs()+wolfHuntShieldMs {
		t.Fatalf("shield did not stack and refresh: first=%+v second=%+v", first, second)
	}
	if got := rt.absorbPetShield(testDivision, gid, 1, second.until); got != 1 {
		t.Fatal("expired shield still absorbed damage")
	}
}
