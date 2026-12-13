// Navigation shared by the default Macro launcher and options.
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { MacroKind } from "@/engine/foundation/gameplay/sro-macro";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { MacroPaint } from "./sro-macro-window";
import { MACRO_ID } from "./sro-macro-hud";

const ICON_ROOT = "/assets/images/v1696/interface/macro/macro_icon_";
const ART = [ "potion", "skill", "hunting" ] as const;
const NOTES = [ "Health, mana and pets", "Attacks and buffs", "Range, loot and return" ] as const;
const GOLD = [ 1, .84, .49, 1 ] as const;
const MUTED = [ .69, .67, .59, 1 ] as const;
const PAPER = [ .88, .84, .72, 1 ] as const;
const ACCENT = [ .96, .68, .26, 1 ] as const;
const RULE = [ .56, .45, .26, .54 ] as const;
const SHADE = [ .055, .061, .066, .95 ] as const;
const BRONZE = [ .24, .15, .07, .95 ] as const;
const JADE = [ .08, .22, .21, .97 ] as const;
const ICON_SIZE = 28;
const TAB_HEIGHT = 36;
const SECONDARY_HEIGHT = 24;

export function macroNavigation( frame: UiAuthoredFrame, paint: MacroPaint ) {
	function line( r: UiRect, color: UiQuad["color"] ) {
		paint.rect( frame, { r, color } );
	}
	function label( text: string, r: UiRect, color: UiQuad["color"], center = false ) {
		frame.quads.push(
			...frame.text.quads( text, r, r, color, { hAlign: center ? 1 : 0, vAlign: 1, overflow: "ellipsis" } )
		);
	}
	function icon( kind: MacroKind, x: number, y: number, running: boolean ) {
		paint.image( frame, {
			r: [ x, y, ICON_SIZE, ICON_SIZE ],
			path: ICON_ROOT + ART[kind] + (running ? "_on.texture" : "_off.texture")
		} );
	}
	return {
		launcher( kind: MacroKind, name: string, x: number, y: number, w: number, available: boolean, on: boolean ) {
			line( [ x, y, w, 46 ], on ? JADE : SHADE );
			line( [ x, y, 2, 46 ], on ? ACCENT : RULE );
			icon( kind, x + 10, y + 9, on );
			label( name, [ x + 48, y + 4, 146, 18 ], available ? GOLD : MUTED );
			label( NOTES[kind], [ x + 48, y + 23, 146, 17 ], MUTED );
		},
		tab(
			id: string,
			caption: string,
			x: number,
			y: number,
			w: number,
			disabled: boolean,
			selected: boolean,
			kind?: MacroKind,
			running = false
		) {
			const primary = kind !== undefined;
			const h = primary ? TAB_HEIGHT : SECONDARY_HEIGHT;
			const r: UiRect = [ x, y, w, h ];
			const hot = !disabled && frame.hover === MACRO_ID + id;
			line( r, selected ? (primary ? BRONZE : JADE) : hot ? JADE : SHADE );
			line( [ x, y + h - 2, w, selected ? 2 : 1 ], selected ? ACCENT : RULE );
			if ( primary ) icon( kind, x + 8, y + 4, running );
			const inset = primary ? 36 : 0;
			label( caption, [ x + inset, y, w - inset, h - 2 ], disabled ? MUTED : selected ? GOLD : PAPER, true );
			frame.controls.push( { id: MACRO_ID + id, label: caption, kind: "button", rect: r, disabled, selected } );
		},
		band( r: UiRect ) {
			line( r, SHADE );
			line( [ r[0], r[1] + r[3] - 1, r[2], 1 ], RULE );
		},
		threshold( x: number, y: number, width: number, percent: number, mana: boolean, on: boolean ) {
			line( [ x, y, width, 6 ], SHADE );
			line(
				[ x, y, Math.round( width * percent / 100 ), 6 ],
				mana ? [ .22, .53, .9, on ? 1 : .6 ] : [ .86, .24, .21, on ? 1 : .6 ]
			);
		}
	};
}
