/*
===========================================================================
stall-network-v1696.ts - later stall network layout instances

Owns the optional network and purchase windows; the caller supplies all
presentation data and keeps the existing interaction routes.
===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "../frame/frame-contract";
import { createResLayoutWindow, type ResLayoutWindow } from "../res-layout/res-layout";

// stallnetwork.2dt records: search, categories, seller, paging and purchase.
const NETWORK_SEARCH = "4";
// The search combos' captions, large to degree, in stallNetworkCombos' order.
export const STALL_V1696_COMBO_LABELS = [
	"UIIT_STT_WARENETWORK_SCAN_BIG",
	"UIIT_STT_WARENETWORK_SCAN_MIDDLE",
	"UIIT_STT_WARENETWORK_SCAN_SMALL"
] as const;
const NETWORK_COMBO_LARGE = "6", NETWORK_COMBO_MEDIUM = "7", NETWORK_COMBO_DEGREE = "8";
const NETWORK_SELLER_CAPTION = "13", NETWORK_SELLER_NAME = "14", NETWORK_PAGE = "16";
const NETWORK_WHISPER = "17", NETWORK_BUY = "18", NETWORK_GOLD = "22";
// stallnetwork.2dt record 46: the Item column bar, captioned like the sort headers.
const NETWORK_ITEM_HEADER = "46";
// stallnetwork.2dt slot records: number, level, icon, name, quantity and price.
const ROW_NUMBER = "122", ROW_LEVEL = "123", ROW_ICON = "124";
const ROW_NAME = "125", ROW_QUANTITY = "126", ROW_PRICE = "127";
// nifstallnetworkmsgbox.2dt records: buttons, fields, reparented root and icon.
const BUY_OK = "4", BUY_CANCEL = "7", BUY_NAME = "20", BUY_QUANTITY = "21";
const BUY_PRICE = "22", BUY_HIDDEN_ROOT = "26", BUY_ICON = "27";
// stallnetwork.2dt sort header records.
const SORTS = [ [ "1397", "number" ], [ "1398", "level" ], [ "1393", "name" ], [ "1394", "quantity" ], [
	"1395",
	"price"
] ] as const;

/*
================
StallNetworkRow
================
*/
export interface StallNetworkRow {
	readonly index: number;
	readonly number: string;
	readonly level: string;
	readonly name: string;
	readonly quantity: string;
	readonly price: string;
	readonly color: readonly [number, number, number, number];
	readonly selected: boolean;
}
/*
================
StallNetworkInput
================
*/
export interface StallNetworkInput {
	readonly x: number;
	readonly y: number;
	readonly copy: ( key: string ) => string;
	readonly rows: readonly StallNetworkRow[];
	readonly pages: number;
	readonly gold: string;
	readonly searchDisabled: boolean;
	readonly buyDisabled: boolean;
}
/*
================
StallNetworkBuyInput
================
*/
export interface StallNetworkBuyInput {
	readonly x: number;
	readonly y: number;
	readonly copy: ( key: string ) => string;
	readonly name: string;
	readonly quantity: string;
	readonly price: string;
	readonly priceColor: readonly [number, number, number, number];
	readonly buyDisabled: boolean;
}
/*
================
placed
================
*/
function placed( window: ResLayoutWindow, key: string, x: number, y: number ): UiRect {
	const r = window.control( key )!.rect, root = window.layout.root.rect;
	return [ x + r[0] - root[0], y + r[1] - root[1], r[2], r[3] ];
}
/*
================
copyControls
================
*/
function copyControls( window: ResLayoutWindow, copy: ( key: string ) => string ) {
	for ( const key of window.layout.order ) {
		const control = window.control( key )!;
		if ( control.textKey ) window.setText( key, copy( control.textKey ) );
	}
}
/*
================
buttonCaption

The layout runtime paints button art but leaves captions to its owner.
================
*/
function buttonCaption(
	frame: UiFrame,
	window: ResLayoutWindow,
	key: string,
	input: Pick<StallNetworkInput, "x" | "y" | "copy">
) {
	const control = window.control( key )!;
	if ( !control.textKey ) return;
	frame.quads.push(
		...frame.text.quads(
			input.copy( control.textKey ),
			placed( window, key, input.x, input.y ),
			frame.full,
			frame.white,
			{ hAlign: 1, vAlign: 1 }
		)
	);
}
/*
================
setDisabled
================
*/
function setDisabled( frame: UiFrame, id: string, disabled: boolean ) {
	const index = frame.controls.findIndex( control => control.id === id );
	if ( index < 0 ) return;
	frame.controls[index] = { ...frame.controls[index]!, disabled };
}
/*
================
fillRow
================
*/
function fillRow( window: ResLayoutWindow, key: string, row: StallNetworkRow | undefined ) {
	window.show( key, !!row );
	if ( !row ) return;
	const child = ( id: string ) => key + "/" + id;
	window.setText( child( ROW_NUMBER ), row.number );
	window.setText( child( ROW_LEVEL ), row.level );
	window.setText( child( ROW_NAME ), row.name );
	window.setText( child( ROW_QUANTITY ), row.quantity );
	window.setText( child( ROW_PRICE ), row.price );
	window.setTint( child( ROW_PRICE ), row.color );
}
/*
================
createStallNetworkV1696
================
*/
export function createStallNetworkV1696( layout: ResLayout ) {
	const window = createResLayoutWindow( layout );
	const slots = layout.order.filter( key => layout.controls[key]?.className === "CNIFStallNetworkSlot" );
	for ( const key of [ NETWORK_SELLER_CAPTION, NETWORK_SELLER_NAME, NETWORK_PAGE, NETWORK_WHISPER ] ) {
		window.hide( key );
	}
	for ( const [key, sort] of SORTS ) window.setId( key, "stall-net-sort:" + sort );
	return {
		/*
================
		draw
================
		*/
		draw( frame: UiFrame, input: StallNetworkInput ) {
			// Port-only, not native (v1.696 interface, #5118): render the later network layout.
			copyControls( window, input.copy );
			window.setText( NETWORK_GOLD, input.gold );
			window.setId( NETWORK_SEARCH, "stall-net-search" );
			window.setId( NETWORK_BUY, "stall-net-buy" );
			slots.forEach( ( key, i ) => fillRow( window, key, input.rows[i] ) );
			window.draw( frame, input.x, input.y );
			setDisabled( frame, "stall-net-search", input.searchDisabled );
			setDisabled( frame, "stall-net-buy", input.buyDisabled );
			for ( const key of [ NETWORK_SEARCH, NETWORK_BUY, NETWORK_ITEM_HEADER, ...SORTS.map( pair => pair[0] ) ] ) {
				buttonCaption( frame, window, key, input );
			}
			const icons: UiRect[] = [];
			slots.forEach( ( key, i ) => {
				const row = input.rows[i];
				if ( !row ) return;
				frame.controls.push( {
					id: "stall-net-row:" + row.index,
					label: row.name,
					rect: placed( window, key, input.x, input.y ),
					kind: "button",
					selected: row.selected
				} );
				icons.push( placed( window, key + "/" + ROW_ICON, input.x, input.y ) );
			} );
			return {
				combos: [ NETWORK_COMBO_LARGE, NETWORK_COMBO_MEDIUM, NETWORK_COMBO_DEGREE ].map( key =>
					placed( window, key, input.x, input.y )
				),
				page: placed( window, NETWORK_PAGE, input.x, input.y ),
				icons
			};
		}
	};
}
/*
================
createStallNetworkBuyV1696
================
*/
export function createStallNetworkBuyV1696( layout: ResLayout ) {
	const window = createResLayoutWindow( layout );
	window.hide( BUY_HIDDEN_ROOT );
	return {
		/*
================
		draw
================
		*/
		draw( frame: UiFrame, input: StallNetworkBuyInput ) {
			// Port-only, not native (v1.696 interface, #5118): render the later purchase box.
			copyControls( window, input.copy );
			window.setText( BUY_NAME, input.name );
			window.setText( BUY_QUANTITY, input.quantity );
			window.setText( BUY_PRICE, input.price );
			window.setTint( BUY_PRICE, input.priceColor );
			window.setId( BUY_OK, "stall-prompt-ok" );
			window.setId( BUY_CANCEL, "stall-prompt-cancel" );
			window.draw( frame, input.x, input.y );
			setDisabled( frame, "stall-prompt-ok", input.buyDisabled );
			buttonCaption( frame, window, BUY_OK, input );
			buttonCaption( frame, window, BUY_CANCEL, input );
			return placed( window, BUY_ICON, input.x, input.y );
		}
	};
}
/*
================
createStallNetworkV1696Views

Instances are created only after a later layout arrives.
================
*/
export function createStallNetworkV1696Views() {
	let views: WeakMap<ResLayout, ReturnType<typeof createStallNetworkV1696>> | null = null;
	let buys: WeakMap<ResLayout, ReturnType<typeof createStallNetworkBuyV1696>> | null = null;
	return {
		/*
================
		view
================
		*/
		view( layout: ResLayout ) {
			views ??= new WeakMap();
			let view = views.get( layout );
			if ( !view ) {
				view = createStallNetworkV1696( layout );
				views.set( layout, view );
			}
			return view;
		},
		/*
================
		buy
================
		*/
		buy( layout: ResLayout ) {
			buys ??= new WeakMap();
			let view = buys.get( layout );
			if ( !view ) {
				view = createStallNetworkBuyV1696( layout );
				buys.set( layout, view );
			}
			return view;
		}
	};
}
