/*
===========================================================================

frame-bundle-retention.test.mjs - a released draw leaves the retained bundles

frame.ts keeps each recorded geometry run under the draw that heads it, so
an unchanged run replays its bundle. A head that stops heading a run (a new
draw now sorts before it) must leave that cache: its old record held every
draw of its old run, released ones included, and those draws had headed
older records in turn. The chain kept every released particle and effect
draw, with its buffers and release record, for as long as one long-lived
draw stayed in the frame (live 12-08: about 88,000 draws after ten minutes
of a party hunt, the heap 270 -> 870 MB).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
const { createFrame } = await import( "../../src/engine/runtime/renderer/frame/frame.ts" );

// Frames of churn: each one releases its transient draw.
const FRAMES = 32;

setFlagsFromString( "--expose-gc" );
const collect = /** @type {() => void} */ (runInNewContext( "gc" ));

/*
================
fakeCommands

Bundle encoders that record nothing: retention is the subject, not state.
================
*/
function fakeCommands() {
	const encoder = {
		setPipeline() {},
		setBindGroup() {},
		setVertexBuffer() {},
		setIndexBuffer() {},
		drawIndexed() {},
		drawIndexedIndirect() {},
		draw() {},
		finish: () => ({})
	};
	return /** @type {any} */ ({
		createBundleEncoder: () => encoder,
		createEncoder: () => ({
			beginRenderPass: () => ({ executeBundles() {}, setBlendConstant() {}, end() {} }),
			finish: () => ({})
		}),
		submit() {}
	});
}

const state = { pipeline: {}, binding: {}, vertices: {}, indices: {} };
const geometryDraw = name => ({ name, ...state, indexCount: 3, instanceCount: 1 });

/*
================
churn

Each frame a new draw heads the run in front of the long-lived one, then
is released: the long-lived draw heads no run after the first frame.
Returns weak references to the released draws; runs in its own frame, so
no local of the caller holds the last one.
================
*/
function churn( frame, steady ) {
	const refs = [];
	const none = Array( 12 ).fill( undefined );
	// The released draw that first headed a run of its own, then rode in the
	// long-lived draw's run.
	let previous = geometryDraw( "first" ), older = /** @type {object | null} */ (geometryDraw( "older" ));
	refs.push( new WeakRef( previous ), new WeakRef( older ) );
	frame.draw( {}, undefined, undefined, undefined, [ previous, older ], [], ...none );
	frame.draw( {}, undefined, undefined, undefined, [ steady, previous ], [], ...none );
	older = null;
	for ( let i = 0; i < FRAMES; i++ ) {
		const head = geometryDraw( "head" + i );
		refs.push( new WeakRef( head ) );
		frame.draw( {}, undefined, undefined, undefined, [ head, steady, previous ], [], ...none );
		previous = head;
	}
	// The frame goes on with a new head in front of the long-lived draw.
	const tail = geometryDraw( "tail" );
	frame.draw( {}, undefined, undefined, undefined, [ tail, steady ], [], ...none );
	frame.draw( {}, undefined, undefined, undefined, [ tail, steady ], [], ...none );
	return refs;
}

/*
================
settle

Collects until the finalizers ran: a WeakRef read in this job stays alive
until the job ends.
================
*/
async function settle() {
	for ( let i = 0; i < 3; i++ ) {
		await new Promise( resolve => setImmediate( resolve ) );
		collect();
	}
}

test("released draws are not retained by the bundles of a long-lived draw", async () => {
	const frame = /** @type {any} */ (createFrame( fakeCommands() ));
	const steady = geometryDraw( "steady" );
	const refs = churn( frame, steady );
	await settle();
	const alive = refs.filter( ref => ref.deref() ).length;
	assert.equal( alive, 0, `${alive} of ${refs.length} released draws are still retained` );
	assert.ok( steady );
});
