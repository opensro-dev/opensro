/*
===========================================================================

gpu-write-errors.ts - a failed queue write names its buffer and its bytes

WebGPU's own refusal names neither: "OperationError: Failed to execute
'writeBuffer' on 'GPUQueue': Number of bytes to write is too large" ended
a bench at character select on 2026-12-08, and placing it took a code
read (the particle ribbon rows were uploaded from the array before it
grew, particle-graph-ribbons.ts). Every renderer write goes through the
one device queue, so its writeBuffer is wrapped once, as
gpu-allocation-meter.ts wraps the device's allocations: a write that
throws is rethrown naming the buffer's label and size, the offset, and
the bytes it asked for out of its source. A write that succeeds costs a
try.

The browser's text is kept whole at the end of the message: device
recovery classifies a failure by its text (device-recovery.ts), so a
memory refusal stays one a new device can cure.

===========================================================================
*/

/*
================
WriteBuffer

The device queue's writeBuffer, bound to its queue.
================
*/
type WriteBuffer = GPUDevice["queue"]["writeBuffer"];

/*
================
sourceUnit

The bytes one unit of a write's dataOffset and size counts: a typed
array's element, else a byte.
================
*/
function sourceUnit( data: GPUAllowSharedBufferSource ): number {
	if ( !ArrayBuffer.isView( data ) || !("BYTES_PER_ELEMENT" in data) ) return 1;
	return Number( data.BYTES_PER_ELEMENT );
}

/*
================
describeWrite

What a failed write asked for, in bytes, with the browser's error.
================
*/
export function describeWrite(
	buffer: GPUBuffer,
	offset: number,
	data: GPUAllowSharedBufferSource,
	dataOffset: number | undefined,
	size: number | undefined,
	error: unknown
): string {
	const unit = sourceUnit( data ), from = (dataOffset ?? 0) * unit;
	const asked = size === undefined ? data.byteLength - from : size * unit;
	return `writeBuffer to "${buffer.label}" (${buffer.size} bytes) at byte ${offset}: ` +
		`${asked} bytes from byte ${from} of a ${data.byteLength}-byte source: ${String( error )}`;
}

/*
================
describedWrite

writeBuffer, rethrowing a refusal as describeWrite says it.
================
*/
function describedWrite( writeBuffer: WriteBuffer ): WriteBuffer {
	return ( buffer, offset, data, dataOffset, size ) => {
		try {
			return writeBuffer( buffer, offset, data, dataOffset, size );
		} catch ( error ) {
			throw new Error( describeWrite( buffer, offset, data, dataOffset, size, error ), { cause: error } );
		}
	};
}

/*
================
describeQueueWrites

Wraps device's queue writes. A queue that refuses the wrap keeps the
browser's message; diagnostics never take the renderer down.
================
*/
export function describeQueueWrites( device: GPUDevice ): void {
	const queue = device.queue;
	try {
		queue.writeBuffer = describedWrite( queue.writeBuffer.bind( queue ) );
	} catch {
		// The unwrapped queue still writes.
	}
}
