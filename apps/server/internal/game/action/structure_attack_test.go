package action

import (
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/gamedatatest"

	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestStructuresTakeOnlyBasicAttacksDuringTheWar

Natively outside the war a structure refuses everything; during it only the
weapon's basic attack lands, and never from the guild holding the fortress.
================
*/
func TestStructuresTakeOnlyBasicAttacksDuringTheWar(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	if err := rt.ConfigurePortals(textdataDir); err != nil {
		t.Fatal(err)
	}
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	tower := monster.Instance{Gid: 7, Ref: monster.MonsterRef{Structure: true, TypeID4: 2}, Nest: monster.NestRow{WorldCode: "INS_FORT_JA"}}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != structureRefusedOutsideWar {
		t.Fatalf("outside the war = %#x, want %#x", code, structureRefusedOutsideWar)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != 0 {
		t.Fatalf("a basic attack during the war = %#x", code)
	}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID+1, 0); code != structureRefusedSkill {
		t.Fatalf("another skill = %#x, want %#x", code, structureRefusedSkill)
	}
	guild := int64(77)
	c.GuildID = &guild
	var fortressID uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			fortressID = record.ID
		}
	}
	if !rt.Fortresses.Occupy(testDivision, fortressID, guild) {
		t.Fatal("Jangan fortress missing")
	}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != structureRefusedOwnStructure {
		t.Fatalf("the holder's own tower = %#x, want %#x", code, structureRefusedOwnStructure)
	}
	gate := tower
	gate.Ref.TypeID4 = structureKindGate
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != 0 {
		t.Fatalf("the holder's gate = %#x, want admitted", code)
	}
}

/*
================
TestAnOpenGateCannotBeStruck

Natively during the war a gate whose state word a pulley set
refuses every attacker 0x3042; shut (word 0), it takes the basic attack.
================
*/
func TestAnOpenGateCannotBeStruck(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	if err := rt.ConfigurePortals(textdataDir); err != nil {
		t.Fatal(err)
	}
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	gate := monster.Instance{Gid: 9, Ref: monster.MonsterRef{Structure: true, TypeID4: structureKindGate},
		Nest: monster.NestRow{WorldCode: "INS_FORT_JA"}, StructureState: 2}
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != structureRefusedOpenGate {
		t.Fatalf("an open gate answered %#x, want %#x", code, structureRefusedOpenGate)
	}
	gate.StructureState = 0
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != 0 {
		t.Fatalf("a shut gate answered %#x", code)
	}
}

// structureTestTidWord packs TID1=1, TID2=2, TID3=5: the CICATStruct band
// the monster loader keeps as a structure.
const structureTestTidWord uint16 = 0x02c6

/*
================
TestBasicAttackReachesABodilessStructure

A structure's record body radius is zero (its body is its model's
collision), and the reference server's attack range adds that zero as it
is. A player's basic attack on one must reach the structure branch: the
war refusal outside the war, an admitted swing during it (#5386).
================
*/
func TestBasicAttackReachesABodilessStructure(t *testing.T) {
	rt, _, c, gate := newCombatTestRuntimeMonsterTuned(t, 100000, 1, structureKindGate, func(ref *monster.MonsterRef) {
		ref.Structure, ref.TidWord = true, structureTestTidWord
		ref.BodyRadius = 0
	})
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	engage := wire.BasicAttackEngage{TargetGid: gate.Gid}.Encode()
	out := rt.HandleTargetInteract(testDivision, c, engage)
	refusal, ok := findFrame(out.Frames, wire.OpSkillCastResult)
	if !ok || len(refusal.Payload) != 2 || refusal.Payload[0] != 2 || uint16(refusal.Payload[1]) != structureRefusedOutsideWar&0xff {
		t.Fatalf("outside the war: %+v (%s), want the 0x3041 refusal", out.Frames, out.DiagnosticRefusal)
	}
	rt.ClearCombatIntent(testDivision, c.Name)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	out = rt.HandleTargetInteract(testDivision, c, engage)
	admitted, ok := findFrame(out.Frames, wire.OpSkillCastResult)
	if !ok || len(admitted.Payload) == 0 || admitted.Payload[0] != 1 {
		t.Fatalf("during the war: %+v (%s), want an admitted swing", out.Frames, out.DiagnosticRefusal)
	}
}

/*
================
TestBasicAttackDamagesAShutGateDuringTheWar

The whole path for a big gate (a CICATStruct like a tower): an attacker's
basic attack through the 0x7074 door during the war is admitted and its
hits take the gate's hit points.
================
*/
func TestBasicAttackDamagesAShutGateDuringTheWar(t *testing.T) {
	const gateHP = 100000
	rt, clock, c, gate := newCombatTestRuntimeMonsterTuned(t, gateHP, 1, structureKindGate, func(ref *monster.MonsterRef) {
		ref.Structure, ref.TidWord = true, structureTestTidWord
		ref.BodyRadius = 0
	})
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	out := rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: gate.Gid}.Encode())
	if admitted, ok := findFrame(out.Frames, wire.OpSkillCastResult); !ok || len(admitted.Payload) == 0 || admitted.Payload[0] != 1 {
		t.Fatalf("the gate attack was not admitted: %+v (%s)", out.Frames, out.DiagnosticRefusal)
	}
	for tick := 1; tick <= 30; tick++ {
		rt.TickHook()(clock.At(time.Duration(tick) * 100 * time.Millisecond).UnixMilli())
	}
	if after, _ := rt.Monsters.Get(testDivision, gate.Gid); after.CurrentHP >= gateHP {
		t.Fatalf("the gate took no damage: %d of %d", after.CurrentHP, gateHP)
	}
}

/*
================
TestNoCompanionStrikesAStructure

Natively a COS is refused every fortress structure, war or peace: a pet on
foot, a guild soldier and a ridden vehicle that fights. None of them takes a
hit point, whether it was ordered or reached the strike another way.
================
*/
func TestNoCompanionStrikesAStructure(t *testing.T) {
	const gateHP = 100000
	for name, tc := range map[string]struct {
		band    uint16
		mounted bool
		war     bool
	}{
		"a pet in peace":     {band: attackPetBand},
		"a pet at war":       {band: attackPetBand, war: true},
		"a soldier at war":   {band: domain.MercenaryBand, war: true},
		"a vehicle at war":   {band: cosBandTransport, mounted: true, war: true},
		"a vehicle in peace": {band: cosBandTransport, mounted: true},
	} {
		t.Run(name, func(t *testing.T) {
			rt, clock, c, gate := newCombatTestRuntimeMonsterTuned(t, gateHP, 1, structureKindGate, func(ref *monster.MonsterRef) {
				ref.Structure, ref.TidWord = true, structureTestTidWord
			})
			rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, tc.war)
			readyCombatTestPet(t, rt, clock, c, tc.band)
			c.ActiveCOS.Mounted = tc.mounted
			rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, gate.Gid))
			state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
			if state == nil {
				t.Fatal("no companion session")
			}
			if state.combat != nil {
				t.Error("the order was admitted")
			}
			// A fight that began some other way ends without a hit.
			state.combat = &petCombatIntent{target: gate.Gid, nextAttackMs: clock.NowMs(), ridden: tc.mounted}
			for range 50 {
				clock.now = clock.now.Add(100 * time.Millisecond)
				rt.TickHook()(clock.NowMs())
			}
			if live, _ := rt.Monsters.Get(testDivision, gate.Gid); live.CurrentHP != gateHP {
				t.Fatalf("the gate lost %d hit points", gateHP-live.CurrentHP)
			}
		})
	}
}

/*
================
TestAStructureTakesOnlyABasicAttack

The structure's own damage entry: the player's basic attack is planned, and
another skill, a credited hit without a skill and a creature's hit are not.
================
*/
func TestAStructureTakesOnlyABasicAttack(t *testing.T) {
	rt, _, c, gate := newCombatTestRuntimeMonsterTuned(t, 1000, 1, structureKindGate, func(ref *monster.MonsterRef) {
		ref.Structure, ref.TidWord = true, structureTestTidWord
	})
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	player := monsterImpactCaster{division: testDivision, character: c}
	for name, tc := range map[string]struct {
		caster  monsterImpactCaster
		skill   uint32
		refused bool
	}{
		"a basic attack":   {player, basic.ID, false},
		"another skill":    {player, basic.ID + 1, true},
		"a credited pulse": {player, 0, true},
		"a companion":      {monsterImpactCaster{division: testDivision, owner: c}, basic.ID, true},
	} {
		if got := rt.structureImpactRefused(tc.caster, enterworld.SkillRow{ID: tc.skill}, gate); got != tc.refused {
			t.Errorf("%s: refused %v, want %v", name, got, tc.refused)
		}
	}
	gate.Ref.Structure = false
	if rt.structureImpactRefused(monsterImpactCaster{division: testDivision, owner: c}, enterworld.SkillRow{}, gate) {
		t.Error("the rule reached past structures")
	}
}

/*
================
TestBasicAttackStrikesAStructureFromItsFootingEdge

A structure's footing blocks the walk at its model's edge, far outside the
centre-to-centre attack range its zero record radius gives. The approach
that ends blocked against the structure it targets is in contact when the
attacker stands within its reach of that structure's own footing: the
swing is admitted there, and the command is not released. A walk blocked
by something else, near the structure or far from it, still releases the
command. Footings are rectangles around the structure, sized like the
shipped nav quads: Jangan's fort stone (fort_stone_ja00_01.bms, whose
edge stops a walker about 63 from its centre) and a long barricade
end-on (barricade_04_01.bms, 201.8 by 9).
================
*/
func TestBasicAttackStrikesAStructureFromItsFootingEdge(t *testing.T) {
	for _, tc := range []struct {
		name      string
		stop      blockedStop
		wantSwing bool
	}{
		{"at a fort stone's footing edge", blockedStop{start: 150, contact: 63, halfX: 63, halfZ: 63}, true},
		{"at a long barricade's end", blockedStop{start: 300, contact: 202, halfX: 202, halfZ: 9}, true},
		{"against a wall just outside a small footing", blockedStop{start: 150, contact: 40, halfX: 20, halfZ: 20}, false},
		{"against a wall far beyond the footing", blockedStop{start: 300, contact: 200, halfX: 63, halfZ: 63}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := strikeFromBlockedStop(t, tc.stop); got != tc.wantSwing {
				t.Fatalf("swing admitted = %v, want %v", got, tc.wantSwing)
			}
		})
	}
}

/*
================
blockedStop

One blocked approach: the attacker starts start units west of the
structure, its walk clips contact units west of it, and the structure's
footing is the rectangle halfX by halfZ around its centre.
================
*/
type blockedStop struct {
	start, contact float64
	halfX, halfZ   float64
}

/*
================
strikeFromBlockedStop

Engages a war-time structure, lets every step past the contact clip there
(the movement lane's blocked stop), then reports whether the action tick
admits a swing (0xB245 payload[0] == 1). An admitted swing must come
without a released command (0xB2CD, pushed or in a tick burst); a refused
one with it.
================
*/
func strikeFromBlockedStop(t *testing.T, stop blockedStop) bool {
	t.Helper()
	rt, clock, c, structure := newCombatTestRuntimeMonsterTuned(t, 100000, 1, 1, func(ref *monster.MonsterRef) {
		ref.Structure, ref.TidWord = true, structureTestTidWord
		ref.BodyRadius = 0
	})
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.StructureFootingDistance = func(centre, at simulation.Spawn, _ string) (float64, bool) {
		dx := math.Max(0, math.Abs(at.X-centre.X)-stop.halfX)
		dz := math.Max(0, math.Abs(at.Z-centre.Z)-stop.halfZ)
		return math.Hypot(dx, dz), true
	}
	structureX := rt.monsterSpawn(testDivision, structure.Gid, clock.NowMs()).X
	contactX := structureX - stop.contact
	*c.World.Spawn.X = structureX - stop.start
	rt.Worlds.ConfigureGroundWalk(simulation.GroundWalkConfig{
		Now: clock.NowMs,
		Step: func(_ simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavOwner, bool) {
			if to.X <= contactX {
				return to, owner, false
			}
			to.X = contactX
			return to, owner, true
		},
	})
	var pushed []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { pushed = append(pushed, frames...) }

	out := rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: structure.Gid}.Encode())
	if _, walked := findFrame(out.Frames, simulation.OpMovementAck); !walked {
		t.Fatalf("no approach toward the structure: %+v (%s)", out.Frames, out.DiagnosticRefusal)
	}
	intents := rt.combatIntentSnapshot()
	if len(intents) != 1 || !intents[0].HasApproach || intents[0].ApproachMovementRevision == 0 {
		t.Fatalf("approach intent = %+v", intents)
	}

	// The walk rests at the contact, and movement reports the blocked stop.
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn.X, w.MoveSegment, w.Ground = contactX, nil, nil
	})
	*c.World.Spawn.X = contactX
	rt.RetireGroundApproach(testDivision, c.Name, intents[0].ApproachMovementRevision)

	swung := false
	for tick := 1; tick <= 20 && !swung; tick++ {
		for _, burst := range rt.TickHook()(clock.At(time.Duration(tick) * 100 * time.Millisecond).UnixMilli()) {
			for _, frame := range burst.Frames {
				swung = swung || frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) > 0 && frame.Payload[0] == 1
				if frame.Opcode == wire.OpActionState {
					pushed = append(pushed, wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
				}
			}
		}
	}
	state, released := findFrame(pushed, wire.OpActionState)
	if released == swung {
		t.Fatalf("swing %v with release %v (%x): one ends the command, never both or neither", swung, released, state.Payload)
	}
	return swung
}

/*
================
TestShippedStructuresHaveACombatSpacing

The shipped structure rows carry a zero body radius (Jangan's gate among
them), and every structure the loader keeps must still give a player's
attack a valid combat spacing (#5386).
================
*/
func TestShippedStructuresHaveACombatSpacing(t *testing.T) {
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	structures := 0
	for _, ref := range template.Refs {
		if !ref.Structure {
			continue
		}
		structures++
		if ref.Codename == "STRUCTURE_BIG_GATE_JA_01" && ref.BodyRadius != 0 {
			t.Errorf("%s body radius %v, want the shipped 0", ref.Codename, ref.BodyRadius)
		}
		spacing := simulation.CombatSpacing{ActorBodyRadius: 5, TargetBodyRadius: simulation.BodyRadius(ref.BodyRadius), ActionReach: 6}
		if !spacing.Valid() {
			t.Errorf("%s (body radius %v) gives no combat spacing", ref.Codename, ref.BodyRadius)
		}
	}
	if structures == 0 {
		t.Fatal("no structure rows loaded")
	}
}
