/*
===========================================================================

durability-warning-hud.ts - draw the worn-gear durability warning icons

The icons of CIFDurabilityErr (window 0x22): which slots show and in what
order is durability-warnings.ts; this draws them in the layout's icon
controls (GDR_EQUIP_ERR_0..7, top first) at the window's viewport origin
and gives each its hover help. The native refresh runs on world entry and
on every item or durability answer; the HUD redraws from the same state
every frame, so no refresh hook is needed.

===========================================================================
*/
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	DURABILITY_BROKEN_ICON,
	DURABILITY_WARNING_ICON,
	durabilityWarningHelp,
	durabilityWarningOrigin,
	durabilityWarnings
} from "@/engine/foundation/ui/durability-warnings";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { createHudDraw } from "./hud-draw";

// resinfo\ifdurabilityerr.txt: the icon controls are GDR_EQUIP_ERR_<index>.
const ICON_CONTROL_PREFIX = "GDR_EQUIP_ERR_";
const CONTROL_ID_PREFIX = "durability-warning:";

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
	const { rect } = deps.draw;
	const { resources, hudCopy } = deps;
	const brokenIcon = nativeImage( DURABILITY_BROKEN_ICON ), warningIcon = nativeImage( DURABILITY_WARNING_ICON );

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView, screenWidth: number ) {
		const layout = view.hudData?.windows.ifdurabilityerr, worn = view.game?.inventory;
		if ( !layout || !worn ) return;
		const [x, y] = durabilityWarningOrigin( screenWidth );
		const warnings = durabilityWarnings( worn );
		for ( let index = 0; index < warnings.length; index++ ) {
			const warning = warnings[index]!, node = layout[ICON_CONTROL_PREFIX + index];
			if ( !node ) continue;
			const r = authoredRect( node, x, y ), icon = warning.broken ? brokenIcon : warningIcon;
			drawFrame.paths.push( icon );
			if ( resources.has( icon ) ) rect( drawFrame, r, drawFrame.white, icon );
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
