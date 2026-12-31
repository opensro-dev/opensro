/*
===========================================================================

playerpetrify.go - the stone curse as a skill instance, on players

The reference server installs a snts curse as a mode-2 skill instance on
the victim and shows it through the skill row's own attached effect; the
same standing instance is what its mob target checks refuse. The port keeps
the curse in abnormal slot 12, so this file owns the two wire frames the
slot publishes, the spawn row a late observer reads, and the predicate
the monster leg asks.

===========================================================================
*/

package action

import (
	"slices"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
PlayerStoneCursed

The reference server's two mob target checks, reached through the world
controller's tables, test that the target is a player and then refuse it
when its stone instance stands (a non-zero char+0xC44). The port carries that
instance as abnormal slot 12, so the monster leg's acquisition, area
candidate and attack-command gates ask here instead of reading a record
field. Only the command path asks: the native checks are selection checks,
and the port infers that a release of a cast the monster already owns is
not re-checked (the release revalidation was not traced).
================
*/
func (rt *Runtime) PlayerStoneCursed(division string, playerGID uint32) bool {
	character := rt.findCharacterByGid(division, playerGID)
	if character == nil {
		return false
	}
	return rt.stoneCursed(division, character.Name)
}

/*
================
stoneCursed

PlayerStoneCursed for a player already in hand.
================
*/
func (rt *Runtime) stoneCursed(division, name string) bool {
	block := rt.playerAbnormal(division, name)
	return block != nil && block.Mask&abnormal.Petrify.Bit() != 0
}

/*
==================
playerPetrifyFrames

The native stone curse is a mode-2 skill instance on the victim: the
target-instance install sends the attached-effect buff-add naming the
RefSkill id and the instance token (0xB0BD), and the retirement pass
retires that same token. The port keeps
the curse in abnormal slot 12, so the slot carries both (Record.SkillID /
Record.InstanceToken). Both sides of a transition are the owner's own: the
slot it retained before the change and the block it worked on, never a
later committed block. A curse that lands on a standing one is refused by
the block's equal-grade rule, so it publishes neither frame.
==================
*/
func (rt *Runtime) playerPetrifyFrames(o *playerAbnormalOwner, gid uint32) []wire.Frame {
	before := o.petrifyBefore
	after := abnormal.Slot{}
	if o.block != nil {
		after = o.block.Slots[abnormal.Petrify]
	}
	if o.maskBefore&abnormal.Petrify.Bit() == 0 {
		if !after.Active || after.SkillID == 0 {
			return nil
		}
		skills := rt.deps.SkillData()
		if skills == nil {
			return nil
		}
		row, ok := skills.SkillByID(after.SkillID)
		if !ok {
			return nil
		}
		// The client resolves the row's icon and ACT_L stage from this
		// instance; abnormal bit 0x1000 has no client code to draw it.
		payload, err := (wire.AttachedEffect{GID: gid, SkillID: after.SkillID,
			InstanceToken: after.InstanceToken, Phase: 2}).Encode(
			wire.AttachedEffectLayout{Status: row.SpawnStatus, Rider: row.EffectRider})
		if err != nil {
			panic(err)
		}
		return []wire.Frame{{Opcode: wire.OpAttachedEffect, Payload: payload}}
	}
	if !before.Active || before.InstanceToken == 0 || after.Active {
		return nil
	}
	ended, err := (wire.EndedEffectInstances{InstanceTokens: []uint32{before.InstanceToken}}).Encode()
	if err != nil {
		panic(err)
	}
	return []wire.Frame{{Opcode: wire.OpEndedEffectInstances, Payload: ended}}
}

/*
================
petrifySpawnSkill

The curse's row in a peer spawn projection (#5282): the registry the
projection reads never sees slot 12, so without this a player who comes
into view after the curse landed sees neither stone nor icon. Natively
the curse is a skill instance on the victim and rides the ordinary
spawn effect list; this builds that row from the slot, with the same
liveness rule the block's own expiry pass uses (an age past the
duration is dead even before the tick clears it) and the same token
gates the registry projection applies.
================
*/
func (rt *Runtime) petrifySpawnSkill(divisionID, characterName string, nowMs int64) (enterworld.EntrySkill, bool) {
	block := rt.playerAbnormal(divisionID, characterName)
	if block == nil {
		return enterworld.EntrySkill{}, false
	}
	slot := block.Slots[abnormal.Petrify]
	if !slot.Active || slot.SkillID == 0 || slot.InstanceToken == 0 {
		return enterworld.EntrySkill{}, false
	}
	age := nowMs - slot.StartedAt
	if age < 0 {
		age = 0
	}
	if uint32(age) > slot.DurationMs {
		return enterworld.EntrySkill{}, false
	}
	skills := rt.deps.SkillData()
	if skills == nil {
		return enterworld.EntrySkill{}, false
	}
	ref, ok := skills.SkillByID(slot.SkillID)
	if !ok {
		return enterworld.EntrySkill{}, false
	}
	row := enterworld.EntrySkill{ID: slot.SkillID, Status: 2, HasStatus: ref.SpawnStatus}
	if ref.SpawnToken {
		token := slot.InstanceToken
		remaining := slot.DurationMs - uint32(age)
		row.Token = &token
		row.Remaining = &remaining
	}
	return row, true
}

/*
================
withPetrifySpawnSkill

A spawn projection plus the petrify row, when the curse stands. The
cached projection belongs to the registry alone and is never mutated:
the row is rebuilt per call (its remaining time moves with the clock)
and appended to a copy.
================
*/
func (rt *Runtime) withPetrifySpawnSkill(divisionID, characterName string, nowMs int64, out []enterworld.EntrySkill) []enterworld.EntrySkill {
	row, ok := rt.petrifySpawnSkill(divisionID, characterName, nowMs)
	if !ok {
		return out
	}
	return append(slices.Clone(out), row)
}
