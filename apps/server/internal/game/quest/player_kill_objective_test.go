/*
===========================================================================

player_kill_objective_test.go - the Anubis player-kill objective (#5994)

The rule's job, level and region gates, the counter cap and the rule
validation.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

const playerKillTestRefID = 906

/*
================
playerKillTestRuntime

A runtime and one ObjectivePlayerKill quest counting Thief victims at
level 105 or higher in every Pharaoh Temple region.
================
*/
func playerKillTestRuntime(t *testing.T) (*Runtime, *Definition) {
	t.Helper()
	def := &Definition{QuestSpec: QuestSpec{
		Codename: "QNO_PLAYER_KILL_FIXTURE", Objective: ObjectivePlayerKill, KindByte: 1,
		KillCount: pharaohTemplePlayerKillCount,
		PlayerKill: &PlayerKillRule{Jobs: []uint8{domain.JobThief}, MinLevel: pharaohTempleMinLevel,
			Regions: pharaohTempleRegions()},
	}, RefID: playerKillTestRefID, ContentsSymbol: "SN_CON_QNO_PLAYER_KILL_FIXTURE_1"}
	defs := &Definitions{byRefID: map[uint32]*Definition{playerKillTestRefID: def},
		byCodename: map[string]*Definition{def.Codename: def}, ordered: []*Definition{def}}
	rt, err := NewRuntime(&enterworld.Deps{}, defs, nil, nil)
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	return rt, def
}

/*
================
TestPlayerKillObjectiveCountsMatchingVictims

Only a matching victim advances the count: a nonmatching job, a below-
level victim or a kill outside the temple is ignored. Twenty matching
kills complete the objective and the count stops there.
================
*/
func TestPlayerKillObjectiveCountsMatchingVictims(t *testing.T) {
	rt, def := playerKillTestRuntime(t)
	character := questCharacter()
	character.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, 0)}
	updater := rt.PlayerKillUpdater()
	temple := pharaohtemple.TempleRegionID

	for _, nonmatch := range []struct {
		name   string
		job    uint8
		level  int64
		region uint16
	}{
		{"trader job", domain.JobTrader, 105, temple},
		{"below level", domain.JobThief, 104, temple},
		{"outside temple", domain.JobThief, 105, 1},
		{"no job suit", 0, 105, temple},
	} {
		if frames, changed := updater(character, nonmatch.job, nonmatch.level, nonmatch.region); changed || len(frames) != 0 {
			t.Fatalf("%s counted a kill: %+v", nonmatch.name, frames)
		}
	}
	if progress := recordProgress(character.ActiveQuests[0]); progress != 0 {
		t.Fatalf("nonmatching victims moved the count to %d", progress)
	}
	for kill := 1; kill <= int(pharaohTemplePlayerKillCount); kill++ {
		frames, changed := updater(character, domain.JobThief, 105, temple)
		if !changed || len(frames) == 0 {
			t.Fatalf("kill %d sent no progress", kill)
		}
		record := character.ActiveQuests[0]
		if recordProgress(record) != uint32(kill) || objectiveMet(character, def, record) != (kill == int(pharaohTemplePlayerKillCount)) {
			t.Fatalf("after kill %d: progress %d met %v", kill, recordProgress(record), objectiveMet(character, def, record))
		}
	}
	if frames, changed := updater(character, domain.JobThief, 105, temple); changed || len(frames) != 0 {
		t.Fatal("a kill past the objective sent progress again")
	}
	if recordProgress(character.ActiveQuests[0]) != pharaohTemplePlayerKillCount {
		t.Fatal("the count moved past the objective")
	}
}

/*
================
TestPlayerKillObjectiveCountsEveryTempleRegion

The rule's region set admits every Pharaoh Temple region, main Temple and
all six sanctums alike, and a victim at exactly the minimum level counts.
================
*/
func TestPlayerKillObjectiveCountsEveryTempleRegion(t *testing.T) {
	for _, dungeon := range pharaohtemple.Dungeons() {
		rt, def := playerKillTestRuntime(t)
		character := questCharacter()
		character.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, 0)}
		if _, changed := rt.PlayerKillUpdater()(character, domain.JobThief, int64(pharaohTempleMinLevel), dungeon.Region); !changed {
			t.Errorf("region %#x (%s) did not count", dungeon.Region, dungeon.Name)
		}
	}
}

/*
================
playerKillRealRuntime

A runtime holding the real QNO_SD_GU_008 (Trader line) and QNO_SD_GU_014
(Hunter line) specs, both asking for Thief victims.
================
*/
func playerKillRealRuntime(t *testing.T) (*Runtime, *Definition, *Definition) {
	t.Helper()
	specs := map[string]QuestSpec{}
	for _, spec := range pharaohTempleQuestSpecs {
		specs[spec.Codename] = spec
	}
	traderSpec, traderOK := specs["QNO_SD_GU_008"]
	hunterSpec, hunterOK := specs["QNO_SD_GU_014"]
	if !traderOK || !hunterOK {
		t.Fatal("the real Anubis player-kill specs are missing")
	}
	defs := []*Definition{
		{QuestSpec: traderSpec, RefID: 907, Level: pharaohTempleMinLevel,
			ContentsSymbol: "SN_CON_QNO_SD_GU_008_1", TitleSymbol: "SN_QNO_SD_GU_008"},
		{QuestSpec: hunterSpec, RefID: 908, Level: pharaohTempleMinLevel,
			ContentsSymbol: "SN_CON_QNO_SD_GU_014_1", TitleSymbol: "SN_QNO_SD_GU_014"},
	}
	byRefID := map[uint32]*Definition{}
	byCodename := map[string]*Definition{}
	for _, def := range defs {
		byRefID[def.RefID] = def
		byCodename[def.Codename] = def
	}
	definitions := &Definitions{byRefID: byRefID, byCodename: byCodename, ordered: defs}
	grant := func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool) { return nil, true }
	skill := func(*enterworld.Character, int64) ([]wire.Frame, bool) { return nil, true }
	rt, err := NewRuntime(&enterworld.Deps{}, definitions, grant, skill)
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	return rt, defs[0], defs[1]
}

/*
================
playerKillSetSuit

Dress or undress a character's job suit (0 removes it).
================
*/
func playerKillSetSuit(c *enterworld.Character, job uint8) {
	c.MissionInventory = nil
	if job == 0 {
		return
	}
	c.MissionInventory = []enterworld.InventoryRow{{Slot: enterworld.JobSuitSlot,
		TypeFlags: wire.PackTypeFlags(3, 1, 7, job), StackCount: 1}}
}

/*
================
playerKillActiveProgress
================
*/
func playerKillActiveProgress(c *enterworld.Character, def *Definition) uint32 {
	at := activeQuestIndex(c, def.RefID)
	if at < 0 {
		return 0
	}
	return recordProgress(c.ActiveQuests[at])
}

/*
================
TestPlayerKillObjectiveRequiresTheKillersOwnSuit

With both real Anubis player-kill definitions active, only the line whose
job suit the killer wears advances. A kill with no suit moves neither,
and progress on the other line survives a job switch so it resumes when
the killer wears that suit again.
================
*/
func TestPlayerKillObjectiveRequiresTheKillersOwnSuit(t *testing.T) {
	rt, traderLine, hunterLine := playerKillRealRuntime(t)
	updater := rt.PlayerKillUpdater()
	temple := pharaohtemple.TempleRegionID
	level := int64(pharaohTempleMinLevel)

	hunter := questCharacter()
	hunter.ActiveQuests = []enterworld.ActiveQuestRecord{
		BuildActiveQuestRecord(traderLine, 0), BuildActiveQuestRecord(hunterLine, 0)}
	playerKillSetSuit(hunter, domain.JobHunter)
	if frames, changed := updater(hunter, domain.JobThief, level, temple); !changed || len(frames) != 1 {
		t.Fatalf("Hunter kill changed=%v frames=%d, want only the Hunter line to emit progress", changed, len(frames))
	}
	if playerKillActiveProgress(hunter, traderLine) != 0 || playerKillActiveProgress(hunter, hunterLine) != 1 {
		t.Fatalf("Hunter kill progress: Trader line %d, Hunter line %d; want 0 and 1",
			playerKillActiveProgress(hunter, traderLine), playerKillActiveProgress(hunter, hunterLine))
	}

	trader := questCharacter()
	trader.ActiveQuests = []enterworld.ActiveQuestRecord{
		BuildActiveQuestRecord(traderLine, 0), BuildActiveQuestRecord(hunterLine, 0)}
	playerKillSetSuit(trader, domain.JobTrader)
	if frames, changed := updater(trader, domain.JobThief, level, temple); !changed || len(frames) != 1 {
		t.Fatalf("Trader kill changed=%v frames=%d, want only the Trader line to emit progress", changed, len(frames))
	}
	if playerKillActiveProgress(trader, traderLine) != 1 || playerKillActiveProgress(trader, hunterLine) != 0 {
		t.Fatalf("Trader kill progress: Trader line %d, Hunter line %d; want 1 and 0",
			playerKillActiveProgress(trader, traderLine), playerKillActiveProgress(trader, hunterLine))
	}

	bare := questCharacter()
	bare.ActiveQuests = []enterworld.ActiveQuestRecord{
		BuildActiveQuestRecord(traderLine, 0), BuildActiveQuestRecord(hunterLine, 0)}
	if frames, changed := updater(bare, domain.JobThief, level, temple); changed || len(frames) != 0 {
		t.Fatalf("no-suit kill changed=%v frames=%d, want neither line to advance", changed, len(frames))
	}
	if playerKillActiveProgress(bare, traderLine) != 0 || playerKillActiveProgress(bare, hunterLine) != 0 {
		t.Fatal("a no-suit kill moved a line")
	}

	switching := questCharacter()
	switching.ActiveQuests = []enterworld.ActiveQuestRecord{
		BuildActiveQuestRecord(traderLine, 0), BuildActiveQuestRecord(hunterLine, 0)}
	playerKillSetSuit(switching, domain.JobTrader)
	updater(switching, domain.JobThief, level, temple)
	playerKillSetSuit(switching, domain.JobHunter)
	updater(switching, domain.JobThief, level, temple)
	if playerKillActiveProgress(switching, traderLine) != 1 || playerKillActiveProgress(switching, hunterLine) != 1 {
		t.Fatalf("after switching to Hunter: Trader line %d, Hunter line %d; want 1 and 1",
			playerKillActiveProgress(switching, traderLine), playerKillActiveProgress(switching, hunterLine))
	}
	playerKillSetSuit(switching, 0)
	updater(switching, domain.JobThief, level, temple)
	playerKillSetSuit(switching, domain.JobTrader)
	updater(switching, domain.JobThief, level, temple)
	if playerKillActiveProgress(switching, traderLine) != 2 || playerKillActiveProgress(switching, hunterLine) != 1 {
		t.Fatalf("after switching back to Trader: Trader line %d, Hunter line %d; want 2 and 1",
			playerKillActiveProgress(switching, traderLine), playerKillActiveProgress(switching, hunterLine))
	}
}

/*
================
TestValidatePlayerKillRule

The loader refuses an incomplete rule and a rule attached to another
objective, and accepts a complete ObjectivePlayerKill spec.
================
*/
func TestValidatePlayerKillRule(t *testing.T) {
	valid := QuestSpec{Codename: "Q", Objective: ObjectivePlayerKill, KillCount: 1,
		PlayerKill: &PlayerKillRule{Jobs: []uint8{domain.JobThief}, MinLevel: 105, Regions: []uint16{0x8010}}}
	if err := validatePlayerKillRule(valid); err != nil {
		t.Fatalf("valid spec refused: %v", err)
	}
	for _, invalid := range []QuestSpec{
		{Codename: "Q", Objective: ObjectivePlayerKill, KillCount: 1},
		{Codename: "Q", Objective: ObjectivePlayerKill, PlayerKill: valid.PlayerKill},
		{Codename: "Q", Objective: ObjectivePlayerKill, KillCount: 1,
			PlayerKill: &PlayerKillRule{MinLevel: 105, Regions: []uint16{0x8010}}},
		{Codename: "Q", Objective: ObjectivePlayerKill, KillCount: 1,
			PlayerKill: &PlayerKillRule{Jobs: []uint8{domain.JobThief}, Regions: []uint16{0x8010}}},
		{Codename: "Q", Objective: ObjectivePlayerKill, KillCount: 1,
			PlayerKill: &PlayerKillRule{Jobs: []uint8{domain.JobThief}, MinLevel: 105}},
		{Codename: "Q", Objective: ObjectiveKill, KillCount: 1, KillMonsterCodenames: []string{"M"}, PlayerKill: valid.PlayerKill},
	} {
		if err := validatePlayerKillRule(invalid); err == nil {
			t.Fatalf("invalid spec %+v accepted", invalid)
		}
	}
}
