/*
===========================================================================

fieldsun.go - the degree-10 Seal of Sun an ordinary monster can drop

Port-only, custom (owner 2026-12-24; progression/fieldsun.go holds the
setting and how its number was measured). A unique's guaranteed reward was
the only drop of a degree-10 Sun. With SRO_FIELD_SUN_KILLS set, one roll per
kill of an ordinary monster of level 91 or more, the first level whose drops
are degree 10, can leave one. It is an ordinary item: tradable, with no
account or character binding.

===========================================================================
*/
package action

import (
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// FieldSunFirstLevel is the lowest monster level that rolls: the
	// first whose own seal class is degree 10 (loot.SealGroupAt).
	FieldSunFirstLevel uint8 = 91
	// FieldSunDegree is the degree of the Sun, whatever the monster's level.
	FieldSunDegree uint8 = 10
	// fieldSunAttempts bounds the redraws of a pick that stepped down to
	// a lower degree, and of a roll past the last whole group.
	fieldSunAttempts = 32
	// dropRollBits is the width of one DropRoll draw (dropRollDomain).
	dropRollBits = 15
	// fieldSunDomain is the size of the roll, two draws wide.
	fieldSunDomain uint32 = 1 << (2 * dropRollBits)
)

/*
================
rollFieldSun

One chance in FieldSunKills. The domain rarely divides evenly by it, so a
value past the last whole group is drawn again: counted, it would win too
often. A failed draw, or a setting above the domain, wins nothing. Off draws
nothing, so every other roll of the kill keeps its place.
================
*/
func (rt *Runtime) rollFieldSun() bool {
	if rt.FieldSunKills == 0 || rt.FieldSunKills > fieldSunDomain || rt.DropRoll == nil {
		return false
	}
	whole := fieldSunDomain - fieldSunDomain%rt.FieldSunKills
	for range fieldSunAttempts {
		value, err := rt.drawFieldSun()
		if err != nil {
			return false
		}
		if value < whole {
			return value%rt.FieldSunKills == 0
		}
	}
	return false
}

/*
================
drawFieldSun

One even value below fieldSunDomain: the first draw is its low half.
================
*/
func (rt *Runtime) drawFieldSun() (uint32, error) {
	low, err := rt.DropRoll()
	if err != nil {
		return 0, err
	}
	high, err := rt.DropRoll()
	return high<<dropRollBits | low, err
}

/*
================
fieldSunDrop

The kill's field Sun. A party kill plans once (reward_group.go), so it rolls
once. A unique has its own Sun and a GM-conjured monster is not hunted. The
native level-gap admission applies as to any ordinary drop; the caller
appends the item after the drop cap, which therefore cannot take it.
================
*/
func (rt *Runtime) fieldSunDrop(winner *enterworld.Character, defeated monster.Instance, at simulation.Spawn, now time.Time) (grounditem.Item, bool) {
	if winner == nil || winner.Level == nil || rt.AboveDegree9Drops.Off() {
		return grounditem.Item{}, false
	}
	if defeated.GMSpawned || defeated.Ref.Level < FieldSunFirstLevel || RollsUniqueDrops(defeated.Rarity()) {
		return grounditem.Item{}, false
	}
	if !rt.rollFieldSun() || !rt.admitMonsterDrop(uint8(*winner.Level), defeated) {
		return grounditem.Item{}, false
	}
	return rt.prepareFieldSun(uniqueDropContext{mob: defeated, at: at, owner: winner.Name, now: now}, FieldSunDegree)
}

/*
================
prepareFieldSun

The won Sun: the unique reward's own seal pick at the degree's top level, so
every piece of the degree can drop from every eligible monster. A piece above
that level steps down to a lower degree and is redrawn.
================
*/
func (rt *Runtime) prepareFieldSun(ctx uniqueDropContext, degree uint8) (grounditem.Item, bool) {
	country, ok := rt.resolveMonsterDropCountry(ctx.mob.Ref.Country)
	items := rt.deps.ItemReferences()
	if !ok || items == nil {
		return grounditem.Item{}, false
	}
	for range fieldSunAttempts {
		item, ok := rt.prepareGuaranteedSeal(degree*levelsPerDegree, enterworld.SealSun, country, ctx)
		if !ok {
			break
		}
		if ref, found := items.ItemRefByCodename(item.Codename); found && enterworld.EquipmentDegree(ref) == int(degree) {
			return item, true
		}
	}
	log.Errorf("field sun: no degree-%d Sun for country %d (%s)", degree, country, ctx.mob.Ref.Codename)
	return grounditem.Item{}, false
}
