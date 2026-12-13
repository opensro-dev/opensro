/*
===========================================================================

game-windows.ts - opt-in desktop stacking for world windows

Keep admission and the retained art cache in authored coordinates. Only
move the publication, after admission, and move all three lanes together.
Existing placement owners keep handling their native title gestures.

===========================================================================
*/
import type { UiControl, UiEvent, UiRect } from "@/engine/contracts/ui";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { UiFrame, UiGameWindowLayers } from "./frame-contract";

// Port-only: fallback header for message boxes without a native handle.
const TITLE_HEIGHT = 22;
const CLOSE_SPACE = 24;
type Mark = readonly [number, number, number, number];
type Layer = { key: string; start: Mark; end: Mark; };

/*
================
markWindow
================
*/
export function markWindow( frame: UiFrame ): Mark {
	return [ frame.quads.length, frame.controls.length, frame.blocks.length, frame.paths.length ];
}

/*
================
titleControl

Do not turn map panning, item carries or scrollbar drags into window moves.
================
*/
function titleControl( c: UiControl ) {
	return c.id.startsWith( "window-drag:" ) ||
		c.id.endsWith( "-drag" ) && !c.id.includes( "scroll" ) && !c.id.includes( "slot" );
}

/*
================
footprint

Some message boxes only draw chrome and buttons, without a body control.
Ignore a viewport shade; account for art clipped to a list or map page.
================
*/
function footprint( frame: UiFrame, layer: Layer ): UiRect {
	let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
	for ( let i = layer.start[0]; i < layer.end[0]; i++ ) {
		const { rect, clip } = frame.quads[i]!;
		if ( rect.every( ( n, i ) => n === frame.full[i] ) ) continue;
		left = Math.min( left, Math.max( rect[0], clip[0] ) );
		top = Math.min( top, Math.max( rect[1], clip[1] ) );
		right = Math.max( right, Math.min( rect[0] + rect[2], clip[0] + clip[2] ) );
		bottom = Math.max( bottom, Math.min( rect[1] + rect[3], clip[1] + clip[3] ) );
	}
	return right > left && bottom > top ?
		[ left, top, right - left, bottom - top ] :
		frame.controls[layer.start[1]]!.rect;
}

/*
================
createGameWindows
================
*/
export function createGameWindows() {
	const offsets = new Map<string, { x: number; y: number; }>();
	const owners = new Map<string, string>();
	const handles = new Set<string>();
	const layers: Layer[] = [];
	let order: string[] = [];
	/*
 ================
 prepend

The world-label pass moves its tail ahead of windows already captured.
Only the painted lane moves; the two hit lanes keep their indices.
 ================
 */
	function prepend( count: number ) {
		if ( !count ) return;
		for ( const layer of layers ) {
			const { start, end } = layer;
			layer.start = [ start[0] + count, start[1], start[2], start[3] ];
			layer.end = [ end[0] + count, end[1], end[2], end[3] ];
		}
	}
	const children: { mark: Mark; key: string; }[] = [];
	/*
 ================
 child

The children follow their parent in paint order. Keep admission atomic,
but let a press or a drag address each window separately.
 ================
 */
	function child( frame: UiFrame, key: string ) {
		children.push( { mark: markWindow( frame ), key } );
	}
	/*
 ================
 takeChildren
 ================
 */
	function takeChildren() {
		return children.splice( 0 );
	}
	/*
 ================
 begin
 ================
 */
	function begin( enabled: boolean, panel: string ) {
		layers.length = 0;
		children.length = 0;
		if ( enabled ) return { capture, child, takeChildren, prepend, panel } as UiGameWindowLayers;
		owners.clear();
		handles.clear();
		offsets.clear();
		order = [];
		return undefined;
	}

	/*
 ================
 capture
 ================
 */
	function capture( frame: UiFrame, start: Mark, owner?: string, end = markWindow( frame ) ) {
		if ( end[1] <= start[1] || end[0] <= start[0] ) return;
		const controls = frame.controls.slice( start[1], end[1] );
		const title = controls.find( titleControl );
		const key = owner && owner !== "primary" && !owner.startsWith( "modal:" ) ?
			owner :
			title?.id === "main-popup-drag" ?
			"main:" + frame.gameWindows?.panel :
			title?.id ?? controls[0]!.id;
		layers.push( { key, start, end } );
	}

	/*
 ================
 input

A press raises without consuming the original button action. Consume only
our own title drags; never steal a capture from the native owner.
 ================
 */
	function input( event: UiEvent ) {
		if ( event.kind !== "press" && event.kind !== "activate" && event.kind !== "drag" ) return false;
		const key = event.id && owners.get( event.id );
		if ( !key ) return false;
		order = order.filter( k => k !== key );
		order.push( key );
		if ( event.kind !== "drag" || !handles.has( event.id ) ) return false;
		const offset = offsets.get( key ) ?? { x: 0, y: 0 };
		offset.x += event.dx;
		offset.y += event.dy;
		offsets.set( key, offset );
		return true;
	}

	/*
 ================
 publish

Remove back-to-front in source order so earlier indices stay valid.
Newly visible windows go above survivors regardless of painter order.
 ================
 */
	function publish( frame: UiFrame ) {
		owners.clear();
		handles.clear();
		const visible = new Set( layers.map( l => l.key ) );
		order = order.filter( k => visible.has( k ) );
		for ( const key of offsets.keys() ) if ( !visible.has( key ) ) offsets.delete( key );
		for ( const key of visible ) if ( !order.includes( key ) ) order.push( key );
		const groups: (Pick<UiFrame, "quads" | "controls" | "blocks"> & { key: string; })[] = [];
		for ( const layer of layers.reverse() ) {
			const { start, end, key } = layer;
			const bounds = footprint( frame, layer );
			const quads = frame.quads.splice( start[0], end[0] - start[0] );
			const controls = frame.controls.splice( start[1], end[1] - start[1] );
			const blocks = frame.blocks.splice( start[2], end[2] - start[2] ).filter( r =>
				!r.every( ( n, i ) => n === frame.full[i] )
			);
			const [x, y, w, h] = bounds;
			const title = controls.find( titleControl );
			const id = title?.id ?? "flex-title:" + key;
			if ( !title || !title.draggable || id === "quest-info-drag" ) {
				handles.add( id );
				const bar: UiControl = {
					id,
					label: title?.label ?? key,
					kind: "region",
					rect: [ x, y, Math.max( 1, w - CLOSE_SPACE ), Math.min( h, TITLE_HEIGHT ) ],
					draggable: true
				};
				if ( title ) controls[controls.indexOf( title )] = bar;
				else {
					// Insert above the passive backing plate, below buttons and edits.
					const plate = controls.findIndex( c => c.id.endsWith( "-body" ) || c.id === "letter-child" );
					controls.splice( plate + 1, 0, bar );
				}
			}
			controls.unshift( { id: "flex-body:" + key, label: "", kind: "region", rect: bounds } );
			blocks.push( bounds );
			const offset = offsets.get( key );
			if ( offset ) {
				offset.x = Math.max( 0, Math.min( frame.w - w, x + offset.x ) ) - x;
				offset.y = Math.max( 0, Math.min( frame.h - h, y + offset.y ) ) - y;
				fitUiGroup( quads, controls, 0, 0, [ x + offset.x, y + offset.y, w, h ], frame.full, {
					blocks,
					sourceBounds: bounds
				} );
			}
			for ( const [index, control] of controls.entries() ) {
				owners.set( control.id, key );
				if ( control.kind === "region" && !control.draggable ) {
					controls[index] = { ...control, pressable: true };
				}
			}
			groups.push( { quads, controls, blocks, key } );
		}
		for ( const group of groups.sort( ( a, b ) => order.indexOf( a.key ) - order.indexOf( b.key ) ) ) {
			frame.quads.push( ...group.quads );
			frame.controls.push( ...group.controls );
			frame.blocks.push( ...group.blocks );
		}
	}
	return { begin, input, publish };
}

/*
================
promptInput

The numeric and name editors share a key policy. The original interface
also rejects every gesture not naming the editor's controls.
================
*/
export function promptInput(
	event: UiEvent,
	state: {
		flexible: boolean;
		activate: ( id: string ) => void;
		composing: boolean;
		split: boolean;
		count: boolean;
		gold: boolean;
		block: boolean;
		pet: boolean;
		friend: boolean;
		letter: boolean;
	}
) {
	if ( !state.split && !state.count && !state.gold && !state.block && !state.pet && !state.friend && !state.letter ) {
		return false;
	}
	const prompts = [
		[ state.split, "split-confirm", "split-cancel", "split-amount" ],
		[ state.count, "exchange-count-confirm", "exchange-count-cancel", "exchange-count" ],
		[ state.gold, "drop-gold", "gold-cancel", "gold-amount" ],
		[ state.block, "blocking-ok", "blocking-cancel", "blocking-name" ],
		[ state.pet, "pet-name-ok", "pet-name-cancel", "pet-name" ],
		[ state.friend, "friend-ok", "friend-cancel", "friend-name" ],
		[ state.letter, "letter-delete-ok", "letter-delete-cancel", "" ]
	] as const;
	for ( const [active, ok, cancel, field] of prompts ) {
		if ( !active ) continue;
		if ( event.kind === "key" ) {
			if ( event.code === "Escape" ) state.activate( cancel );
			else if ( event.code === "Enter" && !state.composing ) state.activate( ok );
			else if ( state.flexible ) return false;
			return true;
		}
		if ( state.flexible ) return false;
		if (
			event.kind === "scroll" || event.kind === "drag" || event.kind === "drag-end" ||
			event.kind === "double-activate"
		) return true;
		if ( "id" in event && event.id !== null && ![ ok, cancel, field, "submit" ].includes( event.id ) ) return true;
	}
	return false;
}
