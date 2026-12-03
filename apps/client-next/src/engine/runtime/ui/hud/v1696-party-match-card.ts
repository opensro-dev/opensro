/*
===========================================================================

v1696-party-match-card.ts - the later client's party match member card

Port-only, not native (v1.696 interface, SRO_V1696_SOCIAL). Right-clicking
a party matching listing in the v1.696 client opens CNIFPartyToolTip
(party_tooltip_ptinfo.2dt): one CNIFPartySlot per member with the race
mark, "Lv N" and the two main mastery icons. The worker owns the reply
(party-matching.ts partyMatchCard*); this module only draws it.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { PartyMember } from "@/engine/foundation/gameplay/social";
import { resLayoutImagePath, type ResLayout } from "@/engine/foundation/ui/res-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import { partyNode } from "./party-window-v1696";

// The eight CNIFPartySlot rows in their designer order, 28 pixels apart.
const SLOT_KEYS = [ "175", "43", "48", "53", "58", "63", "68", "73" ] as const;
const SLOT_PITCH = 28;
const BACKGROUND = "174";
// Slot children: race mark, level text, primary and secondary mastery.
const RACE = "177", LEVEL = "178", PRIMARY = "180", SECONDARY = "181";
const RACE_EUROPE = "europe", RACE_CHINA = "china", COUNTRY_CHINA = 0, COUNTRY_EUROPE = 1;
// Inferred placement (the right-click carries no cursor point here): the
// card opens under the clicked row, inset from its left edge, and stays
// on screen.
const ANCHOR_INSET = 40, ANCHOR_GAP = 2;

/*
================
PartyMatchCardInput
================
*/
export interface PartyMatchCardInput {
	layout: ResLayout;
	members: readonly PartyMember[];
	// The clicked listing row.
	anchor: UiRect;
	// The level prefix ("Lv").
	levelPrefix: string;
	// A mastery's icon path, null when the id names no mastery.
	masteryIcon( id: number ): string | null;
}

/*
================
createPartyMatchCardV1696
================
*/
export function createPartyMatchCardV1696( deps: { draw: ReturnType<typeof createHudDraw>; } ) {
	const { authoredChrome, authoredImage, authoredText } = deps.draw;

	/*
	================
	draw

	The card shrinks to its members (inferred: the tooltip sizes to the rows
	the reply filled). Returns the card's rect.
	================
	*/
	function draw( frame: UiAuthoredFrame, input: PartyMatchCardInput ): UiRect {
		const { layout } = input, root = layout.root, rows = Math.min( input.members.length, SLOT_KEYS.length );
		const cut = (SLOT_KEYS.length - rows) * SLOT_PITCH, width = root.rect[2], height = root.rect[3] - cut;
		const x = Math.max( 0, Math.min( frame.w - width, input.anchor[0] + ANCHOR_INSET ) ),
			below = input.anchor[1] + input.anchor[3] + ANCHOR_GAP,
			y = Math.max( 0, below + height <= frame.h ? below : input.anchor[1] - ANCHOR_GAP - height );
		const ox = x - root.rect[0], oy = y - root.rect[1];
		const card: UiRect = [ x, y, width, height ];
		frame.blocks.push( card );
		const shrink = ( key: string, type: string ) => {
			const control = layout.controls[key]!, r = control.rect;
			const node = partyNode( { ...control, rect: [ r[0], r[1], r[2], r[3] - cut ] }, layout.images, type );
			authoredChrome( frame, node, ox, oy );
		};
		shrink( root.key, "CIFFrame" );
		shrink( BACKGROUND, "CIFNormalTile" );
		for ( let i = 0; i < rows; i++ ) slot( frame, input, SLOT_KEYS[i]!, input.members[i]!, ox, oy );
		return card;
	}

	/*
	================
	slot
	================
	*/
	function slot(
		frame: UiAuthoredFrame,
		input: PartyMatchCardInput,
		key: string,
		member: PartyMember,
		ox: number,
		oy: number
	) {
		const { layout } = input, node = ( child: string ) => partyNode( layout.controls[child]!, layout.images );
		authoredImage( frame, node( key ), ox, oy );
		const race = layout.controls[key + "/" + RACE]!;
		if ( member.country === COUNTRY_CHINA || member.country === COUNTRY_EUROPE ) {
			const stem = race.texture.replace( /\.ddj$/i, "" )
				.replace( RACE_EUROPE, member.country === COUNTRY_CHINA ? RACE_CHINA : RACE_EUROPE );
			// v1.150 art: the later index lists only the europe mark a layout names.
			authoredImage( frame, node( key + "/" + RACE ), ox, oy, resLayoutImagePath( stem ) );
		}
		authoredText( frame, node( key + "/" + LEVEL ), ox, oy, input.levelPrefix + " " + member.level );
		// The designer's sample icons sit outside the interface tree, so the
		// mastery cells take only their rects from the layout.
		for (
			const [child, id] of [ [ PRIMARY, member.primaryMastery ], [ SECONDARY, member.secondaryMastery ] ] as const
		) {
			const icon = id ? input.masteryIcon( id ) : null;
			if ( !icon ) continue;
			const cell = partyNode( { ...layout.controls[key + "/" + child]!, texture: "" }, layout.images );
			authoredImage( frame, cell, ox, oy, icon );
		}
	}

	return { draw };
}
