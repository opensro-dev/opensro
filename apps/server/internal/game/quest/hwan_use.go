/*
===========================================================================

hwan_use.go - the quest tools and the trap of the Blue Berserk chains

Port-only, not native; the rules are the port's reading of the 1.188-era game data, with its inferences marked:

	Soul-ringing Bell   used within 100 of the cemetery southeast of Jangan it
	                    summons the Old Tombstone Ghost 90 to 100 from the
	                    player; the bell is spent only after a spawn. A player who
	                    already holds the Soul Shell cannot use it. A pet's
	                    killing blow on the ghost counts as its owner's
	Mountain Essence    used on the selected Yeoha (or Decayed Yeoha) within
	                    300: one Branch of Life; any other target is refused
	Radiant Crystal     used within 300 of Cleopatra's Gate: a ten second dig,
	                    then the Relic of the Sun God with the odds of
	                    SRO_HWAN_SUN_RELIC (original: 11 of 101)
	Trap for Spirit     closing on a Niya General rolls Normal Spirit, Flutter
	                    Spirit or nothing (SRO_HWAN_NIYA_CAPTURE_RATES; original
	                    2, 28 and 71 of 101)

The tools go through the same admission as the older quest tools (gather.go).

===========================================================================
*/
package quest

import (
	"fmt"
	"math"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	hwanGhost          = "MOB_QT_CH_TOMBSTONE_01"
	hwanGhostMin       = 90
	hwanGhostSpan      = 10
	hwanBellRegion     = 23980
	hwanBellX          = 1218
	hwanBellHeight     = 230
	hwanBellZ          = 706
	hwanDigX           = 1672
	hwanDigHeight      = 180
	hwanDigZ           = 232
	mapOriginX         = 135
	mapOriginZ         = 92
	mapUnitsPerMetre   = 10
	bellKillHint       = "The final hit, yours or your pet's, puts the Soul Shell in your bag. Keep one slot free."
	bellBagFull        = "No room for the Soul Shell. Free a bag slot and ask the priest for a new bell."
	bellSpawnFailure   = "No ghost appeared. Your bell is safe. Move a few steps inside the marker and retry."
	hwanBellRadius     = 100
	hwanEssenceRange   = 300
	hwanDigRegion      = 25954
	hwanDigRadius      = 300
	hwanDigSeconds     = 10
	hwanNiyaGeneral    = "MOB_TK_BONEGENERAL"
	hwanNiyaSkill      = "SKILL_QNO_CH_HWAN_1_4_04_01"
	noSelectedTarget   = "UIIT_SKILL_USE_FAIL_NONESELECTETARGET"
	cannotUseQuestTool = "UIIT_MSG_QUEST_ERR_CANNOT_USE_ITEM"
)

// hwanYeoha lists the monsters the Mountain Essence works on.
var hwanYeoha = []string{"MOB_CH_YEOHA", "MOB_CH_YEOHA_CLON"}

/*
================
mapToolCoordinate

The HUD truncates the local offset before adding the signed sector.
================
*/
func mapToolCoordinate(sector int, offset float64) int {
	return sector*int(world.OutdoorRegionSize/mapUnitsPerMetre) + int(offset/mapUnitsPerMetre)
}

/*
================
hwanLocationHint

Show the HUD coordinates even for a request from another plane. Round
distance up to tenths so an out-of-range player never sees "0 m".
================
*/
func hwanLocationHint(at, target simulation.Spawn, radius float64) wire.Frame {
	x := mapToolCoordinate(world.SectorX(target.RegionID)-mapOriginX, target.X)
	y := mapToolCoordinate(world.SectorY(target.RegionID)-mapOriginZ, target.Z)
	hint := fmt.Sprintf("Track quest on map. Stand under %.0f m from X %d, Y %d.", radius/mapUnitsPerMetre, x, y)
	if world.SamePlane(at.RegionID, target.RegionID) {
		distance := simulation.WorldDistance2D(at, target)
		if !math.IsNaN(distance) && !math.IsInf(distance, 0) {
			hint += fmt.Sprintf(" Distance %.1f m.", math.Ceil(distance)/mapUnitsPerMetre)
		}
	}
	return wire.GuideNotificationFrame(hint)
}

/*
================
hwanBellPoint
================
*/
func hwanBellPoint() simulation.Spawn {
	return simulation.Spawn{RegionID: hwanBellRegion, X: hwanBellX, Y: hwanBellHeight, Z: hwanBellZ}
}

/*
================
hwanDigPoint
================
*/
func hwanDigPoint() simulation.Spawn {
	return simulation.Spawn{RegionID: hwanDigRegion, X: hwanDigX, Y: hwanDigHeight, Z: hwanDigZ}
}

/*
================
hwanActive

The character's active quest of the given chain and step, whichever race it is.
================
*/
func (rt *Runtime) hwanActive(c *enterworld.Character, chain int, step string) *Definition {
	for _, race := range hwanRaces {
		if def, ok := rt.Defs.ByCodename(hwanQuest(race, chain, step)); ok && activeQuestIndex(c, def.RefID) >= 0 {
			return def
		}
	}
	return nil
}

/*
================
hwanDeclined

The refusal every Blue Berserk tool gives when its quest is not running.
================
*/
func hwanDeclined() ([]wire.Frame, bool) {
	return []wire.Frame{questNotification(cannotUseQuestTool)}, false
}

/*
================
useHwanBell

The Soul-ringing Bell. The caller spends the bell when the ghost is summoned.
================
*/
func (rt *Runtime) useHwanBell(c *enterworld.Character, at simulation.Spawn) ([]wire.Frame, bool) {
	def := rt.hwanActive(c, 1, "3_1")
	if def == nil || captureItemCount(c, hwanShell) > 0 {
		return hwanDeclined()
	}
	if !withinQuestArea(at, hwanBellPoint(), hwanBellRadius) {
		return []wire.Frame{questNotification(hwanTalk(def.Codename) + "10"), hwanLocationHint(at, hwanBellPoint(), hwanBellRadius)}, false
	}
	ghost := simulation.QuestMonsterSpawn{Codename: hwanGhost, RadiusMin: hwanGhostMin, RadiusSpan: hwanGhostSpan}
	if rt.SpawnQuestMonster == nil || !rt.SpawnQuestMonster(c, ghost) {
		return []wire.Frame{wire.GuideNotificationFrame(bellSpawnFailure)}, false
	}
	return []wire.Frame{wire.GuideNotificationFrame(bellKillHint)}, true
}

/*
================
PetKillCounts

Port-only, not native: whether a pet's killing blow on the monster credits its
owner's quests. The Old Tombstone Ghost comes once a bell, so a pet that ended
it cost its owner the step.
================
*/
func PetKillCounts(codename string) bool {
	return codename == hwanGhost
}

/*
================
grantHwanShell

The personal tombstone kill replaces any reissued bell and grants the
proof directly. Plan both changes together so a refused grant loses nothing.
================
*/
func (rt *Runtime) grantHwanShell(c *enterworld.Character, codename string) []wire.Frame {
	if codename != hwanGhost || rt.PlanInventory == nil || captureItemCount(c, hwanShell) != 0 {
		return nil
	}
	def := rt.hwanActive(c, 1, "3_1")
	if def == nil {
		return nil
	}
	var remove []inventory.ItemAmount
	if count := captureItemCount(c, hwanPurifiedBell); count > 0 {
		remove = []inventory.ItemAmount{{Codename: hwanPurifiedBell, Count: count}}
	}
	proof := []inventory.ItemAmount{{Codename: hwanShell, Count: def.CollectCount}}
	rows, frames, err := rt.PlanInventory(c, remove, proof)
	if err != nil {
		return []wire.Frame{wire.GuideNotificationFrame(bellBagFull)}
	}
	c.MissionInventory = rows
	updates, _ := rt.applyInventoryChange(c)
	return append(frames, updates...)
}

/*
================
useHwanEssence

The Mountain Essence on the selected monster.
================
*/
func (rt *Runtime) useHwanEssence(c *enterworld.Character, at simulation.Spawn) ([]wire.Frame, bool) {
	def := rt.hwanActive(c, 2, "3")
	if def == nil || captureItemCount(c, hwanBranchOfLife) > 0 {
		return hwanDeclined()
	}
	if rt.SelectedMonster == nil {
		return hwanDeclined()
	}
	target, where, selected := rt.SelectedMonster(c)
	if !selected {
		return []wire.Frame{questNotification(noSelectedTarget)}, false
	}
	if distance := simulation.WorldDistance2D(at, where); !(distance <= hwanEssenceRange) {
		return hwanDeclined()
	}
	if target != hwanYeoha[0] && target != hwanYeoha[1] {
		return []wire.Frame{questNotification(hwanTalk(def.Codename) + "09")}, false
	}
	// Inference: a full bag only skips the grant (nothing is lost); the essence is kept then.
	rows, updates, err := rt.PlanInventory(c, nil, []inventory.ItemAmount{{Codename: hwanBranchOfLife, Count: 1}})
	if err != nil {
		return nil, false
	}
	c.MissionInventory = rows
	objectives, _ := rt.applyInventoryChange(c)
	return append(updates, objectives...), true
}

/*
================
useHwanCrystal

The Radiant Crystal: the dig is a ten second gather job whose roll is the
Sun God relic knob. The crystal is spent when the dig starts.
================
*/
func (rt *Runtime) useHwanCrystal(c *enterworld.Character, at simulation.Spawn, nowMs int64) ([]wire.Frame, bool) {
	def := rt.hwanActive(c, 2, "4")
	if def == nil || captureItemCount(c, hwanSunRelic) > 0 {
		return hwanDeclined()
	}
	talk := hwanTalk(def.Codename)
	if !withinQuestArea(at, hwanDigPoint(), hwanDigRadius) {
		return []wire.Frame{questNotification(talk + "09"), hwanLocationHint(at, hwanDigPoint(), hwanDigRadius)}, false
	}
	if !emptyQuestBagSlot(c) {
		return hwanDeclined()
	}
	return rt.startGatherJob(c, gatherJob{quest: def.RefID, remaining: hwanDigSeconds, nextMs: nowMs + questSecondMs,
		award: hwanSunRelic, failSymbol: talk + "10", success: talk + "08", roll: gatherRelic})
}

/*
================
canPlaceNiyaTrap

A Trap for Spirit is placed only while the trap quest runs.
================
*/
func (rt *Runtime) canPlaceNiyaTrap(c *enterworld.Character) ([]wire.Frame, bool) {
	if rt.hwanActive(c, 1, "4_1") == nil {
		return hwanDeclined()
	}
	return nil, true
}

/*
================
captureNiya

A closed trap on a Niya General. The bag must have room for the spirit first;
then one roll picks nothing, a Flutter Spirit or the Normal Spirit. The monster
is taken only when a spirit is.
================
*/
func (rt *Runtime) captureNiya(c *enterworld.Character, retire func() bool) ([]wire.Frame, bool) {
	def := rt.hwanActive(c, 1, "4_1")
	if def == nil {
		return nil, false
	}
	talk := hwanTalk(def.Codename)
	if !emptyQuestBagSlot(c) {
		return []wire.Frame{questNotification(talk + "11")}, false
	}
	roll := rt.CaptureRoll
	if roll == nil {
		roll = combat.SecureRoll32767
	}
	value, err := roll()
	if err != nil || value > captureMaximumRoll {
		return nil, false
	}
	item, notice := "", talk+"09"
	switch rt.Hwan.NiyaCapture(value) {
	case NiyaNormalSpirit:
		item, notice = hwanNormalSpirit, talk+"08"
	case NiyaFlutterSpirit:
		item, notice = hwanFlutterSpirit, talk+"14"
	default:
		return []wire.Frame{questNotification(notice)}, false
	}
	rows, frames, err := rt.PlanInventory(c, nil, []inventory.ItemAmount{{Codename: item, Count: 1}})
	if err != nil {
		return []wire.Frame{questNotification(talk + "11")}, false
	}
	if !retire() {
		return nil, false
	}
	c.MissionInventory = rows
	updates, _ := rt.applyInventoryChange(c)
	frames = append(frames, updates...)
	return append(frames, questNotification(notice)), true
}

// isHwanDigQuest names the quests whose crystal dig is a gather job that
// abandoning must cancel.
func isHwanDigQuest(codename string) bool {
	for _, race := range hwanRaces {
		if codename == hwanQuest(race, 2, "4") {
			return true
		}
	}
	return false
}
