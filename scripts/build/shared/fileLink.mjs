/*
===========================================================================

fileLink.mjs - one file's bytes at a second name, without a second copy

A byte is written once (AGENTS.md "Architecture"): a file whose bytes
another file already holds becomes a hard link to it, never a copy. A
volume that refuses the link (another drive, a file system without hard
links, NTFS's 1,024 links a file) gets a copy instead; that fallback is
the only copy this module makes.

A link is only safe while nothing writes either name in place: a write
through one name changes the bytes under every other. So a link is laid
under a temp name and renamed over its target (atomicPublish.mjs owns
that for the public tree), and every writer of a linked tree replaces a
file by rename (check:build-writes holds the build to it).

Before 2026-12-03 this rule lived in five places, each with its own copy
of the refusal list (the action store three times, the catalogue's file
cache, the beta packager). It lives here once.

===========================================================================
*/
import { constants, copyFileSync, linkSync, renameSync, rmSync } from "node:fs";
import { copyFile, link, rename, rm, stat } from "node:fs/promises";

// The errors that mean "no link here" rather than a fault: another volume,
// a file system without hard links, the file's link limit.
const LINK_REFUSED = new Set( [ "EXDEV", "EPERM", "ENOTSUP", "EMLINK" ] );
// Node has no name for some of Windows's errors, NTFS's link limit
// (ERROR_TOO_MANY_LINKS) among them, and reports each as this code.
const UNNAMED_ERROR = "UNKNOWN";
const LINK_SYSCALL = "link";
// A rename over a target another process holds open fails with these on
// Windows; replaceWithLink leaves the file as it was.
const HELD = new Set( [ "EACCES", "EBUSY" ] );
const TEMP_RADIX = 16;
const TEMP_NAME_START = 2;

/*
================
linkRefused

Whether an error from link() means the volume will not link, so the
caller copies instead. An error without a name counts only from link()
itself: the copy that follows holds the same bytes, and a volume with a
real fault refuses it too.
================
*/
export function linkRefused( error ) {
	const unnamed = error?.code === UNNAMED_ERROR && error.syscall === LINK_SYSCALL;
	return unnamed || LINK_REFUSED.has( error?.code );
}

/*
================
temporaryBeside

A name beside file no other writer uses.
================
*/
export function temporaryBeside( file ) {
	return `${file}.${process.pid}.${Math.random().toString( TEMP_RADIX ).slice( TEMP_NAME_START )}.tmp`;
}

/*
================
placeObject

A hard link to object at target when wantLink is set and the volume
allows it, else a copy (a clone where the file system supports one).
The target must not exist: callers place under a temp name and rename
it over the real one, so no writer ever changes a linked file in place.
================
*/
export async function placeObject( object, target, wantLink ) {
	const linked = wantLink && (await link( object, target ).then( () => true, error => {
		if ( !linkRefused( error ) ) throw error;
		return false;
	} ));
	if ( !linked ) await copyFile( object, target, constants.COPYFILE_FICLONE );
}

/*
================
placeObjectSync

placeObject for a synchronous caller.
================
*/
export function placeObjectSync( object, target ) {
	try {
		linkSync( object, target );
	} catch ( error ) {
		if ( !linkRefused( error ) ) throw error;
		copyFileSync( object, target, constants.COPYFILE_FICLONE );
	}
}

/*
================
layLinkSync

target becomes source's file (a link, or a copy where the volume
refuses one), laid under a temp name and renamed over target, so a file
another name shares is never written through.
================
*/
export function layLinkSync( source, target ) {
	const temporary = temporaryBeside( target );
	try {
		placeObjectSync( source, temporary );
		renameSync( temporary, target );
	} finally {
		rmSync( temporary, { force: true } );
	}
}

/*
================
sameFile

Whether two paths name one file (a hard link), by volume and file id.
BigInt stats: an NTFS file id does not fit a double.
================
*/
export async function sameFile( one, other ) {
	const [a, b] = await Promise.all( [
		stat( one, { bigint: true } ).catch( () => null ),
		stat( other, { bigint: true } ).catch( () => null )
	] );
	return Boolean( a && b && a.dev === b.dev && a.ino === b.ino );
}

/*
================
replaceWithLink

Puts a hard link to object at file, by a temp name renamed over it, so a
reader of file never sees it missing or torn. The object is only linked,
never opened for writing, so its mtime stays. A volume that refuses the
link, or a file another process holds, leaves file as it was.
================
*/
export async function replaceWithLink( object, file ) {
	const temporary = temporaryBeside( file );
	try {
		await link( object, temporary );
		await rename( temporary, file );
	} catch ( error ) {
		if ( !linkRefused( error ) && !HELD.has( error?.code ) ) throw error;
	} finally {
		await rm( temporary, { force: true } );
	}
}
