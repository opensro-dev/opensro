/*
===========================================================================

monsterstate_inert_test.go - inert scenery is no victim to any path

A Magic POP summon flower stands as scenery: the population's one candidate
scan (CombatCandidatesInPopulation and the world form over it), the damage
doors and the tempted/confused monster's foe search all read
Instance.InertScenery, so no path can select or damage it. A protected body
mode (the Pandora box) is not scenery and keeps every path it had.

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/domain"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
inertTestState

One ordinary monster (MOB_CH_MANGNYANG) and its population, ready for a
scenery spawn beside it.
================
*/
func inertTestState(t *testing.T) (*MonsterState, instance.Lease, monster.Instance) {
	t.Helper()
	const code = "MOB_CH_MANGNYANG"
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20, BodyRadius: 4},
	}, []monster.NestRow{{
		SpawnPoint: monster.SpawnPoint{RefObjID: 1, RegionID: 0x655e, X: 900, Y: 20, Z: 450},
		MaxCount:   1,
	}}))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.StartDivision("inert")
	state.AdvancePopulation(state.CurrentTimeMillis())
	instances := state.InstancesInRegions("inert", []uint16{0x655e})
	if len(instances) != 1 {
		t.Fatalf("%d monsters materialized, want one", len(instances))
	}
	lease, exists := state.PopulationLease("inert", instance.ID(domain.DefaultWorldInstance))
	if !exists {
		t.Fatal("the default population is absent")
	}
	return state, lease, instances[0]
}

/*
================
spawnInertFlower

One scenery actor of the same kind at a named point, as the item use
spawns its flower.
================
*/
func spawnInertFlower(t *testing.T, state *MonsterState, lease instance.Lease, at Spawn) uint32 {
	t.Helper()
	gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{
		Division: "inert", Population: lease, Codename: "MOB_CH_MANGNYANG",
		Position: at, FixedPosition: true, NowMs: 1000, Inert: true, BodyStatus: 2,
	})
	if !ok {
		t.Fatal("the inert spawn was refused")
	}
	return gid
}

/*
================
spawnProtectedMonster

One actor in a protected body mode (2, the Pandora box's) that is not
scenery: the direct-attack refusal applies to it, but every victim path
keeps it as it always was.
================
*/
func spawnProtectedMonster(t *testing.T, state *MonsterState, lease instance.Lease, at Spawn) uint32 {
	t.Helper()
	gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{
		Division: "inert", Population: lease, Codename: "MOB_CH_MANGNYANG",
		Position: at, FixedPosition: true, NowMs: 1000, BodyStatus: 2,
	})
	if !ok {
		t.Fatal("the protected spawn was refused")
	}
	return gid
}

/*
================
TestProtectedBodyModeKeepsEveryVictimPath

A body-mode-2 actor that is not scenery stays a candidate and still takes
the scripted damage it always took (the Pandora box drains through the
same door); only the direct attack is refused, by the action owner's
0x3020 check.
================
*/
func TestProtectedBodyModeKeepsEveryVictimPath(t *testing.T) {
	state, lease, normal := inertTestState(t)
	center := Spawn{RegionID: 0x655e, X: 901, Y: 20, Z: 450}
	box := spawnProtectedMonster(t, state, lease, center)
	candidates := state.CombatCandidatesInPopulation("inert", lease, center, 200, 2000, false)
	found := false
	for _, candidate := range candidates {
		if candidate.Gid == box {
			found = true
		}
	}
	if !found {
		t.Fatal("a body-mode-2 monster left the candidate scan")
	}
	hit, ok := state.ApplyDamage("inert", box, 7)
	if !ok || hit.Applied != 7 {
		t.Fatalf("a body-mode-2 monster's damage = %+v, want 7 applied", hit)
	}
	live, ok := state.Get("inert", box)
	if !ok || live.BodyStatus != 2 || live.InertScenery || live.CurrentHP != hit.CurrentHP {
		t.Fatalf("the body-mode-2 monster stands %+v", live)
	}
	// The ordinary monster is unchanged beside it.
	if candidates := state.CombatCandidatesInPopulation("inert", lease, center, 200, 2000, false); len(candidates) != 2 {
		t.Fatalf("candidates %d, want the two actors", len(candidates))
	}
	_ = normal
}

/*
================
TestInertSceneryIsNoCombatCandidate

The one candidate scan used by areas, traps, pets, soldiers and the
temptation search never hands back inert scenery; the ordinary monster
beside it stays a candidate.
================
*/
func TestInertSceneryIsNoCombatCandidate(t *testing.T) {
	state, lease, normal := inertTestState(t)
	center := Spawn{RegionID: 0x655e, X: 901, Y: 20, Z: 450}
	flower := spawnInertFlower(t, state, lease, center)
	candidates := state.CombatCandidatesInPopulation("inert", lease, center, 200, 2000, false)
	var gids []uint32
	for _, candidate := range candidates {
		gids = append(gids, candidate.Gid)
	}
	if len(gids) != 1 || gids[0] != normal.Gid {
		t.Fatalf("candidates %v, want only the ordinary monster %d", gids, normal.Gid)
	}
	if got := state.CombatCandidatesInWorld("inert", instance.ID(domain.DefaultWorldInstance), center, 200, 2000, false); len(got) != 1 {
		t.Fatalf("world candidates %d, want one", len(got))
	}
	// The tempted/confused monster's foe search reads the same scan.
	foes := state.temptationFoes("inert", normal.Gid, monster.Pose{RegionID: 0x655e, X: 900, Y: 20, Z: 450}, 0, 200, 2000)
	for _, foe := range foes {
		if foe.Gid == flower {
			t.Fatal("the inert flower was admitted as a temptation foe")
		}
	}
	if len(foes) != 0 {
		t.Fatalf("temptation foes %+v, want none: the only other actor is scenery", foes)
	}
}

/*
================
TestInertSceneryNeverTakesDamage

Both damage doors refuse the flower and the field status door refuses to
mark it, while the ordinary monster beside it still takes a hit.
================
*/
func TestInertSceneryNeverTakesDamage(t *testing.T) {
	state, lease, normal := inertTestState(t)
	flower := spawnInertFlower(t, state, lease, Spawn{RegionID: 0x655e, X: 903, Y: 20, Z: 450})
	if _, ok := state.ApplyDamage("inert", flower, 10); ok {
		t.Fatal("ApplyDamage hit the inert flower")
	}
	if live, ok := state.Get("inert", flower); !ok || live.CurrentHP != live.EffectiveMaxHP() {
		t.Fatal("the inert flower's HP moved")
	}
	if hits := state.ApplyDamageSequence("inert", flower, 100, []MonsterDamagePlan{{
		GID: flower, Damage: 5,
	}}); len(hits) != 0 {
		t.Fatalf("ApplyDamageSequence hit the inert flower: %+v", hits)
	}
	record := abnormal.Record{Status: abnormal.Slow, DurationMs: 600000, Grade: 10, SourceGID: 9, SourceName: "field"}
	if _, effects, held := state.ApplyFieldStatus("inert", flower, record); held || effects.MaskChanged {
		t.Fatal("a field marked the inert flower")
	}
	// The ordinary monster is unaffected by the exclusion.
	if hit, ok := state.ApplyDamage("inert", normal.Gid, 7); !ok || hit.Applied != 7 {
		t.Fatalf("the ordinary monster's hit = %+v, want 7 applied", hit)
	}
}
