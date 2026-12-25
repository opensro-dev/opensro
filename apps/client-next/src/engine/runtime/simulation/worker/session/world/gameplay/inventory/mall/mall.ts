/*
===========================================================================

mall.ts - one outstanding mall request and its authoritative completion

A purchase stages its currency and inventory projection until the native
receipt matches. A timed-out purchase requires resynchronization, never retry.

===========================================================================
*/
import type { MallSilkHistoryState, MallSilkList, MallState } from "@/engine/contracts/item-mall";
import { INVENTORY_TRANSACTION_TIMEOUT } from "@/engine/contracts/network";
import { MALL_CATALOG_CONTROL, MALL_SILK_HISTORY_CONTROL } from "@/engine/foundation/gameplay/commerce-controls";
import { mallEarnedOnly, mallProjection } from "@/engine/foundation/gameplay/item-mall-catalog";
import { mallPurchasePayload, type MallPurchase } from "@/engine/foundation/gameplay/item-mall-wire";
import { viewOf } from "@/engine/foundation/binary/byte-view";

const ITEM_MOVE_REQUEST = 0x706d;
const REQUEST_TIMEOUT_MS = 10000;

// A wallet field is the server's uint32 (domain.MallBalance).
const MAX_BALANCE = 0xffffffff;

// Port-only, custom: an honor purchase over its good's daily cap (server
// wire.ErrCodeHonorDailyLimit). The status line naming the cap prints in
// the message log, which a full-screen mall covers, so the dialog says it.
const REFUSAL_HONOR_DAILY_LIMIT = 0xfd;

// The native inventory refusal byte, in a pending mall transaction.
function mallRefusal( code: number ): string {
	switch ( code ) {
		case 0xd4:
			return "Not enough Activity Honor.";
		case 0x0f:
			return "Not enough gold.";
		case 0x07:
			return "Make room in your inventory.";
		case 0xfe:
			return "Storage expansion limit reached.";
		case REFUSAL_HONOR_DAILY_LIMIT:
			return "Daily limit reached for this item. The honor day starts at 04:00 UTC.";
		default:
			return "Purchase refused. Check the offer and its limits.";
	}
}

/*
================
mallBalance

Strictly decode a balance push: exactly silk, giftSilk and points, with
earnedSilk (#4133) allowed but never required - the push body is frozen
at the three fields so a server of this split still talks to a client
that predates it, and the earned half rides the catalogue instead.
When earnedSilk is absent the caller keeps the catalogue's figure.
================
*/
function mallBalance(
	payload: Uint8Array
): { silk: number; giftSilk: number; points: number; earnedSilk?: number; } {
	const decoded: unknown = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) );
	if ( !decoded || typeof decoded !== "object" || Array.isArray( decoded ) ) throw Error( "Invalid mall balance" );
	const row = decoded as Record<string, unknown>;
	const keys = Object.keys( row ).sort().join( "," );
	const field = ( value: unknown ) =>
		typeof value === "number" && Number.isInteger( value ) && value >= 0 && value <= MAX_BALANCE;
	if (
		(keys !== "giftSilk,points,silk" && keys !== "earnedSilk,giftSilk,points,silk") || !field( row.silk ) ||
		!field( row.giftSilk ) || !field( row.points ) ||
		(row.earnedSilk !== undefined && !field( row.earnedSilk ))
	) {
		throw Error( "Invalid mall balance" );
	}
	return {
		silk: row.silk as number,
		giftSilk: row.giftSilk as number,
		points: row.points as number,
		...(row.earnedSilk !== undefined ? { earnedSilk: row.earnedSilk as number } : {})
	};
}

// The Buying list's periods, the native combo's order: 1 day, 7 days,
// 1 month, 3 months (CIFSilkBuyList OnCreate 0x6CED10). The server maps
// the index to days; the wire carries the index only.
const SILK_HISTORY_PERIODS = 4;
// The server's answer cap (action mallSilkHistoryLimit).
const SILK_HISTORY_MAX_ROWS = 100;

/*
================
decodeSilkHistory

Strictly decode a history answer. Version 1 is the shipped frame:
exactly period, rows, total and version, and it belongs to the Buying
list. Version 2 (#3916) adds the list the answer belongs to, exactly
list, period, rows, total and version. Each row is exactly at and
charged. Version 3 is silkDetail's. The caller drops answers that do not match the outstanding
inquiry.
================
*/
function decodeSilkHistory( payload: Uint8Array ): MallSilkHistoryState {
	const decoded: unknown = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) );
	if ( !decoded || typeof decoded !== "object" || Array.isArray( decoded ) ) throw Error( "Invalid silk history" );
	const row = decoded as Record<string, unknown>;
	const keys = Object.keys( row ).sort().join( "," );
	const uint = ( value: unknown ) =>
		typeof value === "number" && Number.isInteger( value ) && value >= 0 && value <= MAX_BALANCE;
	if ( row.version === 3 ) return silkDetail( row );
	const listed = row.version === 2;
	if (
		(listed ? keys !== "list,period,rows,total,version" : keys !== "period,rows,total,version") ||
		(row.version !== 1 && row.version !== 2) || !uint( row.period ) ||
		(row.period as number) >= SILK_HISTORY_PERIODS || !uint( row.total ) || !Array.isArray( row.rows ) ||
		row.rows.length > SILK_HISTORY_MAX_ROWS ||
		(listed && row.list !== "buy" && row.list !== "receive")
	) throw Error( "Invalid silk history" );
	const rows = row.rows.map( entry => {
		if ( !entry || typeof entry !== "object" || Array.isArray( entry ) ) throw Error( "Invalid silk history" );
		const use = entry as Record<string, unknown>;
		if ( Object.keys( use ).sort().join( "," ) !== "at,charged" || !uint( use.at ) || !uint( use.charged ) ) {
			throw Error( "Invalid silk history" );
		}
		return { at: use.at as number, charged: use.charged as number };
	} );
	const list = listed ? row.list as MallSilkList : "buy";
	return { list, period: row.period as number, total: row.total as number, rows, pending: false };
}

/*
================
silkDetail

A version-3 answer (port-only, SRO_PAID_SILK): each movement with its two
Silks and, for a purchase, its good. It has no total; the store shows none.
================
*/
function silkDetail( row: Record<string, unknown> ): MallSilkHistoryState {
	const list = row.list, period = row.period as number;
	const uint = ( value: unknown ) => Number.isInteger( value ) && (value as number) >= 0;
	if (
		list !== "buy" && list !== "receive" || !uint( period ) || period >= SILK_HISTORY_PERIODS ||
		!Array.isArray( row.rows ) || row.rows.length > SILK_HISTORY_MAX_ROWS
	) throw Error( "Invalid silk history" );
	const rows = (row.rows as Record<string, unknown>[]).map( use => {
		const { at, silk, giftSilk, good, quantity } = use ?? {};
		if (
			!uint( at ) || !uint( silk ) || !uint( giftSilk ) || good !== undefined && typeof good !== "string" ||
			quantity !== undefined && !uint( quantity )
		) throw Error( "Invalid silk history" );
		return {
			at: at as number,
			charged: (silk as number) + (giftSilk as number),
			giftSilk: giftSilk as number,
			good: good as string | undefined,
			quantity: quantity as number | undefined
		};
	} );
	return { list, period, total: rows.reduce( ( sum, use ) => sum + use.charged, 0 ), rows, pending: false };
}

/*
================
createMall
================
*/
export function createMall() {
	let state: MallState | undefined;
	let request: MallPurchase | "catalog" | null = null;
	let staged: MallState | undefined;
	let deadline = 0;
	// The latest deadline a hold may reach, fixed by the request's first hold.
	let holdLimit = 0;
	// When the request's first reference hold arrived (#2148): the timeout
	// report stamps how long before the deadline it landed.
	let firstHeldAt: number | undefined;
	let revision = 0;
	let expired = false;
	// The history lists' last inquiry (Buying or Obtained, #3916). Its
	// lane is deliberately outside the purchase request above: a lost
	// history answer must never expire the session, so step() only
	// unpends it.
	let silk: MallSilkHistoryState | undefined;
	let silkDeadline = 0;

	/*
	================
	pushed

	A list the server sent unasked, because what this account may take for
	nothing changed. It answers no request, so the request, the revision and
	an error on screen stay. With no list open there is nothing to update.
	================
	*/
	function pushed( next: MallState ) {
		if ( !state ) return;
		const { pending, revision, error, pushes = 0 } = state;
		state = { ...next, pending, revision, error, pushes: pushes + 1 };
	}

	return {
		/*
  ================
  open
  ================
  */
		open( now: number ) {
			if ( request || expired ) throw Error( "Mall request unavailable" );
			const frame = { opcode: MALL_CATALOG_CONTROL, payload: new Uint8Array() };
			request = "catalog";
			deadline = now + REQUEST_TIMEOUT_MS;
			holdLimit = 0;
			firstHeldAt = undefined;
			if ( state ) state = { ...state, pending: true, error: undefined };
			return frame;
		},
		/*
  ================
  purchase
  ================
  */
		purchase( next: MallPurchase, now: number ) {
			if ( !state || request || expired ) throw Error( "Mall purchase unavailable" );
			const payload = mallPurchasePayload( next );
			const offer = state.offers.find( row =>
				row.group === next.group && row.shop === next.shop && row.tab === next.tab && row.slot === next.slot &&
				row.packageId === next.packageId
			);
			if (
				!offer || next.quantity > offer.purchaseLimit || next.points > state.points ||
				next.points > offer.silk * next.quantity || next.points !== 0 && !offer.allowsPoints ||
				mallEarnedOnly( offer ) && offer.silk * next.quantity > state.earnedSilk ||
				offer.silk * next.quantity - next.points > state.silk + state.earnedSilk ||
				offer.giftSilk * next.quantity > state.giftSilk
			) throw Error( "Mall purchase exceeds current authority" );
			request = { ...next };
			deadline = now + REQUEST_TIMEOUT_MS;
			holdLimit = 0;
			firstHeldAt = undefined;
			staged = undefined;
			state = { ...state, pending: true, error: undefined };
			const frame = { opcode: ITEM_MOVE_REQUEST, payload };
			return frame;
		},
		/*
  ================
  projection
  ================
  */
		projection( payload: Uint8Array ): unknown {
			const decoded = mallProjection( payload );
			if ( decoded.pushed ) {
				pushed( decoded.state );
				return undefined;
			}
			// A projection answers the one outstanding request. One that
			// arrives when no request is outstanding - a scene reset at
			// the next bootstrap retired it, or a resume re-delivered an
			// answer already applied - belongs to a scene the client has
			// left: set it aside, never end the session over it (#2864).
			// The same holds behind a staged purchase delivery, whose
			// receipt is still owed.
			if ( !request || staged ) return undefined;
			// Timeout has already requested a bootstrap. A late reply cannot
			// settle the old request or turn recovery into a fatal packet.
			if ( expired ) return undefined;
			if ( decoded.error !== undefined ) {
				// The entering refusal retires a catalogue request with
				// its reason shown. A purchase waits on its own receipt
				// lane and is never retired by it.
				if ( request === "catalog" ) {
					state = { ...decoded.state, error: decoded.error, revision: ++revision };
					request = null;
				}
				return undefined;
			}
			if ( request === "catalog" ) {
				if ( decoded.items !== undefined ) throw Error( "Unsolicited mall delivery" );
				state = { ...decoded.state, revision: ++revision };
				request = null;
				return undefined;
			}
			if ( !Array.isArray( decoded.items ) || decoded.items.length === 0 ) throw Error( "Missing mall delivery" );
			staged = decoded.state;
			return decoded.items;
		},
		/*
  ================
  acknowledge
  ================
  */
		acknowledge( payload: Uint8Array, slots: readonly number[] ) {
			if (
				!request || request === "catalog" || !staged || expired || payload.length < 11 || payload[0] !== 1 ||
				payload[1] !== 0x18 || payload.length !== 10 + payload[7]!
			) throw Error( "Unmatched mall receipt" );
			const view = viewOf( payload );
			if (
				view.getUint16( 2, true ) !== request.group || payload[4] !== request.shop ||
				payload[5] !== request.tab || payload[6] !== request.slot ||
				view.getUint16( payload.length - 2, true ) !== request.quantity
			) throw Error( "Mall receipt identity mismatch" );
			const destinations = [ ...payload.subarray( 8, payload.length - 2 ) ];
			if (
				destinations.some( slot => !slots.includes( slot ) ) ||
				slots.some( slot => !destinations.includes( slot ) )
			) throw Error( "Mall delivery differs from receipt" );
			state = { ...staged, revision: ++revision };
			request = null;
			staged = undefined;
		},
		/*
  ================
  reject
  ================
  */
		reject( payload: Uint8Array ) {
			if ( !request ) return false;
			if ( payload.length !== 2 || payload[0] !== 2 || staged ) throw Error( "Invalid mall rejection" );
			if ( state ) {
				state = {
					...state,
					pending: false,
					error: mallRefusal( payload[1]! ),
					revision: ++revision
				};
			}
			request = null;
			return true;
		},
		/*
  ================
  balance

  A balance push (MALL_BALANCE_CONTROL): the beta credited earned silk to
  the account. It updates an open mall's balance in place; with no mall
  state yet there is nothing to show, and the next catalog carries it.
  ================
  */
		balance( payload: Uint8Array ) {
			const next = mallBalance( payload );
			if ( !state ) return;
			// Revision acknowledges a request to the HUD's purchase queue. A wallet
			// publication changes the displayed balance without completing that request.
			state = { ...state, ...next };
		},
		/*
  ================
  inquireSilkHistory

  Ask for one period of one list's recorded movements. Re-asking supersedes
  the outstanding inquiry; the answer's list and period echo is what
  accepts it. Asking again for the same list and period keeps its rows on
  screen while it pends.
  ================
  */
		inquireSilkHistory( period: number, list: MallSilkList, now: number, detail = false ) {
			if ( !Number.isInteger( period ) || period < 0 || period >= SILK_HISTORY_PERIODS ) {
				throw Error( "Invalid silk history period" );
			}
			if ( list !== "buy" && list !== "receive" ) throw Error( "Invalid silk history list" );
			const keep = silk?.period === period && silk?.list === list ? silk : undefined;
			silk = { list, period, total: keep?.total ?? 0, rows: keep?.rows ?? [], pending: true };
			silkDeadline = now + REQUEST_TIMEOUT_MS;
			const payload = new TextEncoder().encode(
				JSON.stringify( detail ? { period, list, detail } : { period, list } )
			);
			return { opcode: MALL_SILK_HISTORY_CONTROL, payload };
		},
		/*
  ================
  silkHistoryAnswer

  A history answer (MALL_SILK_HISTORY_CONTROL). One arriving with no
  inquiry outstanding, or echoing a superseded period, is dropped: the
  newest inquiry owns the window. A malformed answer still throws, as
  every wire violation in this session does.
  ================
  */
		silkHistoryAnswer( payload: Uint8Array ) {
			const answer = decodeSilkHistory( payload );
			if ( !silk?.pending || answer.period !== silk.period || answer.list !== silk.list ) return;
			silk = answer;
			silkDeadline = 0;
		},
		/*
  ================
  silkHistory
  ================
  */
		silkHistory() {
			return silk;
		},
		/*
  ================
  holdUntil
  ================
  */
		holdUntil( now: number, until: number, limit: number ) {
			if ( !request ) return;
			if ( !holdLimit ) firstHeldAt = now;
			holdLimit ||= limit;
			deadline = Math.max( deadline, Math.min( until, holdLimit ) );
		},
		/*
  ================
  step
  ================
  */
		step( now: number ) {
			if ( silk?.pending && now >= silkDeadline ) {
				silk = { ...silk, pending: false };
				silkDeadline = 0;
			}
			if ( request && now >= deadline ) expired = true;
			// The purchase lane's answer is an item result: a lost one resumes the
			// session as an inventory transaction does (world.ts lostAnswer).
			if ( expired ) {
				throw Error(
					`Mall request timed out; ${
						firstHeldAt === undefined ?
							"held=0" :
							`held=1 firstHoldAgeMs=${Math.round( now - firstHeldAt )}`
					}; reconnect to resynchronize`,
					{
						cause: INVENTORY_TRANSACTION_TIMEOUT
					}
				);
			}
		},
		/*
  ================
  pending
  ================
  */
		pending() {
			return request !== null;
		},
		/*
		================
		recovering
		================
		*/
		recovering() {
			return expired;
		},
		/*
  ================
  state
  ================
  */
		state() {
			return state;
		},
		/*
  ================
  reset
  ================
  */
		reset() {
			state = undefined;
			request = null;
			staged = undefined;
			deadline = 0;
			revision = 0;
			expired = false;
			silk = undefined;
			silkDeadline = 0;
		}
	};
}
