/*
===========================================================================

guild-copy.ts - the later guild pages' words

The About Guild and GP history pages (v1.696, #3917) use the later client's
own rows, which neither the v1.150 catalogue nor the skin's later table
carries. The UIIT_PORT_ rows are the port's: a hint for the empty history,
and short captions for two tabs whose pictures the later client lacks.

===========================================================================
*/
export const GUILD_COPY = {
	UIIT_PAG_GUILD_INTRODUCE: "About Guild",
	UIIT_STT_GUILD_INTRODUCE_TIP:
		"The content in About Guild will be displayed in the fortress tool tip in the world map upon occupying the fortress.",
	UIIT_STT_GUILD_INTRODUCE_LIMIT: "Max. number of characters (%d/%d)",
	UIIT_MSG_GUILD_INTRODUCE_CHANGE: "About Guild has been updated.",
	UIIT_MSG_GUILD_INTRODUCE_ERR: "Cannot edit About Guild",
	UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE: "About Guild: %s",
	UIIT_STT_GUILD_GP_HISTORY: "GP Usage History",
	UIIT_MSG_GUILD_GP_HISTORY: "[%s] has spent [%d] GP for [%s]. (%d/%d/%d %d:%d)",
	UIIT_STT_FORTRESS_GP_HISTORY_STRUCTURE: "Fortress Structures",
	UIIT_STT_FORTRESS_GP_HISTORY_NPC_EMPLOYMENT: "Fortress NPC Employment",
	UIIT_STT_FORTRESS_GP_HISTORY_GUARD_EMPLOYMENT: "Fortress Guard Employment",
	UIIT_STT_FORTRESS_GP_HISTORY_FORTRESS_ITEM_CREATE: "Fortress Items Production",
	UIIT_STT_FORTRESS_GP_HISTORY_GROWTH: "Guild Growth",
	UIIT_STT_FORTRESS_GP_HISTORY_DUNGEON: "Cave of Discipline (Fortress Instance Dungeon)",
	UIIT_STT_FORTRESS_GP_HISTORY_GUILD_ITEM_BUY: "Guild Item Purchases",
	UIIT_STT_FORTRESS_GP_HISTORY_ETC: "Misc.",
	UIIT_PORT_GUILD_GP_HISTORY_HINT: "No GP usage history has been read yet. Read it at a guild manager.",
	UIIT_PORT_GUILD_ABOUT_TAB: "About",
	UIIT_PORT_GUILD_GP_TAB: "GP log"
} as const;
