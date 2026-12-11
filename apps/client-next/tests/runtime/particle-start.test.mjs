/*
===========================================================================

particle-start.test.mjs - the renderer does not wait for the graph compile

The particle graph passes (particle-graphs.ts) compile the EFP
interpreter, the device's slowest pipeline: 3.2 s of a 3.8 s start on a
desktop (2026-12-11), and every viewer and world start waited for it.
The particle presentation is ready once its own pass builds; the graphs
answer undefined until theirs do, then arrive on their own.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStrictGpu } from "../helpers/strict-gpu.mjs";

const { createParticlePresentation } = await import( "../../src/engine/runtime/renderer/device/particles.ts" );

// The presentation pass's own pipeline label (particles.ts).
const PRESENTATION_LABEL = "particle-presentation";

/*
================
settle

Lets every resolved promise chain run.
================
*/
function settle() {
	return new Promise( resolve => setImmediate( resolve ) );
}

test("the particle presentation is ready while the graph passes still compile", async () => {
	// The strict fake stands in for a GPUDevice, untyped here.
	const device = /** @type {any} */ (createStrictGpu().device);
	const build = device.createComputePipelineAsync.bind( device );
	const held = /** @type {(() => void)[]} */ ([]);
	device.createComputePipelineAsync = descriptor => {
		if ( descriptor.label === PRESENTATION_LABEL ) return build( descriptor );
		return new Promise( resolve => held.push( () => resolve( build( descriptor ) ) ) );
	};
	const particles = createParticlePresentation( device );
	let ready = false;
	void particles.ready.then( () => ready = true );
	await settle();
	await settle();
	assert.equal( ready, true, "ready without the graph passes" );
	assert.ok( held.length > 0, "the graph passes are still compiling" );
	assert.equal( particles.graphs(), undefined );

	for ( const release of held ) release();
	await settle();
	await settle();
	assert.notEqual( particles.graphs(), undefined, "the graphs arrive once built" );
});
