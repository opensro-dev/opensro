/*
===========================================================================

stall-hud.ts - the stall windows' prompts and their drafts

CIFStall raises one message box at a time (CIFStall_ShowConfirmBox
5A1DF0): the title entry (mode 1, 280x144), the greeting entry (mode 2,
420x144) and the price entry for an offer (CIFStall_OpenTextInput 5A1A40,
308x148, quantity and price). A visitor's purchase shows the same box with both
read-only (599C90). Network purchase and registration use the
text-sized MsgBoxSimple (6888C0). This module owns the open prompt
and its typed text; the UI draws from it and sends the command it yields.

Opening the stall asks whether to list it on the stall network
(CIFStall_OnTradingStateButton 5A26F0: UIIT_MSG_WARENETWORK_REGIST_01..03,
the 1% commission notice); the answer is the [net] byte of 0x71A8 kind 5,
and an open stall closes for modification without asking.

===========================================================================
*/
import { listingKey, type StallCommand, type StallOffer, type StallState } from "@/engine/foundation/gameplay/stall";
import type { ChatLine } from "@/engine/contracts/gameplay";
import { STALL_CHAT_LIMIT, type StallChatEntry, type StallPrompt } from "@/engine/foundation/ui/stall";
import {
	STALL_COMBO_DEGREE,
	STALL_COMBO_LARGE,
	STALL_COMBO_MEDIUM,
	type StallNetworkDraft,
	type StallNetworkSort
} from "@/engine/foundation/ui/stall-network";

// 52C870 submodes 0/1: title holds 40 units; greeting holds 64.
export const STALL_TITLE_LIMIT = 40;
export const STALL_TEXT_LIMIT = 64;
// CIFChatModule's message textbox retains 50 logical entries (545BE0 / 53A150).
const STALL_HISTORY_LIMIT = 50;
const STALL_CHANNEL = 9;

// 5A1A40: the quantity edit takes five digits.
const QUANTITY_DIGITS = 5;
// 5A1D85 -> 5203B0: the native price editor's upper bound (ten digits).
export const STALL_PRICE_LIMIT = 1000000000;
// Port-only, not native: SRO_RAISED_GOLD_CAPS raises the bound to ten
// billion, which needs an eleventh digit.
export const STALL_PRICE_LIMIT_RAISED = 10000000000;

/*
================
stallPriceLimit

The price editor's upper bound for the shard's raised-gold-caps rule.
================
*/
export function stallPriceLimit( raisedGoldCaps: boolean ): number {
	return raisedGoldCaps ? STALL_PRICE_LIMIT_RAISED : STALL_PRICE_LIMIT;
}

/*
================
stallPriceDigits

The price editor's digit width for a cap: ten natively, eleven with the
raised cap. Both the prompt draft and the published edit control use it.
================
*/
export function stallPriceDigits( limit: number ): number {
	return String( limit ).length;
}

export type StallPromptField = "text" | "quantity" | "price";

/*
================
offerKey

Which offer of a visited stall it is: the owner, the terms and the item. An
offer has no serial, so what sets one item apart from its like is listed.
================
*/
function offerKey( owner: number, { slot, quantity, price, item }: StallOffer ): string {
	return JSON.stringify( [
		owner,
		slot,
		quantity,
		price,
		item.refObjId,
		item.transformRefObjId,
		item.plus,
		item.durability,
		item.variance,
		item.magic,
		item.sockets
	] );
}

/*
================
stallPurchase

The question for an offer of the visited stall; null when the slot is empty
or the stall is not selling.
================
*/
export function stallPurchase( stall: StallState | undefined, slot: number ): StallPrompt | null {
	if ( stall?.phase !== "visitor" || !stall.open ) return null;
	const offer = stall.offers.find( row => row.slot === slot );
	return offer ? { kind: "buy", slot, goods: offerKey( stall.owner, offer ) } : null;
}

/*
================
stallNetworkPurchase

The question for a listing of the stall network; null when the row is empty.
================
*/
export function stallNetworkPurchase( stall: StallState | undefined, row: number ): StallPrompt | null {
	const listing = stall?.network.open ? stall.network.rows[row] : undefined;
	return listing ? { kind: "network-buy", row, goods: listingKey( listing ) } : null;
}

/*
================
sameGoods

Whether a purchase still asks about what is for sale now.
================
*/
function sameGoods( asked: string, now: StallPrompt | null ): boolean {
	return !!now && "goods" in now && now.goods === asked;
}

/*
================
stallPromptLive

False once what the prompt asks about has moved on, so the prompt closes
with it: the stall closed, opened for business or was left, or another
buyer took the goods, or their terms changed.
================
*/
export function stallPromptLive( prompt: StallPrompt, stall: StallState | undefined ): boolean {
	if ( !stall ) return false;
	switch ( prompt.kind ) {
		case "title":
			return stall.phase === "naming" || stall.phase === "owner" && !stall.open;
		case "greeting":
		case "register":
			return stall.phase === "owner";
		case "price":
			return stall.phase === "owner" && !stall.open;
		case "buy":
			return sameGoods( prompt.goods, stallPurchase( stall, prompt.slot ) );
		case "network-buy":
			return sameGoods( prompt.goods, stallNetworkPurchase( stall, prompt.row ) );
	}
}

// UIIT_MSG_WARENETWORK_SCAN_TOOLTIP: a search waits ten seconds after the last.
export const STALL_SEARCH_COOLDOWN_MS = 10000;

const EMPTY_NETWORK: StallNetworkDraft = {
	large: -1,
	medium: -1,
	degree: 0,
	combo: 0,
	comboFirst: 0,
	row: -1,
	sort: "number",
	ascending: true
};

/*
================
titleCommand

A title names a new stall or renames an open one. An empty one, or a
refusal, leaves the naming or changes nothing.
================
*/
function titleCommand( title: string, stall: StallState, defaultGreeting: string ): StallCommand | null {
	const naming = stall.phase === "naming";
	if ( !title ) return naming ? { kind: "stall-name-cancel" } : null;
	if ( !naming ) return { kind: "stall-title", text: title };
	// 5A2890: the greeting last typed, else the formatted default.
	return { kind: "stall-create", title, greeting: stall.savedGreeting || defaultGreeting };
}

/*
================
stallPromptCommand

The command a prompt's answer sends, or null when the answer sends
nothing (a refusal, an empty or zero entry, a cancelled title prompt that
the caller turns into stall-name-cancel, or a prompt whose stall or goods
have moved on).
================
*/
export function stallPromptCommand(
	prompt: StallPrompt,
	stall: StallState,
	accept: boolean,
	defaultGreeting: string
): StallCommand | null {
	if ( !stallPromptLive( prompt, stall ) ) return null;
	switch ( prompt.kind ) {
		case "title":
			return titleCommand( accept ? prompt.text.trim() : "", stall, defaultGreeting );
		case "greeting": {
			const text = prompt.text.trim();
			return accept && text ? { kind: "stall-greeting", text } : null;
		}
		case "price": {
			const quantity = Number( prompt.quantity || 0 ), price = Number( prompt.price || 0 );
			if ( !accept || quantity <= 0 || price <= 0 ) return null;
			return prompt.modify ?
				{ kind: "stall-modify", slot: prompt.slot, quantity, price } :
				{ kind: "stall-add", slot: prompt.slot, bagSlot: prompt.bagSlot, quantity, price };
		}
		case "buy":
			return accept ? { kind: "stall-buy", slot: prompt.slot } : null;
		case "network-buy":
			return accept ? { kind: "stall-network-buy", row: prompt.row, goods: prompt.goods } : null;
		case "register":
			return { kind: "stall-open", open: true, network: accept };
	}
}

/*
================
createStallHud

The price editor's cap follows the shard's raised-gold-caps rule; the UI
sets it again when the world-entry flag arrives.
================
*/
export function createStallHud( raisedGoldCaps = false ) {
	let maxPrice = stallPriceLimit( raisedGoldCaps );
	let prompt: StallPrompt | null = null;
	let windowOpen = false;
	let network = EMPTY_NETWORK;
	let searchedAt = -Infinity;
	let chat = "";
	let chatOwner: number | undefined;
	let observedLine: ChatLine | undefined;
	let observedLog = 0;
	let messages: readonly StallChatEntry[] = [];
	return {
		/*
		================
		observeChat

		5457C0 clears the module when a stall is left. Global chat survives
		that exit; only newly delivered channel-9 lines belong to this module,
		with the stall's own system lines past the last one seen. Sequence
		numbers also survive cloned worker snapshots.
		================
		*/
		observeChat( stall: StallState | undefined, lines: readonly ChatLine[] ) {
			const owner = stall?.phase === "owner" || stall?.phase === "visitor" ? stall.owner : undefined,
				cleared = owner !== chatOwner,
				last = lines.at( -1 ),
				same = ( line: ChatLine | undefined ) =>
					line === observedLine ||
					line?.sequence !== undefined && line.sequence === observedLine?.sequence;
			if ( cleared ) {
				chat = "";
				messages = [];
				observedLog = 0;
			}
			const added = owner !== undefined && !same( last ) ?
				lines.slice( observedLine ? lines.findIndex( same ) + 1 : 0 ).filter( line =>
					line.channel === STALL_CHANNEL
				) :
				[];
			const system = owner !== undefined && stall ? stall.log.filter( line => line.sequence > observedLog ) : [];
			const entries: StallChatEntry[] = [
				...added.map( line => ({ kind: "chat" as const, line }) ),
				...system.map( line => ({ kind: "system" as const, line }) )
			];
			if ( entries.length ) messages = [ ...messages, ...entries ].slice( -STALL_HISTORY_LIMIT );
			chatOwner = owner;
			observedLine = last;
			observedLog = Math.max( observedLog, stall?.logSequence ?? 0 );
			return { cleared, appended: entries.length > 0 };
		},
		/*
		================
		messages
		================
		*/
		messages(): readonly StallChatEntry[] {
			return messages;
		},
		/*
		================
		chat

		The stall chat box's draft (CIFChatModule, GDR_STALL_CHAT id 3).
		================
		*/
		chat(): string {
			return chat;
		},
		/*
		================
		typeChat
		================
		*/
		typeChat( raw: string ) {
			chat = raw.slice( 0, STALL_CHAT_LIMIT );
		},
		/*
		================
		searchReady
		================
		*/
		searchReady( now: number ): boolean {
			return now - searchedAt >= STALL_SEARCH_COOLDOWN_MS;
		},
		/*
		================
		searched
		================
		*/
		searched( now: number ) {
			searchedAt = now;
		},
		/*
		================
		network
		================
		*/
		network(): StallNetworkDraft {
			return network;
		},
		/*
		================
		toggleCombo
		================
		*/
		toggleCombo( combo: number ) {
			network = { ...network, combo: network.combo === combo ? 0 : combo, comboFirst: 0 };
		},
		/*
		================
		scrollCombo

		Moves the open list by whole items; the drawing clamps it to the
		list's range (comboListLayout).
		================
		*/
		scrollCombo( delta: number, range: number ) {
			network = { ...network, comboFirst: Math.max( 0, Math.min( range, network.comboFirst + delta ) ) };
		},
		/*
		================
		choose

		Picks an entry of the open combo; a new large category clears the
		medium one and the degree, a new medium category the degree.
		================
		*/
		choose( index: number ) {
			if ( network.combo === STALL_COMBO_LARGE ) network = { ...network, large: index, medium: -1, degree: 0 };
			else if ( network.combo === STALL_COMBO_MEDIUM ) network = { ...network, medium: index, degree: 0 };
			else if ( network.combo === STALL_COMBO_DEGREE ) network = { ...network, degree: index };
			network = { ...network, combo: 0 };
		},
		/*
		================
		selectRow
		================
		*/
		selectRow( row: number ) {
			network = { ...network, row };
		},
		/*
		================
		sortBy

		A column's button sorts by it; pressed again it reverses.
		================
		*/
		sortBy( sort: StallNetworkSort ) {
			network = { ...network, sort, ascending: network.sort === sort ? !network.ascending : true, row: -1 };
		},
		/*
		================
		resetNetwork
		================
		*/
		resetNetwork() {
			network = EMPTY_NETWORK;
		},
		/*
		================
		windowOpened

		CIFStall::ShowWindow (5A0DC0) opens the inventory beside the stall
		window on every show, owner and visitor alike; true on the frame the
		window first appears so a later tab switch is not undone.
		================
		*/
		windowOpened( phase: StallState["phase"] | undefined ): boolean {
			const now = phase === "owner" || phase === "visitor",
				rising = now && !windowOpen;
			windowOpen = now;
			return rising;
		},
		/*
		================
		prompt
		================
		*/
		prompt(): StallPrompt | null {
			return prompt;
		},
		/*
		================
		setRaisedGoldCaps

		The world-entry rule raises or restores the price editor's cap.
		================
		*/
		setRaisedGoldCaps( on: boolean ) {
			maxPrice = stallPriceLimit( on );
		},
		/*
		================
		open
		================
		*/
		open( next: StallPrompt ) {
			prompt = next;
		},
		/*
		================
		type

		Text is clipped to the field; the quantity is clamped to the carried
		stack and the price to the shard's price cap.
		================
		*/
		type( field: StallPromptField, raw: string, limit = maxPrice ) {
			if ( !prompt ) return;
			if ( field === "text" && (prompt.kind === "title" || prompt.kind === "greeting") ) {
				prompt = {
					...prompt,
					text: raw.slice( 0, prompt.kind === "title" ? STALL_TITLE_LIMIT : STALL_TEXT_LIMIT )
				};
			} else if ( field === "quantity" && prompt.kind === "price" ) {
				const digits = raw.replace( /[^0-9]/g, "" ).slice( 0, QUANTITY_DIGITS );
				prompt = { ...prompt, quantity: digits ? String( Math.min( prompt.carried, Number( digits ) ) ) : "" };
			} else if ( field === "price" && prompt.kind === "price" ) {
				const digits = raw.replace( /[^0-9]/g, "" ).slice( 0, stallPriceDigits( limit ) );
				prompt = { ...prompt, price: digits ? String( Math.min( limit, Number( digits ) ) ) : "" };
			}
		},
		/*
		================
		close
		================
		*/
		close() {
			prompt = null;
		}
	};
}
