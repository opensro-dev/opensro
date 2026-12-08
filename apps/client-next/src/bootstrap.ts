/*
===========================================================================

bootstrap.ts - page entry: canvas to live runtime

Finds the runtime surfaces in the document and starts the engine. The
runtime is not published on window: page scripts and extensions get no
handle on it in any build. Everything else the client does is owned by
the modules under engine/.

===========================================================================
*/

import { requestPersistentStorage } from "./engine/foundation/assets/persistent-storage";
import { startRuntime } from "./engine/runtime/runtime";

/*
================
diagnosticsFromQuery

Release builds pin the diagnostics profile; every other build reads it
from the page URL so a local run can flip probes without a rebuild.
================
*/
function diagnosticsFromQuery() {
	if ( import.meta.env.MODE === "beta" ) {
		return { gpuAnimation: true, stages: false, gpuTiming: false, hoverPicking: true, drawReleaseStacks: false };
	}
	const query = new URLSearchParams( location.search );
	return {
		gpuAnimation: query.get( "gpu-animation" ) !== "0",
		stages: query.get( "frame-stages" ) === "1",
		gpuTiming: query.get( "gpu-timing" ) === "1",
		hoverPicking: query.get( "hover-picking" ) !== "0",
		drawReleaseStacks: query.get( "draw-release-stacks" ) === "1"
	};
}

/*
================
startGame
================
*/
function startGame() {
	const canvas = document.querySelector( "canvas" );
	const status = document.querySelector( "output" );
	if ( !(canvas instanceof HTMLCanvasElement) || !status ) {
		throw new Error( "Missing runtime surface" );
	}
	const started = startRuntime( canvas, status, undefined, diagnosticsFromQuery() );
	// Keep the verified game files through disk pressure, asked once per page
	// load (persistent-storage.ts); the runtime's frame never runs async work.
	void requestPersistentStorage();
	return started;
}

export const runtime = startGame();

// The build's stamped revision (vite.config.mjs clientBuildDefinitions). The
// bench entry exports it so a measurement names the commit it measured
// (tools/perf/core/build-identity.mjs), not the harness checkout's.
export const revision: string = String( import.meta.env.SRO_CLIENT_REVISION ?? "" );
