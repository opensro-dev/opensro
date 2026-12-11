/*
===========================================================================

skillcooldown_test.go - world entry restores surviving server reuse deadlines

Test the real bootstrap and its JSON, including shared-group precedence,
learned upgrades, exact expiry and preservation of the stored deadlines.

===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

/*
================
TestBootstrapRestoresSkillCooldownsWithoutRestartingThem
================
*/
func TestBootstrapRestoresSkillCooldownsWithoutRestartingThem(t *testing.T) {
	character := chinaSpearman()
	character.Skills = []uint32{5, 4, 3, 2, 1, 99}
	character.OffensiveSkillCooldowns = map[uint32]int64{1: 181000, 2: 999999, 3: 999999, 4: 1000, 5: 999999}
	character.SharedSkillCooldowns = map[uint8]int64{7: 61000}
	before := character.Snapshot()
	deps := testDeps(character)
	deps.Now = func() time.Time { return time.UnixMilli(1000) }
	deps.Skills = fakeSeedSkills{
		"flying":  {ID: 1, Codename: "SKILL_CH_TEST_FLYING", Group: 1, CoolTimeMs: 180000},
		"shared":  {ID: 2, Codename: "SKILL_CH_TEST_SHARED", Group: 2, CoolTimeGroup: 7, CoolTimeMs: 90000},
		"absent":  {ID: 3, Codename: "SKILL_CH_TEST_ABSENT", Group: 3, CoolTimeGroup: 8, CoolTimeMs: 90000},
		"expired": {ID: 4, Codename: "SKILL_CH_TEST_EXPIRED", Group: 4, CoolTimeMs: 90000},
		"zero":    {ID: 5, Codename: "SKILL_CH_TEST_ZERO", Group: 5, CoolTimeMs: 0},
	}
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	if result.NativeResult != nativeResultSuccess {
		t.Fatalf("bootstrap refused: %+v", result)
	}
	want := []EntrySkillCooldown{
		{Skill: 1, RemainingMs: 180000, DurationMs: 180000},
		{Skill: 2, RemainingMs: 60000, DurationMs: 90000},
	}
	if !reflect.DeepEqual(result.SkillCooldowns, want) {
		t.Fatalf("entry cooldowns %+v, want %+v", result.SkillCooldowns, want)
	}
	data, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		ProtocolVersion int                  `json:"protocolVersion"`
		SkillCooldowns  []EntrySkillCooldown `json:"skillCooldowns"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.ProtocolVersion != BootstrapProtocolVersion || !reflect.DeepEqual(decoded.SkillCooldowns, want) {
		t.Fatalf("JSON cooldown contract %+v", decoded)
	}
	if !reflect.DeepEqual(character.OffensiveSkillCooldowns, before.OffensiveSkillCooldowns) ||
		!reflect.DeepEqual(character.SharedSkillCooldowns, before.SharedSkillCooldowns) {
		t.Fatal("bootstrap changed authority deadlines")
	}
	deps.Now = func() time.Time { return time.UnixMilli(181000) }
	result = Build(deps, BootstrapRequest{CharacterName: character.Name})
	if result.NativeResult != nativeResultSuccess || len(result.SkillCooldowns) != 0 {
		t.Fatalf("exact deadline did not expire: %+v", result)
	}
}

/*
================
TestBootstrapCooldownGroupSurvivesLearnedUpgrade
================
*/
func TestBootstrapCooldownGroupSurvivesLearnedUpgrade(t *testing.T) {
	character := chinaSpearman()
	character.Skills = []uint32{2}
	character.OffensiveSkillCooldowns = map[uint32]int64{10: 181000}
	deps := testDeps(character)
	deps.Now = func() time.Time { return time.UnixMilli(61000) }
	deps.Skills = fakeSeedSkills{"upgrade": {ID: 2, Codename: "SKILL_CH_TEST_UPGRADE", Group: 10, CoolTimeMs: 180000}}
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	want := []EntrySkillCooldown{{Skill: 2, RemainingMs: 120000, DurationMs: 180000}}
	if result.NativeResult != nativeResultSuccess || !reflect.DeepEqual(result.SkillCooldowns, want) {
		t.Fatalf("learned upgrade lost reuse deadline: %+v", result)
	}
}

/*
================
TestBootstrapCooldownsOnlyProjectClientCatalogueSkills

A granted skill without UI still owns server reuse, but sending its timer
would make the client's strict catalogue lookup refuse the entire entry.
================
*/
func TestBootstrapCooldownsOnlyProjectClientCatalogueSkills(t *testing.T) {
	skills := &TextdataSkills{}
	skills.once.Do(func() {})
	for _, row := range []SkillRow{
		{ID: 1, Codename: "SKILL_MONSTER_HIDDEN", Group: 10, CoolTimeGroup: 7, CoolTimeMs: 60000},
		{ID: 2, Codename: "SKILL_CH_RESTORE_TEST", Group: 20, CoolTimeGroup: 7, CoolTimeMs: 60000},
		{ID: 3, Codename: "SKILL_EU_RESTORE_TEST", Group: 30, CoolTimeMs: 60000},
		{ID: 4, Codename: "SKILL_MONSTER_ICON", Icon: "icon.ddj", Group: 40, CoolTimeMs: 60000},
	} {
		skills.rows.set(row.ID, row)
	}
	character := chinaSpearman()
	character.Skills = []uint32{1, 2, 3, 4}
	character.OffensiveSkillCooldowns = map[uint32]int64{30: 61000, 40: 61000}
	character.SharedSkillCooldowns = map[uint8]int64{7: 61000}
	before := character.Snapshot()
	deps := testDeps(character)
	deps.Skills = skills
	deps.Now = func() time.Time { return time.UnixMilli(1000) }
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	want := []EntrySkillCooldown{
		{Skill: 2, RemainingMs: 60000, DurationMs: 60000},
		{Skill: 3, RemainingMs: 60000, DurationMs: 60000},
		{Skill: 4, RemainingMs: 60000, DurationMs: 60000},
	}
	if result.NativeResult != nativeResultSuccess || !reflect.DeepEqual(result.SkillCooldowns, want) {
		t.Fatalf("non-catalogue cooldown reached entry: %+v", result.SkillCooldowns)
	}
	ui := map[uint32]bool{}
	for _, row := range result.RefSkillSnapshot {
		ui[row.ID] = row.UI != nil
	}
	for _, row := range result.SkillCooldowns {
		if !ui[row.Skill] {
			t.Fatalf("cooldown skill %d has no client metadata", row.Skill)
		}
	}
	if !reflect.DeepEqual(character.OffensiveSkillCooldowns, before.OffensiveSkillCooldowns) ||
		!reflect.DeepEqual(character.SharedSkillCooldowns, before.SharedSkillCooldowns) {
		t.Fatal("projection discarded a hidden skill's authoritative deadline")
	}
}

/*
================
TestBootstrapRestoresRunningItemCooldownGroups
================
*/
func TestBootstrapRestoresRunningItemCooldownGroups(t *testing.T) {
	character := chinaSpearman()
	character.ItemGroupCooldowns = map[uint32]int64{0xc9: 1201000, 7: 1000, 9: 500, 0: 5000}
	// Group-0 clocks are per item reference (#5326): a running camp manual
	// (19230) and shock bomb (19233) each come back with their reference.
	character.ItemRefCooldowns = map[uint32]int64{19233: 300000, 19230: 1801000, 19231: 900}
	deps := testDeps(character)
	deps.Now = func() time.Time { return time.UnixMilli(1000) }
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	if result.NativeResult != nativeResultSuccess {
		t.Fatalf("bootstrap refused: %+v", result)
	}
	want := []EntryItemCooldown{
		{RefObjID: 19230, RemainingMs: 1800000},
		{RefObjID: 19233, RemainingMs: 299000},
		{Group: 0xc9, RemainingMs: 1200000},
	}
	if !reflect.DeepEqual(result.ItemCooldowns, want) {
		t.Fatalf("entry item cooldowns %+v, want %+v (an ended group is not restored)", result.ItemCooldowns, want)
	}
}

/*
================
TestBootstrapRestoresLentSpiritSkillCooldowns

Port-only (SRO_NASRUN, #4384): a worn Spirit's skill is not learned, but a
reconnect inside its timer must still show the sweep, as the server keeps
refusing the cast until the group's deadline.
================
*/
func TestBootstrapRestoresLentSpiritSkillCooldowns(t *testing.T) {
	character := chinaSpearman()
	character.Skills = nil
	character.OffensiveSkillCooldowns = map[uint32]int64{880: 1801000}
	deps := testDeps(character)
	deps.Now = func() time.Time { return time.UnixMilli(1000) }
	deps.Skills = fakeSeedSkills{
		"spirit": {ID: 31275, Codename: "SKILL_MALL_NASRUN_ECCENTRICDEMON_01", Icon: "skill/nasrun.ddj", Group: 880, CoolTimeMs: 1800000},
	}
	deps.SpiritSkills = func(string, *Character) []uint32 { return []uint32{31275} }
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	want := []EntrySkillCooldown{{Skill: 31275, RemainingMs: 1800000, DurationMs: 1800000}}
	if result.NativeResult != nativeResultSuccess || !reflect.DeepEqual(result.SkillCooldowns, want) {
		t.Fatalf("lent cooldowns %+v, want %+v", result.SkillCooldowns, want)
	}
	deps.SpiritSkills = nil
	if result = Build(deps, BootstrapRequest{CharacterName: character.Name}); len(result.SkillCooldowns) != 0 {
		t.Fatalf("an unworn Spirit's timer leaked: %+v", result.SkillCooldowns)
	}
}

/*
================
TestBootstrapNamesTheSpiritSocketSwitch

Port-only (SRO_NASRUN, #5933): with the switch on, the entry names the
spirit skills field even when no Spirit lends any, so the client can
follow the switch and lay out the fifth avatar socket; off, the field
stays absent and the entry is the native one.
================
*/
func TestBootstrapNamesTheSpiritSocketSwitch(t *testing.T) {
	character := chinaSpearman()
	deps := testDeps(character)
	if result := Build(deps, BootstrapRequest{CharacterName: character.Name}); result.SpiritSkills != nil {
		t.Fatalf("switch off named skills: %+v", result.SpiritSkills)
	}
	deps.SpiritSocket = true
	result := Build(deps, BootstrapRequest{CharacterName: character.Name})
	if result.SpiritSkills == nil || len(result.SpiritSkills) != 0 {
		t.Fatalf("switch on lent nothing: %+v", result.SpiritSkills)
	}
	deps.SpiritSkills = func(string, *Character) []uint32 { return []uint32{31275} }
	if result = Build(deps, BootstrapRequest{CharacterName: character.Name}); !reflect.DeepEqual(result.SpiritSkills, []uint32{31275}) {
		t.Fatalf("switch on lent: %+v", result.SpiritSkills)
	}
}

/*
================
encodedEntryFields

Each encoded view of an entry (the full envelope, the plain blob and the
reference blob) as its top-level JSON fields.
================
*/
func encodedEntryFields(t *testing.T, result *BootstrapResult) map[string]map[string]json.RawMessage {
	t.Helper()
	views := map[string]any{"full": result, "blob": result.blobView(), "reference": result.referenceBlobView()}
	out := map[string]map[string]json.RawMessage{}
	for name, view := range views {
		raw, err := json.Marshal(view)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		fields := map[string]json.RawMessage{}
		if err := json.Unmarshal(raw, &fields); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		out[name] = fields
	}
	return out
}

/*
================
TestEncodedEntryNamesTheSpiritSocketSwitch

The switch reaches the browser only as the encoded field: with it on and
nothing lent, every view carries "spiritSkills": [], which omitempty on
a plain slice dropped (#6207); off, the key stays absent.
================
*/
func TestEncodedEntryNamesTheSpiritSocketSwitch(t *testing.T) {
	character := chinaSpearman()
	deps := testDeps(character)
	off := Build(deps, BootstrapRequest{CharacterName: character.Name})
	for name, fields := range encodedEntryFields(t, off) {
		if _, ok := fields["spiritSkills"]; ok {
			t.Fatalf("%s: switch off named the field", name)
		}
	}
	deps.SpiritSocket = true
	on := Build(deps, BootstrapRequest{CharacterName: character.Name})
	for name, fields := range encodedEntryFields(t, on) {
		if got := string(fields["spiritSkills"]); got != "[]" {
			t.Fatalf("%s: switch on lent nothing encoded %q, want []", name, got)
		}
	}
}
