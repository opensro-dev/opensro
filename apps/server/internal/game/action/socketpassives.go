/*
===========================================================================

socketpassives.go - the always-on socket stones a kill, Berserk and a cast read (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY: with it off the
skill table has no stone rows and each answers nothing. Each is read where it
is paid, from the items worn at that moment.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	percentWhole     = 100
	msPerStoneSecond = 1000
	// freeSpellRollKey keeps the stone's chance apart from every other roll
	// of its wearer. Port-chosen: the native keys end at 0x4D000000.
	freeSpellRollKey = 0x4e000000
)

/*
================
socketSkillExpBonus

The skill experience a kill pays on top of base, as every other bonus is
worked out on the base. Skill points are made from it.
================
*/
func (rt *Runtime) socketSkillExpBonus(c *enterworld.Character, base int64) int64 {
	percent := enterworld.HighestLentPassive(c, rt.deps.SkillData(), func(p enterworld.SkillPassiveParameters) uint32 { return p.SkillExpPercent })
	return max(0, base) * int64(percent) / percentWhole
}

/*
================
socketBerserkExtraMs

The extra time of a Berserk that starts now.
================
*/
func (rt *Runtime) socketBerserkExtraMs(c *enterworld.Character) int64 {
	seconds := enterworld.HighestLentPassive(c, rt.deps.SkillData(), func(p enterworld.SkillPassiveParameters) uint32 { return p.BerserkSeconds })
	return int64(seconds) * msPerStoneSecond
}

/*
================
freeSpellPercent
================
*/
func (rt *Runtime) freeSpellPercent(c *enterworld.Character) uint32 {
	return enterworld.HighestLentPassive(c, rt.deps.SkillData(), func(p enterworld.SkillPassiveParameters) uint32 { return p.FreeSpellPercent })
}

/*
================
freeSpellReady

Whether c's next spell costs no MP. It needs the stone still worn, which is
asked first: a waiting cast comes here every tick, and that read allocates
nothing for a wearer without sockets.
================
*/
func (rt *Runtime) freeSpellReady(division string, c *enterworld.Character) bool {
	if rt.freeSpellPercent(c) == 0 {
		return false
	}
	_, ready := rt.freeSpells.Load(simulation.WorldKey(division, c.Name))
	return ready
}

/*
================
waivedManaConsumption

The consumption a cast is checked against: no MP while the arena's mana power
or a free spell covers it. HP, data and cooldown checks stay.
================
*/
func (rt *Runtime) waivedManaConsumption(division string, c *enterworld.Character, cost enterworld.SkillConsumption, now int64) enterworld.SkillConsumption {
	if rt.freeSpellReady(division, c) {
		cost.MP, cost.MPPercent = 0, 0
	}
	return rt.sookManaConsumption(division, c, cost, now)
}

/*
================
spendFreeSpell

The charge of skill's cast, which commits now. A ready free spell pays its MP;
a cast that pays its own rolls the stone's chance for the next one. A skill
without an MP cost does neither, nor does one the arena's mana power covers.
The skill's own price decides, not cost: an instant effect's charge is the
one its admission already waived.
================
*/
func (rt *Runtime) spendFreeSpell(division string, c *enterworld.Character, skill enterworld.SkillRow, cost skillCharge) skillCharge {
	costsMana := skill.Consumption.MP != 0 || skill.Consumption.MPPercent != 0
	if !costsMana || rt.sookPowerActive(division, c, sookMana, rt.Now().UnixMilli()) {
		return cost
	}
	percent := rt.freeSpellPercent(c)
	if percent == 0 {
		return cost
	}
	key := simulation.WorldKey(division, c.Name)
	if _, ready := rt.freeSpells.LoadAndDelete(key); ready {
		cost.mp = 0
		return cost
	}
	if cost.mp <= 0 {
		return cost
	}
	won, err := rt.effectOutcome(criticalActor{division: division, character: c.Name}, freeSpellRollKey, percent)
	if err == nil && won {
		rt.freeSpells.Store(key, struct{}{})
	}
	return cost
}
