/*
===========================================================================

benchmark_fixture.go - the development-only scenario reset

POST /development/benchmark-fixture/reset puts one offline probe character
into a known state: its spawn, movement mode and, optionally, a loadout
(level, intellect, skills, a wielded weapon) a scenario needs. A loadout skill is taught only
when the character then qualifies for it as a player would: its masteries
are raised to the skill's requirement, its prerequisites ride in the same
loadout, and a skill the loadout's level or the character's race cannot
reach is refused rather than taught to a character that could not cast it. It exists only when the
development gate is on, mutates through the GameWorld's own store under the
offline character-mutation control, and never runs on production workers.

===========================================================================
*/
package agentapi

import (
	"encoding/json"
	"math"
	"net/http"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/domain/charactervitals"
)

/*
================
BenchmarkSkill

What the fixture needs of one skill row: its group and rank (all ranks of
one skill share the group), the masteries it requires and the skill groups
that must be known at a rank first (enterworld.SkillRow Masteries and
Prerequisites, the server's one record of a skill's requirements).
================
*/
type BenchmarkSkill struct {
	Group         uint32
	Rank          int64
	Masteries     []domain.CharacterMastery
	Prerequisites []BenchmarkSkillPrerequisite
}

// BenchmarkSkillPrerequisite is a skill group that must be known at Rank or
// higher.
type BenchmarkSkillPrerequisite struct {
	Group uint32
	Rank  int64
}

// SkillResolver reads one skill row for the fixture. ok=false for an id the
// server's skill data does not know.
type SkillResolver func(id uint32) (skill BenchmarkSkill, ok bool)

// BenchmarkFixtureResetPath is routed through Agent to the selected
// GameWorld. The GameWorld registers it only when the explicit development
// gate is enabled, so a production worker has no teleport-shaped route.
const BenchmarkFixtureResetPath = "/development/benchmark-fixture/reset"

const (
	// benchmarkFixtureMaxIntellect and benchmarkFixtureMaxStrength bound
	// the stats to what a character can reach; benchmarkFixtureMaxSkills
	// bounds the list one request may teach. The level bound is the game's
	// own cap, injected as Config.LevelCap.
	benchmarkFixtureMaxIntellect = 2000
	benchmarkFixtureMaxStrength  = 2000
	benchmarkFixtureMaxSkills    = 64
)

// benchmarkDungeonRegionBit and benchmarkOutdoorSectorSize mirror
// world.DungeonRegionBit / world.OutdoorRegionSize (geometry.go:17-19),
// which agent/api may not import (architecture_test.go:106);
// benchmarkDungeonFrameHalf bounds a dungeon spawn's |x| and |z| (the
// tomb nests span about +/-21000 inside that frame).
const (
	benchmarkDungeonRegionBit  = 0x8000
	benchmarkOutdoorSectorSize = 1920
	benchmarkDungeonFrameHalf  = 32768
)

/*
================
benchmarkFixtureSpawn
================
*/
type benchmarkFixtureSpawn struct {
	RegionID int64   `json:"regionId"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
	Angle    int64   `json:"angle"`
}

/*
================
benchmarkFixtureLoadout

What a scenario needs its probe character to be able to do: a level and
intellect high enough to pay a skill's MP, and the skills themselves.
Strength, when set, gives a crowd scenario level-appropriate HP so its
peers survive the monsters they draw (server-tick-bench.mjs); zero keeps
the character's own. Stored MP and HP are cleared so the next login
derives them full.
================
*/
type benchmarkFixtureLoadout struct {
	Level     int64    `json:"level"`
	Intellect int64    `json:"intellect"`
	Strength  int64    `json:"strength,omitempty"`
	Skills    []uint32 `json:"skills"`
	// Weapon is an item codename worn in the weapon slot, when the
	// character qualifies (benchmark_fixture_weapon.go); "" leaves it.
	Weapon string `json:"weapon,omitempty"`
}

/*
================
benchmarkFixtureResetRequest
================
*/
type benchmarkFixtureResetRequest struct {
	CharacterName string                   `json:"characterName"`
	FixtureID     string                   `json:"fixtureId"`
	MovementMode  int64                    `json:"movementMode"`
	Spawn         benchmarkFixtureSpawn    `json:"spawn"`
	Loadout       *benchmarkFixtureLoadout `json:"loadout,omitempty"`
}

/*
================
API.handleBenchmarkFixtureReset

Validates, takes the offline mutation control, and resets the world (and
loadout) only when they differ from the request; a match is already-reset.
================
*/
func (api *API) handleBenchmarkFixtureReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var request benchmarkFixtureResetRequest
	if err := decodeJSONRequest(r.Body, &request); err != nil || !validBenchmarkFixtureReset(request, api.levelCap) ||
		!api.reachableBenchmarkFixtureSkills(request.Loadout) ||
		(request.Loadout != nil && request.Loadout.Weapon != "" && api.weaponEquipper == nil) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "BAD_REQUEST"})
		return
	}

	division := requestShardID(r)
	characterName := strings.TrimSpace(request.CharacterName)
	character := api.findCharacter(division, requestAccountID(r), characterName)
	if character == nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "code": "UNKNOWN_CHARACTER"})
		return
	}
	releaseControl, acquired := api.acquireCharacterMutationControl(division, characterName)
	if !acquired {
		writeCharacterInPlay(w)
		return
	}
	defer releaseControl()

	refusal, refusalReason := "", ""
	outcome := "reset"
	changed := api.store.UpdateCharacter(character, "benchmark-fixture-reset "+strings.TrimSpace(request.FixtureID), func() bool {
		if character.DeletePending {
			refusal = "CHARACTER_UNAVAILABLE"
			return false
		}
		// A corpse is never a fixture's known state: a scenario starts alive.
		dead := !charactervitals.Alive(character)
		if !benchmarkFixtureMasteriesHeld(character, request.Loadout, api.skill) {
			refusal = "MASTERY_UNAVAILABLE"
			return false
		}
		weapon, weaponRefusal, weaponReason := api.benchmarkFixtureWeapon(character, request.Loadout)
		if weaponRefusal != "" {
			refusal, refusalReason = weaponRefusal, weaponReason
			return false
		}
		if !dead && benchmarkFixtureWorldMatches(character.World, request) &&
			benchmarkFixtureLoadoutMatches(character, request.Loadout, api.skill) &&
			benchmarkFixtureWeaponWorn(character, request.Loadout) {
			outcome = "already-reset"
			return false
		}
		applyBenchmarkFixtureLoadout(character, request.Loadout, api.skill)
		wearBenchmarkFixtureWeapon(character, weapon)
		if dead {
			// Unset vitals are full at the derived maximum (charactervitals),
			// the same reset the loadout applies.
			character.CurrentHP = nil
			character.CurrentMP = nil
		}
		world := domain.CharacterWorld{}
		if character.World != nil {
			world = *character.World
		}
		regionID, x, y, z, angle := request.Spawn.RegionID, request.Spawn.X, request.Spawn.Y, request.Spawn.Z, request.Spawn.Angle
		movementMode := request.MovementMode
		world.Spawn = &domain.WorldSpawn{RegionID: &regionID, X: &x, Y: &y, Z: &z, Angle: &angle}
		world.AuthoredAreaReturn = nil
		world.MovementMode = &movementMode
		world.SpawnSet = true
		world.MovementSourceSeeded = true
		world.MoveSegment = nil
		world.DungeonFloorIndex = nil
		character.World = &world
		return true
	})
	if !changed && refusal != "" {
		writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "code": refusal, "reason": refusalReason})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"outcome":      outcome,
		"fixtureId":    strings.TrimSpace(request.FixtureID),
		"movementMode": request.MovementMode,
		"spawn":        request.Spawn,
	})
}

/*
================
validBenchmarkFixtureReset

Outdoor spawns sit inside one sector. Dungeon regions (the dungeon
region bit) carry positions in the floor's own wide frame - the tomb
nests and the world-space cases span thousands of units either side of
zero - so a dungeon spawn is checked against that frame instead of
refusing every cave pose past the entrance.
================
*/
func validBenchmarkFixtureReset(request benchmarkFixtureResetRequest, levelCap int64) bool {
	xInRange := finiteInRange(request.Spawn.X, 0, benchmarkOutdoorSectorSize)
	zInRange := finiteInRange(request.Spawn.Z, 0, benchmarkOutdoorSectorSize)
	if request.Spawn.RegionID&benchmarkDungeonRegionBit != 0 {
		xInRange = finiteInRange(request.Spawn.X, -benchmarkDungeonFrameHalf, benchmarkDungeonFrameHalf)
		zInRange = finiteInRange(request.Spawn.Z, -benchmarkDungeonFrameHalf, benchmarkDungeonFrameHalf)
	}
	return strings.TrimSpace(request.CharacterName) != "" &&
		strings.TrimSpace(request.FixtureID) != "" && len(strings.TrimSpace(request.FixtureID)) <= 128 &&
		request.Spawn.RegionID > 0 && request.Spawn.RegionID <= 0xffff &&
		xInRange &&
		zInRange &&
		finite(request.Spawn.Y) && request.Spawn.Y >= -32768 && request.Spawn.Y <= 32767 &&
		request.Spawn.Angle >= 0 && request.Spawn.Angle <= 0xffff &&
		(request.MovementMode == 1 || request.MovementMode == 3) &&
		validBenchmarkFixtureLoadout(request.Loadout, levelCap)
}

/*
================
validBenchmarkFixtureLoadout
================
*/
func validBenchmarkFixtureLoadout(loadout *benchmarkFixtureLoadout, levelCap int64) bool {
	if loadout == nil {
		return true
	}
	if loadout.Level < 1 || loadout.Level > levelCap ||
		loadout.Intellect < 1 || loadout.Intellect > benchmarkFixtureMaxIntellect ||
		loadout.Strength < 0 || loadout.Strength > benchmarkFixtureMaxStrength ||
		len(loadout.Skills) > benchmarkFixtureMaxSkills || !validBenchmarkFixtureWeapon(loadout.Weapon) {
		return false
	}
	for _, id := range loadout.Skills {
		if id == 0 {
			return false
		}
	}
	return true
}

/*
================
API.reachableBenchmarkFixtureSkills

Every requested skill must exist in the server's skill data, so a typo is
refused here instead of failing later at login or cast, and must be one the
loadout can qualify for: each required mastery at or below the loadout's
level (a mastery never trains past the character's level), and each
prerequisite group taught by the same loadout at the required rank or
higher. Without a resolver no loadout skill can be checked, so none is
accepted.
================
*/
func (api *API) reachableBenchmarkFixtureSkills(loadout *benchmarkFixtureLoadout) bool {
	if loadout == nil || len(loadout.Skills) == 0 {
		return true
	}
	if api.skill == nil {
		return false
	}
	ranks := map[uint32]int64{}
	skills := make([]BenchmarkSkill, 0, len(loadout.Skills))
	for _, id := range loadout.Skills {
		skill, ok := api.skill(id)
		if !ok {
			return false
		}
		ranks[skill.Group] = max(ranks[skill.Group], skill.Rank)
		skills = append(skills, skill)
	}
	for _, skill := range skills {
		for _, mastery := range skill.Masteries {
			if mastery.Level > loadout.Level {
				return false
			}
		}
		for _, prerequisite := range skill.Prerequisites {
			if ranks[prerequisite.Group] < prerequisite.Rank {
				return false
			}
		}
	}
	return true
}

/*
================
benchmarkFixtureMasteriesHeld

Every mastery the loadout's skills require is one of the character's own
racial set (domain.Character.Masteries holds the complete set from
creation): a Chinese skill on a European character is refused, never taught.
================
*/
func benchmarkFixtureMasteriesHeld(character *domain.Character, loadout *benchmarkFixtureLoadout, skill SkillResolver) bool {
	if loadout == nil {
		return true
	}
	for _, id := range loadout.Skills {
		row, _ := skill(id)
		for _, required := range row.Masteries {
			if benchmarkFixtureMastery(character, required.ID) < 0 {
				return false
			}
		}
	}
	return true
}

/*
================
benchmarkFixtureMastery

The index of mastery id in the character's set, or -1.
================
*/
func benchmarkFixtureMastery(character *domain.Character, id uint32) int {
	for index, mastery := range character.Masteries {
		if mastery.ID == id {
			return index
		}
	}
	return -1
}

/*
================
benchmarkFixtureLoadoutMatches

Already at the loadout: the level, intellect, every requested skill as the
only rank of its group, every mastery those skills require at its level, and
no stored MP or HP left to clamp the next login.
================
*/
func benchmarkFixtureLoadoutMatches(character *domain.Character, loadout *benchmarkFixtureLoadout, skill SkillResolver) bool {
	if loadout == nil {
		return true
	}
	if character.Level == nil || *character.Level != loadout.Level ||
		character.Intellect == nil || *character.Intellect != loadout.Intellect ||
		character.CurrentMP != nil || character.CurrentHP != nil ||
		character.MaxLevel == nil || *character.MaxLevel < loadout.Level {
		return false
	}
	if loadout.Strength != 0 && (character.Strength == nil || *character.Strength != loadout.Strength) {
		return false
	}
	for _, id := range loadout.Skills {
		row, _ := skill(id)
		for _, required := range row.Masteries {
			index := benchmarkFixtureMastery(character, required.ID)
			if index < 0 || character.Masteries[index].Level < required.Level {
				return false
			}
		}
	}
	want := mergeBenchmarkFixtureSkills(character.Skills, loadout.Skills, skill)
	if len(want) != len(character.Skills) {
		return false
	}
	for index, id := range want {
		if character.Skills[index] != id {
			return false
		}
	}
	return true
}

/*
================
applyBenchmarkFixtureLoadout

Teaches the requested skills, replacing another rank of the same group so a
character keeps one current id per skill group, raises each mastery those
skills require to its required level (never lowers one), and clears stored
vitals so they are derived full at the next login.
benchmarkFixtureMasteriesHeld has already proven every mastery is the
character's own.
================
*/
func applyBenchmarkFixtureLoadout(character *domain.Character, loadout *benchmarkFixtureLoadout, skill SkillResolver) {
	if loadout == nil {
		return
	}
	level, intellect := loadout.Level, loadout.Intellect
	character.Level = &level
	character.Intellect = &intellect
	if loadout.Strength != 0 {
		strength := loadout.Strength
		character.Strength = &strength
	}
	// The highest level reached never sits below the current one.
	if character.MaxLevel == nil || *character.MaxLevel < level {
		maxLevel := level
		character.MaxLevel = &maxLevel
	}
	for _, id := range loadout.Skills {
		row, _ := skill(id)
		for _, required := range row.Masteries {
			if index := benchmarkFixtureMastery(character, required.ID); index >= 0 &&
				character.Masteries[index].Level < required.Level {
				character.Masteries[index].Level = required.Level
			}
		}
	}
	character.Skills = mergeBenchmarkFixtureSkills(character.Skills, loadout.Skills, skill)
	character.CurrentMP = nil
	character.CurrentHP = nil
}

/*
================
mergeBenchmarkFixtureSkills

Known skills keep their order; a requested skill replaces a known skill of
its group in place, or is appended when its group is new. Skills whose
group cannot be resolved are kept as they are.
================
*/
func mergeBenchmarkFixtureSkills(known, requested []uint32, skill SkillResolver) []uint32 {
	merged := append([]uint32(nil), known...)
	for _, id := range requested {
		requestedSkill, ok := skill(id)
		replaced := false
		for index, current := range merged {
			if current == id {
				replaced = true
				break
			}
			if currentSkill, known := skill(current); ok && known && currentSkill.Group == requestedSkill.Group {
				merged[index] = id
				replaced = true
				break
			}
		}
		if !replaced {
			merged = append(merged, id)
		}
	}
	return merged
}

/*
================
finiteInRange
================
*/
func finiteInRange(value, minimum, maximum float64) bool {
	return finite(value) && value >= minimum && value < maximum
}

/*
================
finite
================
*/
func finite(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0)
}

/*
================
benchmarkFixtureWorldMatches
================
*/
func benchmarkFixtureWorldMatches(world *domain.CharacterWorld, request benchmarkFixtureResetRequest) bool {
	if world == nil || world.Spawn == nil || world.Spawn.RegionID == nil || world.Spawn.X == nil ||
		world.Spawn.Y == nil || world.Spawn.Z == nil || world.Spawn.Angle == nil || world.MovementMode == nil {
		return false
	}
	return *world.Spawn.RegionID == request.Spawn.RegionID && *world.Spawn.X == request.Spawn.X &&
		*world.Spawn.Y == request.Spawn.Y && *world.Spawn.Z == request.Spawn.Z &&
		*world.Spawn.Angle == request.Spawn.Angle && *world.MovementMode == request.MovementMode &&
		world.SpawnSet && world.MovementSourceSeeded && world.AuthoredAreaReturn == nil &&
		world.DungeonFloorIndex == nil && len(json.RawMessage(world.MoveSegment)) == 0
}
