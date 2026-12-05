/*
===========================================================================

guild-introduce.ts - About Guild text and the GP history's words

The pure text half of the v1.696 About Guild and GP usage history
(#3917): the editor's character cap, the spend categories in the
order the later client's window builds its list, and the one history
line. Nothing here knows the wire or the canvas; the strings resolve
through the caller's copy, whose port table (ui.ts) carries the later
client's rows the v1.150 catalogue lacks.

===========================================================================
*/

// The About editor's cap in characters (the server's
// GuildIntroduceMaxChars; the v1.696 editor counts the same 120).
export const GUILD_INTRODUCE_MAX_CHARS = 120;

// The spend categories by their recorded byte, in the later window's
// list order (the server's GuildGPHistoryCategory order, NOT the text
// table's row order: item buys stand before the dungeon).
const GP_HISTORY_CATEGORY_KEYS = [
	"",
	"UIIT_STT_FORTRESS_GP_HISTORY_STRUCTURE",
	"UIIT_STT_FORTRESS_GP_HISTORY_NPC_EMPLOYMENT",
	"UIIT_STT_FORTRESS_GP_HISTORY_GUARD_EMPLOYMENT",
	"UIIT_STT_FORTRESS_GP_HISTORY_FORTRESS_ITEM_CREATE",
	"UIIT_STT_FORTRESS_GP_HISTORY_GROWTH",
	"UIIT_STT_FORTRESS_GP_HISTORY_GUILD_ITEM_BUY",
	"UIIT_STT_FORTRESS_GP_HISTORY_DUNGEON",
	"UIIT_STT_FORTRESS_GP_HISTORY_ETC"
] as const;

/*
================
introduceCharCount

The editor's count: characters (runes), as the later editor and the
server both count, never UTF-16 units or bytes.
================
*/
export function introduceCharCount( text: string ): number {
	return [ ...text ].length;
}

/*
================
gpHistoryLine

One spend as the later window prints it: "[name] has spent [amount]
GP for [category]. (year/month/day hour:minute)" (the
UIIT_MSG_GUILD_GP_HISTORY row). The time reads in the viewer's local
clock, as the native window reads its own. A category byte outside
the recorded set names the misc. row rather than no category.
================
*/
export function gpHistoryLine(
	row: { readonly at: number; readonly name: string; readonly amount: number; readonly category: number; },
	copy: ( key: string ) => string
): string {
	const category = copy( GP_HISTORY_CATEGORY_KEYS[row.category] ?? "UIIT_STT_FORTRESS_GP_HISTORY_ETC" );
	const when = new Date( row.at * 1000 );
	const fields: readonly (string | number)[] = [
		row.name,
		row.amount,
		category,
		when.getFullYear(),
		when.getMonth() + 1,
		when.getDate(),
		when.getHours(),
		when.getMinutes()
	];
	let field = 0;
	return copy( "UIIT_MSG_GUILD_GP_HISTORY" ).replace( /%[sd]/g, () => String( fields[field++] ?? "" ) );
}
