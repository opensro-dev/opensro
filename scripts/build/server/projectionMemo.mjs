/*
===========================================================================

projectionMemo.mjs - keep the server game-data projection when nothing it
read changed

The projection (buildServerGameDataBundle.mjs) is a pure function of the
files it reads and the code that runs it: the textdata, the world region
bundles, the navmesh tables, the overlays. Its manifest also names the
data version and the source revision, so every commit changes the manifest
and the archive, but not one projected file. Run 9 spent 56 s rebuilding
6,369 identical files (#5204 item 10).

After a run, the record holds, per output root:
- code: what projectServerTree and describeProjectionFiles reach
  (codeStamp.mjs exportsCodeHash);
- reads: every path the tree's build read, listed or probed, and every
  build setting it read (buildSettings.mjs), with its digest
  (graph/readDigests.mjs), outside the temporary tree it wrote;
- files: the manifest's file list, and each output file's size and
  mtime as published.
The reads' digests come from the build's one hash cache
(shared/fileHashCache.mjs, opened at its shared file): the memo keeps
records, never a hash cache file of its own (#5038 step 4).
The next build keeps the published tree while all three hold and the
output folder holds exactly those files: it writes only the new manifest
and the archive. Anything else runs the projection and says which part
moved. A tree whose build started a child process or a worker read what
the scope cannot see, and is never recorded.

A record is kept while its output root is built: each build marks its own
record used and sweeps the others once idle (cacheRetention.mjs, #5038),
so a staging or throwaway root does not leave its record forever.

===========================================================================
*/
import { withFlagWarArchive } from "../shared/flagWarLayout.mjs";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { movedRead, readDigests } from "../graph/readDigests.mjs";
import { LISTED } from "../graph/reads.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { exportsCodeHash } from "../shared/codeStamp.mjs";
import { openFileHashCache } from "../shared/fileHashCache.mjs";
import { readJsonOrUndefined } from "../shared/jsonOut.mjs";
import { removeIdleEntries } from "../shared/cacheRetention.mjs";
import { writeStateJson } from "../shared/stateFile.mjs";

const MEMO_FORMAT = "sro-server-projection-memo";
// v2: the settings it read replace the build knobs' hash.
const MEMO_VERSION = 2;
const MEMO_ROOT = buildStatePath( "server-projection-memo" );
// The module whose exports build the projected tree and describe it.
const PROJECTION_MODULE = fileURLToPath( new URL( "./buildServerGameDataBundle.mjs", import.meta.url ) );
const PROJECTION_EXPORTS = [ "projectServerTree", "describeProjectionFiles" ];
// The archive consumes the published tree only after the projection is
// complete. Its compressor cannot affect a projected file. The archive is
// regenerated and validated independently even on a projection hit.
const ARCHIVE_WRITER = fileURLToPath( new URL( "./serverGameDataArchive.mjs", import.meta.url ) );
// Output stats taken at once.
const STAT_CONCURRENCY = 64;
// The file every run rewrites: the manifest names the version and revision.
const MANIFEST_NAME = "manifest.json";

/*
================
projectionKey

The code part of the record, computed once per build.
================
*/
export async function projectionKey() {
	const seeds = [ { file: PROJECTION_MODULE, names: PROJECTION_EXPORTS } ];
	const code = await exportsCodeHash( seeds, undefined, [ ARCHIVE_WRITER ] );
	// The later route lives outside the base game tree tracked by the memo.
	const route = withFlagWarArchive( tree => tree.read( "Data/navmesh/AINavData_32777.DAT" ) );
	return { code: route ? createHash( "sha256" ).update( code ).update( route ).digest( "hex" ) : code };
}

/*
================
recordPath

One record per output root: the hub's tree and a release staging keep
their own.
================
*/
function recordPath( outputRoot, memoRoot ) {
	const name = createHash( "sha256" ).update( path.resolve( outputRoot ).toLowerCase() ).digest( "hex" );
	return path.join( memoRoot, name + ".json" );
}

/*
================
keptProjection

{ files } of the published tree when the record holds, else { why }: the
part that moved, for the build's log. memoRoot names another record
folder (tests).
================
*/
export async function keptProjection( outputRoot, key, listing, memoRoot = MEMO_ROOT ) {
	const record = await readJsonOrUndefined( recordPath( outputRoot, memoRoot ) );
	if ( record?.format !== MEMO_FORMAT || record.version !== MEMO_VERSION ) return { why: "no record" };
	if ( record.code !== key.code ) return { why: "code changed" };
	const hashCache = await openFileHashCache();
	const moved = await movedRead( record.reads, hashCache );
	await hashCache.save();
	if ( moved ) return { why: "read changed: " + moved };
	const strays = strayOutputs( record.files, listing );
	if ( strays ) return { why: "output folder changed: " + strays };
	const edited = await movedOutput( outputRoot, record.signatures );
	if ( edited ) return { why: "output changed: " + edited };
	return { files: record.files };
}

/*
================
strayOutputs

The first file the folder and the record disagree on (listing is the
published tree's relative paths, the manifest excluded), or undefined.
================
*/
function strayOutputs( files, listing ) {
	const recorded = new Set( files.map( file => file.path ) );
	const present = new Set( listing );
	return listing.find( name => !recorded.has( name ) ) ?? files.find( file => !present.has( file.path ) )?.path;
}

/*
================
movedOutput

The first output whose size or mtime is not the recorded one, or
undefined: an output edited since it was published is rebuilt.
================
*/
async function movedOutput( outputRoot, signatures ) {
	const now = await outputSignatures( outputRoot, signatures.map( ( [name] ) => name ) );
	const index = now.findIndex( ( [, size, mtimeMs], at ) =>
		size !== signatures[at][1] || mtimeMs !== signatures[at][2]
	);
	return index < 0 ? undefined : signatures[index][0];
}

/*
================
outputSignatures

[relativePath, size, mtimeMs] for each published file, in the order given.
================
*/
async function outputSignatures( outputRoot, names ) {
	return mapWithConcurrency( names, STAT_CONCURRENCY, async name => {
		const info = await stat( path.join( outputRoot, ...name.split( "/" ) ) ).catch( () => null );
		return info ? [ name, info.size, info.mtimeMs ] : [ name, -1, -1 ];
	} );
}

/*
================
treeReads

The reads that describe the inputs: those inside the temporary tree the
run wrote (and published away) are its outputs, not its inputs.
================
*/
export function treeReads( reads, temporaryRoot ) {
	const inside = path.resolve( temporaryRoot ).toLowerCase() + path.sep;
	return [ ...reads ].filter( entry => {
		const file = entry.startsWith( LISTED ) ? entry.slice( LISTED.length ) : entry;
		const resolved = path.resolve( file ).toLowerCase();
		return resolved + path.sep !== inside && !resolved.startsWith( inside );
	} );
}

/*
================
recordProjection

Writes the record after a run that published outputRoot: the reads'
digests now, and the published files' signatures.
================
*/
export async function recordProjection( outputRoot, key, { reads, files }, memoRoot = MEMO_ROOT ) {
	const hashCache = await openFileHashCache();
	const digests = await readDigests( reads, hashCache );
	await hashCache.save();
	const names = files.map( file => file.path ).filter( name => name !== MANIFEST_NAME );
	await writeStateJson( recordPath( outputRoot, memoRoot ), {
		format: MEMO_FORMAT,
		version: MEMO_VERSION,
		code: key.code,
		reads: digests,
		files,
		signatures: await outputSignatures( outputRoot, names )
	} );
}

/*
================
sweepProjectionRecords

Marks outputRoot's record used and removes every other record idle past
the shared retention (cacheRetention.mjs). The folder holds records
only, so every .json but the caller's own is sweepable. Returns the
removed names.
================
*/
export async function sweepProjectionRecords( outputRoot, memoRoot = MEMO_ROOT, now = Date.now() ) {
	const own = path.basename( recordPath( outputRoot, memoRoot ) );
	return removeIdleEntries( memoRoot, {
		accept: name => name.endsWith( ".json" ),
		keep: name => name === own,
		touchKept: true,
		now
	} );
}
