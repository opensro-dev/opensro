/*
===========================================================================

viewer-runtime.ts - the embeddable 3D viewer's composition

Port-only, not native (docs/guides/VIEWER.md). The viewer page draws one
model, so it composes only the owners a drawn model needs: assets, the
renderer and the character presentation. It lives apart from runtime.ts
so the viewer page never loads the game's session, UI, input or audio:
the build's monster stills key on the modules this page loads
(buildMonsterPortraitAssets.mjs), and a UI change must not redraw them.

===========================================================================
*/

import { createPresentationRandom } from "./random/random";
import { createAssets } from "./assets/assets";
import { createRenderer } from "./renderer/renderer";
import { createCharacterPresentation, viewerCatalogueDemand } from "./characters/characters";
import { parseViewerRequest } from "@/engine/foundation/ui/viewer-request";
import { createViewer } from "./viewer/viewer";
import { createViewerTimeline, viewerTraceRequested } from "./viewer/viewer-timeline";

/*
================
viewerDemand

The catalogue demand the viewer's presentation is built with, from the
request the query names (characters.ts viewerCatalogueDemand). A query
the viewer itself refuses (bad-request, answered on its own path) still
gets the monster demand here: this presentation only has to not stand
in the way of that answer.
================
*/
function viewerDemand( search: string ): readonly string[] {
	try {
		return viewerCatalogueDemand( parseViewerRequest( search ).kind );
	} catch {
		return viewerCatalogueDemand( "monster" );
	}
}

/*
================
startViewerRuntime

Port-only, not native (docs/guides/VIEWER.md): the embeddable 3D viewer page. It
creates only the owners one drawn model needs (assets, renderer and the
character presentation, as startRuntime builds them) and drives
viewer/viewer.ts by animation frames only while it asks for them: an idle
interactive view costs nothing until input wakes it. The owners are
disposed when the viewer is done. No session, input, audio or UI.
================
*/
export function startViewerRuntime( canvas: HTMLCanvasElement, picture: HTMLCanvasElement, search: string ): void {
	const timeline = createViewerTimeline( viewerTraceRequested( search ), {
		now: () => performance.now(),
		origin: performance.timeOrigin,
		log: line => console.info( line )
	} );
	timeline.mark( "entry" );
	const random = createPresentationRandom( 1 );
	const assets = createAssets();
	const renderer = createRenderer( canvas, random );
	// Port-only: as startRuntime, the asset owner learns the device's
	// texture features once, so a native texture read never waits on an
	// answer this page would never give (texture-variants.ts, #2772).
	void renderer.textureFeatures().then( features => {
		timeline.mark( "features" );
		assets.textureFeatures( features );
	} );
	const characters = createCharacterPresentation( {
		assets,
		renderer,
		origin: new URL( "/", import.meta.url ).href,
		play: () => {},
		random,
		catalogueDemand: viewerDemand( search ),
		batchPortrait: new URLSearchParams( search ).get( "batch" ) === "1"
	} );
	let scheduled = false, disposed = false;
	/*
	================
	viewerFrame
	================
	*/
	const viewerFrame = ( now: number ) => {
		scheduled = false;
		const next = viewer.frame( now );
		if ( next === "draw" ) wake();
		else if ( next === "done" ) {
			disposed = true;
			characters.dispose();
			renderer.dispose();
			assets.dispose();
		}
	};
	/*
	================
	wake
	================
	*/
	const wake = () => {
		if ( scheduled || disposed ) return;
		scheduled = true;
		requestAnimationFrame( viewerFrame );
	};
	const viewer = createViewer( {
		canvas,
		picture,
		search,
		renderer,
		characters,
		wake,
		timeline,
		downloads: () => assets.snapshot?.().requests ?? []
	} );
	wake();
}
