/*
===========================================================================

guild-manager.ts - the guild manager NPC's talk rows and level prices

A guild manager's select word carries 0x4000 (service 0xF). The menu
builder (CIFNPCTalk_BuildMenuFromCapabilities 5D9100) then lists, outside
a guild, the create row (0x12); inside one, the master's level-up (0x17),
disband (0x14), master leave (0x18) and war compensation (0x1B) rows or a
member's leave row (0x1C); then the release row (0x19) while no release
vote runs, else the vote row (0x1A); then the warehouse row (0x1D). The
level-up window (CIFGuildLevelUp 5EF9A0) prices the next level from the
GP (0xBE4C58) and gold (0xBE4C6C) tables by the current level.

===========================================================================
*/
import type { Guild } from "./social";
import type { FortressState } from "./fortress";

// The guild set's capability bit.
export const GUILD_CAPABILITY = 0x4000;
// The master release vote's kind (SGuildData_FindVoteEntry(0), 82CC00).
export const MASTER_RELEASE_VOTE = 0;
// The last level the window offers (5EF9A0 clamps the next level at 5).
export const GUILD_MAX_LEVEL = 5;
// The rows the vote and the transfer list show and the length their thumb
// travels.
export const GUILD_LIST_ROWS = 7;
export const GUILD_LIST_TRAVEL = 116;

/*
================
guildTransferRefusal

5F1D60 checks 7E1AE0 for the Guild's registered fortress (818890), then
for its owned fortress (7E24B0). That predicate reads war flags bit 0.
This is presentation preflight; the server's GuildInWar remains authoritative.
================
*/
export function guildTransferRefusal( fortress: FortressState | undefined, guildName: string ): string | null {
	if ( !fortress || !guildName ) return null;
	const owned = fortress.wars.find( row => row.name === guildName )?.id;
	return fortress.wars.some( row => (row.id === fortress.listId || row.id === owned) && (row.flags & 1) !== 0 ) ?
		"UIIT_MSG_FORT_POSITION_GRANT_FAIL_07" :
		null;
}

/*
================
guildBanRefused

The guild window's Withdraw (5E4C30 slot 2) refuses the master and the
local player itself with notice 0x10/0x1F (UIIT_MSG_GUILD_EXPULSION_NOTEXP)
before 703DD0 would send the ban.
================
*/
export function guildBanRefused( guild: Pick<Guild, "members"> | null, localName: string, name: string ): boolean {
	const member = guild?.members.find( row => row.name === name );
	return !!member && (member.grade === 0 || member.name === localName);
}

/*
================
guildTransferTargetMissing

5D3EB0 looks the named successor up in the guild roster when the
transfer is confirmed; absent, it prints
UIIT_MSG_MLEAVEERR_USERNOTEXIST and sends nothing. The port picks
the successor from the roster (5F2390), so this is the picked
member leaving the roster before the confirmation lands.
================
*/
export function guildTransferTargetMissing( guild: Pick<Guild, "members"> | null, memberId: number ): boolean {
	return !guild?.members.some( m => m.id === memberId );
}

export type GuildManagerRow =
	| "create"
	| "level-up"
	| "dissolve"
	| "master-leave"
	| "compensation"
	| "secede"
	| "release"
	| "vote"
	| "gp-history"
	| "warehouse";

/*
================
rowLabel
================
*/
function rowLabel( row: GuildManagerRow ): string {
	switch ( row ) {
		case "create":
			return "UIIT_CTL_GUILD_CREATE";
		case "level-up":
			return "UIIT_MSG_GUILD_LEVEL_UP";
		case "dissolve":
			return "UIIT_CTL_GUILD_BREAK";
		case "master-leave":
			return "UIIT_CTL_MASTERLEAVE";
		case "compensation":
			return "UIIT_CTL_GUILD_COMPENSATION";
		case "secede":
			return "UIIT_CTL_GUILD_SECESSION";
		case "release":
			return "UIIT_CTL_MASTERRELEASE";
		case "vote":
			return "UIIT_CTL_MRELEASE_VOTE";
		case "gp-history":
			return "UIIT_STT_GUILD_GP_HISTORY";
		case "warehouse":
			return "UIIT_CTL_GUILD_WAREHOUSE";
	}
}

/*
================
guildManagerRows

5D9100's guild set for the local player, as row ids and label symbols.
================
*/
export function guildManagerRows(
	capabilities: number,
	guild: Guild | null | undefined,
	localName: string,
	gpHistory: boolean
): readonly { readonly row: GuildManagerRow; readonly symbol: string; }[] {
	if ( !(capabilities & GUILD_CAPABILITY) ) return [];
	const rows: GuildManagerRow[] = [];
	if ( !guild ) {
		rows.push( "create" );
	} else {
		const master = guild.members.some( m => m.grade === 0 && m.name === localName );
		rows.push(
			...(master ? [ "level-up", "dissolve", "master-leave", "compensation" ] as const : [ "secede" ] as const)
		);
		rows.push( guild.votes?.some( v => v.kind === MASTER_RELEASE_VOTE ) ? "vote" : "release" );
		// Port-only (#3917): the later client's GP usage history read
		// stands at this manager (the server's 0x7501 gate), offered
		// only with its Experimental row on; off, the list is
		// 5D9100's own.
		if ( gpHistory ) rows.push( "gp-history" );
		rows.push( "warehouse" );
	}
	return rows.map( row => ({ row, symbol: rowLabel( row ) }) );
}

/*
================
guildLevelUpPrice

The GP and gold the next level costs, or undefined at the last level.
================
*/
export function guildLevelUpPrice( level: number ): { readonly gp: number; readonly gold: number; } | undefined {
	switch ( level ) {
		case 1:
			return { gp: 5400, gold: 3000000 };
		case 2:
			return { gp: 50400, gold: 9000000 };
		case 3:
			return { gp: 135000, gold: 15000000 };
		case 4:
			return { gp: 378000, gold: 21000000 };
	}
	return undefined;
}

/*
================
guildSoldierRows

5D9800 exposes four attributes and reset; tolerance is display-only.
================
*/
export function guildSoldierRows() {
	return [ "DEFENSE", "ATTACK", "HIT", "HEALTH", "INITIALIZE" ].map( ( name, i ) => ({
		id: "npc-guild-soldier:" + (i === 4 ? 0 : 1 << i),
		symbol: "UIIT_CTL_GUILD_SOLDIER_ABILITY_" + name
	}) );
}

/*
================
guildSoldierPrompt
================
*/
export function guildSoldierPrompt( flags: number, copy: ( key: string ) => string ): string {
	const names = [ "DEFENSE", "ATTACK", "HIT", "HEALTH", "TOLERANCE" ]
		.filter( ( _, i ) => flags & (1 << i) ).map( name => copy( "UIIT_MSG_GUILD_SOLDIER_ABILITY_" + name ) );
	const key = [ "ZERO", "ONE", "TWO" ][names.length];
	if ( !key ) return "";
	let index = 0;
	return copy( "UIIT_MSG_GUILD_SOLDIER_ABILITY_" + key ).replace( /%s/g, () => names[index++] ?? "" );
}

/*
================
guildSoldierRefusal

5DA1B0 case 29 checks reset, duplicate, then the two-attribute limit.
================
*/
export function guildSoldierRefusal( flags: number, attribute: number ): string | undefined {
	if ( attribute === 0 ) return flags === 0 ? "UIIT_MSG_GUILD_SOLDIER_ABILITY_INITIALIZE_ERROR" : undefined;
	if ( flags & attribute ) return "UIIT_MSG_GUILD_SOLDIER_ABILITY_SELECT_ERROR";
	if ( [ 1, 2, 4, 8, 16 ].filter( bit => flags & bit ).length >= 2 ) return "UIIT_MSG_GUILD_SOLDIER_ABILITY_OVER";
	return undefined;
}
