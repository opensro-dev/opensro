/*
===========================================================================

battlearena_field.go - the Battle Arena's fielding at the window close

Port-only, not native (#3910). The matcher hook a window's close calls
(battlearena.go) and its helpers: the party check at the close, the
matcher's fighter lookup and coin, the answers owed to an application
left without a match or a plan whose world layer could not open, and
the one-fighter transfer onto a side's gate with the side as event
team. Each plan this fields becomes a match through
battleArenaStartMatch, which the match owner (battlearena_match.go)
keeps with the running match it builds.

===========================================================================
*/

package action

import (
	"math/rand/v2"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
battleArenaField

The matcher hook (rt.battleArenaMatcher): every bucket's applications
first pass the close's entry check (battleArenaCheckEntries), then a
bucket of a running rule fields its plans, and every plan starts a
match. A bucket of a
rule this port does not run ends with the window, unmatched, and
every unmatched application hears the game cancelled.

Once a bucket's matches stand, the arena set {4, mode, rule} goes to
the whole server through the registration notices' broadcast
(battleArenaBroadcast), once for the bucket, not once per match: the
reference server's shard manager fields a (mode, rule) bucket, moving
every fighter in, and then sends the game server one arm for that
mode and rule, which the game server relays to every world it runs
with no recipient test. Every match's state sync then follows to its
seated fighters, after the arm, as the later client's arm hides the
score windows a state sync opened. Inference: a bucket that starts no
match arms nobody, as no match of it will ever close and send the end
that undoes the arm. The returned frames go out with the scheduler
tick's publication, in order.
================
*/
func (rt *Runtime) battleArenaField(_ battlearena.Slot, buckets map[int][]battlearena.Entry) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	keys := make([]int, 0, len(buckets))
	for key := range buckets {
		keys = append(keys, key)
	}
	sort.Ints(keys)
	nowMs := rt.Now().UnixMilli()
	for _, key := range keys {
		entries := buckets[key]
		if len(entries) == 0 {
			continue
		}
		mode, rule := entries[0].Mode, entries[0].Rule
		if mode == battlearena.ModeParty {
			entries = rt.battleArenaPartiesAtClose(entries)
		}
		entries = rt.battleArenaCheckEntries(entries)
		var plans []battlearena.Plan
		if battlearena.RunningRules[rule] {
			plans = battlearena.FieldBucket(mode, rule, entries, rt.battleArenaResolve, rt.battleArenaCoin)
		}
		// Every application the matcher left without a match is told the
		// game is cancelled, which drops its mark; the book has already
		// let the application go.
		rt.reportArenaField(buckets[key], entries, plans)
		var started []*battleArenaMatch
		for _, plan := range plans {
			if match := rt.battleArenaStartMatch(plan, nowMs); match != nil {
				started = append(started, match)
			}
		}
		if len(started) == 0 {
			continue
		}
		out = append(out, rt.battleArenaBroadcast(wire.EncodeBattleArenaArm(uint8(mode), uint8(rule)))...)
		for _, match := range started {
			sync := []wire.Frame{{Opcode: wire.OpBattleArenaNotice,
				Payload: wire.EncodeBattleArenaSync(uint32(match.clockEndsMs), uint32(nowMs), uint8(match.plan.Mode), uint8(match.plan.Rule))}}
			out = append(out, simulation.DivisionFrames{DivisionID: match.division, Deliver: func() {
				rt.battleArenaTellSeated(match, sync)
			}})
		}
	}
	return out
}

/*
================
battleArenaCancelled

An unmatched application's answers: one {0xFF, code} for each of its
recipients (battlearena.CancelRecipients) still in the division, the
code battlearena.CancelCode's (6, the game cancelled, or 5 for a job
fighter with no level band). One who has left the game hears nothing, as the reference
server drops an answer for a character it no longer holds.
================
*/
func (rt *Runtime) battleArenaCancelled(entry battlearena.Entry, detail string) []battleArenaRefusal {
	var refusals []battleArenaRefusal
	for _, gid := range battlearena.CancelRecipients(entry) {
		if fighter, ok := rt.battleArenaResolve(entry.Division, gid); ok {
			refusals = append(refusals, battleArenaRefusal{name: fighter.Name, code: battlearena.CancelCode(entry), detail: detail})
		}
	}
	return refusals
}

/*
================
battleArenaNoMatchWorld

A plan whose arena world layer could not be opened: every fighter of
both sides still in the division hears {0xFF, 7}
(battlearena.RefuseNoMatchWorld), as the shard manager queues 7 for
each unit whose game world it fails to create a layer for (a random
or job fighter, both parties or both guilds of a pairing).
================
*/
func (rt *Runtime) battleArenaNoMatchWorld(plan battlearena.Plan) []battleArenaRefusal {
	var refusals []battleArenaRefusal
	for _, side := range plan.Sides {
		for _, fighter := range side {
			if found, ok := rt.battleArenaResolve(plan.Division, fighter.Gid); ok {
				refusals = append(refusals, battleArenaRefusal{name: found.Name, code: battlearena.RefuseNoMatchWorld})
			}
		}
	}
	return refusals
}

/*
================
battleArenaPartiesAtClose

The party check at the close, as the reference shard manager runs it
before it sends a party match: an application stands only while its
applicant is online and still in the party it applied with, and that
party fights as it stands now - a member who left after the
application stays home, one who joined since goes along. A dropped
application keeps no members: the matcher leaves it out and, as the
shard manager drops it silently, nobody hears the game cancelled.
================
*/
func (rt *Runtime) battleArenaPartiesAtClose(entries []battlearena.Entry) []battlearena.Entry {
	out := make([]battlearena.Entry, len(entries))
	for index, entry := range entries {
		entry.PartyMembers = nil
		if party := rt.rewardPartyOf(entry.Division, entry.Gid); party != nil && party.Order == entry.PartyOrder {
			entry.PartyMembers = append([]uint32(nil), party.Members...)
		}
		out[index] = entry
	}
	return out
}

/*
================
battleArenaCoin

The matcher's coin: a fair flip, unless a test pinned one.
================
*/
func (rt *Runtime) battleArenaCoin() bool {
	if rt.battleArenaFlip != nil {
		return rt.battleArenaFlip()
	}
	return rand.IntN(2) == 0
}

/*
================
battleArenaResolve

A party member or guild entrant, by identity, as a fighter: only a
character still in the division, at the level the close's entry check
answers (battleArenaFieldLevel).
================
*/
func (rt *Runtime) battleArenaResolve(division string, gid uint32) (battlearena.Fighter, bool) {
	unlock := rt.lockDivision(division)
	defer unlock()
	character := rt.findCharacterByGid(division, gid)
	if character == nil {
		return battlearena.Fighter{}, false
	}
	return battlearena.Fighter{
		Division: division, CharacterID: character.ID, Name: character.Name,
		Gid: gid, Level: battleArenaFieldLevel(character), Alias: character.Job.Alias,
	}, true
}

/*
================
battleArenaFieldLevel

The level the close fields a fighter on: the entry check's answer
carries the player's highest level reached as it stands at the close
(the record's maximum level, never below the level itself: a record
stores the maximum only when it differs), and the shard manager files
it over the application's in every mode. The caller holds the division
door.
================
*/
func battleArenaFieldLevel(c *enterworld.Character) int {
	level := rewardLevel(c)
	if c.MaxLevel != nil {
		level = max(level, *c.MaxLevel)
	}
	return int(level)
}

/*
================
battleArenaShownName

The name the arena shows other players for a fighter, in the Score
rank rows and the Flag take and placement notices: the job arena names
its fighters by job alias, every other mode by character name.
================
*/
func battleArenaShownName(mode int, fighter battlearena.Fighter) string {
	if mode == battlearena.ModeJob {
		return fighter.Alias
	}
	return fighter.Name
}

/*
================
battleArenaRefusal

One character owed a {0xFF, code} answer outside an application.
================
*/
type battleArenaRefusal struct {
	detail string
	name   string
	code   uint8
}

/*
================
battleArenaRefuse

Pushes each refusal to its character, with no lock held.
================
*/
func (rt *Runtime) battleArenaRefuse(division string, refusals []battleArenaRefusal) {
	if rt.PushCharacterFrames == nil {
		return
	}
	for _, refusal := range refusals {
		frames := []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaRefusal(refusal.code)}}
		if refusal.detail != "" {
			frames = append(frames, wire.NotificationFrame(refusal.detail))
		}
		rt.PushCharacterFrames(division, refusal.name, frames)
	}
}

/*
================
battleArenaRelay

Shard-manager answers at the close (refused, unmatched, no level band,
no layer): the game server drops the mark of each character named
with a non-zero code, then relays the code
(battleArenaRefuse). The transfer's own refusal (8) is the game
server's and leaves the mark.
================
*/
func (rt *Runtime) battleArenaRelay(division string, refusals []battleArenaRefusal) {
	for _, refusal := range refusals {
		rt.battleArena.book.Unmark(division, refusal.name)
	}
	rt.battleArenaRefuse(division, refusals)
}

/*
================
battleArenaGateSpawn

A side's entry landing.
================
*/
func battleArenaGateSpawn(world battlearena.World, side int) simulation.Spawn {
	gate := world.Gates[side]
	return simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z}
}

/*
================
battleArenaTeam

A side's event membership: the match's layer and the side as the team
byte. The reference server writes the participant's arena team into the
character data and every spawn of them, ahead of the flag war's own
byte, so the v1.150 client's own event-team branches take over inside
the arena: enemy names red, team mates white (client 858810), the
team's fortress-war uniform (client 868C90: team 0 the red dress index
3, team 1 the blue 4) and the attack admission by team alone
(client 868F40).
================
*/
func battleArenaTeam(lease instance.Lease, side int) *domain.EventMembership {
	return &domain.EventMembership{ID: uint32(lease.ID), Team: uint8(side)}
}

/*
================
transferToTeamInstance

A Battle Arena or CTF fighter onto their side's spawn, the team granted in the relocation's
own commit so the arrival's character data already carries it. Leaving
the layer (any teleport, the close's evacuation) ends the membership
(setCharacterWorld); a transfer that fails after the commit takes it back.
================
*/
func (rt *Runtime) transferToTeamInstance(division string, c *enterworld.Character, lease instance.Lease, gate simulation.Spawn, side int) instance.Status {
	unlock := rt.lockDivision(division)
	defer unlock()
	status := rt.transferCharacterToInstanceAdmitted(division, c, lease, gate, func() bool {
		c.EventMembership = battleArenaTeam(lease, side)
		return true
	})
	if status != instance.Success {
		rt.deps.Update(c, "instance-team-clear", func() bool {
			if c.EventMembership != nil && c.EventMembership.ID == uint32(lease.ID) &&
				instance.ID(domain.CharacterWorldInstance(c)) != lease.ID {
				c.EventMembership = nil
			}
			return true
		})
	}
	return status
}
