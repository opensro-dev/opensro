package simulation

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

// TestType3UniqueEngagesPlayerUnderIt is the #5168 regression: a unique
// whose tactics row is AggressType 3 (a later-content row; the shipped
// v1.188 rows are only types 0 and 1) must sight-aggro a player standing
// inside its sight. The port derived aggression as AggressType == 0, so
// such a unique hatched passive and never engaged. The leg runs the
// production tactics resolver, so the hatch's latched aggression is
// what acquires.
func TestType3UniqueEngagesPlayerUnderIt(t *testing.T) {
	const t0 = int64(1_784_000_000_000)
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1933: {RefObjID: 1933, TidWord: 0x00C6, Codename: "MOB_CH_MANGNYANG", WalkSpeed: 8, RunSpeed: 22, ScaleDenom: 100, BodyRadius: 6, MaxHP: 54},
	}, []monster.NestRow{{
		SpawnPoint:   monster.SpawnPoint{RefObjID: 1933, RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000},
		PolicyPinned: true, MaxCount: 1, Radius: 100,
		Controls:    monster.TacticsControls{AggressType: 3, SightRange: 115, TraceBoundary: 1, TraceData: 500, ChangeTarget: 2},
		HasControls: true, SightRange: 115,
	}})
	registry := NewMonsterState(template)
	registry.StartDivision(monsterTestDivision)
	registry.AdvancePopulation(registry.CurrentTimeMillis())
	instance := monsterInstanceByRefIn(t, registry, 1933, monsterTestRegion)

	mover, _ := registry.Mover(monsterTestDivision, instance.Gid)
	if err := mover.Transition(monster.MoverEventSpawnHoldElapsed, 0); err != nil {
		t.Fatalf("seed idle mover: %v", err)
	}
	// An unexpired IDLE state runs its acquisition scan on the leg.
	mover.BehaviorDeadlineMs = math.MaxInt64
	registry.CommitMover(monsterTestDivision, instance.Gid, mover)

	ops := &MonsterMoverOps{
		Monsters:   registry,
		TacticsFor: monster.ResolveTactics,
		Rand:       func() float64 { return 0.5 },
	}
	ops.AttackPlan = func(monster.Instance, uint32, AttackPick) (MonsterAttackPlan, bool) {
		return MonsterAttackPlan{SkillID: 0x1234, Reach: ActionReach(6), CooldownMs: 1000, ActionLifecycleMs: 600}, true
	}

	// The player stands 100 units off: inside the 121 sight, far
	// outside attack admission, so engagement begins with a chase.
	player := playerSessionAt(1, 1100, 1000)
	push := &fakePusher{}
	ops.RunMonsterLeg(t0, []SessionSnapshot{player}, push)

	mover, _ = registry.Mover(monsterTestDivision, instance.Gid)
	if mover.Mode() != monster.MoverChasing {
		t.Fatalf("type-3 unique did not engage the player in its sight (mode=%v)", mover.Mode())
	}
	if mover.TargetGID() != PlayerObjectID(1) {
		t.Fatalf("chase target = %d, want player GID %d", mover.TargetGID(), PlayerObjectID(1))
	}
}
