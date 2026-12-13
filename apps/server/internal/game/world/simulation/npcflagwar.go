/*
===========================================================================

npcflagwar.go - Capture the Flag objects shared by the match, reference
mirror and model export. The native event is independent of Battle Arena.

===========================================================================
*/
package simulation

// Arena object codenames (v1.150 data, ref ids 24135-24144).
const (
	FlagWarCodenameMasterKeyNPC = "NPC_EVENT_FLAGWAR_MASTERKEY" // 24135
	FlagWarCodenameFlagNPC      = "NPC_EVENT_FLAGWAR_FLAG"      // 24142
	FlagWarCodenameDoorBlue     = "NPC_EVENT_FLAGWAR_DOOR_BLUE" // 24143
	FlagWarCodenameDoorRed      = "NPC_EVENT_FLAGWAR_DOOR_RED"  // 24144
)

// Pole codenames by pole index, plain and flying (flap) shapes.
var FlagWarPoleCodenames = [3][2]string{
	{"NPC_EVENT_FLAGWAR_FLAGPOLE_WHITE", "NPC_EVENT_FLAGWAR_FLAP_FLAGPOLE_WHITE"},
	{"NPC_EVENT_FLAGWAR_FLAGPOLE_RED", "NPC_EVENT_FLAGWAR_FLAP_FLAGPOLE_RED"},
	{"NPC_EVENT_FLAGWAR_FLAGPOLE_BLUE", "NPC_EVENT_FLAGWAR_FLAP_FLAGPOLE_BLUE"},
}

/*
================
flagWarKindNeeds

The event has no town placements. All ten types still need a reference
and a model before a match can publish them to a player.
================
*/
func flagWarKindNeeds() []arenaKindNeed {
	const source = "Capture the Flag characterdata"
	needs := []arenaKindNeed{
		{FlagWarCodenameMasterKeyNPC, source},
		{FlagWarCodenameFlagNPC, source},
		{FlagWarCodenameDoorBlue, source},
		{FlagWarCodenameDoorRed, source},
	}
	for _, pole := range FlagWarPoleCodenames {
		needs = append(needs, arenaKindNeed{pole[0], source}, arenaKindNeed{pole[1], source})
	}
	return needs
}
