/*
===========================================================================

publicationLedger.mjs - which build owner produced each public asset

The incremental build reuses whatever is on disk, so a file an older
pipeline wrote (a PNG a newer builder now ships as .texture, a family that
moved) stays in the public tree and the pack sweep would ship it forever.
The ledger closes that gap: every process that publishes into
client-public/assets claims the files it wrote OR kept this run, and the
pack tail soft-archives every swept file no owner claimed before packing,
and the release packager refuses an index with unclaimed assets, or with
claimed assets missing from it. Those readers of the committed records
live in publicationAudit.mjs; this module records the claims.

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
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLIENT_PUBLIC_ROOT, generatedPath } from "../../lib/generatedRoot.mjs";
import { PUBLISH_FAMILIES, REFRESH_FAMILIES } from "../../tasks/assets.mjs";
import { isGzipPrimaryJson } from "../world/constants.mjs";
import { GZIP_SUFFIX } from "./compressionUtils.mjs";
import { detachedString, namedPublicPaths, processNamedPathsLedger } from "./namedPathsLedger.mjs";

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
export const RECORD_SUFFIX = ".json";
const TEMPORARY_SUFFIX = ".tmp";
// How many paths a refused commit names before it stops.
const REFUSED_NAMED = 3;
// A precompressed sibling of a public file: claimed with the file it
// was made from (isClaimed).
export const PRECOMPRESSED = /\.(?:gz|br|zst)$/;
const ASSETS_ROOT = path.join( CLIENT_PUBLIC_ROOT, "assets" );
// The pack tail owns everything under packs/ and the web manifests itself.
const PACK_TAIL_PREFIXES = [ "/assets/packs/" ];
const PACK_TAIL_FILES = new Set( [ "/assets/manifest.json" ] );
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
ownedByPackTail

Whether a public path is the pack tail's own output (the packs and the
web manifest), which no build owner claims.
================
*/
export function ownedByPackTail( publicPath ) {
	return PACK_TAIL_FILES.has( publicPath ) || PACK_TAIL_PREFIXES.some( prefix => publicPath.startsWith( prefix ) );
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
	return ownedByPackTail( publicPath ) ? null : publicPath;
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

/*
================
claimKeptPublicPaths

/assets/... paths a replayed lane memo record claims (laneMemo.mjs): the
whole claim set its run made, references included, so nothing is walked.
Each is kept as its owner's last committed output, so the commit checks
its size against that record instead of hashing it again. Claimed with
claimPublicPaths, a replayed outdoor pass would hash its 17,000 outputs
on every commit to learn they had not moved.
================
*/
export function claimKeptPublicPaths( publicPaths ) {
	if ( !current ) return;
	for ( const claimed of publicPaths ) {
		const absolutePath = path.join( CLIENT_PUBLIC_ROOT, claimed.replace( /^\/+/, "" ) );
		claimPublicFile( absolutePath );
		const key = toPublicPath( absolutePath )?.toLowerCase();
		if ( !key ) continue;
		if ( !current.digests.has( key ) ) current.digests.set( key, KEPT );
		current.walked.add( key );
	}
}

// namedPublicPaths and detachedString live with the ledger that remembers its answers.
export { detachedString, namedPublicPaths };

/*
================
committedDigests

Replay and final publication compare with the same prior owner record.
================
*/
function committedDigests( previous ) {
	return new Map(
		Object.entries( previous?.digests ?? {} ).map( ( [file, digest] ) => [ file.toLowerCase(), digest ] )
	);
}

/*
================
uncommittedOutput

A completed lane can have recorded new bytes just before a later lane
failed. Such outputs cannot be kept as the previous publication. Rerun
their producer now, before packing. This only rules out replay: commit
still checks the actual bytes of every kept file after an interruption.
================
*/
export async function uncommittedOutput( outputs ) {
	const run = current;
	if ( !run?.interrupted || run.vouched || !outputs?.length ) return undefined;
	const file = path.join( ledgerRoot(), `${run.owner}${RECORD_SUFFIX}` );
	run.previousDigests ??= readOwner( file ).then( committedDigests );
	const previous = await run.previousDigests;
	// With no baseline the ledger alone decides the first publication.
	if ( !previous.size ) return undefined;
	for ( const [name, digest] of outputs ) {
		if ( previous.get( name.toLowerCase() )?.[0] !== digest ) return name;
	}
	return undefined;
}

/*
================
commitPublication

Writes the open owner's record and closes it. A complete run replaces the
previous record; a partial run merges into it. A refusal throws an error
whose refused field lists the kept outputs that are not their committed
bytes, so the caller can drop the replay records that kept them
(laneMemo.mjs forget): the message says "rerun their builders", and a
replayed lane has no running marker to make that happen on its own.

A refused commit still records what the run proved (every other file's
digest; a refused file keeps its last committed one) and leaves the
dirty marker, so the next run hashes its kept files against those
digests. Until 2026-12-05 a refusal recorded nothing: the outputs the
run's other lanes had just written correctly were never committed, those
lanes' replay records stood, and the next build refused them in turn,
one failed asset build per lane (a release rehearsal refused 14 icons,
then 137 avatar models on the rerun).
================
*/
export async function commitPublication() {
	if ( !current ) throw new Error( "No open publication" );
	const run = current;
	const { owner, complete, files } = run;
	current = null;
	const target = path.join( ledgerRoot(), `${owner}${RECORD_SUFFIX}` );
	const previous = await readOwner( target );
	const recorded = committedDigests( previous );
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
		// The marker stays: the next run of this owner reruns their builders
		// and checks every kept file against what this run proved.
		for ( const file of refused ) {
			const committed = recorded.get( file.toLowerCase() );
			if ( committed ) written[file] = committed;
		}
		await writeRecord( target, { owner, files: merged, digests: written } );
		const message =
			`Publication ${owner} keeps ${refused.length} output(s) that are not its last committed bytes ` +
			`(${refused.slice( 0, REFUSED_NAMED ).join( ", " )}${
				refused.length > REFUSED_NAMED ? ", ..." : ""
			}): rerun their builders`;
		throw Object.assign( new Error( message ), { refused } );
	}
	await writeRecord( target, { owner, files: merged, digests: written } );
	await rm( dirtyMarker( owner ), { force: true } );
	return { owner, files: merged.size, hashed };
}

/*
================
writeRecord

Replaces an owner's record at target with its files and digests, through
a temporary file so a reader never sees half of one.
================
*/
async function writeRecord( target, { owner, files, digests } ) {
	await mkdir( ledgerRoot(), { recursive: true } );
	const temporary = `${target}.${process.pid}${TEMPORARY_SUFFIX}`;
	const record = {
		format: LEDGER_FORMAT,
		version: LEDGER_VERSION,
		owner,
		files: [ ...files ].sort(),
		digests
	};
	await writeFile( temporary, JSON.stringify( record ) );
	await rename( temporary, target );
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
	return storedFile( publicPath, async ( file ) => (await stat( file )).size );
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
storedFile

read( file ) over the file that holds a claimed path's bytes, or null when
there is none: the path itself, else for a gzip-primary .json (world/
constants.mjs isGzipPrimaryJson) its .json.gz. A kept object index names
its meshes by their .json path while the disk holds only the .json.gz;
read at the bare path, the 10,995 meshes were recorded with no digest, and
a replayed outdoor lane, which claims every output kept, was refused at
every commit ("keeps 10995 output(s) that are not its last committed
bytes", ops #625 rehearsals 10 and 11 of r-d1532a7a0).
================
*/
async function storedFile( publicPath, read ) {
	const file = publicFilePath( publicPath );
	const forms = isGzipPrimaryJson( publicPath ) ? [ file, file + GZIP_SUFFIX ] : [ file ];
	for ( const form of forms ) {
		const result = await read( form ).catch( absentAsNull );
		if ( result !== null ) return result;
	}
	return null;
}

/*
================
absentAsNull

A file that is not there is an answer; any other fault is thrown on.
================
*/
function absentAsNull( error ) {
	if ( error?.code !== "ENOENT" ) throw error;
	return null;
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
	return storedFile( publicPath, async ( file ) => digestOf( await readFile( file ) ) );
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
export async function currentOwnerClaims() {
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
export async function referencedFiles( spellings, seen = new Set( spellings.keys() ) ) {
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
