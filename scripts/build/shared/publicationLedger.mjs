/*
===========================================================================

publicationLedger.mjs - which build owner produced each public asset

The incremental build reuses whatever is on disk, so a file an older
pipeline wrote (a PNG a newer builder now ships as .texture, a family that
moved) stays in the public tree and the pack sweep would ship it forever.
The ledger closes that gap: every process that publishes into
client-public/assets claims the files it wrote OR kept this run, and the
pack tail soft-archives every swept file no owner claimed before packing
(auditClaims), and the release packager refuses an index with unclaimed
assets, or with claimed assets missing from it (verifyIndexClaims). The
audit also refuses the other direction:
a claimed file that is not on disk (a damaged copy of the tree renamed
it), and an unclaimed name that is not ASCII (the damaged spelling
itself), so a published manifest can never lose a claimed path silently.

One ledger file per owner (the outdoor build, the resource build, each
focused family and publisher) lives beside the generated tree it describes
(generatedPath( "publication-ledger" )), so every worktree that shares the
tree shares the record. An owner's complete run replaces its file; a
partial run (one region, one family flag) merges into it.

Claims are recorded by the shared publication helpers (atomic publish, JSON
writers, converted images, block textures), so a builder that goes through
them needs no ledger code; a builder that skips work because its output is
current claims that output explicitly with claimPublicFile or
claimPublicPaths (shared/publicWrite.mjs writes and claims in one call).
Each record also carries every claimed file's sha256 and size (version 2),
so the stages after the build (the asset fingerprint, the package, the
catalogue, the release graph) read the content of the generated tree from
it instead of walking or hashing the tree. The digest comes from the bytes
the writer held (claimPublicFile's bytes); a file kept because it is current
(claimKeptOutput) carries the digest its owner recorded when it was
written; any other claim (a copy, a caller that wrote the file itself) is
hashed once at commit. A size and mtime never stand in for a digest: a
rewrite that restores the old size and time still records its new hash.

A recorded digest is trusted only from a run that finished. Opening a
publication writes <owner>.dirty before any output changes; only a commit
removes it. A run that failed or was killed leaves it, and in the next run
of that owner a kept file must hash to its last committed digest, or the
commit refuses. A kept file that is missing, or whose size moved, is
refused in any run; nothing is blessed by hashing it after the fact.

One kind of owner is exempt, and says so when it opens (vouched): its
builders keep a file only after proving its bytes against their own
committed record (the outdoor world: a region's and a shared store's
content digests, outdoorRegionLedger.mjs). What a killed run of such an
owner finished is finished: the next run keeps it, and the ledger records
a kept claim's bytes as they stand. Without that the only way past the
refusal was to rebuild everything, which is what the outdoor entry did
after every unfinished run (#5087). The readers after the build (release_data.assets_covered) take no
digest while any marker stands. What the normal path cannot see, an
outside edit that keeps the size and restores the time, is found by the
explicit full check, verifyRecordedDigests.

Claims are checked against what the claimed manifests name
(referencedFiles): a named file no step claimed exists only because of an
earlier run on this machine, so a fresh clone would not have it, and the
build, the ledger report and the packager refuse it.

===========================================================================
*/
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { indexedPaths, resolveIndexRows } from "../assetPackAliases.mjs";
import { containedPublicFile } from "./assetPaths.mjs";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLIENT_PUBLIC_ROOT, generatedPath } from "../../lib/generatedRoot.mjs";
import { PUBLISH_FAMILIES, REFRESH_FAMILIES } from "../../tasks/assets.mjs";
import { archiveGeneratedArtifact } from "../artifacts/generatedArtifactArchive.mjs";
import { listFiles } from "../../lib/fsUtils.mjs";
import { detachedString, namedPublicPaths, processNamedPathsLedger } from "./namedPathsLedger.mjs";
import { compareText } from "./textOrder.mjs";

const LEDGER_FORMAT = "sro-publication-ledger";
const LEDGER_VERSION = 2;
// A record written before the digests: its files still count; the next
// complete run of its owner writes version 2.
const LEGACY_VERSION = 1;
// A claim kept as current (claimKeptOutput): its recorded digest holds.
const KEPT = "kept";
// An owner's files beside its record: the marker of a run that has not
// committed, and the record being written.
const DIRTY_SUFFIX = ".dirty";
const RECORD_SUFFIX = ".json";
const TEMPORARY_SUFFIX = ".tmp";
// How many paths an error names before it stops: a refused commit, a
// refused audit, and a line of the ledger report.
const REFUSED_NAMED = 3;
const AUDIT_NAMED = 8;
const REPORT_NAMED = 5;
// A folder in the unclaimed totals: the leading "" of a public path and
// its first four segments.
const FOLDER_SEGMENTS = 5;
const ASSETS_ROOT = path.join( CLIENT_PUBLIC_ROOT, "assets" );
// The pack tail owns everything under packs/ and the web manifests itself.
const PACK_TAIL_PREFIXES = [ "/assets/packs/" ];
const PACK_TAIL_FILES = new Set( [ "/assets/manifest.json" ] );
// The one loose family: the .ttf files under /assets/fonts/ ship loose
// beside the packs (shared/fontResources.mjs copies them into the
// tree and no pack group sweeps them). The font atlases in the same
// folder (native-ui-font-atlas.json/.png) are pack members like
// anything else, so the exemption is the .ttf files, not the folder:
// on the 2026-11-10 tree they were the only claimed paths absent from
// the pack index (3 of 42,358 claims). A claimed file anywhere else
// belongs in the index.
const LOOSE_FILE = /^\/assets\/fonts\/[^/]+\.ttf$/i;
// The two builds always own records; a focused refresh of files the
// resource build also writes may add its own.
const CORE_OWNERS = [ "resource-build", "outdoor-world" ];
const OPTIONAL_OWNERS = [ "world-map" ];

let current = null;
// The claim set of the build lane running in this async context (recordClaims).
const claimRecorder = new AsyncLocalStorage();

/*
================
ledgerRoot
================
*/
export function ledgerRoot() {
	return generatedPath( "publication-ledger" );
}

/*
================
toPublicPath

The /assets/... path of an absolute file under the public tree, or null
for anything outside it or owned by the pack tail.
================
*/
export function toPublicPath( absolutePath ) {
	const relative = path.relative( ASSETS_ROOT, path.resolve( absolutePath ) );
	if ( !relative || relative.startsWith( ".." ) || path.isAbsolute( relative ) ) return null;
	const publicPath = "/assets/" + relative.split( path.sep ).join( "/" );
	if ( PACK_TAIL_FILES.has( publicPath ) || PACK_TAIL_PREFIXES.some( prefix => publicPath.startsWith( prefix ) ) ) {
		return null;
	}
	return publicPath;
}

/*
================
beginPublication

Starts recording claims for one owner in this process. complete=false marks
a partial run whose claims merge into the owner's previous record.
vouched=true says the owner's builders keep a file only after proving its
bytes against their own record, so a kept claim holds after an unfinished
run too (the header).
================
*/
export function beginPublication( owner, { complete = true, vouched = false } = {} ) {
	if ( !/^[a-z0-9][a-z0-9.-]*$/.test( owner ) ) throw new Error( `Invalid publication owner: ${owner}` );
	if ( current ) throw new Error( `Publication ${current.owner} is still open` );
	// files maps a lower-cased public path to its spelling on disk.
	// walked: files claimKeptOutput has already followed in this run.
	// digests: lower-cased path -> [sha256, size] from the bytes written,
	// or KEPT for a file kept as current; a claim with neither is hashed
	// at commit.
	// interrupted: an earlier run of this owner left its dirty marker, so
	// nothing its record says about a kept file is trusted; only a
	// vouched owner's kept claim stands.
	const marker = dirtyMarker( owner );
	let interrupted = false;
	try {
		mkdirSync( ledgerRoot(), { recursive: true } );
		writeFileSync( marker, `${process.pid}\n`, { flag: "wx" } );
	} catch ( error ) {
		if ( error.code !== "EEXIST" ) throw error;
		interrupted = true;
	}
	current = { owner, complete, vouched, files: new Map(), walked: new Set(), digests: new Map(), interrupted };
}

/*
================
ownerUnfinished

Whether owner's last run left its dirty marker (read before its next
publication opens).
================
*/
export function ownerUnfinished( owner ) {
	return existsSync( dirtyMarker( owner ) );
}

/*
================
dirtyMarker

The file that says owner's outputs may be changing: written before a run
touches any, removed only by its commit.
================
*/
function dirtyMarker( owner ) {
	return path.join( ledgerRoot(), `${owner}${DIRTY_SUFFIX}` );
}

/*
================
isPublicationOpen
================
*/
export function isPublicationOpen() {
	return current !== null;
}

/*
================
claimPublicFile

Records that the open owner produced or kept one file. Outside an open
publication (a test, a one-off tool) this is a no-op. bytes, when the
writer holds them, are the file's content: their sha256 and size are the
claim's digest, computed here instead of by a later read of the file. A
claim without bytes is hashed at commit, unless the file was kept as
current (claimKeptOutput).
================
*/
/**
 * @param {string} absolutePath
 * @param {Buffer | undefined} [bytes]
 */
export function claimPublicFile( absolutePath, bytes = undefined ) {
	if ( !current ) return;
	const publicPath = toPublicPath( absolutePath );
	if ( publicPath ) claimRecorder.getStore()?.add( publicPath );
	if ( !publicPath ) return;
	const key = publicPath.toLowerCase();
	if ( !current.files.has( key ) ) current.files.set( key, publicPath );
	if ( bytes !== undefined ) current.digests.set( key, digestOf( bytes ) );
	else if ( current.digests.get( key ) === KEPT ) current.digests.delete( key );
}

/*
================
digestOf
================
*/
function digestOf( bytes ) {
	return [ createHash( "sha256" ).update( bytes ).digest( "hex" ), bytes.byteLength ];
}

/*
================
recordClaims

Runs task and adds every path it claims, in its own async context, to
claims: what one build lane produced or kept (laneMemo.mjs). Claims made
elsewhere at the same time are not recorded.
================
*/
export function recordClaims( claims, task ) {
	return claimRecorder.run( claims, task );
}

/*
================
claimPublicPaths

The same for /assets/... paths a builder already holds.
================
*/
export function claimPublicPaths( publicPaths ) {
	if ( !current ) return;
	for ( const publicPath of publicPaths ) {
		claimPublicFile( path.join( CLIENT_PUBLIC_ROOT, publicPath.replace( /^\/+/, "" ) ) );
	}
}

/*
================
claimKeptOutput

A builder that keeps an earlier output because it is current claims it and
everything it names, transitively (a kept region bundle names its lightmaps,
a kept object index its meshes and textures): a complete run replaces the
owner's record, so a kept output that claimed only itself would leave its
references to the audit as files no step produced. A builder that recorded
the output's references when it wrote it passes them (namedPublicPaths) and
the output is not read again.

One walk serves the whole run: every region bundle names the shared object
index, which names every mesh, so a fresh walk per region re-read the same
5,844 files (277 MiB) 2,123 times (835 s). A file already walked in this
publication was claimed with everything it names, and claims only grow until
the run commits, so a later walk stops there.
================
*/
/** @param {string} absolutePath @param {Iterable<string>} [named] */
export async function claimKeptOutput( absolutePath, named ) {
	if ( !current ) return;
	claimPublicFile( absolutePath );
	const publicPath = toPublicPath( absolutePath );
	// Kept as current: its digest is the one recorded when it was written.
	if ( publicPath && !current.digests.has( publicPath.toLowerCase() ) ) {
		current.digests.set( publicPath.toLowerCase(), KEPT );
	}
	if ( !publicPath || current.walked.has( publicPath.toLowerCase() ) ) return;
	current.walked.add( publicPath.toLowerCase() );
	if ( named === undefined ) {
		const references = await referencedFiles(
			new Map( [ [ publicPath.toLowerCase(), publicPath ] ] ),
			current.walked
		);
		claimPublicPaths( references.values() );
		return;
	}
	const start = new Map();
	for ( const reference of named ) {
		const key = reference.toLowerCase();
		if ( current.walked.has( key ) ) continue;
		current.walked.add( key );
		start.set( key, reference );
	}
	claimPublicPaths( start.values() );
	claimPublicPaths( (await referencedFiles( start, current.walked )).values() );
}

// namedPublicPaths and detachedString live with the ledger that remembers its answers.
export { detachedString, namedPublicPaths };

/*
================
commitPublication

Writes the open owner's record and closes it. A complete run replaces the
previous record; a partial run merges into it.
================
*/
export async function commitPublication() {
	if ( !current ) throw new Error( "No open publication" );
	const run = current;
	const { owner, complete, files } = run;
	current = null;
	const target = path.join( ledgerRoot(), `${owner}${RECORD_SUFFIX}` );
	const previous = await readOwner( target );
	const recorded = new Map(
		Object.entries( previous?.digests ?? {} ).map( ( [file, digest] ) => [ file.toLowerCase(), digest ] )
	);
	const merged = new Set( files.values() );
	for ( const file of complete ? [] : previous?.files ?? [] ) merged.add( file );
	const written = {};
	const refused = [];
	let hashed = 0;
	for ( const file of [ ...merged ].sort() ) {
		const claim = await claimDigest( file, run, recorded.get( file.toLowerCase() ) );
		hashed += claim.hashed;
		if ( claim.refused ) refused.push( file );
		if ( claim.digest ) written[file] = claim.digest;
	}
	if ( refused.length > 0 ) {
		// The marker stays: the next run of this owner reruns their builders.
		throw new Error(
			`Publication ${owner} keeps ${refused.length} output(s) that are not its last committed bytes ` +
				`(${refused.slice( 0, REFUSED_NAMED ).join( ", " )}${
					refused.length > REFUSED_NAMED ? ", ..." : ""
				}): rerun their builders`
		);
	}
	await mkdir( ledgerRoot(), { recursive: true } );
	const temporary = `${target}.${process.pid}${TEMPORARY_SUFFIX}`;
	const record = {
		format: LEDGER_FORMAT,
		version: LEDGER_VERSION,
		owner,
		files: [ ...merged ].sort(),
		digests: written
	};
	await writeFile( temporary, JSON.stringify( record ) );
	await rename( temporary, target );
	await rm( dirtyMarker( owner ), { force: true } );
	return { owner, files: merged.size, hashed };
}

/*
================
claimDigest

One file of a commit: its digest (null leaves it out of the record), how
many files were hashed for it, and whether it refuses the commit. A file
the run wrote carries its digest, or is hashed now (a copy, written
without its bytes in hand). A kept file (or a partial run's untouched
one) is its owner's last committed output, or the commit refuses: an
output that moved since, or that an interrupted run may have overwritten,
is never blessed by hashing it now.
================
*/
async function claimDigest( file, run, committed ) {
	const key = file.toLowerCase();
	const digest = run.digests.get( key );
	if ( Array.isArray( digest ) ) return { digest, hashed: 0 };
	const claimed = digest === KEPT;
	if ( !claimed && run.files.has( key ) ) return { digest: await fileDigest( file ), hashed: 1 };
	const check = await keptDigest( file, committed, {
		interrupted: run.interrupted,
		vouched: claimed && run.vouched
	} );
	if ( check.digest ) return check;
	// A partial run's untouched file that is gone leaves the record (the
	// audit names it); a claimed one refuses the commit.
	return { ...check, refused: claimed || (await sizeOf( file )) !== null };
}

/*
================
keptDigest

A kept file's digest, or null when it is not its owner's committed
output: gone, a size that moved, or (after an interrupted run, which may
have overwritten it) bytes that hash differently. A file with no
committed digest (a version 1 record) is hashed, except after an
interrupted run, when nothing vouches for it.

trust.vouched: the file is a vouched owner's kept claim after an
interrupted run. Its builder proved the bytes against its own record
before keeping them, so they are recorded as they stand; only a file
that is gone is refused.
================
*/
async function keptDigest( file, committed, trust ) {
	if ( trust.interrupted && trust.vouched ) return { digest: await fileDigest( file ), hashed: 1 };
	if ( !Array.isArray( committed ) ) {
		if ( trust.interrupted ) return { digest: null, hashed: 0 };
		return { digest: await fileDigest( file ), hashed: 1 };
	}
	if ( (await sizeOf( file )) !== committed[1] ) return { digest: null, hashed: 0 };
	if ( !trust.interrupted ) return { digest: committed, hashed: 0 };
	const actual = await fileDigest( file );
	return { digest: actual && actual[0] === committed[0] ? committed : null, hashed: 1 };
}

/*
================
sizeOf

A public file's size, or null when it is not there.
================
*/
async function sizeOf( publicPath ) {
	try {
		return (await stat( publicFilePath( publicPath ) )).size;
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
publicFilePath
================
*/
function publicFilePath( publicPath ) {
	return path.join( CLIENT_PUBLIC_ROOT, ...publicPath.split( "/" ).filter( Boolean ) );
}

/*
================
verifyRecordedDigests

The explicit full check: every committed record's files hashed from disk
and compared with their recorded digests. Returns { checked, mismatched,
missing, conflicting, dirty }: files whose bytes differ, recorded files
that are gone, paths two owners recorded with different digests, and the
owners whose last run did not finish.
================
*/
export async function verifyRecordedDigests() {
	/** @type {{ checked: number, mismatched: string[], missing: string[], conflicting: string[], dirty: string[] }} */
	const result = { checked: 0, mismatched: [], missing: [], conflicting: [], dirty: [] };
	/** @type {string[]} */
	let names = [];
	try {
		names = await readdir( ledgerRoot() );
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	const seen = new Map();
	for ( const name of names.sort() ) {
		if ( name.endsWith( DIRTY_SUFFIX ) ) result.dirty.push( name.slice( 0, -DIRTY_SUFFIX.length ) );
		if ( !name.endsWith( RECORD_SUFFIX ) ) continue;
		await verifyOwnerDigests( await readOwner( path.join( ledgerRoot(), name ) ), seen, result );
	}
	return result;
}

/*
================
verifyOwnerDigests

One owner's record in the full check: each recorded file hashed from disk
into result. seen holds the digests earlier owners recorded, by path.
================
*/
async function verifyOwnerDigests( record, seen, result ) {
	for ( const [file, digest] of Object.entries( record?.digests ?? {} ) ) {
		const key = file.toLowerCase();
		const other = seen.get( key );
		if ( other && other.digest[0] !== digest[0] ) result.conflicting.push( file );
		seen.set( key, { owner: record.owner, digest } );
		const actual = await fileDigest( file );
		result.checked += 1;
		if ( actual === null ) result.missing.push( file );
		else if ( actual[0] !== digest[0] || actual[1] !== digest[1] ) result.mismatched.push( file );
	}
}

/*
================
fileDigest

A claimed file's digest from its bytes on disk; null for a file that is
not there (the audit names it).
================
*/
async function fileDigest( publicPath ) {
	try {
		return digestOf( await readFile( publicFilePath( publicPath ) ) );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
withPublication

Runs task as its own owner inside another open publication (the full build
running a focused family): the open owner is set aside, task's claims are
committed as owner's complete record, and the outer owner resumes. A failed
task records nothing.
================
*/
export async function withPublication( owner, task ) {
	const outer = current;
	current = null;
	beginPublication( owner );
	try {
		const result = await task();
		await commitPublication();
		return result;
	} finally {
		current = outer;
	}
}

/*
================
abandonPublication

Drops the open owner's claims without writing: a failed run must not
replace a good record with a partial one.
================
*/
export function abandonPublication() {
	current = null;
}

/*
================
readOwner
================
*/
async function readOwner( file ) {
	try {
		const record = JSON.parse( await readFile( file, "utf8" ) );
		const known = record.version === LEDGER_VERSION || record.version === LEGACY_VERSION;
		if ( record.format !== LEDGER_FORMAT || !known || !Array.isArray( record.files ) ) {
			throw new Error( `Invalid publication ledger ${file}` );
		}
		return record;
	} catch ( error ) {
		if ( error.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
readClaims

Every owner's record, retired ones included: { owners: Map<owner,
Map<lower-cased path, spelling>> }. The open publication of this process
counts with what it has claimed so far, replacing its committed record: the
full build audits its own claims before it commits them. What counts as
current output is currentClaims(), never the union of these records.
================
*/
export async function readClaims() {
	const owners = new Map();
	let names = [];
	try {
		names = await readdir( ledgerRoot() );
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	for ( const name of names.filter( name => name.endsWith( ".json" ) ).sort() ) {
		const record = await readOwner( path.join( ledgerRoot(), name ) );
		owners.set( record.owner, new Map( record.files.map( file => [ file.toLowerCase(), file ] ) ) );
	}
	if ( current ) {
		const previous = current.complete ? [] : owners.get( current.owner ) ?? [];
		owners.set( current.owner, new Map( [ ...previous, ...current.files ] ) );
	}
	return { owners };
}

/*
================
currentOwnerClaims

The claims of the owners this pipeline has (expected and optional), lower-
cased path to spelling. A retired owner's record (a renamed or removed
family) claims nothing: the audit archives what only it names, so nothing
else may treat its files as current either.
================
*/
async function currentOwnerClaims() {
	const { owners } = await readClaims();
	const known = new Set( [ ...expectedOwners(), ...OPTIONAL_OWNERS ] );
	const spellings = new Map();
	for ( const [owner, files] of owners ) {
		if ( !known.has( owner ) ) continue;
		for ( const [key, spelling] of files ) spellings.set( key, spelling );
	}
	return { owners, known, spellings };
}

/*
================
currentClaims

The lower-cased public paths a current owner claims: the one answer the
audit and every build step that selects files by ownership (the UI preload
sweep) share.
================
*/
export async function currentClaims() {
	return new Set( (await currentOwnerClaims()).spellings.keys() );
}

const PRECOMPRESSED = /\.(?:gz|br|zst)$/;

/*
================
isClaimed

A precompressed sidecar (.gz/.br/.zst) belongs to whoever claimed its base,
and a base belongs to whoever claimed its packed .gz member: the JSON
compressor derives one from the other and owns neither.
================
*/
export function isClaimed( publicPath, claimed ) {
	const key = publicPath.toLowerCase();
	if ( claimed.has( key ) ) return true;
	if ( PRECOMPRESSED.test( key ) && claimed.has( key.replace( PRECOMPRESSED, "" ) ) ) return true;
	return claimed.has( key + ".gz" );
}

/*
================
expectedOwners

The owners a complete tree has records for: the two builds, and every
focused family and standalone publisher of the task table. The world-map
refresh republishes files the resource build also writes, so its record is
optional.
================
*/
export function expectedOwners() {
	return [
		...CORE_OWNERS,
		...[ ...REFRESH_FAMILIES, ...PUBLISH_FAMILIES ].map( family => `family-${family}` )
	];
}

/*
================
referencedFiles

Every /assets/... file the claimed JSON outputs name, transitively: the
client loads exactly what its manifests and catalogs reference. spellings
maps each claimed lower-cased path to its spelling on disk; returns the
referenced paths that are not themselves claimed, lower-cased path to the
spelling the manifest wrote. seen (default: the claimed paths) holds what is
already walked; a caller sharing it across calls walks each file once. What
each file names comes from the named-paths ledger, which reads a file only
when its bytes are new to it.
================
*/
async function referencedFiles( spellings, seen = new Set( spellings.keys() ) ) {
	const referenced = new Map();
	const ledger = await processNamedPathsLedger();
	const pending = [ ...spellings.values() ];
	while ( pending.length > 0 ) {
		const publicPath = pending.pop();
		if ( !publicPath.toLowerCase().endsWith( ".json" ) ) continue;
		const named = await ledger.namedPaths( path.join( CLIENT_PUBLIC_ROOT, publicPath.slice( 1 ) ) );
		for ( const reference of named ?? [] ) followReference( reference, { seen, referenced, pending } );
	}
	return referenced;
}

/*
================
followReference

One path a walked file names: new to the walk, it is recorded and queued
to be read in its turn.
================
*/
function followReference( reference, walk ) {
	const key = reference.toLowerCase();
	if ( walk.seen.has( key ) ) return;
	walk.seen.add( key );
	walk.referenced.set( key, reference );
	walk.pending.push( reference );
}

/*
================
ledgerStatus

Splits the records into the claims of known owners, the files their
manifests name that no owner claimed, the expected owners with no record,
and records of owners that no longer exist (a renamed or removed family),
which claim nothing.
================
*/
async function ledgerStatus() {
	const { owners, known, spellings } = await currentOwnerClaims();
	const expected = expectedOwners();
	return {
		owners,
		claimed: new Set( spellings.keys() ),
		spellings,
		referenced: await referencedFiles( spellings ),
		missingOwners: expected.filter( owner => !owners.has( owner ) ),
		retiredOwners: [ ...owners.keys() ].filter( owner => !known.has( owner ) )
	};
}

/*
================
classify

Sorts public files against the ledger: claimed files are this pipeline's
output; local-only files are named by a claimed manifest yet produced by
no current step (they exist only because of an earlier run on this
machine); everything else is unclaimed garbage.
================
*/
function classify( rows, status ) {
	const localOnly = [], unclaimed = [];
	for ( const row of rows ) {
		if ( isClaimed( row.path, status.claimed ) ) continue;
		(isClaimed( row.path, status.referenced ) ? localOnly : unclaimed).push( row );
	}
	return { localOnly, unclaimed };
}

/*
================
auditClaims

Compares the pack groups' files with the ledger. With every expected owner
recorded:
- a file a claimed manifest names but no current step produced fails the
  build: a fresh clone would not have it, so the release would break for
  everyone but this machine;
- a file an owner claims but that is not on disk fails the build, naming
  it: the manifest would lose a claimed path without a word (2026-11-10,
  three Korean-named textures a damaged tree copy had renamed);
- a file whose name is not ASCII and that no owner claims fails the
  build too: that is the damaged spelling itself, and soft-archiving it
  would bury the evidence;
- every other file no owner claimed is soft-archived (moved through
  archiveGeneratedArtifact, never deleted) and dropped from its group, and
  records of retired owners are archived too.
With an owner missing nothing moves and nothing fails: the files of a
family that never ran cannot be told from garbage. Writes the report to
generatedPath( "unclaimed-assets.json" ) and returns it with the groups to
pack. options.archiveRoot overrides the archive location (tests).
================
*/
/** @param {{ publicRoot?: string, archiveRoot?: string }} [options] */
export async function auditClaims( groups, options = {} ) {
	const { publicRoot = CLIENT_PUBLIC_ROOT, archiveRoot } = options;
	const status = await ledgerStatus();
	const rows = await unclaimedMembers( groups, status.claimed, publicRoot );
	const { localOnly, unclaimed } = classify( rows, status );
	// The disk itself, not the sweep: a claimed file the sweep never saw
	// (the tree under it was renamed) and an unswept stranger both live
	// here, and only the walk tells them from output.
	const onDisk = new Map();
	for ( const absolutePath of await listFiles( path.join( publicRoot, "assets" ), { missing: "empty" } ) ) {
		const publicPath = toPublicPath( absolutePath );
		if ( publicPath ) onDisk.set( publicPath.toLowerCase(), publicPath );
	}
	const onDiskPaths = new Set( onDisk.keys() );
	const missingClaimed = [];
	for ( const [key, spelling] of status.spellings ) {
		if ( isClaimed( spelling, onDiskPaths ) ) continue;
		missingClaimed.push( {
			path: spelling,
			owners: [ ...status.owners ].filter( ( [, files] ) => files.has( key ) ).map( ( [owner] ) => owner )
		} );
	}
	missingClaimed.sort( ( left, right ) => compareText( left.path, right.path ) );
	const suspectNames = [ ...onDisk.values() ]
		.filter( publicPath => /[^\x00-\x7F]/.test( publicPath ) && !isClaimed( publicPath, status.claimed ) )
		.sort()
		.map( publicPath => ({ path: publicPath }) );
	const complete = status.missingOwners.length === 0;
	const report = {
		complete,
		archived: complete && localOnly.length === 0 && missingClaimed.length === 0 && suspectNames.length === 0,
		missingOwners: status.missingOwners,
		retiredOwners: status.retiredOwners,
		owners: [ ...status.owners ].map( ( [owner, files] ) => ({ owner, files: files.size }) ),
		localOnly,
		missingClaimed,
		suspectNames,
		files: unclaimed.length,
		bytes: unclaimed.reduce( ( sum, row ) => sum + row.bytes, 0 ),
		folders: folderTotals( unclaimed ),
		unclaimed
	};
	await writeFile( generatedPath( "unclaimed-assets.json" ), JSON.stringify( report, null, "\t" ) );
	if ( complete && missingClaimed.length > 0 ) {
		throw new Error(
			`${missingClaimed.length} file(s) are claimed by a build owner but are not on disk under the public tree, ` +
				"so the packs would publish without them (restore the files, or re-run the owner so its record " +
				`matches the tree; .generated/unclaimed-assets.json lists them): ` +
				missingClaimed.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( complete && suspectNames.length > 0 ) {
		throw new Error(
			`${suspectNames.length} file(s) under the public tree have non-ASCII names no build owner claims; ` +
				"a name like that is a damaged (mojibake) copy of a claimed name, not output of this pipeline " +
				"(restore the claimed name or remove the file by hand; nothing was archived): " +
				suspectNames.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( complete && localOnly.length > 0 ) {
		throw new Error(
			`${localOnly.length} file(s) are named by a manifest but no current build step produced them, ` +
				"so a fresh clone would not have them (write them through shared/publicWrite.mjs or claim the " +
				`step's kept output; .generated/unclaimed-assets.json lists them): ` +
				localOnly.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.archived ) {
		for ( const row of unclaimed ) await archiveUnclaimedFamily( row, status.claimed, { publicRoot, archiveRoot } );
		for ( const owner of status.retiredOwners ) {
			await archiveGeneratedArtifact( path.join( ledgerRoot(), `${owner}${RECORD_SUFFIX}` ), {
				scopeRoot: ledgerRoot(),
				archiveRoot,
				reason: "retired-publication-owner"
			} );
		}
	}
	const archived = new Set( report.archived ? unclaimed.map( row => row.path ) : [] );
	return {
		...report,
		groups: groups.map( group => ({ ...group, files: group.files.filter( file => !archived.has( file ) ) }) )
	};
}

/*
================
unclaimedMembers

The group members no owner claims, as audit rows ({ path, group, bytes }).
================
*/
async function unclaimedMembers( groups, claimed, publicRoot ) {
	const members = groups.flatMap( group => group.files.map( file => ({ path: file, group: group.name }) ) );
	const rows = [];
	for ( const member of members ) {
		if ( isClaimed( member.path, claimed ) ) continue;
		rows.push( { ...member, bytes: (await stat( containedPublicFile( publicRoot, member.path ) )).size } );
	}
	return rows;
}

/*
================
archiveUnclaimedFamily

Soft-archives one unclaimed file with its compressed family: a stale base
left behind would have its packed .gz regenerated by the next build's JSON
compressor. A member another owner claims stays.
================
*/
async function archiveUnclaimedFamily( row, claimed, { publicRoot, archiveRoot } ) {
	for ( const member of compressedFamily( row.path ) ) {
		if ( member !== row.path && isClaimed( member, claimed ) ) continue;
		await archiveGeneratedArtifact( containedPublicFile( publicRoot, member ), {
			scopeRoot: publicRoot,
			archiveRoot,
			reason: "unclaimed-public-asset"
		} );
	}
}

/*
================
indexClaimReport

Read-only: the published pack index's assets no build owner claims (split
into local-only files a manifest names and unclaimed garbage), with totals
per folder, the expected owners that have no record, and the claimed
assets the index is missing (the pack tail's own files and the loose
font family are not pack members and never count). Nothing moves;
`pnpm assets ledger` prints it and the release packager refuses on
anything but an empty report (verifyIndexClaims).
================
*/
export async function indexClaimReport( index ) {
	const status = await ledgerStatus();
	// Every served path claims as itself: an alias (assetPackAliases.mjs)
	// is published by its group as surely as a member, at its member's size.
	const rows = resolveIndexRows( index );
	const served = indexedPaths( index ).map( publicPath => {
		const row = rows.get( publicPath.toLowerCase() );
		return { path: publicPath, group: row.group, bytes: row.length };
	} );
	const { localOnly, unclaimed } = classify( served, status );
	const indexPaths = new Set( served.map( row => row.path.toLowerCase() ) );
	const missingClaimed = [];
	for ( const [key, spelling] of status.spellings ) {
		if ( PACK_TAIL_PREFIXES.some( prefix => key.startsWith( prefix ) ) || PACK_TAIL_FILES.has( key ) ) continue;
		if ( LOOSE_FILE.test( key ) ) continue;
		if ( isClaimed( spelling, indexPaths ) ) continue;
		missingClaimed.push( spelling );
	}
	missingClaimed.sort( ( left, right ) => compareText( left, right ) );
	return {
		missingOwners: status.missingOwners,
		retiredOwners: status.retiredOwners,
		owners: [ ...status.owners ].map( ( [owner, files] ) => ({ owner, files: files.size }) ),
		localOnly,
		missingClaimed,
		files: unclaimed.length,
		bytes: unclaimed.reduce( ( sum, row ) => sum + row.bytes, 0 ),
		folders: folderTotals( unclaimed ),
		unclaimed
	};
}

/*
================
verifyIndexClaims

The release gate: every expected owner has a record, every asset of a
published pack index is claimed, and every claimed pack-bound asset is
in the index. Returns the problems; empty means the tree holds only
what the current pipeline produces. The last clause is the 2026-11-10
direction: an index that quietly lost claimed paths passes the first
two and ships a thinner world, so the packager refuses it too.
================
*/
export async function verifyIndexClaims( index ) {
	const report = await indexClaimReport( index );
	const problems = report.missingOwners.map( owner => `no publication record for ${owner}` );
	if ( report.localOnly.length > 0 ) {
		problems.push(
			`${report.localOnly.length} packed asset(s) named by a manifest but produced by no current build step, e.g. ` +
				report.localOnly.slice( 0, REPORT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.files > 0 ) {
		problems.push(
			`${report.files} packed asset(s) claimed by no build owner, e.g. ` +
				report.unclaimed.slice( 0, REPORT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.missingClaimed.length > 0 ) {
		problems.push(
			`${report.missingClaimed.length} asset(s) claimed by a build owner but missing from the pack index, e.g. ` +
				report.missingClaimed.slice( 0, REPORT_NAMED ).join( ", " )
		);
	}
	return problems;
}

/*
================
compressedFamily

A public path with its base and every precompressed sidecar of that base
(x.json, x.json.gz, x.json.br, x.json.zst); a path with no sidecar suffix
is its own base. archiveGeneratedArtifact skips members that do not exist.
================
*/
function compressedFamily( publicPath ) {
	const base = publicPath.replace( PRECOMPRESSED, "" );
	return [ base, ...[ ".gz", ".br", ".zst" ].map( suffix => base + suffix ) ];
}

/*
================
folderTotals

Unclaimed rows summed per folder (the first four path segments), largest first.
================
*/
function folderTotals( rows ) {
	const folders = new Map();
	for ( const row of rows ) {
		const folder = row.path.split( "/" ).slice( 0, FOLDER_SEGMENTS ).join( "/" );
		const total = folders.get( folder ) ?? { folder, files: 0, bytes: 0 };
		total.files++;
		total.bytes += row.bytes;
		folders.set( folder, total );
	}
	return [ ...folders.values() ].sort( ( left, right ) => right.bytes - left.bytes );
}
