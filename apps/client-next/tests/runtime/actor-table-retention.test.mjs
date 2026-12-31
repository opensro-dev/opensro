/*
===========================================================================

actor-table-retention.test.mjs - a freed actor slot lets its skeleton go

A placement no longer stores a skeleton owner. Exercise the original
regression with extra owner data attached to every incoming update.
Keeping the whole update alive would retain departed monsters again
(live 12-07, the renderer grew about 100 MB a minute while hunting).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
const { createActorTable } = await import( "../../src/engine/runtime/renderer/device/actor-table.ts" );
const { ACTOR_RECORD } = await import(
	"../../src/engine/foundation/rendering/actor-scene-layout.ts"
);
const { createStrictGpu, GPU_BUFFER_USAGE } = await import( "../helpers/strict-gpu.mjs" );

// The scene's slots, and the generations of monsters that take them in turn.
const SLOTS = 4;
const GENERATIONS = 32;

setFlagsFromString( "--expose-gc" );
const collect = /** @type {() => void} */ (runInNewContext( "gc" ));

/*
================
sceneUpdate

One frame's update: every slot changed, slot i owned by owners[i].
================
*/
function sceneUpdate( table, owners ) {
	return {
		table,
		capacity: SLOTS,
		count: SLOTS,
		slots: Int32Array.from( { length: SLOTS }, ( _, slot ) => slot ),
		skeletons: owners
	};
}

/*
================
churn

Each generation of monsters takes the slots the last one freed; then the
last ones leave and the scene clears their slots' owners. Returns weak
references to every owner: run in its own frame, so no local of the
caller's still holds the last generation.
================
*/
function churn( actors, table ) {
	const refs = [];
	for ( let generation = 0; generation < GENERATIONS; generation++ ) {
		const owners = Array.from( { length: SLOTS }, () => ({ generation }) );
		for ( const owner of owners ) refs.push( new WeakRef( owner ) );
		actors.update( sceneUpdate( table, owners ) );
	}
	actors.update( sceneUpdate( table, new Array( SLOTS ).fill( null ) ) );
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

test("skeleton owners of freed slots are not retained", async () => {
	globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
	const fake = createStrictGpu(), device = /** @type {GPUDevice} */ (/** @type {unknown} */ (fake.device));
	const actors = createActorTable( { device } );
	const table = new Float32Array( SLOTS * ACTOR_RECORD );
	const refs = churn( actors, table );
	await settle();
	const alive = refs.filter( ref => ref.deref() ).length;
	assert.equal( alive, 0, `${alive} of ${refs.length} departed skeleton owners are still retained` );
	actors.dispose();
});
