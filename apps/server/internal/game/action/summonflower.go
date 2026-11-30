/*
===========================================================================

summonflower.go - the Magic POP summon flowers (3/3/3/20)

The player right-clicks a flower item and then clicks the ground. The
server spawns the v1.696 structure kind its Desc1 names at that point for
the skill's dura (10 minutes) and plants the kind's default skill as a
standing field around it. Port-only, not native: v1.188 has no TID4 20
handler and v1.150 has neither the items nor the kinds. The wire keeps
v1.150's [u8 slot][u16 type] request and appends v1.696's 14-byte tail
[u16 region][f32 x][f32 y][f32 z] (research/findings/summon-flower-wire.md).

Flower 01 (the taunt) stays refused with nothing spent: its monster
targeting is PR B. The other four are slow (02), heal (03), damage rate
(04) and incoming reduction (05) on the default skill's field.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/skillobject"
)

const (
	// summonFlowerKindPrefix names the structure kinds the flower items place.
	summonFlowerKindPrefix = "STRUCTURE_SUMMON_FLOWER_"
	// summonFlowerTauntKind is flower 01, refused until PR B.
	summonFlowerTauntKind = summonFlowerKindPrefix + "01"
	// summonFlowerTailBytes is the v1.696 region + x, y, z tail.
	summonFlowerTailBytes = 14
	// summonFlowerPlacementUnits is the owner's placement radius: 10 m in
	// the native world units the client's ground pick carries (10 units =
	// 1 m, as efr's 200-unit 20 m field). The owner decision (2026-11-28).
	summonFlowerPlacementUnits = 100
	// summonFlowerHeightUnits bounds |dy| between the user and the point: 10 m.
	summonFlowerHeightUnits = 100
	// summonFlowerFallbackCooldownMs is the item's own COOLTIME when the
	// row carries none: the plan's 10-minute reuse delay.
	summonFlowerFallbackCooldownMs = 600000
	// summonFlowerBodyStatus is the untouchable body mode the flower spawns
	// in. The Pandora box stands in mode 2, the attack validation's first
	// protected mode (monsterBodyProtected, 0x3020), so reusing it makes the
	// flower scenery in the existing refusal instead of a new one. Port-only,
	// not native.
	summonFlowerBodyStatus uint8 = mercenaryBodyProtectedFirst
)

// The port-only refusal lines (the v1.696 tooltip's rules).
const (
	summonFlowerWarLine  = "The summon flower cannot be used during a fortress war."
	summonFlowerCaveLine = "The summon flower cannot be used in a dungeon."
	summonFlowerKindLine = "This summon flower is not supported yet."
)

/*
================
summonFlowerCooldownKey

One character's reuse deadline for one flower item reference. The key
never uses a RefObjID as the item family's identity: the family is the
TypeID and this only keys one row's reuse.
================
*/
type summonFlowerCooldownKey struct {
	division string
	name     string
	refObjID uint32
}

/*
================
Runtime.summonFlowerUsable

Whether the key's reuse deadline has passed. The caller holds the
division lock; the map's own mutex covers the cross-division sweep shape.
================
*/
func (rt *Runtime) summonFlowerUsable(key summonFlowerCooldownKey, nowMs int64) bool {
	rt.summonFlowerMu.Lock()
	defer rt.summonFlowerMu.Unlock()
	until, ok := rt.summonFlowerReady[key]
	if ok && nowMs >= until {
		// An ended delay is dropped on read: the map never grows past the
		// rows used inside one delay window.
		delete(rt.summonFlowerReady, key)
		return true
	}
	return !ok
}

/*
================
Runtime.startSummonFlowerCooldown
================
*/
func (rt *Runtime) startSummonFlowerCooldown(key summonFlowerCooldownKey, nowMs, untilMs int64) {
	rt.summonFlowerMu.Lock()
	defer rt.summonFlowerMu.Unlock()
	if rt.summonFlowerReady == nil {
		rt.summonFlowerReady = make(map[summonFlowerCooldownKey]int64)
	}
	// An insert prunes the delays that already ended; a live delay always
	// stays, whichever row this insert belongs to.
	for other, until := range rt.summonFlowerReady {
		if until <= nowMs {
			delete(rt.summonFlowerReady, other)
		}
	}
	rt.summonFlowerReady[key] = untilMs
}

/*
================
summonFlowerPoint

The request tail as a region-local spawn. A wrong length or a non-finite
coordinate refuses.
================
*/
func summonFlowerPoint(tail []byte) (simulation.Spawn, bool) {
	if len(tail) != summonFlowerTailBytes {
		return simulation.Spawn{}, false
	}
	region := binary.LittleEndian.Uint16(tail[0:2])
	x := math.Float32frombits(binary.LittleEndian.Uint32(tail[2:6]))
	y := math.Float32frombits(binary.LittleEndian.Uint32(tail[6:10]))
	z := math.Float32frombits(binary.LittleEndian.Uint32(tail[10:14]))
	for _, value := range []float32{x, y, z} {
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return simulation.Spawn{}, false
		}
	}
	return simulation.Spawn{RegionID: region, X: float64(x), Y: float64(y), Z: float64(z)}, true
}

/*
================
Runtime.summonFlowerSkill

The staged kind's own default skill, when it is a field this handler can
stand.
================
*/
func (rt *Runtime) summonFlowerSkill(kind string) (enterworld.SkillRow, bool) {
	if rt.Monsters == nil || rt.deps == nil || rt.deps.SkillData() == nil {
		return enterworld.SkillRow{}, false
	}
	ref, ok := rt.Monsters.ReferenceByCodename(kind)
	if !ok || ref.DefaultSkillIDs[0] == 0 {
		return enterworld.SkillRow{}, false
	}
	skill, ok := rt.deps.SkillData().SkillByID(ref.DefaultSkillIDs[0])
	if !ok || !skill.TimedEffect.Pinned || !skill.TimedEffect.Field.Present {
		return enterworld.SkillRow{}, false
	}
	return skill, true
}

/*
================
summonFlowerCooldownMs

The item's authored COOLTIME, or the plan's ten minutes when the row
carries none.
================
*/
func summonFlowerCooldownMs(ref *enterworld.ItemRef) int64 {
	duration := ref.NativeFields.Get("useCooldownDuration528")
	if duration <= 0 || math.IsNaN(duration) || math.IsInf(duration, 0) || math.Trunc(duration) != duration {
		return summonFlowerFallbackCooldownMs
	}
	return int64(duration)
}

/*
================
summonFlowerRefusal

A refusal that is not one of the summon event's shared gates: the optional
banner line, then the ordinary item-use failure. The failure settles the
client's pending use lane (the client clears it only on a 0xB5BD answer);
notice 01:02 shows nothing, so the banner is the whole message. The door
presets a failure frame before the handler runs; this replaces it, so the
answer is exactly this line and one failure.
================
*/
func summonFlowerRefusal(result *OpResult, line, reason string) bool {
	*result = OpResult{}
	if line != "" {
		result.Frames = append(result.Frames, exchangeBanner(line))
	}
	result.Frames = append(result.Frames, itemUseFailure(wire.ErrCodeInvalidRequest).Frames...)
	result.DiagnosticRefusal = reason
	return false
}

/*
================
Runtime.useSummonFlower

The 3/3/3/20 use. Every refusal returns false with the ordinary item-use
failure still in result and spends nothing; a success consumes one item,
starts the per-row reuse delay and replies 0xB5BD.
================
*/
func (rt *Runtime) useSummonFlower(use persistentSummonUse, tail []byte, result *OpResult) bool {
	c := use.character
	point, ok := summonFlowerPoint(tail)
	if !ok {
		return summonFlowerRefusal(result, "", "item-use: summon flower tail is malformed")
	}
	kind := strings.TrimSpace(use.ref.ParamDescriptions[0])
	if kind == summonFlowerTauntKind {
		return summonFlowerRefusal(result, summonFlowerKindLine,
			"item-use: summon flower 01 (taunt) is not supported yet")
	}
	if !strings.HasPrefix(kind, summonFlowerKindPrefix) {
		return summonFlowerRefusal(result, "", "item-use: summon flower names no structure kind")
	}
	skill, ok := rt.summonFlowerSkill(kind)
	if !ok {
		return summonFlowerRefusal(result, "", "item-use: summon flower kind or field skill is missing")
	}
	if c.Level == nil || !enterworld.CharacterAlive(c) {
		return summonFlowerRefusal(result, "", "item-use: summon flower owner unavailable")
	}
	// The summon event's town and battle-arena gates, with no level floor.
	at := rt.liveSpawn(simulation.WorldKey(use.division, c.Name), c, use.nowMs)
	if battlefield, known := world.RegionPlayerCombat(at.RegionID); !known || !battlefield {
		return summonFlowerRefusal(result, partySummonTownLine, "item-use: summon flower refused in town")
	}
	// The placement radius keeps the point in the user's world but a region
	// border can still fall between them, so the point's own region is
	// weighed too.
	if battlefield, known := world.RegionPlayerCombat(point.RegionID); !known || !battlefield {
		return summonFlowerRefusal(result, partySummonTownLine, "item-use: summon flower refused in town")
	}
	if rt.sookRun(use.division, c) != nil {
		return summonFlowerRefusal(result, partySummonArenaLine, "item-use: summon flower refused in the battle arena")
	}
	if rt.summonFlowerInFortressWar(use.division, c) {
		return summonFlowerRefusal(result, summonFlowerWarLine,
			"item-use: summon flower refused in a fortress war")
	}
	// INFERENCE from the tooltip: no field in the Secret Tomb or the Temple
	// of Destruction. The plane owner is the one place the cave difference
	// lives (#1646). A point in another plane is refused too: the tail could
	// otherwise name a matching outdoor region with the dungeon bit masked.
	if !simulation.FeaturesAt(at.RegionID).SummonFlowerFields ||
		!simulation.FeaturesAt(point.RegionID).SummonFlowerFields ||
		!world.SamePlane(at.RegionID, point.RegionID) {
		return summonFlowerRefusal(result, summonFlowerCaveLine,
			"item-use: summon flower refused on a cave plane")
	}
	if simulation.WorldDistance2D(at, point) > summonFlowerPlacementUnits ||
		math.Abs(at.Y-point.Y) > summonFlowerHeightUnits {
		return summonFlowerRefusal(result, "", "item-use: summon flower point is out of placement range")
	}
	key := summonFlowerCooldownKey{division: use.division, name: c.Name, refObjID: use.ref.RefObjID}
	if !rt.summonFlowerUsable(key, use.nowMs) {
		result.Frames = []wire.Frame{{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseError(wire.ErrCodeItemReuseDelay)}}
		result.DiagnosticRefusal = "item-use: summon flower reuse delay"
		return false
	}
	lease, present := rt.EntryPopulationLease(use.division, c.Name)
	if !present {
		return summonFlowerRefusal(result, "", "item-use: summon flower owner has no population")
	}
	// The flower is scenery: untouchable to players, inert to the AI.
	flowerGID, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: use.division, Population: lease, Codename: kind, Position: point, FixedPosition: true,
		NowMs: use.nowMs, LifetimeMs: int64(skill.EffectDurationMs), BodyStatus: summonFlowerBodyStatus,
		Inert: true, AnnounceUnique: false,
	})
	if !spawned {
		return summonFlowerRefusal(result, "", "item-use: summon flower kind could not spawn")
	}
	if _, planted := rt.plantSkillFieldAt(use.division, c, skill, point, flowerGID, use.nowMs); !planted {
		rt.Monsters.ExpireQuestMonster(use.division, flowerGID, use.nowMs)
		return summonFlowerRefusal(result, "", "item-use: summon flower field could not stand")
	}
	remaining := rt.consumeItemUseRow(c, use.row)
	rt.startSummonFlowerCooldown(key, use.nowMs, use.nowMs+summonFlowerCooldownMs(use.ref))
	*result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemUseResponse,
		Payload: wire.EncodeItemUseSuccess(use.request.Slot, remaining, use.request.TypeWord)}}}
	result.Frames = append(result.Frames, rt.updateQuestInventory(c)...)
	return true
}

/*
================
Runtime.summonFlowerInFortressWar

Whether the character stands in a configured fortress world whose war is
running. The fortress authority binds a world to its fortress row at world
creation (ForWorld); a siege-class world no fortress row names is not a
territory and keeps its use.
================
*/
func (rt *Runtime) summonFlowerInFortressWar(division string, c *enterworld.Character) bool {
	if rt.Fortresses == nil {
		return false
	}
	definition, found := instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	if !found || !definition.Siege() || !rt.Fortresses.WarActive(division) {
		return false
	}
	_, configured := rt.Fortresses.ForWorld(definition)
	return configured
}

/*
================
Runtime.retireSummonFlower

A field that retired (its dura elapsed or its owner left the division)
takes its flower with it, so neither half outlives the other. The other
direction is the anchor's liveness, which advanceSkillObject weighs every
tick.
================
*/
func (rt *Runtime) retireSummonFlower(object skillobject.Object, nowMs int64) {
	if object.AnchorGID != 0 && rt.Monsters != nil {
		rt.Monsters.ExpireQuestMonster(object.Division, object.AnchorGID, nowMs)
	}
}
