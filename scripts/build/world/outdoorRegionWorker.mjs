/*
===========================================================================

outdoorRegionWorker.mjs - one region-generation worker thread

Receives the shared region context once (workerData) and then sectors;
answers each with the published bytes and the record fields
(outdoorRegionWorkers.mjs owns the pool).

===========================================================================
*/
import { parentPort, workerData } from "node:worker_threads";
import { generateOutdoorRegionBundle, outdoorRegionRecordFields } from "./buildOutdoorWorldRegionResources.mjs";

const context = workerData.context;

/*
================
answer

Generate one sector's bundle and post its bytes (transferred) and fields,
or the error's stack.
================
*/
async function answer( { id, sector } ) {
	try {
		const { bundle, json, bytes } = await generateOutdoorRegionBundle( sector, context );
		const copy = new Uint8Array( bytes );
		parentPort.postMessage( { id, bytes: copy, fields: outdoorRegionRecordFields( bundle, json ) }, [
			copy.buffer
		] );
	} catch ( error ) {
		parentPort.postMessage( { id, error: error?.stack ?? String( error ) } );
	}
}

parentPort.on( "message", answer );
