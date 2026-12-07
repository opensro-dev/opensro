/*
===========================================================================

party-recall-view.ts - the Forgotten World recall roster's window

The v1.188 client's CNIFSummonPartyUserWnd (window 0xD6) drawn over its
own layout, res_ui/nifsummonpartyuserwnd.2dt of the VSRO Media.pk2
(scripts/vsro/import_vsro_res_layouts.py publishes it): the mframe window
with its title, four header bars (name, eligibility, level, time), eight
member slots and the Summon button. The owner (party-recall-hud.ts) holds
the selection and the Summon rule; this module only turns rows into draw
operations. Evidence: forgotten-world-party-recall-exit-v1188.md, claim 5.

The slot texts are drawn centred over their static controls, as the
retail window shows them; the statics' own text is suppressed.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "../frame/frame-contract";
import { createResLayoutWindow, type ResLayoutWindow } from "../res-layout/res-layout";

type Color = readonly [number, number, number, number];

// nifsummonpartyuserwnd.2dt: the root (214), the Summon button (7), the
// four header bars and the eight CNIFSummonPartyUserSlot rows. Each slot's
// statics 14..17 are the name, status, level and time cells (the slot's
// +0x4E4..+0x4F0 in the row renderer 6087A0).
const ROOT = "214";
const BUTTON = "7";
const HEADERS = [ "9", "10", "11", "12" ] as const;
const SLOTS = [ "13", "18", "23", "28", "33", "38", "43", "48" ] as const;
const CELLS = [ "14", "15", "16", "17" ] as const;
export const PARTY_RECALL_LAYOUT = "nifsummonpartyuserwnd";
export const PARTY_RECALL_SLOT_COUNT = SLOTS.length;
// 6096E0 swaps the selected slot to com_bar01select_ and the others back.
const ROW_BAR = "interface/ifcommon/com_bar01_left.ddj";
const ROW_BAR_SELECTED = "interface/ifcommon/com_bar01select_left.ddj";
// 607730 disables the Summon button; its archive carries the _disable face.
const BUTTON_FACE = "interface/ifcommon/com_mid_button03.ddj";
const BUTTON_FACE_DISABLED = "interface/ifcommon/com_mid_button03_disable.ddj";
// The button record's caption colour (0xFFEFDAA4) and a dimmed one while
// it is disabled.
const BUTTON_CAPTION: Color = [ 0xef / 255, 0xda / 255, 0xa4 / 255, 1 ];
const BUTTON_CAPTION_DISABLED: Color = [ 0.5, 0.5, 0.5, 1 ];
export const PARTY_RECALL_ROW_ID = "party-recall-row:";
export const PARTY_RECALL_SUMMON_ID = "party-recall-summon";

/*
================
PartyRecallRow

One member as the slot shows it: the four cell texts, the status colour,
and the status tooltip (the Impossible row's, else empty).
================
*/
export interface PartyRecallRow {
	gid: number;
	name: string;
	state: string;
	stateColor: Color;
	stateHelp: string;
	level: string;
	limit: string;
}

/*
================
PartyRecallInput
================
*/
export interface PartyRecallInput {
	x: number;
	y: number;
	copy: ( key: string ) => string;
	rows: readonly PartyRecallRow[];
	selected: number;
	summonEnabled: boolean;
}

/*
================
placed

A control's rect on screen, the window's root at (x, y).
================
*/
function placed( window: ResLayoutWindow, key: string, input: PartyRecallInput ): UiRect {
	const r = window.control( key )!.rect, root = window.layout.root.rect;
	return [ input.x + r[0] - root[0], input.y + r[1] - root[1], r[2], r[3] ];
}

/*
================
centred

One caption centred in a control's rect.
================
*/
function centred( frame: UiFrame, rect: UiRect, value: string, color: Color ) {
	frame.quads.push( ...frame.text.quads( value, rect, frame.full, color, { hAlign: 1, vAlign: 1 } ) );
}

/*
================
drawSlot

One member slot over its bar: the selected one on com_bar01select_, its
four cells centred, and the click that selects it.
================
*/
function drawSlot(
	frame: UiFrame,
	window: ResLayoutWindow,
	slot: string,
	input: PartyRecallInput,
	row: PartyRecallRow
) {
	const texts = [ row.name, row.state, row.level, row.limit ];
	for ( let i = 0; i < CELLS.length; i++ ) {
		const key = slot + "/" + CELLS[i]!;
		centred( frame, placed( window, key, input ), texts[i]!, i === 1 ? row.stateColor : frame.white );
	}
	frame.controls.push( {
		id: PARTY_RECALL_ROW_ID + row.gid,
		label: row.name,
		rect: placed( window, slot, input ),
		kind: "button",
		selected: row.gid === input.selected,
		...(row.stateHelp ? { helpText: row.stateHelp } : {})
	} );
}

/*
================
createPartyRecallView
================
*/
function createPartyRecallView( layout: ResLayout ) {
	const window = createResLayoutWindow( layout );
	return {
		/*
  ================
  size
  ================
  */
		size(): readonly [number, number] {
			return [ layout.root.rect[2], layout.root.rect[3] ];
		},
		/*
  ================
  draw
  ================
  */
		draw( frame: UiFrame, input: PartyRecallInput ) {
			window.setText( ROOT, input.copy( window.control( ROOT )!.textKey ) );
			const label = input.copy( "UIIT_CTL_PARTY_SUMMON" );
			window.setImage( BUTTON, input.summonEnabled ? BUTTON_FACE : BUTTON_FACE_DISABLED );
			window.setId( BUTTON, input.summonEnabled ? PARTY_RECALL_SUMMON_ID : "" );
			window.setLabel( BUTTON, label );
			for ( let i = 0; i < SLOTS.length; i++ ) {
				const slot = SLOTS[i]!, row = input.rows[i];
				window.show( slot, !!row );
				window.setImage( slot, row && row.gid === input.selected ? ROW_BAR_SELECTED : ROW_BAR );
				for ( const cell of CELLS ) window.setText( slot + "/" + cell, "" );
			}
			window.draw( frame, input.x, input.y );
			for ( const key of HEADERS ) {
				centred(
					frame,
					placed( window, key, input ),
					input.copy( window.control( key )!.textKey ),
					frame.white
				);
			}
			for ( let i = 0; i < SLOTS.length; i++ ) {
				const row = input.rows[i];
				if ( row ) drawSlot( frame, window, SLOTS[i]!, input, row );
			}
			centred(
				frame,
				placed( window, BUTTON, input ),
				label,
				input.summonEnabled ? BUTTON_CAPTION : BUTTON_CAPTION_DISABLED
			);
		}
	};
}

/*
================
createPartyRecallViews

One view per decoded layout, so a reloaded layout gets a fresh window.
================
*/
export function createPartyRecallViews() {
	let views: WeakMap<ResLayout, ReturnType<typeof createPartyRecallView>> | null = null;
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
				view = createPartyRecallView( layout );
				views.set( layout, view );
			}
			return view;
		}
	};
}
