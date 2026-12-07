/*
===========================================================================

actor-table-retention.test.mjs - a freed actor slot lets its skeleton go

The device's actor table remembers each slot's skeleton owner (the actor's
pose evaluator) so a moved bone range can rewrite the slots that read it.
An owner that holds no slot any more must leave that index: it kept every
monster that ever left the frame alive, its pose, skeleton and samples
(live 12-07, the renderer grew about 100 MB a minute while hunting).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
const { createActorTable } = await import( "../../src/engine/runtime/renderer/device/actor-table.ts" );
const { ACTOR_RECORD, ACTOR_CHANGED_SKELETON } = await import(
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
		changed: new Uint16Array( SLOTS ).fill( ACTOR_CHANGED_SKELETON ),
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
	const actors = createActorTable( { device, view: () => null, moved: () => [] } );
	const table = new Float32Array( SLOTS * ACTOR_RECORD );
	const refs = churn( actors, table );
	await settle();
	const alive = refs.filter( ref => ref.deref() ).length;
	assert.equal( alive, 0, `${alive} of ${refs.length} departed skeleton owners are still retained` );
	actors.dispose();
});
