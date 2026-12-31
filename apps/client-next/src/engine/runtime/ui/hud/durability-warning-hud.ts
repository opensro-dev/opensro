/*
===========================================================================

durability-warning-hud.ts - draw the worn-gear durability warning icons

The icons of CIFDurabilityErr (window 0x22): which slots show and in what
order is durability-warnings.ts; this draws them in the layout's icon
controls (GDR_EQUIP_ERR_0..7, top first) at the window's viewport origin
and gives each its hover help. The native refresh runs on world entry and
on every item or durability answer; the HUD redraws from the same state
every frame, so no refresh hook is needed.

Port-only placement (owner 2026-12-12: the duel icon hid a worn item's
warning): the native column at (width - 0x2A, 0xE0) runs under the right
column's icon row and quest tracker, so each icon takes the next slot of
that row instead, left of the guides (guide-icons-hud.ts columnGuide,
which ui.ts hands in), and the native rect only where no column is
drawn. ui.ts draws them after the guides, so a new warning never moves a
guide.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	DURABILITY_BROKEN_ICON,
	DURABILITY_WARNING_ICON,
	durabilityWarningHelp,
	durabilityWarningOrigin,
	durabilityWarningOverlayUv,
	durabilityWarnings
} from "@/engine/foundation/ui/durability-warnings";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { createHudDraw } from "./hud-draw";

// resinfo\ifdurabilityerr.txt: the icon controls are GDR_EQUIP_ERR_<index>.
const ICON_CONTROL_PREFIX = "GDR_EQUIP_ERR_";
const CONTROL_ID_PREFIX = "durability-warning:";
// The right column's key for icon <index> (guide-icons-hud.ts columnGuide).
const COLUMN_KEY_PREFIX = "durability:";

// One icon's slot: the right column's next row slot, else the native rect.
type PlaceIcon = ( key: string, nativeRect: UiRect, view: HudView ) => UiRect;

/*
================
DurabilityWarningHudDeps
================
*/
export interface DurabilityWarningHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	resources: UiAuthoredFrame["resources"];
	hudCopy: ( key: string ) => string;
}

/*
================
createDurabilityWarningHud
================
*/
export function createDurabilityWarningHud( deps: DurabilityWarningHudDeps ) {
	const { rect, image } = deps.draw;
	const { resources, hudCopy } = deps;
	const brokenIcon = nativeImage( DURABILITY_BROKEN_ICON ), warningIcon = nativeImage( DURABILITY_WARNING_ICON );

	/*
	================
	drawItem

	The worn item's own icon, under the sprite (6F346C).
	================
	*/
	function drawItem( drawFrame: UiAuthoredFrame, r: UiRect, icon: string | undefined, view: HudView ) {
		const path = view.itemSlots?.iconPath( icon );
		if ( path ) image( drawFrame, r, path );
	}

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView, place: PlaceIcon ) {
		const layout = view.hudData?.windows.ifdurabilityerr, worn = view.game?.inventory;
		if ( !layout || !worn ) return;
		const [x, y] = durabilityWarningOrigin( drawFrame.w );
		const warnings = durabilityWarnings( worn );
		for ( let index = 0; index < warnings.length; index++ ) {
			const warning = warnings[index]!, node = layout[ICON_CONTROL_PREFIX + index];
			if ( !node ) continue;
			const r = place( COLUMN_KEY_PREFIX + index, authoredRect( node, x, y ), view );
			drawItem( drawFrame, r, warning.icon, view );
			const icon = warning.broken ? brokenIcon : warningIcon;
			drawFrame.paths.push( icon );
			const uv = durabilityWarningOverlayUv( warning, view.itemSlots?.warningPhase ?? 0 );
			if ( resources.has( icon ) ) rect( drawFrame, r, drawFrame.white, icon, uv );
			// The blink clock only redraws while something blinks.
			if ( !warning.broken ) view.itemSlots?.warningShown();
			drawFrame.controls.push( {
				id: CONTROL_ID_PREFIX + warning.slot,
				label: warning.name,
				helpText: durabilityWarningHelp( warning, hudCopy ),
				kind: "region",
				rect: r
			} );
			drawFrame.blocks.push( r );
		}
	}

	return { draw };
}
