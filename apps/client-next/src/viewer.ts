/*
===========================================================================

viewer.ts - viewer page entry: canvases to the 3D viewer

viewer.html (docs/guides/VIEWER.md) loads this entry, not bootstrap.ts,
so the page imports the viewer's composition alone (viewer-runtime.ts)
and none of the game's. Port-only, not native.

===========================================================================
*/

import { startViewerRuntime } from "./engine/runtime/viewer-runtime";

/*
================
startViewer
================
*/
function startViewer() {
	const canvas = document.querySelector( "canvas[data-viewer=render]" ),
		picture = document.querySelector( "canvas[data-viewer=picture]" );
	if ( !(canvas instanceof HTMLCanvasElement) || !(picture instanceof HTMLCanvasElement) ) {
		throw new Error( "Missing viewer canvas" );
	}
	startViewerRuntime( canvas, picture, location.search );
}

startViewer();
