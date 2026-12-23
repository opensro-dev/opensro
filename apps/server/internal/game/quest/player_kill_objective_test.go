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
