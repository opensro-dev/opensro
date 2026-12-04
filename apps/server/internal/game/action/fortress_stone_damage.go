/*
===========================================================================

fortress_stone_damage.go - the fort stone's damage per guild, kept at hit time

The reference server credits every basic-attack hit a player lands on a
fort stone to the guild the player is in at that moment, one row per
guild in the fortress's stone-damage list, appended at the guild's first
hit. When the stone breaks, the top guild is the row with strictly
greater damage in list order, starting from 0: a tie keeps the guild that
hit first, a stone no player damaged answers guild 0, and guild 0 (the
guildless) is a row like any other.

The ledger lives in memory only: a war a restart cuts short is settled
at boot (#4977), so nothing here is saved.

===========================================================================
*/
package action

import (
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
stoneDamageKey
================
*/
type stoneDamageKey struct {
	division string
	fortress uint32
}

/*
================
stoneDamageRow

One guild's damage on the stone. Natively a dword, so it wraps.
================
*/
type stoneDamageRow struct {
	guild  int64
	damage uint32
}

/*
================
fortressStoneDamage

Each fortress's rows, in first-hit order.
================
*/
type fortressStoneDamage struct {
	mu   sync.Mutex
	rows map[stoneDamageKey][]stoneDamageRow
}

/*
================
fortressStoneDamage.credit
================
*/
func (l *fortressStoneDamage) credit(key stoneDamageKey, guild int64, damage uint32) {
	if damage == 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.rows == nil {
		l.rows = map[stoneDamageKey][]stoneDamageRow{}
	}
	rows := l.rows[key]
	for i := range rows {
		if rows[i].guild == guild {
			rows[i].damage += damage
			return
		}
	}
	l.rows[key] = append(rows, stoneDamageRow{guild: guild, damage: damage})
}

/*
================
fortressStoneDamage.take

The top guild, and the fortress's rows cleared: the stone's break and
the war's end both start the next count from nothing.
================
*/
func (l *fortressStoneDamage) take(key stoneDamageKey) int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	rows := l.rows[key]
	delete(l.rows, key)
	var best int64
	var most uint32
	for _, row := range rows {
		if row.damage > most {
			best, most = row.guild, row.damage
		}
	}
	return best
}

/*
================
creditStoneHit

A committed basic-attack hit on a fort stone, credited to the attacker's
guild as it is now. Called inside the attacker's character door, so it
reads only the character, never the guild store.
================
*/
func (rt *Runtime) creditStoneHit(division string, attacker *enterworld.Character, target monster.Instance, committed []simulation.MonsterDamageResult) {
	if !target.Ref.Structure || target.Ref.TypeID4 != structureKindFortStone {
		return
	}
	record, _, ok := rt.structureFortress(division, target)
	if !ok {
		return
	}
	var guild int64
	if attacker.GuildID != nil {
		guild = *attacker.GuildID
	}
	var damage uint32
	for _, hit := range committed {
		if hit.BeforeHP > 0 {
			damage += hit.Damage
		}
	}
	rt.fortressStoneDamage.credit(stoneDamageKey{division, record.ID}, guild, damage)
}
