/*
===========================================================================

inviteadmission.go - who may propose a party, and to whom

The checks a party invite (0x70D5) and an in-party proposal (0x751A)
run on their proposer and target before any prompt goes out, apart
from the handlers that send the prompts (register.go).

===========================================================================
*/
package party

import "opensro.online/server/internal/game/enterworld"

/*
==================
proposerRefusal

The reference server's party formation check, which its party form request
runs before it reads the target: a proposer that is not alive
(life state other than 1) or below
level 5 cannot form a party. 0 admits.

Its other gates do not reach the port. INFERENCE: the operation mask
0x1000 (the operation mask test, 0x2C19) is a quest operation
bit, and no v1.150 quest sets it (quest definitions admit only 0x60000).
The body state bytes +4/+6/+7 (0x2C09) have no proven meaning yet; the
port leaves them open rather than guess a refusal.
==================
*/
func proposerRefusal(actor *enterworld.Character) uint8 {
	if !enterworld.CharacterAlive(actor) {
		return proposerUnable
	}
	if actor.Level == nil || *actor.Level < minCreatorLevel {
		return proposerTooLow
	}
	return 0
}

// inviteOtherTeam is the reference server's 0x2C28: an invite across
// Battle Arena teams.
const inviteOtherTeam uint8 = 0x28

// inviteTargetBusy is the low byte of the reference server's 0x2C06: the
// target is busy (a Battle Arena flag take or placement of theirs).
const inviteTargetBusy uint8 = 0x06

/*
==================
targetBusyRefusal

The reference server's party target check opens with the target's busy
state, right after the hit range: a busy target refuses the form
request and the in-party proposal with 0x2C06, before the party tests.
0 admits; with no TargetBusy installed nobody is busy.
==================
*/
func (r *Runtime) targetBusyRefusal(divisionID string, target *enterworld.Character) uint8 {
	if r.TargetBusy != nil && r.TargetBusy(divisionID, target) {
		return inviteTargetBusy
	}
	return 0
}

/*
==================
eventTeamRefusal

The reference server's party target check refuses, inside a Battle
Arena world, a target on another team than the proposer (both arena
teams compared, 0x2C28), for the form request and the in-party proposal
alike; team mates party freely, and nothing forms a party for them. The
event membership is that team (port-only, #3910: the arena grants one,
and the ranked duel for its sides (action pvpDuelTeam), each only while
its holder stands in the match's layer), so two players outside every
event pass. 0 admits.
==================
*/
func eventTeamRefusal(actor, target *enterworld.Character) uint8 {
	a, b := actor.EventMembership, target.EventMembership
	if a == nil && b == nil {
		return 0
	}
	if a == nil || b == nil || a.ID != b.ID || a.Team != b.Team {
		return inviteOtherTeam
	}
	return 0
}
