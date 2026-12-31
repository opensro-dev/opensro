/*
===========================================================================

item-tooltip-magic.ts - an item tooltip's magic option lines

The tooltip builder (55B540) walks the item's options sorted by param id
(563700) and formats each from its definition's packed bracket words
(definition+0x4C) and the instance's high dword magnitude. Avatar options
go through MagicOption_FormatAvatarParam (553980).

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { type TooltipRow, tooltipFormat } from "./tooltip-rows";
import { avatarMagicOptionText } from "@/engine/foundation/gameplay/avatar-magic-option";
import { isGachaVoucher } from "./gacha-window";
import type { ItemMagicReference } from "@/engine/foundation/gameplay/item-tooltip-reference";
import { petAffixLine } from "./pet-training";

// Port-only, not native: the Devil's Spirit magic stone's option
// (server enterworld/nasrunoption.go). It has one degree whatever the
// Spirit's class, and no text symbol in any client, so its line is
// written out here.
const NASRUN_UNIQUE_DAMAGE = "MATTR_NASRUN_UMDU";
const NASRUN_UNIQUE_DAMAGE_TEXT = "Damage on unique monsters";
// Port-only: where a Magic Pop result voucher (Item Exchange Ticket) is
// redeemed. Exchanger Gori stands in the four towns the server places
// him (world/simulation/npcmagicpop.go magicPopOperatorPlacements); no
// client names the NPC on the ticket.
const VOUCHER_REDEEM_TEXT = "Bring to Exchanger Gori in Jangan, Donwhang, Hotan or Samarkand for the prize.";
// The redeem line's colour: the plain white of the tooltip's port-only notes
// (item-tooltip-recovery.ts).
const VOUCHER_REDEEM_COLOR = 0xffffffff;

/*
================
itemMagicDefinitions

The magic-option definitions an item's tooltip reads: each encoded
option's own row, plus the same option's row at the item's degree, whose
bracket words grade it (55B608 picks the degree; class zero is degree one
by signed division toward zero). The game's inventory and the website's
tooltip bundle both present items through this.
================
*/
export function itemMagicDefinitions(
	magic: readonly string[],
	references: ReadonlyMap<number, ItemMagicReference>,
	itemClass: number | undefined
): ItemMagicReference[] {
	const degree = Math.trunc( ((itemClass ?? 1) - 1) / 3 ) + 1, definitions = new Map<number, ItemMagicReference>();
	for ( const encoded of magic ) {
		const ref = references.get( Number( BigInt( encoded ) & 0xffffn ) );
		if ( !ref ) continue;
		definitions.set( ref.paramId, ref );
		for ( const candidate of references.values() ) {
			if ( candidate.optionName === ref.optionName && candidate.degree === degree ) {
				definitions.set( candidate.paramId, candidate );
			}
		}
	}
	return [ ...definitions.values() ];
}

/*
================
voucherRows

A result voucher's lines: its prize when the worker resolved one
(UIIT_STT_GACHA_WIN_ITEM), then where to redeem it, which shows on every
voucher, win or lose, prize known or not.
================
*/
function voucherRows( item: InventoryItem, text: ( symbol: string ) => string ): TooltipRow[] {
	const prize = item.gachaPrize;
	const rows: TooltipRow[] = [];
	if ( prize ) {
		rows.push( {
			value: tooltipFormat( text( "UIIT_STT_GACHA_WIN_ITEM" ), prize.name, prize.quantity ),
			color: 0xffffffff
		} );
	}
	rows.push( { value: VOUCHER_REDEEM_TEXT, color: VOUCHER_REDEEM_COLOR } );
	return rows;
}

/*
================
itemTooltipMagic
================
*/
export function itemTooltipMagic( item: InventoryItem, text: ( symbol: string ) => string ): TooltipRow[] {
	// Port-only, not native: a Magic Pop result voucher (TID 3.3.14.2)
	// carries its reward pair [RefObjID, quantity] in the two indexed
	// params, not magic options. The native deserialize stores them keyed
	// by index 0 and 1 under the gacha-card branch (0x78B266 calls
	// 0x550870, then inserts at item+0xA4 with the index as key), and the
	// tooltip walk (563700) looks every key up with 0x7E10C0 and formats
	// it through 0x55B540 without a null check, so key 1 reads as
	// MATTR_DEC_MAXDUR and the retail voucher prints a bogus stat line.
	// That is a pure display defect with no gameplay or wire effect, so it
	// is fixed as the default, with no row (owner, 2026-11-21: input-miss
	// and defect fixes ship plain). The name keeps its blue: the native
	// name colour reads the raw param count (0x564230), which the pair
	// still raises.
	// v1.696 (B8A00C InsertItemGhaChaInfo) prints the pair instead, as
	// UIIT_STT_GACHA_WIN_ITEM "Can be changed to [%s][%d]."; the worker
	// resolves it only while the v1.696 pool is published.
	if ( isGachaVoucher( item.typeFlags ) ) return voucherRows( item, text );
	const rows: TooltipRow[] = [],
		references = item.magicReferences ?? [],
		// 55B608 uses signed division toward zero: class zero still selects degree one.
		degree = Math.trunc( ((item.tooltip?.fields.itemClass ?? 1) - 1) / 3 ) + 1;
	for (
		const encoded of [ ...item.magic ].sort( ( a, b ) =>
			Number( BigInt( a ) & 65535n ) - Number( BigInt( b ) & 65535n )
		)
	) {
		// Port-only pet gear blues (pet-training.ts) use the native blue colour.
		const pet = petAffixLine( encoded );
		if ( pet ) {
			rows.push( { value: pet, color: 0xff00eaff, strong: true } );
			continue;
		}
		const bits = BigInt( encoded ), ref = references.find( r => r.paramId === Number( bits & 65535n ) );
		if ( !ref ) continue;
		const source = ref.degree === degree || ref.optionName === NASRUN_UNIQUE_DAMAGE ?
			ref :
			references.find( r => r.optionName === ref.optionName && r.degree === degree );
		// 55B632 returns without a positive row when the matching degree is absent.
		if ( ref.paramName.includes( "+" ) && !source ) continue;
		const n = ref.optionName, amount = Number( bits >> 32n ), words = source?.rangeWords;
		let min = 0, max = 0;
		if ( words ) {
			min = words[0] >>> 16;
			for ( const word of words ) {
				const hi = word >>> 16, lo = word & 65535;
				if ( !hi ) break;
				max = hi;
				if ( !lo ) break;
				max = lo;
			}
		}
		// 9C2660 uses integer-indefinite for an empty floating-point range.
		const percentage = words ?
			Math.max( 0, max === min ? -2147483648 : Math.trunc( (amount - min) / (max - min) * 100 ) ) :
			undefined;
		const suffix = percentage === undefined ? "" : ` (+${percentage}%)`,
			increase = text( "PARAM_INCREASE" ),
			decrease = text( "PARAM_DECREASE" );
		let value = "", color = 0xff00eaff;
		if ( ref.paramName.includes( "+" ) ) {
			if ( n === "MATTR_STR" || n === "MATTR_INT" ) {
				const shown = amount || ref.degree,
					pct = words ?
						Math.max( 0, max === min ? -2147483648 : Math.trunc( (shown - min) / (max - min) * 100 ) ) :
						undefined;
				value = `${text( n === "MATTR_STR" ? "PARAM_STR" : "PARAM_INT" )} ${shown} ${increase}${
					pct === undefined ? "" : ` (+${pct}%)`
				}`;
			} else if ( [ "MATTR_HP", "MATTR_MP" ].includes( n ) ) {
				value = `${text( "PARAM_" + n.slice( 6 ) )} ${amount} ${increase}${suffix}`;
			} else if ( [ "MATTR_DUR", "MATTR_HR", "MATTR_ER" ].includes( n ) ) {
				value = `${text( "PARAM_" + n.slice( 6 ) )} ${amount}% ${increase}${suffix}`;
			} else if ( n === "MATTR_EVADE_BLOCK" || n === "MATTR_EVADE_CRITICAL" ) {
				value = `${
					text( n === "MATTR_EVADE_BLOCK" ? "PARAM_IGNORE_BLOCKING" : "PARAM_EVADE_CRITICAL" )
				} ${amount}${suffix}`;
			} else if ( n.startsWith( "MATTR_RESIST_" ) ) {
				const symbol = resistSymbol( n.slice( 13 ) );
				if ( symbol ) {
					value = `${text( symbol )}${n === "MATTR_RESIST_FROSTBITE" ? "," + text( "PARAM_FB" ) : ""}${
						text( "PARAM_HOUR" )
					} ${amount}% ${decrease}${suffix}`;
				}
			} else if ( [ "MATTR_ATHANASIA", "MATTR_SOLID", "MATTR_LUCK" ].includes( n ) ) {
				value = `${text( "PARAM_" + n.slice( 6 ) )}(${amount}${text( "UIIT_STT_COUNT" )})`;
			} else if ( n === "MATTR_ASTRAL" ) {
				value = `${text( "PARAM_ASTRAL" )} ${amount} ${text( "UIIT_STT_COUNT" )}`;
			} else if ( n === "MATTR_REPAIR" ) {
				value = `${text( "PARAM_REPAIR" )} (${Math.max( 0, amount - 1 )}${text( "UIIT_STT_COUNT" )})`;
			} else if ( n === "MATTR_STR_3JOB" || n === "MATTR_INT_3JOB" ) {
				value = `${text( n === "MATTR_STR_3JOB" ? "PARAM_STR" : "PARAM_INT" )} ${amount} ${increase}`;
			} else if ( n === "MATTR_STR_AVATAR" || n === "MATTR_INT_AVATAR" ) {
				// 55C150/55C1FB: these older avatar options have no percentage suffix.
				value = `${text( n === "MATTR_STR_AVATAR" ? "PARAM_STR" : "PARAM_INT" )} ${
					amount || ref.degree
				} ${increase}`;
			} else if ( n === "MATTR_REINFORCE_ITEM" && ref.rangeWords ) {
				const duration = amount >= 60000 ?
					`${Math.trunc( amount / 60000 )}${text( "PARAM_MINUTE" )} ${Math.trunc( amount % 60000 / 1000 )}${
						text( "PARAM_SECOND" )
					}` :
					`${Math.trunc( amount / 1000 )}${text( "PARAM_SECOND" )}`;
				value = `+${ref.rangeWords[1]} ${text( "PARAM_REINFORCE" )}(${duration})`;
			} else if ( n === NASRUN_UNIQUE_DAMAGE ) {
				value = `${NASRUN_UNIQUE_DAMAGE_TEXT} ${amount}% ${increase}`;
			} else if ( n.startsWith( "MATTR_AVATAR_" ) ) value = avatarMagicOptionText( n, amount, text );
		}
		if ( ref.paramName.includes( "-" ) ) {
			color = 0xffff4a4a;
			if ( n === "MATTR_DEC_MAXDUR" && ![ 5, 12 ].includes( item.typeFlags >>> 7 & 15 ) ) {
				value = `${text( "PARAM_MAX_DURABILITY" )} ${amount}% ${decrease}`;
			}
			if ( n === "MATTR_NOT_REPARABLE" && ref.rangeWords ) {
				value = `${text( "PARAM_NOT_REPAIRABLE" )} (${text( "PARAM_MAX_DURABILITY" )} ${
					ref.rangeWords[1]
				}% ${increase})`;
			}
		}
		// 55B540 passes style 3; the native font selector maps flag 0x2 to bold.
		if ( value ) rows.push( { value, color, strong: true } );
	}
	return rows;
}

/*
================
resistSymbol

The resistance options' parameter names.
================
*/
export function resistSymbol( kind: string ): string | undefined {
	switch ( kind ) {
		case "FROSTBITE":
			return "PARAM_FZ";
		case "ESHOCK":
			return "PARAM_ES";
		case "BURN":
			return "PARAM_BU";
		case "POISON":
			return "PARAM_PS";
		case "ZOMBIE":
			return "PARAM_ZB";
	}
	return undefined;
}
