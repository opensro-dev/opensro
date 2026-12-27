/*
===========================================================================

extended-quickslot-v1696.ts - later extended bars and local bindings

The character-scoped record is read only after the later desktop bar loads.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiEvent } from "@/engine/contracts/ui";
import type { QuickSlot } from "@/engine/foundation/gameplay/quickslots";
import { chatHistoryScope } from "@/engine/foundation/gameplay/chat-history";
import {
	authoredPaintOrder,
	authoredRect,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import {
	EXT_PAGE_COUNT,
	SERVER_QUICK_SLOT_COUNT,
	V1696_QUICK_SLOT_COUNT,
	extPageSlot
} from "@/engine/foundation/ui/under-menu-bar";
import {
	defaultV1696QuickslotRecord,
	localBinding as resolveLocalBinding,
	v1696QuickslotRecord,
	type V1696QuickslotRecord,
	type V1696QuickslotRow
} from "@/engine/foundation/ui/v1696-quickslots";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { ExtendedQuickslotHudDeps } from "./extended-quickslot-hud";
import { ACTIVATION_DIRTY, ACTIVATION_NONE } from "./hud-view";

const ORIENTATION_LAYOUTS = 2; // CIFExtQuickSlot 0xa4ad42
const FIRST_HEADER = 10; // ifextquickslot Type1..4
const SECOND_HEADER = 1; // ifextquickslotsecond SecondType1..4
const SECOND_PLACEHOLDER = 10; // ifextquickslotsecond SecondType1..4
const FIRST_SLOT = 100; // ifextquickslot Type1..4
const SECOND_SLOT = 30; // ifextquickslotsecond SecondType1..4
const SLOT_COUNT = 10; // 0xa4ad42
const FIRST_LABEL = 200; // ifextquickslot Type1..4
const FIRST_PAGE_LABEL = 302; // ifextquickslot Type1..4
const FIRST_PAGE_DOWN = 303; // ifextquickslot Type1..4
const FIRST_PAGE_UP = 304; // ifextquickslot Type1..4
const SECOND_PAGE_LABEL = 7; // ifextquickslotsecond SecondType1..4
const SECOND_PAGE_DOWN = 8; // ifextquickslotsecond SecondType1..4
const SECOND_PAGE_UP = 9; // ifextquickslotsecond SecondType1..4
const FIRST_TILE = 301; // ifextquickslot Type1..4
const FIRST_OPEN_TILE = 305; // ifextquickslot Type1..4
const SECOND_TILE = 6; // ifextquickslotsecond SecondType1..4
const SECOND_OPEN_TILE = 11; // ifextquickslotsecond SecondType1..4
const INVENTORY_BAG_KIND = 0x46; // 0x57295c
const INVENTORY_EQUIPMENT_KIND = 0x47; // 0x57295c
const EQUIPMENT_COUNT = 13; // 0x59bf50
const DEFAULT_GAP = 8; // port placement beside the first bar
const ALPHA = 110 / 255; // CIFExtQuickSlot 0x548700
const COLOR_BLUE_INDEX = 2; // RGBA quad component
const COLOR_ALPHA_INDEX = 3; // RGBA quad component
const EMPTY_ROWS: readonly V1696QuickslotRow[] = Object.freeze( [] );
const LABEL_WIDTH = 29; // Port-only, not native (v1.696 interface, #5118): first bar's slot caption width.
const LABEL_HEIGHT = 12; // ifextquickslot Type1..4 slot labels
// Port-only, not native (v1.696 interface, #5118): second-bar captions, Alt+1 ... Alt+0.
const ALT_CAPTIONS: readonly string[] = Object.freeze(
	Array.from( { length: SLOT_COUNT }, ( _, i ) => "Alt+" + (i + 1) % SLOT_COUNT )
);

/*
================
LaterBarState
================
*/
interface LaterBarState {
	readonly extVertical: boolean;
	readonly extDouble: boolean;
	readonly extOpen: boolean;
	readonly extTransparent: boolean;
	readonly extSlotLock: boolean;
	readonly extPositionLock: boolean;
}

/*
================
createExtendedQuickslotV1696
================
*/
export function createExtendedQuickslotV1696( deps: ExtendedQuickslotHudDeps, state: LaterBarState ) {
	let record: V1696QuickslotRecord | null = null, character = "", game: GameplayState | null = null;
	let page = 0, secondPage = 0, active = false;
	let altClaimed = false;
	let labelLayout: AuthoredLayout | null = null, labelFirst: AuthoredLayout | null = null;
	const labelCache: (AuthoredControl | null)[] = [];
	let lastSecondOrigin: readonly [number, number] = [ 0, 0 ];
	/*
	================
	ready
	================
	*/
	function ready( compact: boolean ) {
		// Port-only, not native (v1.696 interface, #5118): compact and unloaded layouts retain the original bar.
		return !compact && deps.skin.v1696() && !!deps.v1696.hud()?.extended.length;
	}
	/*
	================
	load
	================
	*/
	function load( view: HudView ) {
		const name = view.character?.name ?? view.next?.session?.character ?? "";
		game = view.game ?? null;
		if ( !name ) {
			character = "";
			record = null;
			return;
		}
		const scope = chatHistoryScope( view.next?.session?.divisionId ?? "", name );
		if ( scope === character && record ) return;
		character = scope;
		try {
			record = v1696QuickslotRecord( deps.loadV1696Quickslots() );
		} catch {
			record = defaultV1696QuickslotRecord();
		}
	}
	/*
	================
	syncClaim
	================
	*/
	function syncClaim() {
		// Port-only, not native (v1.696 interface, #5118): reserve Alt digits only on ownership transitions.
		const second = record?.second;
		const wanted = active && deps.skin.v1696() && !!second?.enabled && !!deps.v1696.hud()?.extendedSecond[
			Number( second.vertical ) * ORIENTATION_LAYOUTS + Number( second.double )
		];
		if ( wanted === altClaimed ) return;
		altClaimed = wanted;
		deps.claimAltDigits( wanted );
	}
	/*
	================
	save
	================
	*/
	function save() {
		if ( record && character ) deps.saveV1696Quickslots( record );
	}
	/*
	================
	setSecond
	================
	*/
	function setSecond( next: V1696QuickslotRecord["second"] ) {
		if ( !record ) return;
		record = { ...record, second: next };
		syncClaim();
		save();
	}
	/*
	================
	localRows
	================
	*/
	function localRows(): readonly V1696QuickslotRow[] {
		if ( !active || !deps.skin.v1696() || !record || !game ) return EMPTY_ROWS;
		return record.rows.filter( row => resolveLocalBinding( record!, row.slot, game! ) !== null );
	}
	/*
	================
	localBinding
	================
	*/
	function localBinding( slot: number, current: GameplayState ) {
		return active && deps.skin.v1696() && record ? resolveLocalBinding( record, slot, current ) : null;
	}
	/*
	================
	setLocal
	================
	*/
	function setLocal( binding: QuickSlot ) {
		if (
			!active || !deps.skin.v1696() || !record || !game || binding.slot < SERVER_QUICK_SLOT_COUNT ||
			binding.slot >= V1696_QUICK_SLOT_COUNT
		) return;
		const rows = record.rows.filter( row => row.slot !== binding.slot );
		if ( binding.kind === INVENTORY_BAG_KIND || binding.kind === INVENTORY_EQUIPMENT_KIND ) {
			const item = game.inventory.find( item =>
				item.slot === binding.payload + (binding.kind === INVENTORY_BAG_KIND ? EQUIPMENT_COUNT : 0)
			);
			if ( item ) rows.push( { ...binding, refObjId: item.refObjId } );
		} else if ( binding.kind !== 0 ) rows.push( binding );
		record = { ...record, rows };
		save();
	}
	/*
	================
	barExtent
	================
	*/
	function barExtent( layout: AuthoredLayout ): readonly [number, number] {
		let width = 0, height = 0;
		for ( const node of Object.values( layout ) ) {
			width = Math.max( width, node.rect[0] + node.rect[2] );
			height = Math.max( height, node.rect[1] + node.rect[3] );
		}
		return [ width, height ];
	}
	/*
	================
	drawNode
	================
	*/
	function drawNode(
		frame: UiAuthoredFrame,
		view: HudView,
		node: AuthoredControl,
		origin: readonly [number, number],
		second: boolean
	) {
		const first = second ? SECOND_SLOT : FIRST_SLOT, open = second ? record!.second.open : state.extOpen;
		if ( second && node.id >= FIRST_LABEL && node.id < FIRST_LABEL + SLOT_COUNT ) return;
		const slot = node.id - first, index = second ? secondPage : page;
		if ( slot >= 0 && slot < SLOT_COUNT ) {
			if ( open ) {
				deps.hotbar.quickSlotCell(
					frame,
					view,
					extPageSlot( second ? 2 : 1, index, slot ),
					authoredRect( node, ...origin ),
					"Quickslot",
					{ locked: state.extSlotLock }
				);
			}
			return;
		}
		const up = second ? SECOND_PAGE_UP : FIRST_PAGE_UP, down = second ? SECOND_PAGE_DOWN : FIRST_PAGE_DOWN;
		const label = second ? SECOND_PAGE_LABEL : FIRST_PAGE_LABEL,
			tile = second ? SECOND_TILE : FIRST_TILE,
			openTile = second ? SECOND_OPEN_TILE : FIRST_OPEN_TILE;
		// Port-only, not native (v1.696 interface, #5118): collapsed bars keep page controls with their slots.
		if (
			!open &&
			(node.id === up || node.id === down || node.id === label || node.id === tile || node.id === openTile)
		) return;
		if ( node.id === up || node.id === down ) {
			deps.draw.authoredButton(
				frame,
				node,
				...origin,
				(second ? "ext2-page-" : "ext-page-") + (node.id === up ? "next" : "prev"),
				"Quickslot page"
			);
			return;
		}
		if ( node.id === label ) {
			deps.draw.authoredText( frame, node, ...origin, String( index + 1 ) );
			return;
		}
		if ( !second && node.id >= FIRST_LABEL && node.id < FIRST_LABEL + SLOT_COUNT ) {
			if ( open ) {
				deps.draw.authoredText(
					frame,
					node,
					...origin,
					deps.skin.text( "UIIT_STT_SPACE", "Sp" ) + deps.skin.text( "UIIT_STT_AND", "+" ) +
						(node.id - FIRST_LABEL + 1) % SLOT_COUNT
				);
			}
			return;
		}
		if ( node.id === (second ? SECOND_HEADER : FIRST_HEADER) ) {
			deps.draw.authoredImage( frame, node, ...origin );
			return;
		}
		if ( second && node.id >= 2 && node.id <= 4 ) {
			deps.draw.authoredButton(
				frame,
				node,
				...origin,
				[ "ext2-horizontal", "ext2-vertical", "ext2-open" ][node.id - 2]!,
				"Extended quickslot"
			);
			return;
		}
		if ( !second && node.id >= 11 && node.id <= 14 ) {
			deps.draw.authoredButton(
				frame,
				node,
				...origin,
				[ "ext-options", "ext-horizontal", "ext-vertical", "ext-open" ][node.id - 11]!,
				"Extended quickslot"
			);
			return;
		}
		if ( open || second && node.id === SECOND_PLACEHOLDER ) deps.draw.authoredImage( frame, node, ...origin );
	}
	/*
	================
	secondLabel
	================
	*/
	function secondLabel(
		layout: AuthoredLayout,
		first: AuthoredLayout,
		node: AuthoredControl,
		index: number
	): AuthoredControl | null {
		const own = Object.values( layout ).find( entry => entry.id === FIRST_LABEL + index );
		const source = Object.values( first ).find( entry => entry.id === FIRST_LABEL + index );
		const sourceSlot = Object.values( first ).find( entry => entry.id === FIRST_SLOT + index );
		if ( !own && (!source || !sourceSlot) ) return null;
		// Port-only, not native (v1.696 interface, #5118): Alt captions replace the untranslatable native NUM labels (0xa4d341).
		return own ??
			{
				...source!,
				rect: [
					node.rect[0] + source!.rect[0] - sourceSlot!.rect[0],
					node.rect[1] + source!.rect[1] - sourceSlot!.rect[1],
					source!.rect[2] || LABEL_WIDTH,
					source!.rect[3] || LABEL_HEIGHT
				] as const
			};
	}
	/*
	================
	drawSecondLabel
	================
	*/
	function drawSecondLabel(
		frame: UiAuthoredFrame,
		layout: AuthoredLayout,
		node: AuthoredControl,
		origin: readonly [number, number]
	) {
		const index = node.id - SECOND_SLOT;
		if ( index < 0 || index >= SLOT_COUNT || !record?.second.open ) return;
		const first = deps.v1696.hud()!
			.extended[Number( record.second.vertical ) * ORIENTATION_LAYOUTS + Number( record.second.double )];
		if ( !first ) return;
		// Port-only, not native (v1.696 interface, #5118): rebuild the label rects only when either layout changes.
		if ( layout !== labelLayout || first !== labelFirst ) {
			labelLayout = layout;
			labelFirst = first;
			labelCache.length = 0;
		}
		if ( labelCache[index] === undefined ) labelCache[index] = secondLabel( layout, first, node, index );
		const label = labelCache[index];
		if ( !label ) return;
		deps.draw.authoredText( frame, label, ...origin, ALT_CAPTIONS[index]! );
	}
	/*
	================
	drawBar
	================
	*/
	function drawBar(
		frame: UiAuthoredFrame,
		view: HudView,
		layout: AuthoredLayout,
		origin: readonly [number, number],
		second: boolean
	) {
		const header = Object.values( layout ).find( node => node.id === (second ? SECOND_HEADER : FIRST_HEADER) );
		if ( !header ) return;
		frame.controls.push( {
			id: second ? "ext2-drag" : "ext-drag",
			label: "Move extended quickslot bar",
			kind: "button",
			rect: authoredRect( header, ...origin ),
			draggable: !state.extPositionLock
		} );
		const firstQuad = frame.quads.length;
		for ( const node of authoredPaintOrder( layout ) ) {
			drawNode( frame, view, node, origin, second );
			if ( second ) drawSecondLabel( frame, layout, node, origin );
		}
		// Port-only, not native (v1.696 interface, #5118): apply the existing bar transparency to its quads.
		if ( !state.extTransparent ) return;
		for ( let i = firstQuad; i < frame.quads.length; i++ ) {
			const quad = frame.quads[i]!;
			frame.quads[i] = {
				...quad,
				color: [
					quad.color[0],
					quad.color[1],
					quad.color[COLOR_BLUE_INDEX],
					quad.color[COLOR_ALPHA_INDEX] * ALPHA
				]
			};
		}
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ) {
		active = ready( !!view.compact );
		if ( !active ) {
			syncClaim();
			return false;
		}
		load( view );
		if ( !record ) {
			syncClaim();
			return false;
		}
		const data = deps.v1696.hud()!,
			layout = data.extended[Number( state.extVertical ) * ORIENTATION_LAYOUTS + Number( state.extDouble )];
		const header = layout && Object.values( layout ).find( node => node.id === FIRST_HEADER );
		if ( !layout || !header ) {
			active = false;
			syncClaim();
			return false;
		}
		syncClaim();
		const origin = deps.extendedOrigin( frame.w, frame.h, header, false, barExtent( layout )[1] );
		view.localQuickslots = localRows();
		drawBar( frame, view, layout, origin, false );
		if ( !record.second.enabled ) return true;
		const second = data.extendedSecond[
			Number( record.second.vertical ) * ORIENTATION_LAYOUTS + Number( record.second.double )
		];
		if ( !second ) return true;
		const extent = barExtent( second ), saved = record.second.position;
		lastSecondOrigin = [
			Math.max( 0, Math.min( frame.w - extent[0], saved?.[0] ?? origin[0] - extent[0] - DEFAULT_GAP ) ),
			Math.max( 0, Math.min( frame.h - extent[1], saved?.[1] ?? origin[1] ) )
		];
		drawBar( frame, view, second, lastSecondOrigin, true );
		return true;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ) {
		if ( !active || !deps.skin.v1696() || !record ) return ACTIVATION_NONE;
		if ( id === "ext-page-next" ) page = (page + 1) % EXT_PAGE_COUNT;
		else if ( id === "ext-page-prev" ) page = (page + EXT_PAGE_COUNT - 1) % EXT_PAGE_COUNT;
		else if ( id === "ext2-page-next" ) secondPage = (secondPage + 1) % EXT_PAGE_COUNT;
		else if ( id === "ext2-page-prev" ) secondPage = (secondPage + EXT_PAGE_COUNT - 1) % EXT_PAGE_COUNT;
		else if ( id === "ext2-open" ) setSecond( { ...record.second, open: !record.second.open } );
		else if ( id === "ext2-horizontal" ) setSecond( { ...record.second, vertical: false } );
		else if ( id === "ext2-vertical" ) setSecond( { ...record.second, vertical: true } );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	event
	================
	*/
	function event( event: UiEvent ) {
		if (
			!active || !deps.skin.v1696() || !record || state.extPositionLock ||
			(event.kind !== "drag" && event.kind !== "drag-end") ||
			event.id !== "ext2-drag"
		) return false;
		if ( event.kind === "drag" ) {
			lastSecondOrigin = [ lastSecondOrigin[0] + event.dx, lastSecondOrigin[1] + event.dy ];
			record = { ...record, second: { ...record.second, position: lastSecondOrigin } };
			return true;
		}
		save();
		return true;
	}
	/*
	================
	enabled
	================
	*/
	function enabled() {
		return record?.second.enabled ?? false;
	}
	/*
	================
	setEnabled
	================
	*/
	function setEnabled( value: boolean ) {
		if ( record ) setSecond( { ...record.second, enabled: value } );
	}
	/*
	================
	dismiss
	================
	*/
	function dismiss() {
		active = false;
		syncClaim();
	}
	/*
	================
	altSlot
	================
	*/
	function altSlot( key: number ): number | null {
		// Port-only, not native (v1.696 interface, #5118): owner-selected Alt+1..0 shortcuts.
		if (
			!altClaimed || !active || !deps.skin.v1696() || !record?.second.enabled || !Number.isInteger( key ) ||
			key < 1 || key > SLOT_COUNT
		) return null;
		return extPageSlot( 2, secondPage, key - 1 );
	}
	/*
	================
	extPage
	================
	*/
	function extPage() {
		return page;
	}
	/*
	================
	skinSlotCount
	================
	*/
	function skinSlotCount() {
		return active && deps.skin.v1696() ? V1696_QUICK_SLOT_COUNT : SERVER_QUICK_SLOT_COUNT;
	}
	return {
		ready,
		draw,
		activate,
		event,
		dismiss,
		altSlot,
		syncClaim,
		enabled,
		setEnabled,
		extPage,
		skinSlotCount,
		localRows,
		localBinding,
		setLocal
	};
}
