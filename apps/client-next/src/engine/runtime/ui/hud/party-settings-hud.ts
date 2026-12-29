/*
===========================================================================

party-settings-hud.ts - the sharing rules a player forms a party with

Owns the chosen rules and the draft of the open settings box. A live
party's own rules go before these: party-options.ts resolves the two.
party-settings-window.ts draws the box.

===========================================================================
*/
import { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE } from "@/engine/foundation/ui/party-options";

// The box lists Auto Share above Distribution in both groups: row 0 sets the
// share bit, row 1 clears it.
export const SETTING_ROW_SHARE = 0;

const SETTING_PREFIX = "party-setting:";

/*
================
createPartySettingsHud
================
*/
export function createPartySettingsHud() {
	let chosen = JOIN_ANYONE;
	// null while the box is closed.
	let draft: number | null = null;
	/*
	================
	choose
	================
	*/
	function choose( open: number, bit: number | undefined, row: number | undefined ): number {
		if ( bit === JOIN_ANYONE ) return open ^ JOIN_ANYONE;
		if ( bit !== EXP_SHARE && bit !== ITEM_SHARE ) return open;
		return (open & ~bit) | (row === SETTING_ROW_SHARE ? bit : 0);
	}

	return {
		/*
		================
		chosen
		================
		*/
		chosen() {
			return chosen;
		},
		/*
		================
		draft
		================
		*/
		draft() {
			return draft;
		},
		/*
		================
		press
		================
		*/
		press( id: string ): boolean {
			// Set stays in reach of a movable box: a second press keeps the picks.
			if ( id === "party-settings" ) draft ??= chosen;
			else if ( id === "party-settings-cancel" ) draft = null;
			else if ( id === "party-settings-ok" ) {
				chosen = draft ?? chosen;
				draft = null;
			} else if ( id.startsWith( SETTING_PREFIX ) ) {
				const [bit, row] = id.slice( SETTING_PREFIX.length ).split( ":" ).map( Number );
				if ( draft !== null ) draft = choose( draft, bit, row );
			} else return false;
			return true;
		},
		/*
		================
		close
		================
		*/
		close() {
			draft = null;
		}
	};
}
