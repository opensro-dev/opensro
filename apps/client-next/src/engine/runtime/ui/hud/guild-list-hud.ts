/*
===========================================================================

guild-list-hud.ts - the guild member list's order, first column and scroll

The state every guild window shares while its panel is open. The rows come
from the roster each frame, so settle() keeps the scroll inside them.

===========================================================================
*/
import {
	GUILD_NAME_SWITCH,
	GUILD_SORT_NAME,
	nextGuildNameMode,
	type GuildListState
} from "@/engine/foundation/gameplay/guild-members";

const SORT_PREFIX = "guild-sort:";
const SCROLL_UP = "guild-member-up";
const SCROLL_DOWN = "guild-member-down";

/*
================
createGuildListHud
================
*/
export function createGuildListHud() {
	let sort = GUILD_SORT_NAME, descending = false, nameMode = 0, offset = 0;
	return {
		/*
		================
		state
		================
		*/
		state(): GuildListState {
			return { sort, descending, nameMode, offset };
		},
		/*
		================
		sortsBy

		Whether the control reorders the list; the name switch does not.
		================
		*/
		sortsBy( id: string ): boolean {
			return id.startsWith( SORT_PREFIX ) && id !== SORT_PREFIX + GUILD_NAME_SWITCH;
		},
		/*
		================
		press

		A column head sorts by its column, and turns the order around when it
		already does. False when the control is not the list's.
		================
		*/
		press( id: string ): boolean {
			if ( id === SCROLL_UP ) offset = Math.max( 0, offset - 1 );
			else if ( id === SCROLL_DOWN ) offset++;
			else if ( id === SORT_PREFIX + GUILD_NAME_SWITCH ) nameMode = nextGuildNameMode( nameMode );
			else if ( id.startsWith( SORT_PREFIX ) ) {
				const column = Number( id.slice( SORT_PREFIX.length ) );
				descending = sort === column && !descending;
				sort = column;
				offset = 0;
			} else return false;
			return true;
		},
		/*
		================
		scroll
		================
		*/
		scroll( rows: number ) {
			offset = Math.max( 0, offset + rows );
		},
		/*
		================
		drag

		The thumb went `pixels` along a track that spans the hidden rows.
		================
		*/
		drag( pixels: number, hidden: number, track: number ) {
			offset = Math.max( 0, Math.min( hidden, offset + pixels * hidden / track ) );
		},
		/*
		================
		settle

		The offset the window clamped to the rows it has.
		================
		*/
		settle( at: number ) {
			offset = at;
		},
		/*
		================
		top
		================
		*/
		top() {
			offset = 0;
		}
	};
}
