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

// What a hired agent calls a hirer whose shown name it never saw.
const unknownHirerSpoken = "friend"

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

How an agent says name: the world's shown name for a player in the world
(WorldHooks.Player, read under r.mu as commandNearLocked does), the
short name otherwise - an agent, or a player who has left.
================
*/
func (r *Runtime) spokenNameLocked(division, name string) string {
	if r.hooks.Player != nil {
		if p, ok := r.hooks.Player(division, name); ok {
			return p.Spoken()
		}
	}
	return DisplayName(name)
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
	if r.hooks.Player != nil {
		if p, ok := r.hooks.Player(u.Division, u.HiredBy); ok {
			return p.Spoken()
		}
	}
	if u.hirerSpoken != "" {
		return u.hirerSpoken
	}
	return unknownHirerSpoken
}

/*
================
distressAttackerShownLocked

A call refreshes on every hit; the attacker's shown name is looked up
only when the attacker changes. Caller holds r.mu.
================
*/
func (r *Runtime) distressAttackerShownLocked(division, attacker string) string {
	if call, ok := r.distress[division]; ok && call.AttackerName == attacker && call.AttackerShown != "" {
		return call.AttackerShown
	}
	return r.spokenNameLocked(division, attacker)
}

/*
================
DistressCall.attackerSpoken

The attacker as a responder says it: the shown name kept with the
call, else the short name.
================
*/
func (call DistressCall) attackerSpoken() string {
	if call.AttackerShown != "" {
		return call.AttackerShown
	}
	return DisplayName(call.AttackerName)
}
