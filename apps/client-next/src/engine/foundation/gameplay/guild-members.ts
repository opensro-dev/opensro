/*
===========================================================================

guild-members.ts - what the guild's member list shows and who may command

The rules every guild window shares: the list's order, its first column
(the name, the granted title or the fortress position) and the member's
rights each command needs. The v1.150 window, the compact page and the
v1.696 window draw them in their own layouts.

===========================================================================
*/
import type { GuildMember } from "./social-roster";

// ifguild.txt's column heads, which are also the sort's keys. The last one
// switches what the first column shows and sorts nothing.
export const GUILD_SORT_NAME = 121;
export const GUILD_SORT_LEVEL = 122;
export const GUILD_SORT_GRADE = 123;
export const GUILD_SORT_DONATED = 124;
export const GUILD_NAME_SWITCH = 126;

const MASTER = 0;
const RIGHT_INVITE = 1;
const RIGHT_EXPEL = 2;
const RIGHT_NOTICE = 16;
// CIFGuildMember permits a title grant at guild level four.
const TITLE_LEVEL = 4;

// What the first column can show, in the order its switch goes through.
const NAME_COLUMNS = [ "UIIT_STT_GUILDSMAN", "UIIT_STT_TITLE", "UIIT_STT_GUILD_POSITION" ] as const;
const SHOW_NAME = 0;
const SHOW_TITLE = 1;

// The fortress position a member's role bit (0xB65F) carries.
const POSITIONS: Readonly<Record<number, string>> = {
	1: "UIIT_STT_FORT_GUILD_COMMANDER",
	2: "UIIT_STT_FORT_GUILD_SUBCOMMANDER",
	4: "UIIT_STT_FORT_GUILD_BATTLEMANAGER",
	8: "UIIT_STT_FORT_GUILD_PRODUCTMANAGER",
	16: "UIIT_STT_FORT_GUILD_TRAINERMANAGER",
	32: "UIIT_STT_FORT_GUILD_ENGINEER"
} as const;

export type GuildCommand =
	| "guild-invite"
	| "guild-kick"
	| "guild-dialog:authority"
	| "guild-dialog:title"
	| "guild-dialog:role"
	| "guild-dialog:donate"
	| "guild-dialog:notice";

/*
================
GuildListRow

The parts of a member the order and the first column read.
================
*/
export type GuildListRow = Pick<GuildMember, "name" | "grant" | "role" | "level" | "grade" | "donated">;

/*
================
GuildListState

What the list is ordered by, what its first column shows, and how far it is
scrolled, in rows.
================
*/
export interface GuildListState {
	readonly sort: number;
	readonly descending: boolean;
	readonly nameMode: number;
	readonly offset: number;
}

/*
================
guildPositionKey

The text key of a role bit's fortress position, or undefined for none.
================
*/
export function guildPositionKey( role: number ): string | undefined {
	return POSITIONS[role];
}

/*
================
memberOrder
================
*/
function memberOrder( sort: number, a: GuildListRow, b: GuildListRow ): number {
	switch ( sort ) {
		case GUILD_SORT_LEVEL:
			return a.level - b.level;
		case GUILD_SORT_GRADE:
			return a.grade - b.grade;
		case GUILD_SORT_DONATED:
			return a.donated - b.donated;
	}
	return a.name.localeCompare( b.name );
}

/*
================
sortedGuildMembers
================
*/
export function sortedGuildMembers<T extends GuildListRow>(
	members: readonly T[],
	sort: number,
	descending: boolean
): T[] {
	const direction = descending ? -1 : 1;
	return [ ...members ].sort( ( a, b ) => memberOrder( sort, a, b ) * direction );
}

/*
================
guildNameColumnKey

The first column's head: what the column shows now.
================
*/
export function guildNameColumnKey( mode: number ): string {
	return NAME_COLUMNS[mode] ?? NAME_COLUMNS[SHOW_NAME];
}

/*
================
nextGuildNameMode
================
*/
export function nextGuildNameMode( mode: number ): number {
	return (mode + 1) % NAME_COLUMNS.length;
}

/*
================
guildMemberCaption
================
*/
export function guildMemberCaption( row: GuildListRow, mode: number, copy: ( key: string ) => string ): string {
	if ( mode === SHOW_NAME ) return row.name;
	if ( mode === SHOW_TITLE ) return row.grant;
	const position = guildPositionKey( row.role );
	return position ? copy( position ) : "";
}

/*
================
guildCommandAllowed

Anyone may open the authority panel to read it and any member may donate.
Roles and titles are the master's.
================
*/
export function guildCommandAllowed(
	command: GuildCommand,
	self: Pick<GuildMember, "grade" | "permissions"> | undefined,
	guildLevel: number
): boolean {
	const permissions = self?.permissions ?? 0, master = self?.grade === MASTER;
	switch ( command ) {
		case "guild-dialog:authority":
			return true;
		case "guild-dialog:donate":
			return !!self;
		case "guild-invite":
			return (permissions & RIGHT_INVITE) !== 0;
		case "guild-kick":
			return (permissions & RIGHT_EXPEL) !== 0;
		case "guild-dialog:notice":
			return (permissions & RIGHT_NOTICE) !== 0;
		case "guild-dialog:title":
			return master && guildLevel >= TITLE_LEVEL;
		case "guild-dialog:role":
			return master;
	}
}

/*
================
guildAuthorityKey

CIFGuildMember_RefreshButtons (5E1E80) relabels the authority button: the
master gives authority, a member checks it. The layout's own
UIIT_CTL_AUTHORITY_GRANT never shows.
================
*/
export function guildAuthorityKey( self: Pick<GuildMember, "grade"> | undefined ): string {
	return self?.grade === MASTER ? "UIIT_CTL_GUILD_UNION_CHAT_GRANT" : "UIIT_CTL_GUILD_UNION_CHAT_CONFIRM";
}
