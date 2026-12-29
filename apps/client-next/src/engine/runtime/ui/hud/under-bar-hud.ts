/*
===========================================================================

under-bar-hud.ts - draw the native and compact experience and skill bars

===========================================================================
*/
import type { UiRect, UiQuad, UiControl, UiEvent } from "@/engine/contracts/ui";
import type { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import type { feedbackLevels } from "@/engine/foundation/gameplay/feedback-levels";
import { experienceBar, EXPERIENCE_BAR, gaugeFill } from "@/engine/foundation/ui/progression-bars";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { experienceReadout } from "@/engine/foundation/ui/hud-readouts";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createSkillGauge } from "./progression-bars";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { createHudDraw } from "./hud-draw";
import { createUnderMenuBarV1696 } from "./under-menu-bar-v1696";
import type { InterfaceSkin } from "./interface-skin";
import type { V1696HudData } from "./v1696-resources";

// Authored underbar extents, from the GDR_UNDERBAR layout.
const UNDERBAR_WIDTH = 800;
// Authored GDR_UNDERBAR height.
const UNDERBAR_HEIGHT = 52;
const LATER_UNDERBAR_HEIGHT = 68; // CNIFUnderMenuBar 0x7ed981
const LATER_POPUP_LIFT = 104; // 0x80aa6d versus 0x6a0ca9
// Rectangle tuple width index, shared by authored and compact layouts.
const RECT_WIDTH = 2;
// Compact SP visibility thresholds and the port's compact panel geometry.
const COMPACT_FULL_SP_WIDTH = 406;
// Minimum compact width that admits the short SP count.
const COMPACT_SHORT_SP_WIDTH = 256;
// Vertical inset of the compact EXP backdrop.
const COMPACT_EXP_Y = 2;
// Width of the compact EXP backdrop.
const COMPACT_EXP_WIDTH = 200;
// Height of the compact EXP backdrop.
const COMPACT_EXP_HEIGHT = 16;
// Opacity of the compact EXP and SP backdrops.
const COMPACT_BACKDROP_ALPHA = 0.55;
// Horizontal alignment of native EXP art in compact mode.
const COMPACT_EXP_SOURCE_X = 18;
// Vertical alignment of native EXP art in compact mode.
const COMPACT_EXP_SOURCE_Y = 27;
// Horizontal start of the compact SP region.
const COMPACT_SP_X = 208;
// Horizontal alignment of native SP art in compact mode.
const COMPACT_SP_SOURCE_X = 17;
// Vertical alignment of native SP art in compact mode.
const COMPACT_SP_SOURCE_Y = 9;
// Vertical start of the compact SP region.
const COMPACT_SP_ORIGIN_Y = 4;
// Vertical inset of the compact SP backdrop.
const COMPACT_SP_BACKDROP_Y = 5;
// Width of the compact SP backdrop.
const COMPACT_SP_BACKDROP_WIDTH = 144;
// Height of the compact SP backdrop.
const COMPACT_SP_BACKDROP_HEIGHT = 10;
// Horizontal alignment of the short SP count.
const COMPACT_SHORT_SP_SOURCE_X = 167;

/*
================
UnderBarHudDeps
================
*/
export interface UnderBarHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	resources: UiAuthoredFrame["resources"];
	levels: ReturnType<typeof feedbackLevels>;
	spGauge: ReturnType<typeof createSkillGauge>;
	hudCopy: ( key: string ) => string;
	barLayoutCache: ReturnType<
		typeof createRetainedLayout<{ quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; }>
	>;
	// Port-only, not native (v1.696 interface, #5118): optional later bar dependencies.
	skin: InterfaceSkin;
	v1696: { hud(): V1696HudData | null; };
	route( id: string ): void;
	runAction( id: number ): void;
	collectionBook(): boolean;
	crafting(): boolean;
}

/*
================
createUnderBarHud
================
*/
export function createUnderBarHud( deps: UnderBarHudDeps ) {
	const { retainedHud, authoredImage, authoredButton, authoredText, authoredSkillPoints, rect } = deps.draw;
	let later: ReturnType<typeof createUnderMenuBarV1696> | null = null;
	/*
	================
	layout
	================
	*/
	function layout( compact: boolean ) {
		// Port-only, not native (v1.696 interface, #5118): do not create the later owner while off.
		return !compact && deps.skin.v1696() ? deps.v1696.hud()?.resUi.nifundermenubar_title ?? null : null;
	}
	/*
	================
	active
	================
	*/
	function active( compact: boolean ) {
		return layout( compact ) !== null;
	}
	/*
	================
	height
	================
	*/
	function height( compact: boolean ) {
		return active( compact ) ? LATER_UNDERBAR_HEIGHT : UNDERBAR_HEIGHT;
	}
	/*
	================
	popupLift
	================
	*/
	function popupLift( compact = false ) {
		return active( compact ) ? LATER_POPUP_LIFT : 0;
	}
	/*
	================
	event
	================
	*/
	function event( event: UiEvent ) {
		return later?.event( event ) ?? false;
	}
	/*
	================
	dismiss
	================
	*/
	function dismiss() {
		later?.dismiss();
	}
	/*
	================
	drawNativeBar

	Build the retained desktop underbar in native paint order.
	================
	*/
	function drawNativeBar( frame: UiAuthoredFrame, view: HudView ): void {
		const { hudData, game, hotbarPage, barX, barY } = view;
		if ( !hudData ) return;
		const { levels, spGauge } = deps;
		const { quads, blocks, paths, full } = frame;
		const bar = hudData.bar, root = hudData.root.GDR_UNDERBAR!;
		authoredImage( frame, root, barX - root.rect[0], barY - root.rect[1] );
		blocks.push( [ barX, barY, UNDERBAR_WIDTH, UNDERBAR_HEIGHT ] );
		for ( const name of [ "GDR_DECORATE_1", "GDR_DECORATE_2", "GDR_DECORATE_3" ] ) {
			authoredImage( frame, bar[name]!, barX, barY );
		}
		authoredButton( frame, bar.GDR_BTN_MENU!, barX, barY, "hud-menu", "Menu" );
		authoredButton( frame, bar.GDR_BTN_OPTION!, barX, barY, "toggle-window:System", "System" );
		authoredButton( frame, bar.GDR_BTN_COMMUNITY!, barX, barY, "toggle-window:Guild", "Community" );
		// CIFButton 7 (ub_mall_button, with focus and press art): a
		// region never activates, so the mall opened only from F10.
		authoredButton(
			frame,
			bar.GDR_BTN_ITEM_MALL!,
			barX,
			barY,
			"item-mall",
			deps.hudCopy( "UIIT_STT_SILKMALL_SHORT_KEY" )
		);
		// CIFUnderBar's message map (initialized by BB2C90): control 13
		// (QUICKSLOTUP) runs 572760, page + 1; control 12 (QUICKSLOTDOWN)
		// runs 572750, page - 1. Both wrap through 571E40.
		authoredButton( frame, bar.GDR_BTN_QUICKSLOTUP!, barX, barY, "hotbar-next", "Next quickslot bar" );
		authoredButton(
			frame,
			bar.GDR_BTN_QUICKSLOTDOWN!,
			barX,
			barY,
			"hotbar-prev",
			"Previous quickslot bar"
		);
		authoredText( frame, bar.GDR_STATIC_QUICKSLOT!, barX, barY, "F" + (hotbarPage + 1) );
		const required = levels.get( game?.progression?.level ?? 0 )?.[0];
		paths.push( nativeImage( EXPERIENCE_BAR ) );
		if (
			required && game?.progression?.experience !== undefined &&
			deps.resources.has( nativeImage( EXPERIENCE_BAR ) )
		) quads.push( ...experienceBar( game.progression.experience, required, barX, barY, full ) );
		if ( game?.progression?.experience !== undefined && game.progression.level !== undefined ) {
			authoredText(
				frame,
				bar.GDR_STATIC_EXP!,
				barX,
				barY,
				experienceReadout( game.progression.experience, game.progression.level, levels )
			);
		}
		const sp = bar.GDR_GAUGE_SP!;
		paths.push( sp.texture );
		if ( deps.resources.has( sp.texture ) ) {
			quads.push(
				...gaugeFill(
					authoredRect( sp, barX, barY ),
					sp.uv,
					sp.texture,
					spGauge.current(),
					spGauge.target(),
					full
				)
			);
		}
		if ( game?.progression?.skillPoints !== undefined ) {
			authoredSkillPoints( frame, bar.GDR_STATIC_SP!, barX, barY, game.progression.skillPoints );
		}
	}
	/*
	================
	drawCompactBar

	Build the retained touch-layout experience and skill bars.
	================
	*/
	function drawCompactBar( frame: UiAuthoredFrame, view: HudView ): void {
		const { hudData, game, compact } = view;
		if ( !hudData || !compact || !compact.exp ) return;
		const expW = compact.exp[RECT_WIDTH];
		const { levels, spGauge } = deps;
		const { quads, blocks, paths, full } = frame;
		const bar = hudData.bar, [expX, expY, , expH] = compact.exp!;
		rect( frame, [ expX, expY + COMPACT_EXP_Y, COMPACT_EXP_WIDTH, COMPACT_EXP_HEIGHT ], [
			0,
			0,
			0,
			COMPACT_BACKDROP_ALPHA
		] );
		blocks.push( [ expX, expY, expW, expH ] );
		const required = levels.get( game?.progression?.level ?? 0 )?.[0];
		paths.push( nativeImage( EXPERIENCE_BAR ) );
		if (
			required && game?.progression?.experience !== undefined &&
			deps.resources.has( nativeImage( EXPERIENCE_BAR ) )
		) {
			quads.push(
				...experienceBar(
					game.progression.experience,
					required,
					expX - COMPACT_EXP_SOURCE_X,
					expY - COMPACT_EXP_SOURCE_Y,
					full
				)
			);
		}
		if ( game?.progression?.experience !== undefined && game.progression.level !== undefined ) {
			authoredText(
				frame,
				bar.GDR_STATIC_EXP!,
				expX - COMPACT_EXP_SOURCE_X,
				expY - COMPACT_EXP_SOURCE_Y,
				experienceReadout( game.progression.experience, game.progression.level, levels )
			);
		}
		if ( expW >= COMPACT_FULL_SP_WIDTH ) {
			const sp = bar.GDR_GAUGE_SP!,
				spOx = expX + COMPACT_SP_X - COMPACT_SP_SOURCE_X,
				spOy = expY + COMPACT_SP_ORIGIN_Y - COMPACT_SP_SOURCE_Y;
			rect( frame, [
				expX + COMPACT_SP_X,
				expY + COMPACT_SP_BACKDROP_Y,
				COMPACT_SP_BACKDROP_WIDTH,
				COMPACT_SP_BACKDROP_HEIGHT
			], [ 0, 0, 0, COMPACT_BACKDROP_ALPHA ] );
			paths.push( sp.texture );
			if ( deps.resources.has( sp.texture ) ) {
				quads.push(
					...gaugeFill(
						authoredRect( sp, spOx, spOy ),
						sp.uv,
						sp.texture,
						spGauge.current(),
						spGauge.target(),
						full
					)
				);
			}
			if ( game?.progression?.skillPoints !== undefined ) {
				authoredSkillPoints( frame, bar.GDR_STATIC_SP!, spOx, spOy, game.progression.skillPoints );
			}
		} else if ( expW >= COMPACT_SHORT_SP_WIDTH && game?.progression?.skillPoints !== undefined ) {
			authoredSkillPoints(
				frame,
				bar.GDR_STATIC_SP!,
				expX + COMPACT_SP_X - COMPACT_SHORT_SP_SOURCE_X,
				expY + COMPACT_SP_ORIGIN_Y - COMPACT_SP_SOURCE_Y,
				game.progression.skillPoints
			);
		}
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
		// Port-only, not native (v1.696 interface, #5118): switch only after the later layout loads.
		if ( active( !!view.compact ) ) {
			later ??= createUnderMenuBarV1696( deps );
			later.draw( frame, view );
			return;
		}
		later?.dismiss();
		const { hudData, game, compact, layoutResourcesRevision, hotbarPage } = view;
		const { spGauge, barLayoutCache } = deps;
		const { w, h, hover, pressed, focus } = frame;
		if ( hudData && !compact ) {
			retainedHud( frame, barLayoutCache, [
				hudData,
				layoutResourcesRevision,
				w,
				h,
				hover,
				pressed,
				focus,
				hotbarPage,
				game?.progression?.experience,
				game?.progression?.level,
				game?.progression?.skillExperience,
				game?.progression?.skillPoints,
				spGauge.current(),
				spGauge.target()
			], () => {
				drawNativeBar( frame, view );
			} );
		} else if ( hudData && compact && compact.exp ) {
			const expW = compact.exp[RECT_WIDTH];
			retainedHud( frame, barLayoutCache, [
				hudData,
				layoutResourcesRevision,
				w,
				h,
				game?.progression?.experience,
				game?.progression?.level,
				game?.progression?.skillExperience,
				game?.progression?.skillPoints,
				expW >= COMPACT_FULL_SP_WIDTH ? spGauge.current() : 0,
				expW >= COMPACT_FULL_SP_WIDTH ? spGauge.target() : 0
			], () => {
				drawCompactBar( frame, view );
			} );
		}
	}
	/*
	================
	activate
	================
	*/
	function activate( _id: string ): HudActivation {
		return later?.activate( _id ) ?? ACTIVATION_NONE;
	}
	return {
		draw,
		activate,
		active,
		height,
		popupLift,
		layout,
		event,
		dismiss
	};
}
