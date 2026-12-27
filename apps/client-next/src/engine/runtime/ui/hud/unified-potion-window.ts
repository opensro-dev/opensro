/*
===========================================================================

unified-potion-window.ts - the shared recovery draft in the T window

Both skins use the same frame primitives. The panel owns its placement
and close action; macro item bindings and thresholds retain their ids.

===========================================================================
*/
import type { UiQuad } from "@/engine/contracts/ui";
import { MACRO_ROW_PET_HP, potionRowOn, potionSlot } from "@/engine/foundation/gameplay/sro-macro";
import { MACRO_ROW_VIGOR } from "@/engine/foundation/gameplay/sro-macro-potion";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	MACRO_PERCENT_DEFAULT,
	MACRO_POTION_ROWS,
	type MacroPaint,
	type MacroWindowView,
	penOf
} from "./sro-macro-window";

const WIDTH = 412, FULL_HEIGHT = 670, WELL = 32;
const GOLD: UiQuad["color"] = [ .98, .82, .39, 1 ];
const RULE: UiQuad["color"] = [ .72, .58, .28, .55 ];

// Each page's help: the heading and its three lines, by text key.
const CHARACTER_HELP = {
	title: "UIIT_PORT_MACRO_POTION_HELP_TITLE",
	lines: [
		"UIIT_PORT_MACRO_POTION_HELP_LINE_1",
		"UIIT_PORT_MACRO_POTION_HELP_LINE_2",
		"UIIT_PORT_MACRO_POTION_HELP_LINE_3"
	]
} as const;
const COMPANION_HELP = {
	title: "UIIT_PORT_MACRO_POTION_PET_HELP_TITLE",
	lines: [
		"UIIT_PORT_MACRO_POTION_PET_HELP_LINE_1",
		"UIIT_PORT_MACRO_POTION_PET_HELP_LINE_2",
		"UIIT_PORT_MACRO_POTION_PET_HELP_LINE_3"
	]
} as const;

export interface UnifiedPotionView extends MacroWindowView {
	readonly enabled: boolean;
	readonly transportEnabled: boolean;
	readonly transportPercent: number;
}

/*
================
drawUnifiedPotion
================
*/
export function drawUnifiedPotion(
	frame: UiAuthoredFrame,
	paint: MacroPaint,
	copy: ( key: string ) => string,
	view: UnifiedPotionView
) {
	const { draft, vigor, potionPage } = view.hud;
	if ( !draft ) return;
	// Keep full-size controls at 800x600. Below that the frame owner fits the whole group.
	const height = Math.min( FULL_HEIGHT, Math.max( 600, frame.h ) );
	const compact = height < FULL_HEIGHT;
	const footer = height - (compact ? 50 : 58);
	const mark = paint.beginWindow( frame );
	const [left, top] = paint.windowOrigin( frame, {
		name: "Auto Potion",
		id: "window-drag:Auto Potion",
		initial: [ Math.max( 0, (frame.w - WIDTH) / 2 ), Math.max( 0, (frame.h - height) / 2 ), WIDTH, height ]
	} );
	const x = Math.round( left ), y = Math.round( top );
	paint.windowBox( frame, { title: copy( "UIIT_PAG_MACROPOTION_TITLE" ), x, y, width: WIDTH, height } );
	paint.closeButton( frame, x + WIDTH - 25, y + 10, panelCloseId( "Auto Potion" ) );
	const pen = penOf( frame, paint, copy ), character = potionPage === "character";
	const common = ( name: string ) => nativeImage( `Media/interface/ifcommon/${name}.ddj` );
	const image = ( name: string, dx: number, dy: number, width: number, height: number ) =>
		paint.image( frame, { r: [ x + dx, y + dy, width, height ], path: common( name ) } );
	const fill = ( dx: number, dy: number, width: number, height: number, color: UiQuad["color"] ) =>
		paint.rect( frame, { r: [ x + dx, y + dy, width, height ], color } );
	const ink: UiQuad["color"] = [ .02, .018, .016, .8 ];
	const ring = ( dx: number, dy: number, width: number, height: number ) => {
		fill( dx, dy, width, 1, RULE );
		fill( dx, dy + height - 1, width, 1, RULE );
		fill( dx, dy, 1, height, RULE );
		fill( dx + width - 1, dy, 1, height, RULE );
	};
	for (
		const [id, caption, dx, selected] of [ [ "character", "UIIT_PORT_MACRO_V150_CHARACTER", 24, character ], [
			"pet",
			"UIIT_PORT_MACRO_V150_COMPANION",
			98,
			!character
		] ] as const
	) {
		const rect = [ x + dx, y + 39, 72, 24 ] as const, label = copy( caption );
		image( selected ? "com_tab_on" : "com_tab_off", dx, 39, 72, 24 );
		pen.text( label, rect, selected ? frame.white : [ .75, .75, .75, 1 ], 1 );
		frame.controls.push( { id: `sro-macro:page:${id}`, kind: "button", label, rect, selected } );
	}
	pen.checkControl(
		"recovery-enable",
		copy( "UIIT_PORT_MACRO_POTION_ENABLE" ),
		[ x + 182, y + 39, 218, 24 ],
		view.enabled
	);
	// Tile the stone instead of stretching a single image over the panel.
	const bodyHeight = height - 80;
	for ( let row = 0; row < bodyHeight; row += 118 ) {
		for ( let col = 0; col < 3; col++ ) {
			image( "bg_tile/com_bg_tile_b", 14 + col * 128, 63 + row, 128, Math.min( 118, bodyHeight - row ) );
		}
	}
	ring( 14, 63, 384, bodyHeight );
	const header = compact ? 68 : 75, lineHeight = compact ? 16 : 20, boxHeight = compact ? 80 : 105;
	fill( 25, header, 362, boxHeight, ink );
	ring( 25, header, 362, boxHeight );
	ring( 29, header + 4, 354, boxHeight - 8 );
	const titleY = y + header + (compact ? 8 : 10);
	const help = character ? CHARACTER_HELP : COMPANION_HELP;
	pen.text(
		copy( help.title ),
		[ x + 41, titleY, 332, lineHeight ],
		GOLD
	);
	help.lines.forEach( ( line, i ) =>
		pen.text( copy( line ), [ x + 41, titleY + (i + 1) * lineHeight, 332, lineHeight ] )
	);
	const start = x + 80, pitch = compact ? 66 : 70;
	const meter = ( key: string | number, at: number, value: number, on: boolean ) => {
		const transport = key === "transport",
			min = 1,
			max = 99;
		value = Math.max( min, Math.min( max, value ) );
		fill( 324, at + 2, 49, 18, ink );
		ring( 324, at + 2, 49, 18 );
		pen.text( `${value}%`, [ x + 324, y + 2 + at, 49, 18 ], frame.white, 1 );
		const bar = at + 23;
		fill( 99, bar + 7, 258, 8, ink );
		for ( let i = 0; i < 6; i++ ) {
			fill( 100 + i * 43, bar + 8, 42, 6, [ .48, .33, .13, 1 ] );
			fill( 100 + i * 43, bar + 9, 42, 2, GOLD );
		}
		pen.potionRange( key, [ start + 20, y + bar - 1, 256, 24 ], value, on, true );
		for ( const delta of [ -1, 1 ] ) {
			const id = transport ? `companion-potion-step:transport:${delta}` : `sro-macro:percent:${key}:${delta}`;
			const disabled = !on || (delta < 0 ? value <= min : value >= max);
			const dx = delta < 0 ? 76 : 356;
			const state = disabled ? "_disable" : frame.pressed === id ? "_press" : frame.hover === id ? "_focus" : "";
			image( `com_${delta < 0 ? "left" : "right"}_bigarrow${state}`, dx, bar - 1, 24, 24 );
			frame.controls.push( {
				id,
				kind: "button",
				label: delta < 0 ? "-" : "+",
				rect: [ x + dx, y + bar - 1, 24, 24 ],
				disabled
			} );
		}
		for ( const [i, n] of [ min, 50, max ].entries() ) {
			pen.text( String( n ), [ start - 6 + i * 140, y + bar + 21, 28, 16 ], frame.white, 1 );
		}
	};
	const rows = MACRO_POTION_ROWS[potionPage];
	let at = compact ? 160 : 195;
	for ( const row of rows ) {
		if ( !row.gauge ) continue;
		const slot = potionSlot( draft.potion, row.slot ),
			on = potionRowOn( draft.potion, row.slot ),
			shared = row.slot === MACRO_ROW_PET_HP;
		pen.check(
			`check:${row.slot}`,
			copy( shared ? "UIIT_PORT_MACRO_POTION_ATTACK_PET_HP" : row.caption ),
			[ start, y + at, 228, 22 ],
			on
		);
		pen.itemSlot(
			`item:${row.slot}`,
			[ x + 31, y + at + (shared ? pitch / 2 : 0) - 5, WELL, WELL ],
			slot.item,
			view.potionStock
		);
		meter( row.slot, at, slot.a || MACRO_PERCENT_DEFAULT, on );
		if ( shared ) {
			at += pitch;
			pen.checkControl(
				"companion-potion-enable:transport",
				copy( "UIIT_PORT_MACRO_POTION_TRANSPORT_HP" ),
				[ start, y + at, 228, 22 ],
				view.transportEnabled
			);
			meter( "transport", at, view.transportPercent, view.transportEnabled );
		}
		at += pitch;
		fill( 28, at - (compact ? 6 : 8), 356, 1, RULE );
	}
	if ( character && vigor ) {
		pen.itemSlot(
			`item:${MACRO_ROW_VIGOR}`,
			[ x + 31, y + at + pitch / 2 - 5, WELL, WELL ],
			vigor.item,
			view.potionStock
		);
		pen.check(
			`check:${MACRO_ROW_VIGOR}`,
			copy( "UIIT_PORT_MACRO_POTION_VIGOR_HP" ),
			[ start, y + at, 228, 22 ],
			vigor.on
		);
		meter( "hp", at, vigor.hp, vigor.on );
		const mpOn = vigor.mpOn ?? vigor.on;
		pen.check( `check:${MACRO_ROW_VIGOR}:mp`, copy( "UIIT_PORT_MACRO_POTION_VIGOR_MP" ), [
			start,
			y + at + pitch,
			228,
			22
		], mpOn );
		meter( "mp", at + pitch, vigor.mp, mpOn );
		at += 2 * pitch;
		fill( 28, at - (compact ? 6 : 8), 356, 1, RULE );
	}
	for ( const row of rows ) {
		if ( row.gauge ) continue;
		pen.itemSlot(
			`item:${row.slot}`,
			[ x + 31, y + at - 5, WELL, WELL ],
			potionSlot( draft.potion, row.slot ).item,
			view.potionStock
		);
		pen.check(
			`check:${row.slot}`,
			copy( row.caption ),
			[ start, y + at, 228, 22 ],
			potionRowOn( draft.potion, row.slot )
		);
		at += pitch;
	}
	pen.button( "save", copy( "UIIT_PORT_MACRO_POTION_CONFIRM" ), x + 125, y + footer, 76 );
	pen.button( "cancel", copy( "UIIT_CTL_CANCEL" ), x + 213, y + footer, 76 );
	paint.endWindow( frame, mark, "Auto Potion" );
}
