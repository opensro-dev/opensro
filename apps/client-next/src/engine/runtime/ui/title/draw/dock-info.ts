/*
===========================================================================

dock-info.ts - the chosen character's information panel

The retail panel (GDR_STA_CHARINFO) carries the name, level, experience
and skill points beside the HP and MP gauges. Port-only, not native
(v1.696 interface, #5118): with the later set the later lobby panel is
drawn instead (later-title.ts drawLaterCharacterInfo).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { CharacterRecord } from "@/engine/contracts/session";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import { skillPointReadouts } from "@/engine/foundation/ui/hud-readouts";
import type { TitleNode } from "../internal/title-contract";
import { drawLaterCharacterInfo, lobbyBounds } from "../later-title";
import { authoredText, childRect, fade, fittingText, gauge, image, picture, text, type TitleFrame } from "./frame";

// The retail panel's place: from the right edge, below the top bar.
const INFO_RIGHT = 271;
const INFO_TOP = 41;
const INFO_WIDTH = 228;
const INFO_HEIGHT = 140;
// The experience readout before the server has sent one, and its digits.
const NO_EXPERIENCE = "—";
const EXPERIENCE_DIGITS = 2;

/*
================
drawCharacterInfo

The panel for the chosen character, fitted inside the playfield.
================
*/
export function drawCharacterInfo( frame: TitleFrame, chosen: CharacterRecord ) {
	const firstQuad = frame.quads.length, firstControl = frame.controls.length;
	if ( frame.later ) drawLaterInfo( frame, chosen );
	else drawRetailInfo( frame, chosen );
	const fit = lobbyBounds( frame.later, frame.playfield, frame.w, frame.top, frame.bottom );
	fitUiGroup( frame.quads, frame.controls, firstQuad, firstControl, fit, frame.full );
}

/*
================
drawLaterInfo

Port-only, not native (v1.696 interface, #5118): the later lobby panel,
through this frame's draw calls.
================
*/
function drawLaterInfo( frame: TitleFrame, chosen: CharacterRecord ) {
	drawLaterCharacterInfo( {
		image: ( path, rect, alpha, uv ) => image( frame, path, rect, alpha, uv ),
		text: ( value, rect, alpha, hAlign ) => text( frame, value, rect, { alpha, hAlign } ),
		data: frame.data!,
		later: frame.later!,
		top: frame.top
	}, chosen );
}

/*
================
drawRetailInfo
================
*/
function drawRetailInfo( frame: TitleFrame, chosen: CharacterRecord ) {
	const parent: UiRect = [ frame.w - INFO_RIGHT, frame.top + INFO_TOP, INFO_WIDTH, INFO_HEIGHT ];
	picture( frame, "GDR_STA_CHARINFO", parent );
	const section = frame.data!.dockSections.find( s => s.name === "Info" );
	for ( const node of section?.nodes ?? [] ) drawInfoNode( frame, node, parent, chosen );
}

/*
================
drawInfoNode

One node of the panel: its art (a gauge fills to the character's share)
and its value.
================
*/
function drawInfoNode( frame: TitleFrame, node: TitleNode, parent: UiRect, chosen: CharacterRecord ) {
	const area = childRect( node, parent );
	if ( node.ddj ) gauge( frame, node.ddj.publicPath, area, gaugeAmount( node, chosen ) );
	const value = infoValue( frame, node, area, chosen );
	if ( value ) authoredText( frame, node, value, area, 1 );
}

/*
================
gaugeAmount
================
*/
function gaugeAmount( node: TitleNode, chosen: CharacterRecord ) {
	if ( node.name === "GDR_GAU_HP" ) return fade( (chosen.currentHp ?? chosen.maxHp) / Math.max( 1, chosen.maxHp ) );
	if ( node.name === "GDR_GAU_MP" ) return fade( (chosen.currentMp ?? chosen.maxMp) / Math.max( 1, chosen.maxMp ) );
	return 1;
}

/*
================
infoValue

A node's readout: the character's own values, else the node's caption.
GDR_STA_SP (49 wide) overflows at beta skill point counts, so it takes the
widest readout that fits.
================
*/
function infoValue( frame: TitleFrame, node: TitleNode, area: UiRect, chosen: CharacterRecord ) {
	switch ( node.name ) {
		case "GDR_STA_NAME":
			return chosen.name;
		case "GDR_STA_LEVEL":
			return String( chosen.level );
		case "GDR_STA_EXP":
			return chosen.experiencePercent === undefined ?
				NO_EXPERIENCE :
				chosen.experiencePercent.toFixed( EXPERIENCE_DIGITS ) + "%";
		case "GDR_STA_SP":
			return fittingText( frame, skillPointReadouts( chosen.skillPoints ?? 0 ), area[2], node );
		default:
			return frame.data!.text[node.text ?? ""];
	}
}
