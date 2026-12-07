/*
===========================================================================

exchange-hud.ts - the exchange window's gold entry

CIFExchange's money button (resinfo\ifexchange.txt id 15) puts the typed
amount on the table; the text is clamped to the carried gold as it is
typed. The UI draws from this owner every frame. The window opening is
an edge the UI answers by showing the inventory tab, as
CGInterface_SetExchangeWindowVisible (69FBB0) does; closing hides only
the exchange.

Port-only, not native (v1.696 interface, #5118): under the later skin it
also keeps CIFExchange's text box 304, the messages the later client adds
as the trade runs (0xbfe1e0), cleared when the window hides (0xa4972d).

===========================================================================
*/

// The later text box's lines are orange, a distrust warning red (0xa49310,
// 0xa4947c: 0xFFFFB541 / 0xFFFF4A4A).
const NOTE_COLOR = [ 255 / 255, 181 / 255, 65 / 255, 1 ] as const;
const WARN_COLOR = [ 255 / 255, 74 / 255, 74 / 255, 1 ] as const;
// The box holds this many lines; older ones scroll off the top.
const NOTE_LIMIT = 6;

/*
================
ExchangeNote

One text-box line: its v1.696 text key, the name it formats, its colour.
================
*/
export interface ExchangeNote {
	readonly key: string;
	readonly name: string;
	readonly color: readonly [number, number, number, number];
}

/*
================
createExchangeHud
================
*/
export function createExchangeHud() {
	let gold = "";
	let open = false;
	let notes: ExchangeNote[] = [];
	return {
		/*
		================
		opened

		True on the frame the exchange window opens.
		================
		*/
		opened( now: boolean ): boolean {
			const rising = now && !open;
			open = now;
			return rising;
		},
		/*
		================
		gold
		================
		*/
		gold(): string {
			return gold;
		},
		/*
		================
		type

		Digits only, at most the carried balance.
		================
		*/
		type( raw: string, carried: number ) {
			const digits = raw.replace( /[^0-9]/g, "" ).slice( 0, 12 );
			gold = digits ? String( Math.min( carried, Number( digits ) ) ) : "";
		},
		/*
		================
		reset
		================
		*/
		reset() {
			gold = "";
			notes = [];
		},
		/*
		================
		note

		Add one later text-box line, keeping the box's last NOTE_LIMIT.
		================
		*/
		note( key: string, name = "", warn = false ) {
			notes = [ ...notes, { key, name, color: warn ? WARN_COLOR : NOTE_COLOR } ].slice( -NOTE_LIMIT );
		},
		/*
		================
		notes
		================
		*/
		notes(): readonly ExchangeNote[] {
			return notes;
		}
	};
}
