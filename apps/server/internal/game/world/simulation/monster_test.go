package simulation

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

// The monster create row is the shared bionic spawn tail (byte-identical
// in SHAPE to the NPC row: pos block, standing movement block, speeds,
// per-monster f32 scale denom, mastery 0, name mask 1 + name) plus exactly one
// trailing rarity byte (client CICMonster_DeserializeSpawnPacket @0x861b74) - and NOTHING else: no HP,
// no level (those are post-spawn 0x33A6). Field offsets follow the
// prior-board SCOUT-M2 byte map; the layout re-pin is tracked on the
// monster-live board.
func TestBuildMonsterCreateRowShape(t *testing.T) {
	def := MonsterDef{
		RefObjID:   1933,
		TidWord:    0x00C6,
		Codename:   "MOB_CH_MANGNYANG",
		Name:       "MOB_CH_MANGNYANG",
		WalkSpeed:  8,
		RunSpeed:   22,
		ScaleDenom: 100,
		Rarity:     4,
	}
	spawn := Spawn{RegionID: 25258, X: 812.68, Y: 75.08, Z: 392.90, Angle: 0x1234}
	gid := uint32(400001)

	row := BuildMonsterCreateRow(def, gid, spawn)

	// Fixed prefix: u32 refObjID, u32 gid, u16 region, f32 x/y/z, u16
	// heading.
	if got := binary.LittleEndian.Uint32(row[0:4]); got != 1933 {
		t.Fatalf("refObjID = %d, want 1933", got)
	}
	if got := binary.LittleEndian.Uint32(row[4:8]); got != gid {
		t.Fatalf("gid = %d, want %d", got, gid)
	}
	if got := binary.LittleEndian.Uint16(row[8:10]); got != 25258 {
		t.Fatalf("region = %d, want 25258", got)
	}
	if got := math.Float32frombits(binary.LittleEndian.Uint32(row[10:14])); got != float32(812.68) {
		t.Fatalf("x = %v, want 812.68", got)
	}
	if got := binary.LittleEndian.Uint16(row[22:24]); got != 0x1234 {
		t.Fatalf("heading word = %#04x, want 0x1234", got)
	}
	// Standing movement block: moveMode 0, speedIndex 2 (the WALK
	// channel - BUG-7 speed-half fix; the prior-wave 1/run made the
	// client integrate walk-timed goals at run speed), rotation flag 0,
	// standing heading word.
	if row[24] != 0 || row[25] != MonsterSpawnSpeedChannel || row[26] != 0 {
		t.Fatalf("movement block = % X, want 00 02 00", row[24:27])
	}
	if got := binary.LittleEndian.Uint16(row[27:29]); got != 0x1234 {
		t.Fatalf("standing heading = %#04x, want 0x1234", got)
	}
	// Scalars: motion/movement/life 0, then the PER-MONSTER speeds (not
	// the 20/50 NPC fixture pair) and the f32 scale denom 100.
	if row[29] != 0 || row[30] != 0 || row[31] != 0 {
		t.Fatalf("motion/movement/life = % X, want 00 00 00", row[29:32])
	}
	if got := math.Float32frombits(binary.LittleEndian.Uint32(row[32:36])); got != 8 {
		t.Fatalf("walk speed = %v, want 8", got)
	}
	if got := math.Float32frombits(binary.LittleEndian.Uint32(row[36:40])); got != 22 {
		t.Fatalf("run speed = %v, want 22", got)
	}
	if got := math.Float32frombits(binary.LittleEndian.Uint32(row[40:44])); got != 100 {
		t.Fatalf("scale denom = %v, want f32 100 (an integer write loads as a denormal)", got)
	}
	// Mastery count 0, name mask 1, u16 name length + bytes.
	if row[44] != 0 || row[45] != 1 {
		t.Fatalf("mastery/nameMask = % X, want 00 01", row[44:46])
	}
	name := []byte(def.Name)
	if got := binary.LittleEndian.Uint16(row[46:48]); got != uint16(len(name)) {
		t.Fatalf("name length = %d, want %d", got, len(name))
	}
	if !bytes.Equal(row[48:48+len(name)], name) {
		t.Fatalf("name bytes = %q, want %q", row[48:48+len(name)], name)
	}
	// The monster tail: ONE rarity byte, then end-of-row.
	rarityAt := 48 + len(name)
	if row[rarityAt] != def.Rarity {
		t.Fatalf("rarity = %d, want authored %d", row[rarityAt], def.Rarity)
	}
	if len(row) != rarityAt+1 {
		t.Fatalf("row length = %d, want %d (no HP/level bytes after rarity)", len(row), rarityAt+1)
	}
}

// The monster row differs from the NPC row ONLY in its inputs and the
// rarity tail: same builder shape, so a shared-tail regression in one is
// caught by the other's parity vectors.
func TestMonsterRowMatchesNpcRowThroughSharedTail(t *testing.T) {
	def := MonsterDef{RefObjID: 7495, Name: "Weapon Trader Balbardo", WalkSpeed: WalkSpeed, RunSpeed: RunSpeed, ScaleDenom: 100}
	npc := NpcDef{ObjectID: 200001, RefObjID: 7495, TidWord: 0x0146, Codename: "NPC_EU_SMITH", Name: "Weapon Trader Balbardo"}
	anchor := Spawn{RegionID: 25511, X: 941.5, Y: 7.2, Z: 1417.2}

	npcRow := BuildNpcCreateRow(npc, anchor)
	// The NPC builder derives gid + offsets position by (+8,+5); feed the
	// monster builder the SAME derived values so the shared tail must be
	// byte-identical EXCEPT the two intentional divergences: the +25
	// speed-channel byte (monster ships walk=2, the NPC fixture ships 1)
	// and the rarity tail.
	monsterRow := BuildMonsterCreateRow(def, npc.ObjectID, Spawn{
		RegionID: anchor.RegionID,
		X:        anchor.X + 8,
		Y:        anchor.Y,
		Z:        anchor.Z + 5,
	})

	expected := append([]byte(nil), npcRow...)
	expected[25] = MonsterSpawnSpeedChannel
	if !bytes.Equal(monsterRow[:len(monsterRow)-1], expected) {
		t.Fatal("monster row (minus rarity tail) diverges from the NPC shared bionic tail beyond the speed-channel byte")
	}
	if monsterRow[len(monsterRow)-1] != MonsterRarityNormal {
		t.Fatal("monster row does not end with the rarity byte")
	}
}

func TestBuildMonsterCreateRowUsesPerMonsterScale(t *testing.T) {
	row := BuildMonsterCreateRow(MonsterDef{
		RefObjID:   7550,
		Name:       "MOB_SCALE_CANARY",
		WalkSpeed:  8,
		RunSpeed:   22,
		ScaleDenom: 135,
	}, 400001, Spawn{})

	if got := math.Float32frombits(binary.LittleEndian.Uint32(row[40:44])); got != 135 {
		t.Fatalf("scale denom = %v, want the monster's characterdata value 135", got)
	}
}

/*
================
TestStructureRowFollowsCICATStructOrder

client 4FA0B0: RefObjID, HP, RefEventStructID, state, then the shared object
block, the name, and a headquarters' guild.
================
*/
func TestStructureRowFollowsCICATStructOrder(t *testing.T) {
	def := MonsterDef{RefObjID: 19553, Structure: true, CurrentHP: 1170000, EventStructID: 84, StructureState: 4, Name: "Stone", ScaleDenom: 100}
	row := BuildStructureCreateRow(def, 7, Spawn{RegionID: 17991, X: 849, Z: 1065})
	head := []byte{0x61, 0x4c, 0, 0, 0x50, 0xda, 0x11, 0, 84, 0, 0, 0, 4, 0, 7, 0, 0, 0}
	if !bytes.Equal(row[:len(head)], head) {
		t.Fatalf("row head %x", row[:len(head)])
	}
	if !bytes.HasSuffix(row, append([]byte{0, 1, 5, 0}, "Stone"...)) {
		t.Fatalf("row tail %x", row[len(row)-10:])
	}
	def.TypeID4 = 5
	if headquarters := BuildStructureCreateRow(def, 7, Spawn{RegionID: 17991}); !bytes.HasSuffix(headquarters, append([]byte("Stone"), 0, 0, 0, 0)) {
		t.Fatalf("an unowned headquarters row ends %x, want guild 0 and no name", headquarters[len(headquarters)-9:])
	}
	// client 4FA266: a nonzero guild id is followed by the guild's name.
	def.OwnerGuildID, def.OwnerGuildName = 0x0102, "Ramparts"
	owned := BuildStructureCreateRow(def, 7, Spawn{RegionID: 17991})
	tail := append(append([]byte("Stone"), 0x02, 0x01, 0, 0, 8, 0), "Ramparts"...)
	if !bytes.HasSuffix(owned, tail) {
		t.Fatalf("a camp's row ends %x, want %x", owned[len(owned)-len(tail):], tail)
	}
}

/*
================
TestStructureRowKeepsDungeonDoorwayPosition

A dungeon structure's row carries the signed dungeon-frame position the
client reads verbatim (852F80; 853B20 adds no dungeon offset), so the
Flame Mountain big gates decode at their doorways: the objectstring
placements of POS_STRUCTURE_GOD_BIG_GATE_FLAME_1..2 (v1.696
navmesh/objectstring.ifo; the room meshes name their doorway cells
pos_structure_god_big_gate_flame_N_r<yaw>). Both placements hold
negative coordinates the outdoor unsigned clamp used to zero, drawing
the gates at the region origin instead (#5257). Gate 1's placement
stands under nine units from the point #5254's headless check stopped
a walker at the shut gate (1508.8, -3926.1).
================
*/
func TestStructureRowKeepsDungeonDoorwayPosition(t *testing.T) {
	def := MonsterDef{RefObjID: 19560, Structure: true, CurrentHP: 2000, EventStructID: 1, TypeID4: 4, Name: "Gate", ScaleDenom: 100}
	for _, gate := range []Spawn{
		{RegionID: 0x8012, X: 1504.269, Y: 176.974, Z: -3918.575},
		{RegionID: 0x8012, X: -4315.664, Y: 176.976, Z: -7939.396},
	} {
		row := BuildStructureCreateRow(def, 7, gate)
		region := binary.LittleEndian.Uint16(row[18:20])
		x := math.Float32frombits(binary.LittleEndian.Uint32(row[20:24]))
		y := math.Float32frombits(binary.LittleEndian.Uint32(row[24:28]))
		z := math.Float32frombits(binary.LittleEndian.Uint32(row[28:32]))
		if region != gate.RegionID || x != float32(gate.X) || y != float32(gate.Y) || z != float32(gate.Z) {
			t.Fatalf("decoded pose region %#x (%v, %v, %v), want the authored (%v, %v, %v) in %#x",
				region, x, y, z, gate.X, gate.Y, gate.Z, gate.RegionID)
		}
	}
}

/*
================
TestTradeNpcRowEndsWithItsVariant

The retail server's spawn writer appends the equipment variant after the
spawn grade for a thief (TID4 2) or hunter (TID4 3) only; the client's
client 861B00 reads it by the same word.
================
*/
func TestTradeNpcRowEndsWithItsVariant(t *testing.T) {
	for _, tc := range []struct {
		tid4 uint8
		tail []byte
	}{
		{1, []byte{'b', MonsterRarityNormal}},
		{2, []byte{'b', MonsterRarityNormal, 9}},
		{3, []byte{'b', MonsterRarityNormal, 9}},
	} {
		instance := monster.Instance{Gid: 7, Ref: monster.MonsterRef{RefObjID: 1, TidWord: 0x00C6, TypeID4: tc.tid4, Codename: "MOB_THIEF_NPC_1", Name: "Thieb", ScaleDenom: 100}, TradeVariant: 9, CurrentHP: 1}
		row := BuildMonsterCreateRow(MonsterWireDefFromInstance(instance, 0), 7, Spawn{RegionID: 1})
		if !bytes.HasSuffix(row, tc.tail) {
			t.Errorf("TID4 %d row tail %x, want %x", tc.tid4, row[len(row)-3:], tc.tail)
		}
	}
}

/*
================
TestMonsterBodyStatusRidesTheSpawnRow

A monster's body mode is the byte after its life and motion states (the
client reads it into +0x460 and applies it at spawn, client 0x4F3B8B),
from the instance through the wire def; zero for an ordinary monster.
================
*/
func TestMonsterBodyStatusRidesTheSpawnRow(t *testing.T) {
	const bodyByte = 31
	box := monster.Instance{Ref: monster.MonsterRef{RefObjID: 2, MaxHP: 1000}, CurrentHP: 1000, BodyStatus: 2}
	spawn := Spawn{RegionID: 25258, X: 812, Y: 75, Z: 392}
	if row := BuildMonsterCreateRow(MonsterWireDefFromInstance(box, 0), 400001, spawn); row[bodyByte] != 2 {
		t.Fatalf("the untouchable box spawns with body byte %d", row[bodyByte])
	}
	box.BodyStatus = 0
	if row := BuildMonsterCreateRow(MonsterWireDefFromInstance(box, 0), 400001, spawn); row[bodyByte] != 0 {
		t.Fatalf("an ordinary monster spawns with body byte %d", row[bodyByte])
	}
}

/*
================
TestMonsterCreateRowPublishesNoAttackForSceneryOnly

Inert scenery (the Magic POP summon flowers) publishes the client's
attack-flags word as zero, so no attack cursor or engage is offered for
it. A protected body mode (2 through 4, the Pandora box) keeps the word it
always had: its refusal is the direct attack's 0x3020, not a spawn flag,
so no existing monster changes.
================
*/
func TestMonsterCreateRowPublishesNoAttackForSceneryOnly(t *testing.T) {
	scenery := monster.Instance{
		Gid: 400002, CurrentHP: 100, BodyStatus: 2, InertScenery: true,
		Ref: monster.MonsterRef{RefObjID: 42, Codename: "STRUCTURE_SUMMON_FLOWER_02", Name: "Flower", MaxHP: 100},
	}
	def := MonsterWireDefFromInstance(scenery, 0)
	if !def.NoAttack {
		t.Fatal("inert scenery did not publish the no-attack word")
	}
	row := BuildMonsterCreateRow(def, 400002, Spawn{RegionID: 0x655e, X: 10, Y: 20, Z: 30})
	if row[45] != 3 {
		t.Fatalf("name mask = %#x, want 3 (name + attack flags)", row[45])
	}
	name := []byte(def.Name)
	flagsAt := 48 + len(name)
	if got := binary.LittleEndian.Uint32(row[flagsAt : flagsAt+4]); got != 0 {
		t.Fatalf("attack flags = %#x, want 0", got)
	}
	if row[flagsAt+4] != def.Rarity || len(row) != flagsAt+5 {
		t.Fatalf("row after the attack flags = % X, want the rarity byte alone", row[flagsAt:])
	}

	// A protected body mode that is not scenery keeps the native shape.
	box := monster.Instance{
		Ref:       monster.MonsterRef{RefObjID: 2, MaxHP: 1000, Codename: "MOB_EVENT_PANDORA"},
		CurrentHP: 1000, BodyStatus: 2,
	}
	boxRow := BuildMonsterCreateRow(MonsterWireDefFromInstance(box, 0), 400003, Spawn{RegionID: 0x655e})
	if boxRow[45] != 1 {
		t.Fatalf("the box's name mask = %#x, want the native 1", boxRow[45])
	}
	// An ordinary monster keeps it too.
	plain := monster.Instance{
		Gid: 400004, CurrentHP: 100,
		Ref: monster.MonsterRef{RefObjID: 43, Codename: "MOB_CH_MANGNYANG", Name: "Mangyang", MaxHP: 100},
	}
	if MonsterWireDefFromInstance(plain, 0).NoAttack {
		t.Fatal("an ordinary monster published the no-attack word")
	}
}

/*
================
TestLevelZeroStructureSpawnsAlive

A level-0 fortress base (STRUCTURE_BIG_DEFENSIVE_POSITION_00, characterdata
MaxHP 0) stands with no hit points by design. The v1.188 server enters the
dead life state only through its normal or siege death processing, which a
registered base never passes, so its spawn row stays alive. A corpse (hit
points gone from a positive maximum) still publishes dead.
================
*/
func TestLevelZeroStructureSpawnsAlive(t *testing.T) {
	base := monster.Instance{
		Gid: 400010,
		Ref: monster.MonsterRef{RefObjID: 22528, Codename: "STRUCTURE_BIG_DEFENSIVE_POSITION_00", Structure: true},
	}
	if def := MonsterWireDefFromInstance(base, 0); def.LifeState == wire.LifeStateDead {
		t.Fatal("a level-0 base with no hit points spawned dead")
	}
	corpse := monster.Instance{
		Gid: 400011,
		Ref: monster.MonsterRef{RefObjID: 43, Codename: "MOB_CH_MANGNYANG", Name: "Mangyang", MaxHP: 100},
	}
	if def := MonsterWireDefFromInstance(corpse, 0); def.LifeState != wire.LifeStateDead {
		t.Fatalf("a corpse spawned with life state %d, want dead", def.LifeState)
	}
}

/*
================
TestArenaScaledSpawnStats
================
*/
func TestArenaScaledSpawnStats(t *testing.T) {
	m := monster.Instance{Gid: 400001, Arena: true, Ref: monster.MonsterRef{LevelClampAttackScale: 1.08, RefObjID: 1933, Level: 104, MaxHP: 29751}}
	def := MonsterWireDefFromInstance(m, 0)
	def.Name = ""
	row := BuildMonsterCreateRow(def, m.Gid, Spawn{RegionID: 32777})
	if len(row) != 54 || row[45] != 5 || row[48] != 104 || binary.LittleEndian.Uint32(row[49:]) != 29751 {
		t.Fatalf("bad scaled spawn %x", row)
	}
	m.Arena = false
	def = MonsterWireDefFromInstance(m, 0)
	if def.ArenaLevel != 0 || def.ArenaMaxHP != 0 {
		t.Fatal("native row got arena stats")
	}
}
