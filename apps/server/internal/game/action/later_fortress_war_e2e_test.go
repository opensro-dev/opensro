/*
===========================================================================

later_fortress_war_e2e_test.go - a later fortress's whole war on its data

Hotan's and Bandit's fortresses come from a later client's tables
(scripts/content/later_fortress_import.py). Every part of the war was
covered on Jangan or on made-up rows, so what the import left out showed
nowhere: neither siege world had a gate, a pulley or an upgrade. The
runtime here is the one the boot composes from the built tables, and the
guild plays the war through the same handlers a client reaches: it applies
at the town's official, walks through every field gate, breaks the towers
and the stone, revives inside, opens the gates and upgrades one.

A tree built without a fortress skips its case.

===========================================================================
*/
package action

import (
	"fmt"
	"math"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	laterWarStartMs      int64  = 1_000_000
	laterWarGuild        int64  = 77
	laterWarLevel        int64  = 100
	laterWarGold         int64  = 1_000_000_000
	laterWarGuildPoints  uint32 = 10_000_000
	laterWarGateOpen     uint16 = 2
	laterWarFirstUpgrade uint8  = 0
	// The chat line of teleport use: [u32 gid][u8 2][u32 destination].
	portalUseTeleport uint8 = 2
	// An authored height may differ this much from the floor beneath it:
	// the headquarters are placed about ten units above theirs.
	laterWarGroundSlack float64 = 12
)

// laterWarCase is one later fortress and what its source client places.
type laterWarCase struct {
	importName, env, code, world, official string
	kinds                                  map[uint8]int
	fieldGates, innerGates, pulleys        int
	// noTrainer: v1.188 authors NPC_CH_FORTRESS_TRAINER2 and stands it nowhere.
	noTrainer bool
}

var laterWarCases = []laterWarCase{
	{importName: "hotan-fortress", env: monster.EnvHotanFortress, code: "FORTRESS_HOTAN", world: "INS_FORT_HT",
		official: "NPC_KT_FORTRESS_OFFICIAL", fieldGates: 3, innerGates: 4, pulleys: 3,
		kinds: map[uint8]int{structureKindFortStone: 1, structureKindGuardTower: 3, structureKindGate: 3,
			structureKindDefensivePosition: 16, structureKindHeadquarters: 8}},
	{importName: "bandit-fortress", env: monster.EnvBanditFortress, code: "FORTRESS_BIJEOKDAN", world: "INS_FORT_BJ",
		official: "NPC_CH_FORTRESS_OFFICIAL", fieldGates: 2, innerGates: 3, pulleys: 2, noTrainer: true,
		kinds: map[uint8]int{structureKindFortStone: 1, structureKindGuardTower: 2, structureKindGate: 2,
			structureKindDefensivePosition: 14, structureKindHeadquarters: 8}},
}

// laterWar is one case's booted shard, its applicant and its fortress.
type laterWar struct {
	laterWarCase
	rt     *Runtime
	clock  *fakeClock
	master *enterworld.Character
	id     uint32
	inside instance.ID
}

/*
================
TestLaterFortressWarFromApplicationToUpgrade
================
*/
func TestLaterFortressWarFromApplicationToUpgrade(t *testing.T) {
	for _, tc := range laterWarCases {
		t.Run(tc.code, func(t *testing.T) {
			clientdata.RequireGameDataImport(t, tc.importName)
			war := bootLaterWar(t, tc)
			war.standsComplete(t)
			war.standsOnGround(t)
			war.apply(t)
			war.enter(t)
			war.capture(t)
			war.revive(t)
			war.openGates(t)
			war.upgradeGate(t)
		})
	}
}

/*
================
bootLaterWar

The shard as the boot composes it, with one level-3 guild's master.
================
*/
func bootLaterWar(t *testing.T, tc laterWarCase) *laterWar {
	t.Helper()
	pinNativeFortressSet(t)
	t.Setenv(tc.env, "on")
	paths := gamedatatest.Paths(t)
	textdata, err := enterworld.LoadTextdataCatalogs(paths.TextdataDir)
	if err != nil {
		t.Fatal(err)
	}
	deps, err := enterworld.NewDevDeps(enterworld.DevPaths{
		RosterPath:     filepath.Join(paths.CharacterAuthorityDir, "catalog.json"),
		TextdataDir:    paths.TextdataDir,
		NpcSpawns:      enterworld.NpcSpawnConfig{Enabled: true},
		MonsterSpawns:  enterworld.MonsterSpawnConfig{Enabled: true},
		StructureZones: filepath.Join(paths.WorldAuthorityDir, "structure-zones.json"),
	}, textdata)
	if err != nil {
		t.Fatal(err)
	}
	master := rebirthTestCharacter(laterWarLevel, 1000)
	gold, guild := laterWarGold, laterWarGuild
	master.Gold, master.GuildID = &gold, &guild
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {master}}
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.UnixMilli(laterWarStartMs)}
	rt.Now, rt.Monsters = clock.Now, deps.MonsterState
	rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	rt.PushDivisionPeerFrames = func(string, string, []wire.Frame) {}
	rt.Guilds = laterWarGuilds(master)
	if err := rt.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	if err := rt.AdmitCharacterSession(testDivision, master.Name, 1); err != nil {
		t.Fatal(err)
	}
	war := &laterWar{laterWarCase: tc, rt: rt, clock: clock, master: master}
	for _, definition := range instance.Shipped() {
		if definition.CodeName == tc.world {
			war.inside = instance.Pack(definition.ID, portalWorldLayer)
		}
	}
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == tc.code {
			war.id = record.ID
		}
	}
	if war.inside == 0 || war.id == 0 {
		t.Fatalf("%s is not served: world %08x, id %d", tc.code, uint32(war.inside), war.id)
	}
	if _, open := rt.Monsters.PopulationLease(testDivision, war.inside); !open {
		t.Fatalf("%s is not open from the start", tc.world)
	}
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	return war
}

/*
================
laterWarGuilds

A guild that may apply: level 3, seven members, points to spend, its
master the commander.
================
*/
func laterWarGuilds(master *enterworld.Character) enterworld.GuildStore {
	members := []domain.GuildMemberRecord{{CharID: master.ID, FortressRole: domain.GuildFortressRoleCommander}}
	for i := 1; i < fortressApplyMinGuildMembers; i++ {
		members = append(members, domain.GuildMemberRecord{CharID: master.ID + int64(i), Name: fmt.Sprint("member", i), Grade: 1})
	}
	points, spends := laterWarGuildPoints, []domain.GuildGPHistoryEntry{}
	return upgradeGuilds{gp: &points, spends: &spends, fortressGuilds: fortressGuilds{members: members,
		guild: domain.GuildRecord{ID: laterWarGuild, Name: testGuildName, Level: fortressApplyMinGuildLevel}}}
}

/*
================
laterWar.standsComplete

The siege world holds the structures its source places, the staff with
their service rows, a pulley for every gate and a level above the first
for every gate and stone.
================
*/
func (w *laterWar) standsComplete(t *testing.T) {
	t.Helper()
	kinds := map[uint8]int{}
	for _, row := range w.rt.Monsters.WorldStructures(testDivision, w.inside) {
		kinds[row.Ref.TypeID4]++
		upgradable := row.Ref.TypeID4 == structureKindGate || row.Ref.TypeID4 == structureKindFortStone
		if _, ok := w.rt.structureUpgradeTarget(row.Ref, laterWarFirstUpgrade); upgradable && !ok {
			t.Fatalf("%s has no level above it", row.Ref.Codename)
		}
	}
	for kind, want := range w.kinds {
		if kinds[kind] != want {
			t.Fatalf("%d structures of kind %d stand, want %d (all: %v)", kinds[kind], kind, want, kinds)
		}
	}
	services := []uint32{simulation.NpcTalkFlagFortressManager, simulation.NpcTalkFlagFortressAide, simulation.NpcTalkFlagFortressSmith}
	if !w.noTrainer {
		services = append(services, simulation.NpcTalkFlagFortressTrainer)
	}
	for _, flag := range services {
		w.staff(t, flag)
	}
	if got := len(w.pulleyZones()); got != w.pulleys || got != w.kinds[structureKindGate] {
		t.Fatalf("%d pulleys, want %d: one for each of %d gates", got, w.pulleys, w.kinds[structureKindGate])
	}
	field := len(w.rt.fieldGates(w.code))
	inner := len(w.rt.worldGates(w.inside.Definition(), gateKindFortressGate))
	revival := len(w.rt.worldGates(w.inside.Definition(), gateKindRevival))
	if field != w.fieldGates || inner != w.innerGates || revival != 1 {
		t.Fatalf("gates: %d in the field, %d inside, %d revival; want %d, %d, 1", field, inner, revival, w.fieldGates, w.innerGates)
	}
}

/*
================
laterWar.standsOnGround

Every place a player arrives at, walks to or fights at lies on a floor of
the built world: the field gates come from the later client and stand on
the native client's terrain.
================
*/
func (w *laterWar) standsOnGround(t *testing.T) {
	t.Helper()
	places := map[string]simulation.Spawn{w.official: rosterNpcNamed(t, w.rt, w.official).Spawn}
	for _, gate := range w.rt.portals.destinations {
		if gate.siegeFortress == w.code || gate.world == w.inside.Definition() {
			places[gate.code] = gate.spawn
		}
	}
	for _, row := range w.rt.worldNpcs {
		// A gate's building stands at its own height; players use its arrival point.
		if _, gate := w.rt.portals.sources[row.Npc.RefObjID]; !gate && row.World == w.inside.Definition() {
			places[row.Npc.Codename] = row.Npc.Spawn
		}
	}
	for _, row := range w.rt.Monsters.WorldStructures(testDivision, w.inside) {
		places[fmt.Sprint(row.Ref.Codename, " on zone ", row.Nest.EventStructID)] = simulation.Spawn{
			RegionID: row.Spawn.RegionID, X: row.Spawn.X, Y: row.Spawn.Y, Z: row.Spawn.Z}
	}
	ground := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	for name, at := range places {
		height, ok := ground.WalkableSpawnHeightAt(at.RegionID, at.X, at.Y, at.Z)
		if !ok || math.Abs(height-at.Y) > laterWarGroundSlack {
			t.Errorf("%s stands at height %.0f, the floor is at %.0f (found: %v)", name, at.Y, height, ok)
		}
	}
}

/*
================
laterWar.staff

The member of the fortress's staff that answers flag.
================
*/
func (w *laterWar) staff(t *testing.T, flag uint32) simulation.NpcDef {
	t.Helper()
	for _, row := range w.rt.worldNpcs {
		if row.World == w.inside.Definition() && row.Npc.TalkFlags&flag != 0 {
			return row.Npc
		}
	}
	t.Fatalf("nobody in %s answers 0x%X", w.world, flag)
	return simulation.NpcDef{}
}

/*
================
laterWar.pulleyZones

The gate zone of each pulley that stands in the siege world.
================
*/
func (w *laterWar) pulleyZones() map[uint32]simulation.NpcDef {
	zones := map[uint32]simulation.NpcDef{}
	for _, row := range w.rt.worldNpcs {
		zone, ok := w.rt.gatePulleys[row.Npc.RefObjID]
		if ok && row.World == w.inside.Definition() {
			zones[zone] = row.Npc
		}
	}
	return zones
}

/*
================
laterWar.apply

The master selects the town's official and pays the fee.
================
*/
func (w *laterWar) apply(t *testing.T) {
	t.Helper()
	w.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, true)
	official := rosterNpcNamed(t, w.rt, w.official)
	if !selects(w.rt, w.master, official) {
		t.Fatalf("%s does not answer in the field", w.official)
	}
	w.rt.HandleFortressInteraction(testDivision, w.master,
		wire.NewWriter(10).U32(official.ObjectID).U8(fortressApply).U32(w.id).U8(0).Payload())
	record, _ := w.rt.Fortresses.Get(testDivision, w.id)
	if record.Applicants[laterWarGuild] != fortress.RequestAttack || *w.master.Gold != laterWarGold-int64(record.RequestFee) {
		t.Fatalf("not registered: applicants %v, gold %d", record.Applicants, *w.master.Gold)
	}
	w.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodRequest, false)
	w.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	w.rt.FortressWarChanged(testDivision, w.clock.NowMs(), true)
}

/*
================
laterWar.enter

During the war every field gate leads through every gate inside, and
every one of those leads back out.
================
*/
func (w *laterWar) enter(t *testing.T) {
	t.Helper()
	for _, field := range w.rt.fieldGates(w.code) {
		for _, inner := range w.rt.worldGates(w.inside.Definition(), gateKindFortressGate) {
			w.teleport(t, field, inner)
			w.teleport(t, inner, field)
		}
	}
	w.teleport(t, w.rt.fieldGates(w.code)[0], w.rt.worldGates(w.inside.Definition(), gateKindFortressGate)[0])
}

/*
================
laterWar.teleport
================
*/
func (w *laterWar) teleport(t *testing.T, from, to portalDestination) {
	t.Helper()
	gate, ok := w.gateNpc(from)
	if !ok || !selects(w.rt, w.master, gate) {
		t.Fatalf("%s does not answer (stands: %v)", from.code, ok)
	}
	out := w.rt.HandlePortal(testDivision, w.master,
		wire.NewWriter(9).U32(gate.ObjectID).U8(portalUseTeleport).U32(to.id).Payload())
	world := instance.ID(domain.CharacterWorldInstance(w.master)).Definition()
	if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient || world != to.world {
		t.Fatalf("%s to %s left the master in world %d: %+v", from.code, to.code, world, out)
	}
}

/*
================
laterWar.gateNpc

The gate where the master is: field gates stand in the roster, the
fortress's own in its world.
================
*/
func (w *laterWar) gateNpc(gate portalDestination) (simulation.NpcDef, bool) {
	standing := w.rt.WorldNpcs(testDivision, domain.CharacterWorldInstance(w.master))
	for _, npc := range append(standing, w.rt.fieldRoster(w.master)...) {
		if w.rt.portals.sources[npc.RefObjID] == gate.id {
			return npc, true
		}
	}
	return simulation.NpcDef{}, false
}

/*
================
laterWar.capture

The towers fall, then the stone, and the breaker's guild holds the
fortress past the war's end.
================
*/
func (w *laterWar) capture(t *testing.T) {
	t.Helper()
	if w.kinds[structureKindGuardTower] > 0 && w.rt.Fortresses.StoneRefusal(testDivision, w.id, w.clock.NowMs()) == 0 {
		t.Fatal("the stone is open while its towers stand")
	}
	w.breakAll(t, structureKindGuardTower)
	w.breakAll(t, structureKindFortStone)
	if record, _ := w.rt.Fortresses.Get(testDivision, w.id); record.Holder() != laterWarGuild {
		t.Fatalf("the stone fell and guild %d holds the fortress", record.Holder())
	}
}

/*
================
laterWar.breakAll

Every structure of kind that still stands falls.
================
*/
func (w *laterWar) breakAll(t *testing.T, kind uint8) {
	t.Helper()
	now := w.clock.NowMs()
	for _, row := range w.rt.Monsters.WorldStructures(testDivision, w.inside) {
		if row.Ref.TypeID4 != kind || row.CurrentHP == 0 {
			continue
		}
		results, ok := w.rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{GID: row.Gid,
			ExpectedHP: row.CurrentHP, Damage: row.CurrentHP, CreditGID: enterworld.ObjectIDForCharacter(w.master)}})
		if !ok || len(results) != 1 || !results[0].Fatal {
			t.Fatalf("%s did not fall", row.Ref.Codename)
		}
		w.rt.creditStoneHit(testDivision, w.master, row, results)
		w.rt.queueMonsterDefeat(testDivision, row.Gid, now)
		w.rt.drainStructureDeaths(now)
	}
}

/*
================
laterWar.revive

A holder revives at the revival gate, an attacker at a field gate.
================
*/
func (w *laterWar) revive(t *testing.T) {
	t.Helper()
	gate := w.rt.worldGates(w.inside.Definition(), gateKindRevival)[0]
	if point, ok := w.rt.fortressRevival(testDivision, w.master); !ok || point.world != w.inside || point.spawn != gate.spawn {
		t.Fatalf("the holder revives at %+v, want %s", point, gate.code)
	}
	attacker := *w.master
	other := laterWarGuild + 1
	attacker.GuildID = &other
	point, ok := w.rt.fortressRevival(testDivision, &attacker)
	if !ok || point.world.Definition() != ordinaryWorldID {
		t.Fatalf("an attacker revives at %+v, want a field gate", point)
	}
}

/*
================
laterWar.openGates

Each pulley opens its own gate for the commander.
================
*/
func (w *laterWar) openGates(t *testing.T) {
	t.Helper()
	for zone, pulley := range w.pulleyZones() {
		w.rt.fortressGatePulley(testDivision, w.master, pulley,
			siege.Interaction{Action: siege.ActionGate, Fortress: w.id, Value16: laterWarGateOpen})
		if row, ok := w.rt.structureOnZone(testDivision, w.inside, zone); !ok || row.StructureState != laterWarGateOpen {
			t.Fatalf("%s left its gate in state %d", pulley.Codename, row.StructureState)
		}
	}
}

/*
================
laterWar.upgradeGate

After the war the holder's commander raises a gate at the battle aide.
================
*/
func (w *laterWar) upgradeGate(t *testing.T) {
	t.Helper()
	w.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
	w.rt.FortressWarChanged(testDivision, w.clock.NowMs(), false)
	aide := w.staff(t, simulation.NpcTalkFlagFortressAide)
	if !selects(w.rt, w.master, aide) {
		t.Fatalf("%s does not answer its holder", aide.Codename)
	}
	for zone := range w.pulleyZones() {
		before, _ := w.rt.structureOnZone(testDivision, w.inside, zone)
		answer := upgradeAnswer(t, upgradeRequest(w.rt, w.master, w.id, zone, laterWarFirstUpgrade))
		after, _ := w.rt.structureOnZone(testDivision, w.inside, zone)
		if after.Ref.Level != before.Ref.Level+1 || after.CurrentHP != after.Ref.MaxHP {
			t.Fatalf("%s became %s at %d HP: % x", before.Ref.Codename, after.Ref.Codename, after.CurrentHP, answer)
		}
	}
}
