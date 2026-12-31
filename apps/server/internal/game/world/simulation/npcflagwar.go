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
FlagWarKindCodenames

All native CTF references, including the two states of every pole.
================
*/
func FlagWarKindCodenames() []string {
	codes := []string{FlagWarCodenameMasterKeyNPC, FlagWarCodenameFlagNPC, FlagWarCodenameDoorBlue, FlagWarCodenameDoorRed}
	for _, pole := range FlagWarPoleCodenames {
		codes = append(codes, pole[:]...)
	}
	return codes
}
