/*
===========================================================================

levelcap_test.go - optional cap configuration, transitions and rollback

Synthetic curves isolate stopping behavior. Packet checks ensure the client
receives the applied delta and cannot walk past the server's chosen cap.

===========================================================================
*/
package progression

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestLevelCapConfiguration

The alias alone: the native words keep 90, and any whole level inside
the installed curve's range names the max (#5013) - "99" and "120" are
levels now, where the three-value vocabulary refused them.
================
*/
func TestLevelCapConfiguration(t *testing.T) {
	for _, test := range []struct {
		value string
		want  int64
	}{
		{"", LevelCap}, {"off", LevelCap}, {"false", LevelCap},
		{"0", LevelCap}, {"90", LevelCap}, {" 100 ", Degree10LevelCap},
		{" 110 ", ExpansionLevelCap}, {"99", 99}, {"120", 120}, {"140", MaxLevelMax},
		{"on", 0}, {"89", 0}, {"141", 0}, {"-1", 0}, {"garbage", 0},
	} {
		t.Run(test.value, func(t *testing.T) {
			t.Setenv(EnvMaxLevel, "")
			t.Setenv(EnvLevelCap, test.value)
			got, err := LevelCapFromEnv()
			if got != test.want || (err != nil) != (test.want == 0) {
				t.Fatalf("cap = %d, error = %v; want %d", got, err, test.want)
			}
		})
	}
}

/*
================
TestMaxLevelConfiguration

SRO_MAX_LEVEL names the max directly; the kept alias speaks only when
it does not. Both spellings set and disagreeing still resolves (the
numeric one wins and the resolution says so), but junk in either
spelling refuses, as junk always has.
================
*/
func TestMaxLevelConfiguration(t *testing.T) {
	for _, test := range []struct {
		maxLevel string
		alias    string
		want     int64
		conflict bool
	}{
		{"", "", LevelCap, false},
		{"120", "", 120, false},
		{" 140 ", "", MaxLevelMax, false},
		{"off", "", LevelCap, false},
		{"90", "", LevelCap, false},
		{"", "100", Degree10LevelCap, false},
		{"", "off", LevelCap, false},
		{"110", "110", ExpansionLevelCap, false},
		{"120", "110", 120, true},
		{"95", "110", 95, true},
		{"off", "110", LevelCap, true},
		{"89", "", 0, false},
		{"141", "", 0, false},
		{"garbage", "", 0, false},
		{"", "garbage", 0, false},
		{"120", "garbage", 0, false},
		{"200", "110", 0, false},
	} {
		t.Run(test.maxLevel+"/"+test.alias, func(t *testing.T) {
			t.Setenv(EnvMaxLevel, test.maxLevel)
			t.Setenv(EnvLevelCap, test.alias)
			got, err := MaxLevelFromEnv()
			if got.Level != test.want || (err != nil) != (test.want == 0) {
				t.Fatalf("resolution = %+v, error = %v; want level %d", got, err, test.want)
			}
			if err == nil && got.Conflict != test.conflict {
				t.Fatalf("conflict = %v, want %v (%+v)", got.Conflict, test.conflict, got)
			}
		})
	}
}

/*
================
TestRuntimeLevelCapAcceptsTheWholeRange

A standalone runtime honours every limit the settings can name and
keeps the native cap for anything else, so a zero value (and a limit
no boot would have accepted) can never widen or narrow the game.
================
*/
func TestRuntimeLevelCapAcceptsTheWholeRange(t *testing.T) {
	for _, test := range []struct {
		limit int64
		want  int64
	}{
		{0, LevelCap}, {89, LevelCap}, {141, LevelCap}, {-1, LevelCap},
		{90, LevelCap}, {95, 95}, {Degree10LevelCap, Degree10LevelCap},
		{ExpansionLevelCap, ExpansionLevelCap}, {120, 120}, {MaxLevelMax, MaxLevelMax},
	} {
		if got := (&Runtime{LevelLimit: test.limit}).levelCap(); got != test.want {
			t.Fatalf("limit %d: levelCap = %d, want %d", test.limit, got, test.want)
		}
	}
}

/*
================
TestExpansionCapTransitionsAndAppliedDelta
================
*/
func TestExpansionCapTransitionsAndAppliedDelta(t *testing.T) {
	for _, test := range []struct {
		name      string
		cap       int64
		start     int64
		wantLevel int64
		wantExp   int64
		wantDelta int64
	}{
		{"native", 0, 90, 90, 99, 99},
		{"crossDegree10Boundary", Degree10LevelCap, 99, 100, 50, 150},
		{"freezeDegree10", Degree10LevelCap, 100, 100, 99, 99},
		{"crossNativeBoundary", ExpansionLevelCap, 90, 91, 50, 150},
		{"crossExpansionBoundary", ExpansionLevelCap, 109, 110, 50, 150},
		{"freezeExpansion", ExpansionLevelCap, 110, 110, 99, 99},
		{"rollbackKeepsExistingLevel", 0, 110, 110, 99, 99},
	} {
		t.Run(test.name, func(t *testing.T) {
			character := levelupTestCharacter()
			character.Level = int64Ptr(test.start)
			character.MaxLevel = int64Ptr(test.start)
			rt := newTestRuntime(character)
			rt.LevelLimit = test.cap
			rt.deps.(*enterworld.Deps).Levels = staticLevels{exp: map[int64]int64{
				90: 100, 91: 100, 99: 100, 100: 100, 109: 100, 110: 100,
			}}
			result := rt.GrantExperience(character, 150, 0, 0)
			if *character.Level != test.wantLevel || *character.Experience != test.wantExp {
				t.Fatalf("level/exp = %d/%d, want %d/%d", *character.Level, *character.Experience, test.wantLevel, test.wantExp)
			}
			if len(result.Frames) == 0 {
				t.Fatal("grant emitted no frames")
			}
			payload := result.Frames[len(result.Frames)-1].Payload
			if got := int64(int32(binary.LittleEndian.Uint32(payload[4:8]))); got != test.wantDelta {
				t.Fatalf("wire delta = %d, want %d", got, test.wantDelta)
			}
			if test.wantLevel > test.start && (*character.StatPoints != 4 || *character.Strength != enterworld.BaseStat+1) {
				t.Fatal("expansion crossing did not grant the ordinary level rewards")
			}
		})
	}
}

/*
================
TestExpansionCapMissingCurveRefusesAtomically
================
*/
func TestExpansionCapMissingCurveRefusesAtomically(t *testing.T) {
	character := levelupTestCharacter()
	character.Level = int64Ptr(90)
	rt := newTestRuntime(character)
	rt.LevelLimit = ExpansionLevelCap
	result := rt.GrantExperience(character, 0x7fffffff, 0, 0)
	if len(result.Frames) != 0 || *character.Level != 90 || character.Experience != nil || *character.StatPoints != 1 {
		t.Fatal("missing level-91 curve leaked a partial transition")
	}
}

/*
================
TestEnterworldExpansionRuntimeFollowsTheLevelCap

enterworld cannot import this package, so it mirrors the two spellings
and their resolution; this keeps the mirror and MaxLevelFromEnv in
step. The expansion runs at every max from the expansion level up
(#5013): a max of 120 admits the tier's levels exactly as 110 does.
================
*/
func TestEnterworldExpansionRuntimeFollowsTheLevelCap(t *testing.T) {
	if enterworld.EnvLevelCap != EnvLevelCap {
		t.Fatalf("enterworld names the flag %q, progression %q", enterworld.EnvLevelCap, EnvLevelCap)
	}
	if enterworld.EnvMaxLevel != EnvMaxLevel {
		t.Fatalf("enterworld names the flag %q, progression %q", enterworld.EnvMaxLevel, EnvMaxLevel)
	}
	for _, pair := range [][2]string{
		{"", ""}, {"", "off"}, {"", "false"}, {"", "0"}, {"", "90"}, {"", "100"}, {"", "110"}, {"", "120"},
		{"95", ""}, {"100", ""}, {"110", ""}, {"120", ""}, {"140", ""}, {"120", "110"}, {"off", "110"},
	} {
		t.Setenv(EnvMaxLevel, pair[0])
		t.Setenv(EnvLevelCap, pair[1])
		limit, err := LevelCapFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		if enterworld.ExpansionRuntime() != (limit >= ExpansionLevelCap) {
			t.Fatalf("%s=%q %s=%q: progression says cap %d, enterworld expansion %v",
				EnvMaxLevel, pair[0], EnvLevelCap, pair[1], limit, enterworld.ExpansionRuntime())
		}
	}
}
