/*
===========================================================================

fortress_blessing_test.go - the fortress blessing at the manager (#4980)

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	blessTestDamageRow = uint32(1) // the Jangan physical damage row
	blessTestHitRow    = uint32(3) // the Jangan hit rate row
	blessTestHotanRow  = uint32(6)
	blessTestHotan     = uint32(3)
	blessTestGold      = int64(1_000_000)
	blessTestPoints    = uint32(4_000)
	blessTestDuration  = 1_800_000
	blessTestReuse     = 3_600_000
)

/*
================
blessTestSkill

One blessing as the parser reads its staged row: a self buff of its own
group, with the authored duration and reuse.
================
*/
func blessTestSkill(id, group uint32, codename string, states uint32) enterworld.SkillRow {
	return enterworld.SkillRow{
		ID: id, Group: group, Codename: codename, Level: 1,
		ActionHandler: enterworld.SkillActionPersistent, ActionKind: 1, SpawnToken: true,
		EffectDurationPresent: true, EffectDurationMs: blessTestDuration, CoolTimeMs: blessTestReuse,
		ReplacementPinned: true,
		Replacement: statuseffect.ReplacementDescriptor{
			Activity: 1, Category: 3, Group: group, Rank: 1, BasicCode: codename, Cbuf: true, PackedStates: states,
		},
		TimedEffect: enterworld.SkillTimedEffect{Pinned: true, ItemProgram: true, Persistent: true},
	}
}

/*
================
blessingFixture

The fortress-tax fixture with the switch on, the asker in the holder's
guild, both payers funded and the Jangan skills in the table.
================
*/
func blessingFixture(t *testing.T) *doorRuntime {
	t.Helper()
	t.Setenv(fortress.EnvFortressBless, "on")
	d := fortressTaxFixture(t)
	const janganCode, hotanCode = "FORTRESS_JANGAN", "FORTRESS_HOTAN"
	holdings := d.rt.Fortresses
	owner, _ := holdings.Get(testDivision, fortressTaxTestID)
	d.rt.Fortresses = fortress.New([]fortress.Catalog{{ID: fortressTaxTestID, CodeName: janganCode}, {ID: blessTestHotan, CodeName: hotanCode}})
	for _, id := range []uint32{fortressTaxTestID, blessTestHotan} {
		d.rt.Fortresses.Occupy(testDivision, id, owner.Holder())
	}
	standInFortressWorld(d.character)
	standTestNpc(d.rt, d.character, func(row simulation.NpcDef) bool { return row.ObjectID == fortressTaxTestNPC })
	record, ok := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if !ok {
		t.Fatal("the tax fixture's fortress is not served")
	}
	holder := record.Holder()
	d.character.GuildID = &holder
	skills := d.rt.deps.SkillData().(staticSkillSource)
	damage := blessTestSkill(36567, 935, "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01", 1118)
	damage.BuffModifiers.Dru, damage.BuffModifiers.DruWords = true, [2]uint32{11, 0}
	hit := blessTestSkill(36572, 940, "SKILL_FORT_BUFF_HIT_01", 14)
	hit.BuffModifiers.Hr, hit.BuffModifiers.HrRate = true, 60
	skills[damage.ID], skills[hit.ID] = damage, hit
	fundDungeonEntry(t, d, blessTestGold, blessTestPoints)
	return d
}

/*
================
askBlessing
================
*/
func askBlessing(d *doorRuntime, fortressID, row uint32) OpResult {
	payload := wire.NewWriter(13).U32(fortressTaxTestNPC).U8(siege.ActionBlessing).U32(fortressID).U32(row).Payload()
	return d.rt.HandleFortressInteraction(testDivision, d.character, payload)
}

/*
================
wantBlessingRefused

The fortress answer carries the code, and neither payer moved.
================
*/
func wantBlessingRefused(t *testing.T, d *doorRuntime, fortressID, row uint32, code uint8) {
	t.Helper()
	gold, points := dungeonBalances(t, d)
	want := []byte{siege.ActionBlessing, 2, code}
	if got := forgeReply(t, askBlessing(d, fortressID, row)); !bytes.Equal(got, want) {
		t.Fatalf("answer = %x, want %x", got, want)
	}
	if goldAfter, pointsAfter := dungeonBalances(t, d); goldAfter != gold || pointsAfter != points {
		t.Fatalf("a refusal charged: %d, %d; had %d, %d", goldAfter, pointsAfter, gold, points)
	}
}

/*
================
TestBlessingChargesBothAndBuffsTheAsker
================
*/
func TestBlessingChargesBothAndBuffsTheAsker(t *testing.T) {
	d := blessingFixture(t)
	out := askBlessing(d, fortressTaxTestID, blessTestDamageRow)
	if got := forgeReply(t, out); !bytes.Equal(got, []byte{siege.ActionBlessing, 1}) {
		t.Fatalf("answer = %x", got)
	}
	if gold, points := dungeonBalances(t, d); gold != 300_000 || points != 2_200 {
		t.Fatalf("balances = %d, %d; want 300000 and 2200", gold, points)
	}
	effects := d.rt.effects.Snapshot(testDivision, d.character.Name)
	if len(effects) != 1 || effects[0].SkillID != 36567 {
		t.Fatalf("effects = %+v, want the blessing alone", effects)
	}
	if len(d.character.TimedSkillJobs) != 1 {
		t.Fatal("the blessing has no persisted lifetime")
	}
	seen := map[uint16]bool{}
	for _, frame := range out.Frames {
		seen[frame.Opcode] = true
	}
	if !seen[wire.OpPointsUpdate] || !seen[guild.OpGuildUpdatePush] || len(out.Broadcast) == 0 {
		t.Fatalf("frames miss the gold, the guild points or the buff's announcement: %+v", out)
	}
	history := d.rt.Guilds.GuildGPHistory(testDivision, *d.character.GuildID)
	if len(history) != 1 || history[0].Amount != 1_800 || history[0].Category != domain.GuildGPHistoryEtc {
		t.Fatalf("GP history = %+v", history)
	}
}

/*
================
TestBlessingRefusals

Each refusal of the later handler, with nothing charged.
================
*/
func TestBlessingRefusals(t *testing.T) {
	for name, tc := range map[string]struct {
		arrange       func(*testing.T, *doorRuntime)
		fortress, row uint32
		code          uint8
	}{
		"unknown fortress":   {fortress: 999, row: blessTestDamageRow, code: fortressErrInvalid},
		"unknown blessing":   {fortress: fortressTaxTestID, row: 99, code: blessErrNoBlessing},
		"another fortress's": {fortress: fortressTaxTestID, row: blessTestHotanRow, code: fortressErrInvalid},
		// Everything about this one is in order but the manager's fortress.
		"Hotan's at Jangan": {fortress: blessTestHotan, row: blessTestHotanRow, code: fortressErrInvalid},
		"no fortress world": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: fortressErrInvalid,
			arrange: func(_ *testing.T, d *doorRuntime) {
				d.character.World = nil
				standTestNpc(d.rt, d.character, func(row simulation.NpcDef) bool { return row.ObjectID == fortressTaxTestNPC })
			}},
		"nobody holds it": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: blessErrNotHeld,
			arrange: func(_ *testing.T, d *doorRuntime) { d.rt.Fortresses.Occupy(testDivision, fortressTaxTestID, 0) }},
		"a stranger's guild": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: blessErrNotAlly,
			arrange: func(_ *testing.T, d *doorRuntime) { d.rt.Fortresses.Occupy(testDivision, fortressTaxTestID, 777) }},
		"gold short": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: blessErrGoldShort,
			arrange: func(t *testing.T, d *doorRuntime) { fundDungeonEntry(t, d, 699_999, blessTestPoints) }},
		"points short": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: blessErrPointsShort,
			arrange: func(t *testing.T, d *doorRuntime) { fundDungeonEntry(t, d, blessTestGold, 1_799) }},
		"the build has no skill": {fortress: fortressTaxTestID, row: blessTestDamageRow, code: blessErrNoBlessing,
			arrange: func(_ *testing.T, d *doorRuntime) { delete(d.rt.deps.SkillData().(staticSkillSource), 36567) }},
	} {
		t.Run(name, func(t *testing.T) {
			d := blessingFixture(t)
			if tc.arrange != nil {
				tc.arrange(t, d)
			}
			wantBlessingRefused(t, d, tc.fortress, tc.row, tc.code)
			if len(d.rt.effects.Snapshot(testDivision, d.character.Name)) != 0 {
				t.Fatal("a refused blessing landed")
			}
		})
	}
}

/*
================
TestBlessingOffIsAnUnknownFortress
================
*/
func TestBlessingOffIsAnUnknownFortress(t *testing.T) {
	d := blessingFixture(t)
	t.Setenv(fortress.EnvFortressBless, "off")
	wantBlessingRefused(t, d, fortressTaxTestID, blessTestDamageRow, fortressErrInvalid)
}

/*
================
TestBlessingWithoutAGuild
================
*/
func TestBlessingWithoutAGuild(t *testing.T) {
	d := blessingFixture(t)
	d.character.GuildID = nil
	want := []byte{siege.ActionBlessing, 2, blessErrNoGuild}
	if got := forgeReply(t, askBlessing(d, fortressTaxTestID, blessTestDamageRow)); !bytes.Equal(got, want) {
		t.Fatalf("answer = %x, want %x", got, want)
	}
}

/*
================
TestBlessingOneAtATimeThenReuse

A second blessing of any kind is refused while one runs, without a charge.
Once it is gone the same one waits for its reuse, and another does not.
================
*/
func TestBlessingOneAtATimeThenReuse(t *testing.T) {
	d := blessingFixture(t)
	askBlessing(d, fortressTaxTestID, blessTestDamageRow)
	gold, points := dungeonBalances(t, d)
	for _, row := range []uint32{blessTestDamageRow, blessTestHitRow} {
		out := askBlessing(d, fortressTaxTestID, row)
		want := offensiveRefusal(blessErrStacking).Frames
		if len(out.Frames) != len(want) || !bytes.Equal(out.Frames[0].Payload, want[0].Payload) {
			t.Fatalf("row %d while blessed = %+v, want %+v", row, out.Frames, want)
		}
	}
	if goldAfter, pointsAfter := dungeonBalances(t, d); goldAfter != gold || pointsAfter != points {
		t.Fatal("a stacked blessing charged")
	}

	d.rt.ForgetCharacter(testDivision, d.character.Name)
	d.rt.Selected.Set(testDivision, d.character.Name, fortressTaxTestNPC)
	wantBlessingRefused(t, d, fortressTaxTestID, blessTestDamageRow, blessErrReuse)
	if got := forgeReply(t, askBlessing(d, fortressTaxTestID, blessTestHitRow)); !bytes.Equal(got, []byte{siege.ActionBlessing, 1}) {
		t.Fatalf("another blessing after the first = %x", got)
	}
}

/*
================
TestBlessingThatDoesNotLandIsRefunded

A character already at the attached-effect limit cannot take the buff:
both payers get everything back and no reuse starts.
================
*/
func TestBlessingThatDoesNotLandIsRefunded(t *testing.T) {
	d := blessingFixture(t)
	skills := d.rt.deps.SkillData().(staticSkillSource)
	for i := range uint32(statuseffect.MaxAttachedEffectsPerCharacter) {
		filler := blessTestSkill(50_000+i, 5_000+i, "FILLER", 0)
		filler.Replacement.Cbuf = false
		skills[filler.ID] = filler
		d.rt.effects.ApplyReplacement(statuseffect.ReplacementApplication{
			Effect: statuseffect.Effect{DivisionID: testDivision, CharacterName: d.character.Name, SkillID: filler.ID,
				SkillGroup: filler.Group, InstanceToken: 9_000 + i, State: statuseffect.StateActive},
			Descriptors: fillerDescriptors(skills), CasterIsRecipient: true,
		})
	}
	if got := len(d.rt.effects.Snapshot(testDivision, d.character.Name)); got != statuseffect.MaxAttachedEffectsPerCharacter {
		t.Fatalf("fixture holds %d effects", got)
	}
	wantBlessingRefused(t, d, fortressTaxTestID, blessTestDamageRow, blessErrFailed)
	if skillCoolingDown(d.character, skills[36567], d.rt.Now().UnixMilli()) {
		t.Fatal("a refunded blessing started its reuse")
	}
}

/*
================
fillerDescriptors
================
*/
func fillerDescriptors(skills staticSkillSource) map[uint32]statuseffect.ReplacementDescriptor {
	descriptors := map[uint32]statuseffect.ReplacementDescriptor{}
	for id, row := range skills {
		descriptors[id] = row.Replacement
	}
	return descriptors
}

/*
================
TestBlessingAllyPaysFromTheirOwnGuild
================
*/
func TestBlessingAllyPaysFromTheirOwnGuild(t *testing.T) {
	d := blessingFixture(t)
	master := &enterworld.Character{Name: "BlessHolder"}
	if err := d.authority.CreateCharacter(testDivision, "holder-account", master); err != nil {
		t.Fatal(err)
	}
	holder, err := d.rt.Guilds.CreateGuild(testDivision, domain.GuildRecord{Name: "BlessHolders", Level: 1, GP: 5},
		domain.GuildMemberRecord{CharID: master.ID, JID: uint32(master.ID), Name: master.Name, Level: 1, RefObjID: 1907}, master)
	if err != nil {
		t.Fatal(err)
	}
	d.rt.Fortresses.Occupy(testDivision, fortressTaxTestID, holder)
	d.rt.Unions = union.New()
	if _, err := d.rt.Unions.Join(testDivision, holder, *d.character.GuildID); err != nil {
		t.Fatal(err)
	}
	if got := forgeReply(t, askBlessing(d, fortressTaxTestID, blessTestDamageRow)); !bytes.Equal(got, []byte{siege.ActionBlessing, 1}) {
		t.Fatalf("ally answer = %x", got)
	}
	if _, points := dungeonBalances(t, d); points != 2_200 {
		t.Fatalf("the ally's guild has %d points, want 2200", points)
	}
	if record, _ := d.rt.Guilds.GuildRecord(testDivision, holder); record.GP != 5 {
		t.Fatalf("the holder's guild paid: %d points", record.GP)
	}
}
