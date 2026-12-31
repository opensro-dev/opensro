/*
===========================================================================

playerdeath.go - the player's fatal transition in the character door

settlePlayerDeathInDoor is the shared death settlement, moved here whole
out of playerabnormal.go when that file passed the source-size limit
(CI check:source-size on #5195). It settles the corpse at its live point,
retires body effects and every interaction the death writes over,
releases the ridden vehicle, settles the death's cost in the same door
and ends with the victim's private death notice.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
settlePlayerDeathInDoor

settlePlayerDeathInDoor is the shared fatal transition: the corpse settles
at its live point, body effects retire, and the death penalty commits in
the same door as the lethal HP.
==================
*/
func (rt *Runtime) settlePlayerDeathInDoor(division string, c *enterworld.Character, killer deathKiller, now int64) (effects, progression []wire.Frame) {
	rt.clearPotionRecovery(division, c.Name)
	rt.noteSiegePlayerDeath(division, c, killer.player)
	state := rt.Worlds.Update(simulation.WorldKey(division, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) { world.SettleDeath(now) })
	writeBackWorld(c, state)
	// Also retire the legacy persisted segment echo. A reconnect must seed
	// the corpse, not the destination of its last living movement.
	c.World.MoveSegment = nil
	// Natively the death records where the player died, the
	// reverse return's second destination. Port-only, custom: a ranked
	// duel's death is a lost round at a field spot the matcher picked,
	// so it keeps the player's last real death point (bug report
	// BR-261215-2143-D859).
	if point, ok := recordedPoint(c, state.Spawn); ok && !rt.pvpDuelFighting(c) {
		c.World.LastDeathPoint = point
	}
	effects = rt.retireBodyEffectsOnDeath(division, c)
	// The native death writes the interaction state 0:
	// an open warehouse ends with its user's death.
	rt.endStorageInteraction(division, c.Name)
	// Natively the ridden vehicle is released with its rider's death.
	// The killer's job honor account marks the scattered goods lost to it.
	lostTo := honorAccount(killer.player)
	released, owned := rt.releaseRiddenVehicleInDoor(division, c, now, lostTo)
	effects = append(effects, released...)
	// Natively a pending return or reverse-return cast is cancelled.
	effects = append(effects, rt.cancelReturnOnDeathInDoor(division, c)...)
	// The native death leaves battle before the life change.
	effects = append(effects, rt.leaveBattleState(division, c, now)...)
	// The death's cost (pkdeath.go) commits in the fatal HP closure, so the
	// corpse and its EXP loss, drop and PK relief are one durable
	// transition; packet routing happens after the door closes.
	cost := rt.settleDeathCostInDoor(division, c, killer, now)
	// The death is settled (kind stamped, cost committed): the game
	// log's character event rides out here, enqueue-only like every
	// door-side journal hook.
	if rt.RecordCharacterDeath != nil {
		killerName := ""
		if killer.player != nil {
			killerName = killer.player.Name
		}
		if killer.player == nil && killer.monster != nil {
			killerName = killer.monster.Ref.Codename
		}
		rt.RecordCharacterDeath(division, c, c.DeathKind, killerName)
	}
	effects = append(effects, cost.public...)
	progression = cost.actor
	// The death's cost reads the interaction state the player died in
	// (an open exchange or stall latches the penalty drop, #4490
	// U6-08); only then does the death write the state 0 over the rest
	// of it, as it already does over the warehouse above: a kept or
	// visited stall, an NPC function window and an exchange end here.
	// Movement weighs that state (PlayerMovementInteractionLocked),
	// so one left standing refuses every ground command after the
	// rebirth (#5167).
	rt.AbandonStall(division, c.Name)
	if rt.Selected != nil {
		rt.Selected.Clear(division, c.Name)
	}
	if rt.NpcDialogs != nil {
		rt.NpcDialogs.Clear(division, c.Name)
	}
	rt.AbandonExchange(division, c.Name)
	// Port-only, not native: any death clears the streak (mostwanted.go).
	wantedPrivate, wantedPublic := rt.clearMostWantedInDoor(division, c, "death", now)
	effects = append(effects, wantedPublic...)
	progression = append(progression, wantedPrivate...)
	if rt.ReleaseQuestCapturesOnDeath != nil {
		frames, _ := rt.ReleaseQuestCapturesOnDeath(c)
		progression = append(progression, frames...)
	}
	// Natively the death ends with the victim's private notice of its kind,
	// which labels the death box's rebirth button (wire/deathnotice.go).
	progression = append(progression, owned...)
	return effects, append(progression, wire.DeathNoticeFrame(rt.deathNoticeKind(c.DeathKind)))
}
