/*
===========================================================================

skillparty_members.go - who stands inside a party aura

Membership of a party buff aura (skillparty.go owns the cast and the
update): a member joins when they come within the aura's radius and the
buff replacement admits them, and leaves when they walk out, leave the
party or the aura ends. Split from skillparty.go unchanged.

===========================================================================
*/
package action

import (
	"sync/atomic"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
leaveAura

The set walk at 584C... A member whose object is gone is erased (and, since
per-name effect state outlives a logged-out object here, its child is
stopped too). Everyone else is tested by memberLeaves.

A member whose child already ended is erased as well, so the join walk
right after can hand it a new one. Inferred: native erases a set entry when
the child's own retirement notifies the area (the child dies with the
member's death, a loading screen or an equipment re-check); this port has
no such callback, so the walk reads the child's liveness instead. Without
it the set kept the dead token and the member never joined again.
==================
*/
func (rt *Runtime) leaveAura(u *auraUpdate, aura *partyAura, caster *enterworld.Character, now int64) {
	party := rt.auraParty(aura.division, caster)
	from := rt.liveSpawn(simulation.WorldKey(aura.division, caster.Name), caster, now)

	for name, token := range aura.members {
		member := rt.findCharacter(aura.division, name)
		if member == nil {
			rt.effects.RequestVoluntaryStop(aura.division, name, aura.skillID, token)
			delete(aura.members, name)
			continue
		}
		if !rt.instanceLive(aura.division, name, aura.skillID, token) {
			// Finish a requested stop before the join walk can see the old
			// source link and replace the still-live parent through it.
			rt.endAuraInstance(u, *aura, name, token)
			delete(aura.members, name)
			continue
		}

		to := rt.liveSpawn(simulation.WorldKey(aura.division, name), member, now)
		if !memberLeaves(party, member, from, to, aura.radius) {
			continue
		}
		rt.endAuraInstance(u, *aura, name, token)
		delete(aura.members, name)
	}
}

/*
==================
memberLeaves

The native leave rule, in its order:

  - a member outside the caster's party leaves
  - another plane or sector stays: that branch jumps to the keep path
    before distance is read
  - a 3D distance past the radius leaves

Death is never read by this walk.

Native skips the party test when the caster has no party. Owner's rule
(Bard specification, rule 1: the aura is the party's): a caster with no
party keeps the aura on itself only, so when its party dissolves every
ex-member leaves at the next walk. Live, an ex-member of a dissolved
two-member party kept its copy while in range.
==================
*/
func memberLeaves(party map[uint32]bool, member *enterworld.Character, from, to simulation.Spawn, radius uint32) bool {
	if !party[enterworld.ObjectIDForCharacter(member)] {
		return true
	}
	if !samePlaneAdjacent(from, to) {
		return false
	}
	return distance3D(from, to) > float64(radius)
}

/*
==================
joinAura

The party walk after the heal: every other party member not in the set,
alive, on the same plane, within the radius and admitted by buff
replacement gets a child instance under its own authority; its new stats
are owed to the end of the pass. There is no target cap.

A member still loading its scene is skipped: its position already reads
at the destination, but its session is not in the tick's delivery set
(transport Bridge.sessionSnapshot skips scene-loading sessions), so the
installation would reach nobody while the set recorded it as joined -
the member then never saw the aura until a recast (#2789). The walk
runs every scan, so the member joins on the first tick after its scene
goes live, the same presence gate the party pickup and concealment
lanes already use.
==================
*/
func (rt *Runtime) joinAura(u *auraUpdate, aura *partyAura, caster *enterworld.Character, skill enterworld.SkillRow, now int64) {
	party := rt.auraParty(aura.division, caster)
	from := rt.liveSpawn(simulation.WorldKey(aura.division, caster.Name), caster, now)

	for gid := range party {
		member := rt.findCharacterByGid(aura.division, gid)
		if member == nil || member.Name == aura.casterName || aura.members[member.Name] != 0 {
			continue
		}
		if !enterworld.CharacterAlive(member) {
			continue
		}
		if !rt.buffRecipientPresent(aura.division, member) {
			continue
		}
		to := rt.liveSpawn(simulation.WorldKey(aura.division, member.Name), member, now)
		if !partyAreaReach(from, to, aura.radius) || !rt.auraReplacementAllowed(aura.division, member, skill, false) {
			continue
		}

		child := atomic.AddUint32(&rt.castTokenCounter, 1)
		var installed []wire.Frame
		joined := rt.deps.UpdateDeferred(member, "aura-join", func() bool {
			var ok bool
			// Reference server: recipient mode 2 retains the same source link.
			presentation := EffectPresentation{
				Phase: 2, AuraParent: aura.token,
				AreaSourceGID: enterworld.ObjectIDForCharacter(caster), AreaSourceName: aura.casterName,
			}
			installed, ok = rt.commitCharacterEffect(aura.division, member, skill, child, statuseffect.StateActive, true, presentation, now)
			return ok
		})
		if !joined {
			continue
		}
		aura.members[member.Name] = child
		rt.noteMatchSupport(aura.division, caster, member, now)
		u.frames = append(u.frames, simulation.DivisionFrames{DivisionID: aura.division, SourceGID: gid, Frames: simFrames(installed)})
		if rt.instanceWrites(aura.division, member, child) {
			u.oweStats(aura.division, member)
		}
	}
}

/*
==================
auraStatsFrames

The owner's private 0x343C after one aura instance was installed. The
frame and its private routing follow the timed self effect's release
(skilltimedeffect.go), which publishes unconditionally. The gate does not:
the frame is sent only when that instance writes parameters, the condition
under which its retirement republishes the block
(drainStoppedCharacterEffects), so an eshp-only aura adds no frame.
==================
*/
func (rt *Runtime) auraStatsFrames(division string, c *enterworld.Character, skill enterworld.SkillRow, token uint32) []wire.Frame {
	if !rt.instanceWrites(division, c, token) {
		return nil
	}
	stats, err := rt.PlayerBaseStats(division, c)
	if err != nil {
		log.WithError(err).WithFields(log.Fields{"division": division, "character": c.Name, "skill": skill.ID}).Error("aura installation stat projection failed")
		return nil
	}
	return []wire.Frame{{Opcode: wire.OpBaseStats, Payload: stats.Encode()}}
}

// instanceWrites reports that c's instance token writes parameters.
/*
================
instanceWrites
================
*/
func (rt *Runtime) instanceWrites(division string, c *enterworld.Character, token uint32) bool {
	for _, effect := range rt.effects.Snapshot(division, c.Name) {
		if effect.InstanceToken == token {
			return effect.Modifiers.HasWrites()
		}
	}
	return false
}

// auraParty is the caster's party (actor+0x1CB8) as a gid set, empty when
// the caster has no party.
/*
================
auraParty
================
*/
func (rt *Runtime) auraParty(division string, caster *enterworld.Character) map[uint32]bool {
	casterGID := enterworld.ObjectIDForCharacter(caster)
	if rt.PartyMemberSet != nil && caster != nil {
		return rt.PartyMemberSet(division, caster.Name, casterGID)
	}
	// Detached runtimes can supply just the reward roster.
	out := map[uint32]bool{}
	if group := rt.rewardPartyOf(division, casterGID); group != nil {
		for _, member := range group.Members {
			out[member] = true
		}
	}
	return out
}

// auraReplacementAllowed is the reference server's buff replacement check on the
// member's own manager.
/*
================
auraReplacementAllowed
================
*/
func (rt *Runtime) auraReplacementAllowed(division string, member *enterworld.Character, skill enterworld.SkillRow, casterIsRecipient bool) bool {
	if !skill.ReplacementPinned || skill.Replacement.Lnks {
		return true
	}
	return rt.requestEffectReplacement(division, member, skill, effectReplacementContext{casterIsRecipient: casterIsRecipient})
}

/*
==================
buffRecipientPresent

Whether an area buff (a party aura's join walk, a buff field) may install
on c now: a player's session must have its scene live (#2789, the
RewardActorPresent gate). A RuntimeOnly actor, such as a hired caravan
hunter, has no session and nothing to load, so it is always present
(port-only, custom; #6114: the gate kept every party aura and buff field
off hired units, while a targeted buff reached them).
==================
*/
func (rt *Runtime) buffRecipientPresent(division string, c *enterworld.Character) bool {
	if c.RuntimeOnly || rt.RewardActorPresent == nil {
		return true
	}
	return rt.RewardActorPresent(division, c.Name)
}
