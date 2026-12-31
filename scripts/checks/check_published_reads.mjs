/*
===========================================================================

check_published_reads.mjs - the published tree is read through its reader

Players get every asset from the packs. The build keeps a loose copy of
each pack member beside them (3.9 GB of the hub's 11 GB, #5005), and it
cannot stop while tests and tools read those loose files by path:
readFileSync( path.join( CLIENT_PUBLIC_ROOT, ... ) ) breaks the moment the
loose copy is gone.

scripts/lib/publishedAsset.mjs is the reader: the loose file while there
is one, else the verified pack member, the same bytes the browser gets.
Code that reads the published tree goes through it, so the loose copy can
be dropped without any reader noticing.

This gate refuses a file outside the writers that names the tree's root
(CLIENT_PUBLIC_ROOT, publicAssetsRoot, clientPublicPath) directly. The files
that did so when the gate arrived are listed in
scripts/checks/published-reads-baseline.txt, which may only shrink: move a
file to the reader, then run --update to drop its line. The writers - the
asset build (scripts/build/), the readers and the path owners - are exempt,
and so is a test that points SRO_GENERATED_ROOT at its own scratch tree. An
object key or member of the same name (a builder option given a scratch
root) is not the root. The build itself stops keeping loose copies in step
2c of #5005.

===========================================================================
*/
import path from "node:path";
import { runFileLedger } from "./ledgerRatchet.mjs";
import { filesWhere, rebuildRoot, trackedFiles } from "./trackedSource.mjs";

const LEDGER = {
	name: "published-reads",
	path: path.join( rebuildRoot, "scripts", "checks", "published-reads-baseline.txt" ),
	header: [
		"# Files that read the published tree by path, not through scripts/lib/publishedAsset.mjs.",
		"# This ledger may only shrink: move a file to the reader, then run",
		"# pnpm task check:published-reads -- --update (#5005)."
	],
	added: [
		"these read the published tree by path; use scripts/lib/publishedAsset.mjs",
		"(readPublishedAssetBytesSync / TextSync / JsonSync, publishedAssetExistsSync,",
		"listPublishedAssetPathsSync), which keeps working once the loose copy is gone (#5005):"
	].join( "\n" ),
	stale: "no longer read by path",
	left: "the reader"
};
const ROOT_NAMES = /\b(?:CLIENT_PUBLIC_ROOT|publicAssetsRoot|clientPublicPath)\b/;
// The same words as an object key or a member (a builder's option named
// publicAssetsRoot, given a scratch tree) are not the published root.
const KEY_OR_MEMBER =
	/\.(?:CLIENT_PUBLIC_ROOT|publicAssetsRoot|clientPublicPath)\b|\b(?:CLIENT_PUBLIC_ROOT|publicAssetsRoot|clientPublicPath)\s*:(?!:)/g;
// A test that points the root at its own scratch tree for a child process
// reads that tree, not the published one.
const SCRATCH_ROOT = /\bSRO_GENERATED_ROOT\s*:/;
const SOURCE = /\.(?:mjs|cjs|js|ts)$/;
// The tree's writers and path owners, and this gate.
const WRITERS = [
	/^scripts\/build\//,
	/^scripts\/lib\/(?:generatedRoot|publishedAsset)\.mjs$/,
	// Readers built on publishedAsset.mjs, which take the root only as a default.
	/^scripts\/lib\/effectCatalog\.mjs$/,
	/^scripts\/refresh_[\w]+\.mjs$/,
	/^scripts\/checks\/check_(?:served_size|precompressed_freshness|asset_pack_integrity|published_reads|build_footprint|generated_root)\.mjs$/,
	// Pack readers: they read the shipped pack files and pack manifests by
	// path, never a loose copy, so they keep working once loose copies go.
	/^apps\/client-next\/tools\/beta\/build\.mjs$/,
	// The dev and preview file server: it serves what the published tree
	// holds, as the release host does (the client loads through the packs).
	/^apps\/client-next\/tools\/published-assets\.mjs$/
];

/*
================
namesPublishedRoot

Whether source text names the published tree's root outside comments.
================
*/
export function namesPublishedRoot( text ) {
	if ( SCRATCH_ROOT.test( text ) ) return false;
	return text.split( "\n" ).some( line => {
		if ( /^\s*(?:\/\/|\/\*|\*)/.test( line ) ) return false;
		// A renaming destructure of an import ({ CLIENT_PUBLIC_ROOT: root }) still names the root.
		return ROOT_NAMES.test( /\bimport\b/.test( line ) ? line : line.replace( KEY_OR_MEMBER, "" ) );
	} );
}

/*
================
isWriter
================
*/
export function isWriter( file ) {
	return WRITERS.some( pattern => pattern.test( file ) );
}

/*
================
readingFiles

The files among `files` whose text names the published root. A file gone
from the working tree (ENOENT) is skipped: it cannot hide a reader. Any
other read fault is an error, never a clean pass.
================
*/
export function readingFiles( files, read ) {
	return filesWhere( files, namesPublishedRoot, read );
}

/*
================
directReaders

The tracked files outside the writers that name the root directly.
================
*/
function directReaders() {
	return readingFiles(
		trackedFiles( [ "apps", "scripts", "tools" ] ).filter( file => SOURCE.test( file ) && !isWriter( file ) )
	);
}

/*
================
main
================
*/
export function main( argv ) {
	return runFileLedger( LEDGER, directReaders(), argv );
}
