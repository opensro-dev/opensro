/*
===========================================================================

winter_balance.go - the winter summons' small-shard balance, live

Port-only, not native (SRO_WINTER_SUMMON_BALANCE; the rules and their
numbers are progression/winter_balance.go's). This file applies them:
the points a wave remembers (no stacking), the grade a summon's kill
loots at, whether its unique prepass runs, and a White Knight's snow
flakes. With the switch off every helper answers the native value, so
the loot and the landing are the v1.188 rows as the port runs them.

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// winterChampionGrade is the spawn grade a knight loots at (champion).
	winterChampionGrade = 1
	// winterGradeMask keeps a grade's low nibble; the high nibble is the
	// party flag, which a knight keeps.
	winterGradeMask = 15
	// winterDrawScale is DropRoll's span (0..32767).
	winterDrawScale = 32768
)

/*
================
Runtime.winterStanding

The division's per-point record of the last summon, sized to the points
the balance lands on. Tick goroutine only.
================
*/
func (rt *Runtime) winterStanding(division string, points int) []uint32 {
	w := &rt.winterMissions
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.standing == nil {
		w.standing = map[string][]uint32{}
	}
	if len(w.standing[division]) != points {
		w.standing[division] = make([]uint32, points)
	}
	return w.standing[division]
}

/*
================
Runtime.dropGrade

The spawn grade a kill's loot budget, gold heap and draw attempts read:
the monster's own, except a White Knight under the balance, which loots
as a champion (its party nibble kept).
================
*/
func (rt *Runtime) dropGrade(mob monster.Instance) uint8 {
	if !rt.WinterBalance.Loot(mob.Ref.Codename).Champion {
		return mob.Rarity()
	}
	return mob.Rarity()&^winterGradeMask | winterChampionGrade
}

/*
================
Runtime.winterPrepassRuns

Whether a kill runs the unique prepass: always for every monster the
balance does not name; for a White Knight or Princess under it, on its
chance. A failed draw runs nothing.
================
*/
func (rt *Runtime) winterPrepassRuns(mob monster.Instance) bool {
	rule := rt.WinterBalance.Loot(mob.Ref.Codename)
	if !rule.Ok {
		return true
	}
	if rt.DropRoll == nil {
		return false
	}
	draw, err := rt.DropRoll()
	return err == nil && progression.WinterPrepassRolls(draw, winterDrawScale, rule.PrepassPermille)
}

/*
================
Runtime.winterKnightFlakes

A White Knight's snow flakes under the balance: FlakesMin..FlakesMax,
owned by the killer, scattered as any drop is. None for any other
monster, with the switch off, or outside the event.
================
*/
func (rt *Runtime) winterKnightFlakes(killer *enterworld.Character, mob monster.Instance, at simulation.Spawn, now time.Time) []grounditem.Item {
	if !rt.Christmas.ActiveAt(now) {
		return nil
	}
	rule := rt.WinterBalance.Loot(mob.Ref.Codename)
	if rule.FlakesMax == 0 {
		return nil
	}
	count, ok := rt.rollUniqueCount(rule.FlakesMin, rule.FlakesMax)
	if !ok {
		return nil
	}
	flake, ok := rt.prepareSelectedDrop(loot.DropItem{Codename: progression.ChristmasSnowflakeCodename, Count: uint16(count), Assigned: true}, at, killer.Name, now)
	if !ok {
		return nil
	}
	flake.OwnerJID = enterworld.ObjectIDForCharacter(killer)
	return []grounditem.Item{rt.scatterMonsterDrop(flake, at, mob.Rarity())}
}

/*
================
winterPointHeld

Whether a wave skips a point: never off (the v1.188 rows stack); on,
while the point's last summon (gid, 0 for none yet) still stands.
================
*/
func winterPointHeld(balance progression.WinterSummonBalance, gid uint32, alive func(uint32) bool) bool {
	return !balance.StacksOnPoints() && gid != 0 && alive(gid)
}
