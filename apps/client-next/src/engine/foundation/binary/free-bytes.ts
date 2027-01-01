/*
===========================================================================

free-bytes.ts - a finished buffer's memory, given back at once

A browser collects large buffers late: while a world loads, more finished
bytes wait for the collector than live ones are held, and a phone ends the
page for it (#4545). An owner that knows a buffer is done frees it here.

===========================================================================
*/

/*
================
freeBytes

Gives back the whole buffer behind bytes, which the caller alone holds
and nobody reads again: every view of it is empty afterwards. A view of a
part is left alone, because the rest is someone else's.
================
*/
export function freeBytes( bytes: ArrayBuffer | ArrayBufferView ): void {
	const buffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
	if ( !(buffer instanceof ArrayBuffer) || bytes.byteLength !== buffer.byteLength ) return;
	// Empty, or freed already: transfer refuses a buffer that is gone.
	if ( buffer.byteLength === 0 ) return;
	// Missing before Safari 17.4: there the collector frees it as before.
	buffer.transfer?.( 0 );
}
