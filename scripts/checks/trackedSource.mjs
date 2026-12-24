/*
===========================================================================

trackedSource.mjs - reading a tracked source file for a check gate

`git ls-files` lists the index, so a file deleted from the working tree is
still listed until the deletion is staged. A gate skips such a file: a
deleted file cannot hide a join or a reader. Any other read fault (a
permission error, a transient I/O failure) is thrown, never treated as a
clean pass.

===========================================================================
*/

/*
================
sourceOrGone

The file's text from `read`, or undefined when the file is gone from the
working tree (ENOENT). Any other error propagates.
================
*/
export function sourceOrGone( read, file ) {
	try {
		return read( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return undefined;
		throw error;
	}
}
