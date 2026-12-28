/*
===========================================================================

pet-setup-page.ts - draws the pet window's pickup settings page

CIFCOSSetup (resinfo ifcossetup.txt): the item kinds a pickup pet collects,
two pairs of radio lines and the save and reset buttons. The page shows a
draft of the pet's command mode; ui.ts keeps the draft and takes the clicks.

===========================================================================
*/
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The first check box's id; each next one is the next bit of the mode.
const FIRST_CHECK = 25;
const SAVE_BUTTON = 40;
// A radio pair's authored control, its bit, the line lit while the bit is
// set, and the two captions.
const RADIOS = [
	{
		node: 20,
		bit: 128,
		lit: 0,
		captions: [ "UIIT_STT_COSNEWUI_PICKUP_SWITCH_ON", "UIIT_STT_COSNEWUI_PICKUP_SWITCH_OFF" ]
	},
	{
		node: 22,
		bit: 64,
		lit: 1,
		captions: [ "UIIT_STT_COSNEWUI_PICKUPITEM_ASSORTMENT_SELF", "UIIT_STT_COSNEWUI_PICKUPITEM_ASSORTMENT_ALL" ]
	}
] as const;
const RADIO_PITCH = 130;
const RADIO_SIZE = 16;
const CAPTION_LEFT = 20;
const CAPTION_TOP = 2;
const CAPTION_WIDTH = 110;
const CAPTION_HEIGHT = 14;

type PetSetupPaint = Pick<AuthoredArtPaint, "image" | "authoredImage" | "authoredLabeledButton">;

/*
================
PetSetupView

One frame of the page at the window's page origin ox, oy. draft is the mode
being edited and saved the pet's own.
================
*/
interface PetSetupView {
	readonly page: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
	readonly draft: number;
	readonly saved: number;
	readonly busy: boolean;
}

/*
================
drawRadioPair
================
*/
function drawRadioPair(
	frame: UiAuthoredFrame,
	draw: PetSetupPaint,
	view: PetSetupView,
	{ node, radio }: { node: AuthoredControl; radio: (typeof RADIOS)[number]; }
) {
	const [left, top] = authoredRect( node, view.ox, view.oy ), set = !!(view.draft & radio.bit);
	for ( const [i, caption] of radio.captions.entries() ) {
		const x = left + i * RADIO_PITCH, selected = set === (i === radio.lit);
		const line: UiRect = [ x + CAPTION_LEFT, top + CAPTION_TOP, CAPTION_WIDTH, CAPTION_HEIGHT ];
		draw.image( frame, { r: [ x, top, RADIO_SIZE, RADIO_SIZE ], path: tickBoxArt( "radio", selected ) } );
		frame.controls.push( {
			id: "cos-radio:" + radio.bit + ":" + i,
			label: node.name,
			rect: [ x, top, RADIO_PITCH, RADIO_SIZE ],
			kind: "button",
			selected,
			disabled: view.busy
		} );
		frame.quads.push( ...frame.text.quads( frame.copy( caption ), line, frame.full, frame.white ) );
	}
}

/*
================
drawPetSetupPage
================
*/
export function drawPetSetupPage( frame: UiAuthoredFrame, draw: PetSetupPaint, view: PetSetupView ) {
	const { ox, oy, draft, busy } = view, nodes = Object.values( view.page );
	for ( const node of nodes.filter( n => n.type === "CIFCheckBox" ) ) {
		const bit = 1 << (node.id - FIRST_CHECK), selected = !!(draft & bit);
		draw.authoredImage( frame, { node, ox, oy, path: node.texture.replace( "_off", selected ? "_on" : "_off" ) } );
		frame.controls.push( {
			id: "cos-setting:" + bit,
			label: node.name,
			rect: authoredRect( node, ox, oy ),
			kind: "button",
			selected,
			disabled: busy
		} );
	}
	for ( const radio of RADIOS ) {
		const node = nodes.find( n => n.id === radio.node );
		if ( node ) drawRadioPair( frame, draw, view, { node, radio } );
	}
	for ( const node of nodes.filter( n => n.type === "CIFButton" ) ) {
		// 6A96E5..6A96FA / 6A97C3..6A97FE / 6A98CD..6A9906: button 0x28
		// (cos-save) is enabled only while draftMode != record.commandMode.
		const save = node.id === SAVE_BUTTON;
		draw.authoredLabeledButton( frame, {
			node,
			ox,
			oy,
			id: save ? "cos-save" : "cos-reset",
			caption: frame.copy( node.text ),
			disabled: busy || (save && draft === view.saved)
		} );
	}
}
