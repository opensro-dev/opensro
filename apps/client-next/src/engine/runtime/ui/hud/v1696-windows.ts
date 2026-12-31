/*
===========================================================================

v1696-windows.ts - shared placement and layout lifetime for later windows

Requests are gated by the interface option; cached windows retain only the
per-frame view state their callers set.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout, ResLayoutImages, ResLayoutSet } from "@/engine/foundation/ui/res-layout";
import { createResLayoutWindow, type ResLayoutWindow } from "../res-layout/res-layout";
import type { UiFrame } from "../frame/frame-contract";
import type { InterfaceSkin } from "./interface-skin";

// The authored caption strip supports the shared window drag route.
const CAPTION_HEIGHT = 24;
const LAYOUT_SET: ResLayoutSet = "res-ui-v1696";

/*
================
V1696Windows
================
*/
export interface V1696Windows {
	enabled(): boolean;
	layout( name: string ): ResLayout | null;
	window( name: string ): ResLayoutWindow | null;
	place( frame: UiFrame, id: string, layout: ResLayout, align?: "center" | "left" ): UiRect;
	skinChanged(): boolean;
	images(): ResLayoutImages | null;
}

/*
================
createV1696Windows
================
*/
export function createV1696Windows( deps: {
	readonly resLayouts: {
		request( set: ResLayoutSet, name: string, images?: ResLayoutImages ): void;
		take( set: ResLayoutSet, name: string ): ResLayout | null;
	};
	readonly skin: InterfaceSkin;
	// The v1.696 index's image roots (v1696-resources), null until known.
	readonly images: () => ResLayoutImages | null;
} ): V1696Windows {
	const cached = new Map<string, ResLayoutWindow>();
	let revision = deps.skin.revision();
	/*
	================
	layout
	================
	*/
	function layout( name: string ): ResLayout | null {
		// Port-only, not native (v1.696 interface, #5118): admit layouts only while enabled.
		if ( !deps.skin.v1696() ) return null;
		// Wait for the index, so shared stems resolve to v1.150 (#5148).
		const images = deps.images();
		if ( !images ) return null;
		deps.resLayouts.request( LAYOUT_SET, name, images );
		return deps.resLayouts.take( LAYOUT_SET, name );
	}
	/*
	================
	window
	================
	*/
	function window( name: string ): ResLayoutWindow | null {
		const current = layout( name );
		if ( !current ) return null;
		const existing = cached.get( name );
		if ( existing?.layout === current ) return existing;
		const created = createResLayoutWindow( current, { text: deps.skin.text } );
		cached.set( name, created );
		return created;
	}
	/*
	================
	place
	================
	*/
	function place( frame: UiFrame, id: string, source: ResLayout, align: "center" | "left" = "center" ): UiRect {
		const width = source.root.rect[2], height = source.root.rect[3];
		const initial: UiRect = [
			align === "left" ? 0 : Math.max( 0, Math.floor( (frame.w - width) / 2 ) ),
			Math.max( 0, Math.floor( (frame.h - height) / 2 ) ),
			width,
			height
		];
		const dragId = "window-drag:" + id;
		const rect = frame.windowPlacement.frame( dragId, initial, [ frame.w, frame.h ] );
		frame.blocks.push( rect );
		frame.controls.push( {
			id: dragId,
			label: id,
			kind: "button",
			draggable: true,
			rect: [ rect[0], rect[1], rect[2], CAPTION_HEIGHT ]
		} );
		return rect;
	}
	/*
	================
	skinChanged
	================
	*/
	function skinChanged(): boolean {
		const current = deps.skin.revision();
		if ( current === revision ) return false;
		revision = current;
		return true;
	}
	/*
	================
	enabled

	The skin's choice, for draw sites where a local name shadows the owner.
	================
	*/
	function enabled(): boolean {
		return deps.skin.v1696();
	}
	return { enabled, layout, window, place, skinChanged, images: () => deps.images() };
}
