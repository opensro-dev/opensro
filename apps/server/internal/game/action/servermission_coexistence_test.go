/*
===========================================================================

servermission_coexistence_test.go - one whole Server Mission cycle beside
the native Christmas event

Port-only, custom (SRO_SERVER_MISSIONS). The real engine runs a test
mission (fed by one contribution) and the real Enraged Unique Hunt
(placing on this runtime's population); the
native winter event runs beside it. The cycle must leave the winter
missions exactly as the event's own sources leave them: the mission, the
hunt's spawns and the Enraged kills move none of them, and a Snow Slave
kill after the hunt still counts.

The hunt's world here is the GameWorld adapter's contract over the
runtime (wiring_enragedhunt.go cannot be imported from this package);
the adapter itself is covered by the sro-gameworld wiring tests.

===========================================================================
*/
package action

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// coexistRegion is an outdoor field region (the combat fixture's own
	// is a safe zone, where no Enraged unique may stand).
	coexistRegion = uint16(0x60A8)
	// coexistOrdinary is the nests' monster; the two bases and their
	// variants follow (the Enraged ids start at 5002000).
	coexistOrdinary  = 1933
	coexistTiger     = 1954
	coexistUruchi    = 1982
	coexistVariantID = 5002000
	// coexistVariantHP is every variant's health bar.
	coexistVariantHP = 3000
	// coexistStepMs is the engine tick; coexistSteps bounds the drive.
	coexistStepMs = 1000
	coexistSteps  = 30
	// coexistConfig is the operator file: one test mission, one hunt of
	// one wave of one STR and one INT unique, at once.
	coexistConfig = `{"cooldownMinutes": 240, "missions": [{"id": "mission", "kind": %q, "name": "Test Mission",
		"target": 1}],
		"events": [{"id": "hunt", "kind": %q, "name": "Enraged Unique Hunt", "preparationMinutes": 0, "params": {
		"lifetimeMinutes": 60, "waves": [{"atMinutes": 0, "str": 1, "int": 1}],
		"strPool": ["MOB_CH_TIGERWOMAN", "MOB_OA_URUCHI"], "intPool": ["MOB_CH_TIGERWOMAN", "MOB_OA_URUCHI"],
		"scaling": {"references": {"90": "MOB_RM_TAHOMET"}, "hp": 3, "physicalAttack": 1.5, "magicalAttack": 1.5,
		"defense": 1, "modelScale": 1.2},
		"spawn": {"maxAttempts": 20, "retrySeconds": 30, "retryWindowMinutes": 5},
		"leash": {"radiusMetres": 10, "returnSeconds": 30, "returnAttempts": 3}, "auras": {"strSkillId": 0, "intSkillId": 0}}}]}`
)

/*
================
coexistMonsters

Two ordinary nests far enough apart for the hunt's separation, the two
native uniques and their four Enraged variants, built with the file's
scaling.
================
*/
func coexistMonsters(clock *fakeClock) *simulation.MonsterState {
	refs := map[uint32]monster.MonsterRef{
		coexistOrdinary: {RefObjID: coexistOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54, Level: 1, BodyRadius: 6},
	}
	id := uint32(coexistVariantID)
	for _, base := range []monster.MonsterRef{
		{RefObjID: coexistTiger, Codename: "MOB_CH_TIGERWOMAN", Name: "Tiger Girl"},
		{RefObjID: coexistUruchi, Codename: "MOB_OA_URUCHI", Name: "Uruchi"},
	} {
		base.TidWord, base.MonsterType, base.MaxHP, base.Level, base.BodyRadius = 0xc6, 3, 1000, 90, 6
		refs[base.RefObjID] = base
		for _, build := range []monster.UniqueBuild{monster.UniqueBuildSTR, monster.UniqueBuildINT} {
			variant := base
			variant.RefObjID, variant.Codename, variant.Name = id, fmt.Sprintf("%s_ENRAGED_%d", base.Codename, build), "Enraged "+base.Name
			variant.VariantOf, variant.EnragedOf, variant.UniqueBuild, variant.MaxHP = base.Codename, base.RefObjID, build, coexistVariantHP
			refs[id] = variant
			id++
		}
	}
	var nests []monster.NestRow
	for _, x := range []float64{200, 1700} {
		nests = append(nests, monster.NestRow{SpawnPoint: monster.SpawnPoint{RefObjID: coexistOrdinary, RegionID: coexistRegion,
			X: x, Y: 20, Z: 458}, MaxCount: 1})
	}
	template := monster.TemplateFromParts(refs, nests)
	template.EnragedScaling = &monster.EnragedScaling{References: map[uint8]string{90: "MOB_RM_TAHOMET"}, HP: 3,
		PhysicalAttack: 1.5, MagicalAttack: 1.5, Defense: 1, ModelScale: 1.2}
	state := simulation.NewMonsterState(template)
	draws := 0
	state.SetRandomSource(func() float64 {
		draws++
		return float64(draws%10) / 10
	})
	state.SetTimeSource(clock.Now)
	state.StartDivision(testDivision)
	state.AdvancePopulation(state.CurrentTimeMillis())
	return state
}

//============================================================================

/*
================
coexistWorld

The hunt's world over the runtime, as the GameWorld adapter is.
================
*/
type coexistWorld struct {
	rt     *Runtime
	placed map[string]uint32
}

func (w *coexistWorld) Variant(base, build string) (enragedhunt.Variant, bool) {
	wanted := monster.UniqueBuildINT
	if build == "STR" {
		wanted = monster.UniqueBuildSTR
	}
	ref, ok := w.rt.Monsters.EnragedVariant(base, wanted)
	return enragedhunt.Variant{RefObjID: ref.RefObjID, Name: ref.DisplayName()}, ok
}

func (w *coexistWorld) BootScaling() *monster.EnragedScaling { return w.rt.Monsters.EnragedScaling() }

func (w *coexistWorld) Search(division string, request enragedhunt.SearchRequest) (enragedhunt.Placement, bool) {
	at, ok := w.rt.Monsters.SearchEnraged(simulation.EnragedSearch{Division: division,
		LeashUnits: request.LeashUnits, Attempts: request.Attempts, SpawnPoints: request.SpawnPoints})
	return enragedhunt.Placement{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}, ok
}

func (w *coexistWorld) SpawnPoints(codename string) int {
	return len(w.rt.Monsters.EnragedSpawnPoints([]string{codename}))
}

// FieldKnown and HuntingGrounds: the coexistence hunt draws over the
// spawn points, never the fields.
func (w *coexistWorld) FieldKnown(string) bool { return false }

func (w *coexistWorld) HuntingGrounds([]string) int { return 0 }

func (w *coexistWorld) Spawn(division string, request enragedhunt.SpawnRequest) {
	lease := w.rt.Monsters.OpenWorldPopulations()[0].Lease
	w.placed[request.Key], _ = w.rt.SpawnEnraged(simulation.EnragedSpawn{Division: division, Population: lease,
		RefObjID: request.RefObjID, At: simulation.Spawn{RegionID: request.At.RegionID, X: request.At.X, Y: request.At.Y, Z: request.At.Z},
		LeashUnits: request.LeashUnits, ReturnMs: request.ReturnMs, ReturnAttempts: request.ReturnAttempts,
		LifetimeMs: request.LifetimeMs, NowMs: request.NowMs}, request.AuraSkillID)
}

func (w *coexistWorld) Fate(division, key string) enragedhunt.Fate {
	gid, ok := w.placed[key]
	switch {
	case !ok:
		return enragedhunt.Fate{State: enragedhunt.FateUnknown}
	case gid == 0:
		return enragedhunt.Fate{State: enragedhunt.FateRefused}
	}
	fate := w.rt.Monsters.EnragedFate(division, gid)
	out := enragedhunt.Fate{Gid: gid, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: fate.EndedAtMs, State: enragedhunt.FateVanished}
	switch {
	case fate.Killed:
		out.State = enragedhunt.FateKilled
	case fate.Removed:
		out.State = enragedhunt.FateRemoved
	case fate.Alive:
		out.State = enragedhunt.FatePlaced
	}
	return out
}

func (w *coexistWorld) Remove(division, key string) {
	if gid := w.placed[key]; gid != 0 {
		w.rt.Monsters.RemoveEnraged(division, gid)
	}
}

func (w *coexistWorld) Forget(division, key string) {
	if gid := w.placed[key]; gid != 0 {
		w.rt.Monsters.ForgetEnraged(division, gid)
	}
	delete(w.placed, key)
}

/*
================
coexistWorld.CheckItem

The coexistence hunts carry no rewards block: nothing to check.
================
*/
func (w *coexistWorld) CheckItem(string, int) error { return nil }

//============================================================================

/*
================
coexistEnraged

The division's living Enraged uniques.
================
*/
func coexistEnraged(rt *Runtime) []monster.Instance {
	var out []monster.Instance
	for _, actor := range rt.Monsters.MaterializedInstances(testDivision) {
		if actor.Ref.EnragedOf != 0 && actor.CurrentHP > 0 {
			out = append(out, actor)
		}
	}
	return out
}

/*
================
coexistDrive

Ticks the engine a second at a time until done holds.
================
*/
func coexistDrive(t *testing.T, engine *servermission.Engine, clock *fakeClock, what string, done func() bool) {
	t.Helper()
	for range coexistSteps {
		clock.now = clock.now.Add(coexistStepMs * time.Millisecond)
		engine.Tick(clock.now.UnixMilli())
		if done() {
			return
		}
	}
	plane := engine.Status()
	t.Fatalf("%s did not happen in %d engine steps: %s", what, coexistSteps, plane)
}

/*
================
TestServerMissionCycleBesideTheWinterEvent
================
*/
func TestServerMissionCycleBesideTheWinterEvent(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntimeMonsterTuned(t, 1000, 1, 0, nil)
	rt.Monsters = coexistMonsters(clock)
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventWindow, halloweenTestWindow)
	rt.Christmas = progression.ChristmasEventFromEnv()
	rt.WinterMissionStore = &memoryWinterStore{}
	rt.prepareWinterDivision(testDivision, rt.Now())
	winter := rt.WinterMissionProgress(testDivision)

	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	handlers := servermission.TestKinds()
	handlers.Events[enragedhunt.Kind] = enragedhunt.Handler{World: &coexistWorld{rt: rt, placed: map[string]uint32{}}, Random: func(int) int { return 0 }}
	file := fmt.Sprintf(coexistConfig, servermission.KindTestCounter, enragedhunt.Kind)
	engine := servermission.Open(servermission.Deps{Division: testDivision, Store: authority, Handlers: handlers,
		LoadConfig: func() (*servermission.Config, error) { return servermission.ParseConfig([]byte(file), handlers) },
		Random:     func(int) int { return 0 }, Notify: func(servermission.Notice) {}})
	engine.Tick(clock.now.UnixMilli())
	if mission := authority.ServerMissions(testDivision).State.Mission; mission == nil || mission.Status != domain.ServerMissionActive {
		t.Fatalf("the mission did not open: %+v", mission)
	}

	// The mission: one contribution reaches its target.
	if _, err := authority.AppendServerMissionContribution(testDivision, domain.ServerMissionContribution{Instance: 1,
		Kind: servermission.KindTestCounter, Key: "done", Amount: 1, AtMs: clock.now.UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	coexistDrive(t, engine, clock, "the hunt's two spawns", func() bool { return len(coexistEnraged(rt)) == 2 })
	if mission := authority.ServerMissions(testDivision).State.Mission; mission == nil || mission.Status != domain.ServerMissionSucceeded {
		t.Fatalf("the mission did not succeed: %+v", mission)
	}

	// The hunt: both uniques killed through the native settlement.
	builds := map[monster.UniqueBuild]bool{}
	for _, unique := range coexistEnraged(rt) {
		builds[unique.Ref.UniqueBuild] = true
		results, ok := rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{GID: unique.Gid,
			ExpectedHP: unique.CurrentHP, Damage: unique.CurrentHP, CreditGID: 1}})
		if !ok || !results[0].Fatal {
			t.Fatalf("the Enraged %s did not die", unique.Ref.Codename)
		}
		rt.settleMonsterInsideDoor(testDivision, c, rt.monsterRewardRoster(testDivision, c, clock.NowMs()), results[0],
			monster.Pose{}, clock.NowMs())
	}
	if !builds[monster.UniqueBuildSTR] || !builds[monster.UniqueBuildINT] {
		t.Fatalf("the wave was not one STR and one INT unique: %v", builds)
	}
	coexistDrive(t, engine, clock, "the hunt's end", func() bool {
		events := authority.ServerMissions(testDivision).State.Events
		return len(events) == 1 && events[0].Status == domain.ServerEventFinished
	})

	if kills := strings.Count(string(authority.ServerMissions(testDivision).State.Events[0].Handler), `"status":"killed"`); kills != 2 {
		t.Fatalf("the hunt kept %d kills, want 2", kills)
	}
	if after := rt.WinterMissionProgress(testDivision); !winterRowsEqual(winter, after) {
		t.Fatalf("the mission cycle moved the winter missions: %+v -> %+v", winter, after)
	}
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	rt.reportWinterKill(testDivision, c, slave, clock.NowMs())
	if got := winterRow(rt.WinterMissionProgress(testDivision), progression.WinterMissionSnowSlave); got.Count != 1 {
		t.Fatalf("a Snow Slave kill after the hunt counts %d, want 1", got.Count)
	}
}
