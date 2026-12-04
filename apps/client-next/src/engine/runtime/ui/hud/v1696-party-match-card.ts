/*
===========================================================================

v1696-party-match-card.ts - the later client's party match member card

Port-only, not native (v1.696 interface, SRO_V1696_SOCIAL). Right-clicking
a party matching listing in the v1.696 client opens CNIFPartyToolTip
(party_tooltip_ptinfo.2dt): one CNIFPartySlot per member with the race
mark, "Lv N" and the two main mastery icons. The port adds each member's
name after the race mark (owner request, 2026-12-04; not in v1.696): the
card widens by NAME_WIDTH and the level and masteries move right. The
worker owns the reply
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
// The port's name column: twelve characters (the name limit) of font 0.
const NAME_WIDTH = 90;
const NAME_COLOR = [ 1, 1, 1, 1 ] as const;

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
		const cut = (SLOT_KEYS.length - rows) * SLOT_PITCH,
			width = root.rect[2] + NAME_WIDTH,
			height = root.rect[3] - cut;
		const x = Math.max( 0, Math.min( frame.w - width, input.anchor[0] + ANCHOR_INSET ) ),
			below = input.anchor[1] + input.anchor[3] + ANCHOR_GAP,
			y = Math.max( 0, below + height <= frame.h ? below : input.anchor[1] - ANCHOR_GAP - height );
		const ox = x - root.rect[0], oy = y - root.rect[1];
		const card: UiRect = [ x, y, width, height ];
		frame.blocks.push( card );
		const shrink = ( key: string, type: string ) => {
			const control = layout.controls[key]!, r = control.rect;
			const node = partyNode(
				{ ...control, rect: [ r[0], r[1], r[2] + NAME_WIDTH, r[3] - cut ] },
				layout.images,
				type
			);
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
		// Everything right of the race mark moves over by the name column.
		const moved = ( child: string, texture?: string ) => {
			const control = layout.controls[child]!, r = control.rect;
			return partyNode(
				{
					...control,
					rect: [ r[0] + NAME_WIDTH, r[1], r[2], r[3] ],
					...(texture === undefined ? {} : { texture })
				},
				layout.images
			);
		};
		const bar = layout.controls[key]!, br = bar.rect;
		authoredImage(
			frame,
			partyNode( { ...bar, rect: [ br[0], br[1], br[2] + NAME_WIDTH, br[3] ] }, layout.images ),
			ox,
			oy
		);
		const race = layout.controls[key + "/" + RACE]!;
		if ( member.country === COUNTRY_CHINA || member.country === COUNTRY_EUROPE ) {
			const stem = race.texture.replace( /\.ddj$/i, "" )
				.replace( RACE_EUROPE, member.country === COUNTRY_CHINA ? RACE_CHINA : RACE_EUROPE );
			// v1.150 art: the later index lists only the europe mark a layout names.
			authoredImage( frame, node( key + "/" + RACE ), ox, oy, resLayoutImagePath( stem ) );
		}
		// The name takes the level cell's place and font, NAME_WIDTH wide.
		const level = layout.controls[key + "/" + LEVEL]!,
			lr = level.rect,
			name = partyNode( { ...level, rect: [ lr[0], lr[1], NAME_WIDTH, lr[3] ] }, layout.images );
		authoredText( frame, { ...name, color: [ ...NAME_COLOR ] }, ox, oy, member.name, true );
		authoredText( frame, moved( key + "/" + LEVEL ), ox, oy, input.levelPrefix + " " + member.level );
		// The designer's sample icons sit outside the interface tree, so the
		// mastery cells take only their rects from the layout.
		for (
			const [child, id] of [ [ PRIMARY, member.primaryMastery ], [ SECONDARY, member.secondaryMastery ] ] as const
		) {
			const icon = id ? input.masteryIcon( id ) : null;
			if ( !icon ) continue;
			const cell = moved( key + "/" + child, "" );
			authoredImage( frame, cell, ox, oy, icon );
		}
	}

	return { draw };
}
