/*
===========================================================================

party-summon-v1696.ts - optional party summon layout views

Owns the later layout instances; the caller owns state and interactions.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "../frame/frame-contract";
import { createResLayoutWindow, type ResLayoutWindow } from "../res-layout/res-layout";

// nifsummonpartyuserwnd.2dt: window 0xd6, created at 0x7ed710.
const ROOT = "214", BUTTON = "7";
const HEADERS = [ "9", "10", "11", "12" ] as const;
const SLOTS = [ "13", "18", "23", "28", "33", "38", "43", "48" ] as const;

/*
================
PartySummonRow
================
*/
export interface PartySummonRow {
	name: string;
	state: string;
	stateColor: readonly [number, number, number, number];
	level: string;
	limit: string;
}
/*
================
PartySummonInput
================
*/
export interface PartySummonInput {
	x: number;
	y: number;
	copy: ( key: string ) => string;
	rows: readonly PartySummonRow[];
}
/*
================
placed
================
*/
function placed( window: ResLayoutWindow, key: string, input: PartySummonInput ): UiRect {
	const r = window.control( key )!.rect, root = window.layout.root.rect;
	return [ input.x + r[0] - root[0], input.y + r[1] - root[1], r[2], r[3] ];
}
/*
================
caption
================
*/
function caption(
	frame: UiFrame,
	window: ResLayoutWindow,
	spec: { key: string; input: PartySummonInput; value: string; centered?: boolean; }
) {
	frame.quads.push(
		...frame.text.quads( spec.value, placed( window, spec.key, spec.input ), frame.full, frame.white, {
			hAlign: spec.centered ? 1 : 0,
			vAlign: 1
		} )
	);
}

/*
================
fillSlot
================
*/
function fillSlot( window: ResLayoutWindow, slot: string, row: PartySummonRow | undefined ) {
	window.show( slot, !!row );
	if ( !row ) return;
	window.setText( slot + "/14", row.name );
	window.setText( slot + "/15", row.state );
	window.setTint( slot + "/15", row.stateColor );
	window.setText( slot + "/16", row.level );
	window.setText( slot + "/17", row.limit );
}
/*
================
createPartySummonV1696
================
*/
function createPartySummonV1696( layout: ResLayout ) {
	const window = createResLayoutWindow( layout );
	return {
		/*
  ================
  draw
  ================
  */
		draw( frame: UiFrame, input: PartySummonInput ) {
			// Port-only, not native (v1.696 interface, #5118): use the later summon layout.
			window.setText( ROOT, input.copy( window.control( ROOT )!.textKey ) );
			const label = input.copy( "UIIT_CTL_PARTY_SUMMON" );
			window.setText( BUTTON, label );
			window.setId( BUTTON, "party-summon" );
			window.setLabel( BUTTON, label );
			SLOTS.forEach( ( slot, i ) => fillSlot( window, slot, input.rows[i] ) );
			window.draw( frame, input.x, input.y );
			for ( const key of HEADERS ) {
				const control = window.control( key )!;
				caption( frame, window, {
					key,
					input,
					value: input.copy( key === "11" ? "UIIT_STT_LEVEL" : control.textKey )
				} );
			}
			caption( frame, window, { key: BUTTON, input, value: label, centered: true } );
		}
	};
}
/*
================
createPartySummonV1696Views
================
*/
export function createPartySummonV1696Views() {
	let views: WeakMap<ResLayout, ReturnType<typeof createPartySummonV1696>> | null = null;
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
				view = createPartySummonV1696( layout );
				views.set( layout, view );
			}
			return view;
		}
	};
}
