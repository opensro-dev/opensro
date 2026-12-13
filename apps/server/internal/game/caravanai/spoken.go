/*
===========================================================================

spoken.go - how an agent says a player's name

Natively a character in a job suit is shown by its job alias, never its
character name. Agents speak in region chat, so a spoken line names a
player by what the world shows (ObservedPlayer.Shown, the alias while
suited); the character name stays the identity for targets, memory and
contracts. An agent is said as before.

===========================================================================
*/

package caravanai

import "strings"

// An agent's character name starts with this; DisplayName shortens it.
const agentNamePrefix = "[AI]"

// What an agent calls a player whose shown name it cannot read: a hirer
// already gone, an attacker the world no longer answers for.
const (
	unknownHirerSpoken    = "friend"
	unknownAttackerSpoken = "Stranger"
)

/*
================
ObservedPlayer.Spoken

The name a spoken line uses: Shown when the world gave one, else Name.
================
*/
func (p ObservedPlayer) Spoken() string {
	if p.Shown != "" {
		return p.Shown
	}
	return p.Name
}

/*
================
spokenNameLocked

How an agent says name: an agent by its short name; a player by the
world's shown name (WorldHooks.Player, read under r.mu as
commandNearLocked does), or unknown when the world has no record, since
only the record knows whether the player wears a job alias.
================
*/
func (r *Runtime) spokenNameLocked(division, name, unknown string) string {
	if strings.HasPrefix(name, agentNamePrefix) {
		return DisplayName(name)
	}
	if r.hooks.Player != nil {
		if p, ok := r.hooks.Player(division, name); ok {
			return p.Spoken()
		}
	}
	return unknown
}

/*
================
hirerSpokenLocked

How a hired agent names its hirer at the end of the hire. A hire also
ends because the hirer is missing, when the live record cannot answer:
the shown name last seen stands in, and with none seen a neutral word,
never the player name. Caller holds r.mu.
================
*/
func (r *Runtime) hirerSpokenLocked(u *AgentUnit) string {
	fallback := u.hirerSpoken
	if fallback == "" {
		fallback = unknownHirerSpoken
	}
	return r.spokenNameLocked(u.Division, u.HiredBy, fallback)
}

/*
================
distressAttackerShownLocked

A call refreshes on every hit; the attacker's shown name is looked up
only when the attacker changes. Caller holds r.mu.
================
*/
func (r *Runtime) distressAttackerShownLocked(division, attacker string) string {
	if call, ok := r.distress[division]; ok && call.AttackerName == attacker &&
		call.AttackerShown != "" && call.AttackerShown != unknownAttackerSpoken {
		return call.AttackerShown
	}
	return r.spokenNameLocked(division, attacker, unknownAttackerSpoken)
}

/*
================
DistressCall.attackerSpoken

The attacker as a responder says it: the shown name kept with the
call, else an agent's short name, never a player's character name.
================
*/
func (call DistressCall) attackerSpoken() string {
	if call.AttackerShown != "" {
		return call.AttackerShown
	}
	if strings.HasPrefix(call.AttackerName, agentNamePrefix) {
		return DisplayName(call.AttackerName)
	}
	return unknownAttackerSpoken
}
