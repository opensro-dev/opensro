/*
===========================================================================

gpu-write-errors.test.mjs - a refused queue write names its buffer and bytes

The browser's own refusal ("Number of bytes to write is too large") names
no buffer; the device's wrapped queue rethrows it naming the buffer's
label and size, the offset and the bytes asked for, and keeps the
browser's text whole so device recovery still reads a memory refusal.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { describeQueueWrites } = await import( "../../src/engine/runtime/renderer/device/gpu-write-errors.ts" );
const { newDeviceCures } = await import( "../../src/engine/foundation/rendering/device-recovery.ts" );

// The browser's refusal of an oversized write.
const TOO_LARGE =
	"OperationError: Failed to execute 'writeBuffer' on 'GPUQueue': Number of bytes to write is too large";
// A memory refusal a new device cures.
const OUT_OF_MEMORY = "OperationError: Out of memory";

/*
================
refusingDevice

A device whose queue refuses every write with message.
================
*/
function refusingDevice( message ) {
	const queue = {
		writeBuffer() {
			throw new Error( message );
		}
	};
	return /** @type {GPUDevice} */ (/** @type {unknown} */ ({ queue }));
}

test("a refused write names the buffer, the offset and the bytes asked for", () => {
	const device = refusingDevice( TOO_LARGE );
	describeQueueWrites( device );
	const buffer = /** @type {GPUBuffer} */ (/** @type {unknown} */ ({ label: "particle-graph-ribbon", size: 176 }));
	assert.throws(
		() => device.queue.writeBuffer( buffer, 0, new Uint32Array( 32 ).buffer, 0, 176 ),
		{
			message: `writeBuffer to "particle-graph-ribbon" (176 bytes) at byte 0: 176 bytes from byte 0 of a ` +
				`128-byte source: Error: ${TOO_LARGE}`
		}
	);
});

test("a typed-array write counts its offset and size in elements", () => {
	const device = refusingDevice( TOO_LARGE );
	describeQueueWrites( device );
	const buffer = /** @type {GPUBuffer} */ (/** @type {unknown} */ ({ label: "rows", size: 64 }));
	assert.throws( () => device.queue.writeBuffer( buffer, 16, new Uint32Array( 8 ), 2, 10 ), {
		message: /at byte 16: 40 bytes from byte 8 of a 32-byte source/
	} );
});

test("a memory refusal stays one a new device cures", () => {
	const device = refusingDevice( OUT_OF_MEMORY );
	describeQueueWrites( device );
	const buffer = /** @type {GPUBuffer} */ (/** @type {unknown} */ ({ label: "big", size: 4 }));
	let caught;
	try {
		device.queue.writeBuffer( buffer, 0, new Uint32Array( 1 ) );
	} catch ( error ) {
		caught = error;
	}
	assert.ok( newDeviceCures( caught ), String( caught ) );
});
