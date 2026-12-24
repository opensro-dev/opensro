/*
===========================================================================

enraged_debuff.go - the Enraged uniques' periodic debuff area

Port-only, custom (monster.EnragedDebuffArea). A unique in combat casts
every few seconds: one debuff, drawn anew, on each player inside its radius.
The debuff goes through the native roll of a monster's hit, so resistances,
pills and cures work as they do on any other; the area itself does no
damage and breaks nothing the player already holds.

===========================================================================
*/
package action

import (
	"log/slog"
	"math"
	"math/rand/v2"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
enragedDebuffKey
================
*/
type enragedDebuffKey struct {
	division string
	gid      uint32
}

/*
================
advanceEnragedDebuffs

Casts every area whose time has come. A unique's clock starts when it
enters combat, so its first cast is one interval in, and is lost when it
leaves combat, walks home or dies.
================
*/
func (rt *Runtime) advanceEnragedDebuffs(nowMs int64) []simulation.DivisionFrames {
	if rt.Monsters == nil {
		return nil
	}
	scaling := rt.Monsters.EnragedScaling()
	if scaling == nil || scaling.DebuffArea == nil {
		return nil
	}
	area := *scaling.DebuffArea
	var out []simulation.DivisionFrames
	var fighting map[enragedDebuffKey]int64
	for _, unique := range rt.Monsters.LiveEnraged() {
		if unique.Returning || unique.Instance.RememberedOpponents() == [2]uint32{} {
			continue
		}
		key := enragedDebuffKey{unique.DivisionID, unique.Instance.Gid}
		due, started := rt.enragedDebuffs[key]
		if !started {
			due = nowMs + enragedDebuffInterval(area)
		} else if nowMs >= due {
			due = nowMs + enragedDebuffInterval(area)
			debuff := area.Debuffs[rand.IntN(len(area.Debuffs))]
			out = append(out, rt.castEnragedDebuff(unique, area, debuff, nowMs)...)
		}
		if fighting == nil {
			fighting = make(map[enragedDebuffKey]int64)
		}
		fighting[key] = due
	}
	rt.enragedDebuffs = fighting
	return out
}

/*
================
enragedDebuffInterval
================
*/
func enragedDebuffInterval(area monster.EnragedDebuffArea) int64 {
	return area.MinIntervalMs + rand.Int64N(area.MaxIntervalMs-area.MinIntervalMs+1)
}

/*
================
enragedDebuffSkill

The debuff as the native skill block a monster's hit would carry.
================
*/
func enragedDebuffSkill(area monster.EnragedDebuffArea, debuff monster.EnragedDebuff) (*abnormal.SkillParams, bool) {
	index, ok := abnormal.SourceIndex(monster.EnragedDebuffKinds[debuff.Name].Tag)
	if !ok {
		return nil, false
	}
	param := abnormal.Param{Present: true, Args: [6]uint32{area.DurationMs, area.Chance, uint32(area.Grade)}}
	copy(param.Args[3:], debuff.Words)
	params := &abnormal.SkillParams{}
	params.Params[index] = param
	return params, true
}

/*
================
castEnragedDebuff

One cast: the area shown to everyone around, then the debuff on each player
inside. A rider takes it in person, or a mount would be a shelter; pets are
left out.
================
*/
func (rt *Runtime) castEnragedDebuff(unique simulation.LiveEnraged, area monster.EnragedDebuffArea, debuff monster.EnragedDebuff, nowMs int64) []simulation.DivisionFrames {
	division, instance := unique.DivisionID, unique.Instance
	mover, ok := rt.Monsters.Mover(division, instance.Gid)
	params, known := enragedDebuffSkill(area, debuff)
	if !ok || !known {
		return nil
	}
	in := monsterStrikeInput{division: division, instance: instance, from: mover.LivePoseAt(nowMs, nil), now: nowMs}
	center, radius := in.origin(), area.Radius
	blast := wire.EnragedBlastFrame(instance.Gid, float32(radius))
	out := []simulation.DivisionFrames{{DivisionID: division, SourceGID: instance.Gid,
		Frames: []simulation.Frame{{Opcode: blast.Opcode, Payload: blast.Payload}}}}
	sight := rt.areaNeedsSight(center)
	for _, victim := range rt.monsterAreaCandidates(in, center, radius) {
		if victim.hostility.OwnerGid != 0 || !simulation.MonsterAreaStrikes(instance, victim.hostility) {
			continue
		}
		if !worldgeom.SamePlane(center.RegionID, victim.pose.RegionID) {
			continue
		}
		if math.Hypot(simulation.WorldDistance2D(center, victim.pose), victim.pose.Y-center.Y) > radius+victim.radius {
			continue
		}
		if sight && !rt.LineOfSight(center, simulation.NavOwner{}, victim.pose) {
			continue
		}
		out = append(out, rt.landEnragedDebuff(in, params, area.Grade, victim.owner)...)
	}
	return out
}

/*
================
landEnragedDebuff

The native roll on one player, and the statuses it lands.
================
*/
func (rt *Runtime) landEnragedDebuff(in monsterStrikeInput, params *abnormal.SkillParams, grade uint8, player *enterworld.Character) []simulation.DivisionFrames {
	snapshot := rt.characterSnapshot(in.division, player)
	if snapshot == nil {
		return nil
	}
	defender, _, err := rt.playerCombatStats(in.division, snapshot)
	if err != nil {
		slog.Warn("enraged debuff: no combat stats", "division", in.division, "err", err)
		return nil
	}
	// The native roll shortens and weakens a status on a target above the
	// grade's level. The grade here only says which pills cure it, so every
	// level takes the configured chance and time.
	defender.Level = min(defender.Level, grade*10)
	var wall *enterworld.SkillWall
	if standing, ok := rt.standingWallOf(in.division, snapshot.Name); ok {
		wall = &standing.wall
	}
	records, err := rt.rollMonsterOnPlayer(in.division, in.instance, params, snapshot, defender, wall)
	if err != nil {
		slog.Warn("enraged debuff: roll failed", "division", in.division, "err", err)
		return nil
	}
	if len(records) == 0 {
		return nil
	}
	owner := rt.newPlayerAbnormalOwner(in.division, player, in.now)
	owner.sources = rt.capturePlayerAbnormalSources(in.division, player, owner.block, records)
	landed := false
	rt.deps.Update(player, "enraged-debuff", func() bool {
		if player.DeletePending || !enterworld.CharacterAlive(player) {
			return false
		}
		owner.applyHit(abnormal.HitContext{}, records)
		landed = true
		return true
	})
	if !landed {
		return nil
	}
	return playerAbnormalDivisionFrames(in.division, player.ID, rt.playerAbnormalPublication(in.division, player, owner))
}
