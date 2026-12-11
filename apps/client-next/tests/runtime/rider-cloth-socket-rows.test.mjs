/*
===========================================================================

rider-cloth-socket-rows.test.mjs - a GPU socket job places every skinned
row of its actor, the cloth's too

A rider on a GPU-sampled mount sits on the saddle bone through a socket
job (gpu-sockets.ts): the socket pass writes the composed world into the
rider's instance rows, and a row the job does not target keeps the CPU
placement. Avatar dresses are cloth: their row was left out, so a mounted
dress was drawn on the ground under the mount while the rest of the rider
sat on the saddle (#6104, #6116). Native draws every submesh of an object
under the one world it sets (CObjRendererVS_RenderObjectBatch A5EE80),
the dynamic cloth batch (A5CF10) included.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGpuSockets } = await import( "../../src/engine/runtime/renderer/characters/gpu-sockets.ts" );

// The mount and the rider, and the saddle node the rider's job reads.
const MOUNT_GID = 1, RIDER_GID = 2, SADDLE_NODE = 3;
const MATRIX_FLOATS = 16;

/*
================
captureTargets

The draws one frame's socket jobs target, for a rider whose model holds
an ordinary primitive, a skinned cloth primitive, a ribbon and an emitter.
================
*/
function captureTargets() {
	const pose = { gpuOwned: () => true };
	const sockets = createGpuSockets( /** @type {any} */ ({ resident: () => pose }) );
	/** @type {unknown[] | null} */
	let queued = null;
	const channel = {
		available: () => true,
		// No bones read back yet: the rider's first mounted frame.
		readback: () => null,
		queue( jobs ) {
			queued = jobs.targetDraws.slice( 0, jobs.targets );
			return 0;
		},
		dispose() {}
	};
	const cache = new Map();
	sockets.begin( /** @type {any} */ ({ socketChannel: () => channel }), cache );
	const mount = { gid: MOUNT_GID, model: "mount" }, rider = { gid: RIDER_GID, model: "rider", mountedOn: MOUNT_GID };
	const job = sockets.attach(
		/** @type {any} */ ({
			actor: rider,
			owner: mount,
			holder: mount,
			node: SADDLE_NODE,
			parent: new Float32Array( MATRIX_FLOATS )
		}),
		cache
	);
	assert.ok( job >= 0, "the rider follows a GPU-sampled saddle" );
	const draws = {
		body: { name: "body" },
		cloth: { name: "cloth" },
		ribbon: { name: "ribbon" },
		emitter: { name: "emitter" }
	};
	const mountGroup = {
		rows: [ mount ],
		model: { primitives: [ {} ] },
		batch: { draws: [ { name: "mount" } ], particles: [], streams: { gpuSlot: () => 0 } }
	};
	const riderGroup = {
		rows: [ rider ],
		model: { primitives: [ {}, { cloth: {} }, { ribbon: {} }, { emission: {} } ] },
		batch: { draws: [ draws.body, draws.cloth, draws.ribbon, draws.emitter ], particles: [] }
	};
	sockets.queue( /** @type {any} */ ([ mountGroup, riderGroup ]) );
	if ( !queued ) throw Error( "the frame's jobs never reached the channel" );
	// queue() fills it through the channel; the checker cannot see that.
	return { queued: /** @type {unknown[]} */ (queued), draws };
}

test("a rider's cloth row takes the saddle world with its body's", () => {
	const { queued, draws } = captureTargets();
	assert.ok( queued.includes( draws.body ) );
	assert.ok( queued.includes( draws.cloth ), "the dress is drawn on the saddle, not at the mount's feet" );
});

test("ribbon and emitter rows still place themselves", () => {
	const { queued, draws } = captureTargets();
	assert.ok( !queued.includes( draws.ribbon ) );
	assert.ok( !queued.includes( draws.emitter ) );
});
