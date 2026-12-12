/*
===========================================================================

public_rules_arenas.go - the Battle Arena and Muhan rules rows (port-only)

The rules API's rows for SRO_BATTLE_ARENA and SRO_MUHAN, written for a
player who has never seen either: what it is, how to get in, how a run
or a match goes and what it pays. The arena's numbers come from the
engine (world/battlearena), so the guide and the match never disagree;
the guide splits each "Now" into one step per sentence.

Owner 2026-12-11: "What is even Battle Arena? No description, nothing
... Same for Muhan".

===========================================================================
*/
package main

import (
	"fmt"
	"time"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
)

// muhanRearmText is the rest after a run's twentieth wave
// (simulation/muhan_chain.go muhanRearmMinSec/MaxSec, 1800-3600 s).
const muhanRearmText = "30 to 60 minutes"

// muhanFormMinutes is how long a change NPC's monster form lasts (the
// SKILL_MUHAN_*_BUFF01 rows' 900 s; docs/features/MUHAN.md).
const muhanFormMinutes = 15

/*
================
battleArenaRule
================
*/
func battleArenaRule() publicstats.Rule {
	smallWin := battlearena.Coins(battlearena.ModeRandom, battlearena.ResultWin)
	smallOther := battlearena.Coins(battlearena.ModeRandom, battlearena.ResultLose)
	largeWin := battlearena.Coins(battlearena.ModeGuild, battlearena.ResultWin)
	largeOther := battlearena.Coins(battlearena.ModeGuild, battlearena.ResultLose)
	now := fmt.Sprintf("Player-versus-player matches you sign up for. "+
		"Talk to the Battle Arena Manager in a main town while a sign-up window is open (%d minutes, several times a day; the times are on the schedule). "+
		"Sign up alone (random) or with a party of at least %d, at level %d or higher. "+
		"When sign-up closes, the players are split into two teams of up to 8, 16 or 32 and moved into an arena. "+
		"Score matches: every kill, of a player or of the arena's monsters, scores a point for the killer's team. "+
		"Flag matches: take the flags from the white poles and plant them on your team's poles; a flying flag counts far more than kills. "+
		"Random and Party matches pay %d Arena Coins for a win and %d otherwise. Guild and Job matches pay %d for a win and %d otherwise. "+
		"Spend Arena Coins plus gold at the Arena Item Manager near Storage-Keeper Auisan in Hotan for rings, earrings and necklaces. "+
		"Dying in the arena costs no EXP: you come back at your team's gate after %d seconds.",
		int(battlearena.ParticipationWindow/time.Minute), battlearena.MinPartyMembers, battlearena.MinLevel,
		smallWin, smallOther, largeWin, largeOther, battlearena.ReviveAfterMs/int64(time.Second/time.Millisecond))
	return publicstats.Rule{Flag: battlearena.Env, On: battlearena.Enabled(),
		Native: "There is no Battle Arena.",
		Now:    now,
		Why:    "Player-versus-player matches from a later client, imported as optional content."}
}

/*
================
muhanRule
================
*/
func muhanRule() publicstats.Rule {
	now := fmt.Sprintf("A wave-defence battlefield for hunting. "+
		"Talk to the arena manager in a main town and pick a Muhan arena: solo (out of a party) or party (in a party), for levels 75, 85, 95 and 105. "+
		"Each arena sends twenty waves of monsters; the next wave comes once the last one is dead. "+
		"After the twentieth wave the arena rests %s, then starts over. "+
		"Two NPCs inside each arena turn you into a monster form for %d minutes. "+
		"The monsters drop their normal loot; clearing the waves pays nothing extra. "+
		"The arena's exit gate takes you back to town.", muhanRearmText, muhanFormMinutes)
	return publicstats.Rule{Flag: monster.EnvMuhan, On: monster.MuhanEnabled(),
		Native: "There is no Muhan, the Battlefield of Infinity.",
		Now:    now,
		Why:    "Wave-defence hunting from a later client, imported as optional content."}
}
