/*
===========================================================================

flagWarText.mjs - Capture the Flag's English notices

Corrections laid over the shipped cells by textResources.mjs. A shard signs
players up either at the town NPC only or from anywhere, and the notices
must say which, so the second table replaces the lines that name the town.

===========================================================================
*/

export const FLAG_WAR_TEXT = Object.freeze( {
	UIIT_MSG_FLAGWAR_GO_TO_ZONE: "Camp revival in 30 seconds if the match is still active.",
	UIIT_MSG_FLAGWAR_GAME_START_MISSION: "Defeat the monsters, take the key to open your gate, then capture the flag.",
	UIIT_MSG_FLAGWAR_STANDBY_1: "Capture the Flag starts in 1 minute. Be in town and dismount to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_REQ: "Register for Capture the Flag",
	UIIT_MSG_FLAGWAR_GAME_JOIN_REQ_CANCEL: "Cancel Capture the Flag registration",
	UIIT_MSG_FLAGWAR_GAME_CANCEL: "Capture the Flag cancelled. Too few players were ready to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_SUCCES: "Registered for Capture the Flag. Be in town at the start. Cancel with So-Ok.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_CANCEL: "You cancelled your Capture the Flag registration.",
	UIIT_MSG_FLAGWAR_GAME_START_NOT_ENTER: "Capture the Flag is full. You did not get a spot this round.",
	UIIT_MSG_FLAGWAR_GAME_ENTERD_ERORR:
		"CTF entry failed. Be in town on foot. End trades, job mode, free battle and travel quests."
} );

// With SRO_EVENT_CALLS a player joins Capture the Flag from anywhere, so its
// notices must not send them to town (action/flagwar_admission.go).
export const FLAG_WAR_ANYWHERE_TEXT = Object.freeze( {
	UIIT_MSG_FLAGWAR_STANDBY_1: "Capture the Flag starts in 1 minute. Dismount and leave dungeons to enter.",
	UIIT_MSG_FLAGWAR_GAME_JOIN_SUCCES:
		"Registered for Capture the Flag. Be on foot and outside dungeons when it starts.",
	UIIT_MSG_FLAGWAR_GAME_ENTERD_ERORR:
		"CTF entry failed. Be on foot, outside dungeons. End trades, job mode, free battle and travel quests."
} );
