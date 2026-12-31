/*
===========================================================================

resourceBuildFingerprint.mjs - skip a no-op resource build

A stat-level fingerprint over everything the SRO resource build reads and
writes, so a no-op rebuild can be skipped outright instead of re-verifying
~100k files through the full pipeline (~100s even when nothing changed).

The fingerprint is (path, size, mtimeMs) over:
- <game root>/extracted            the overlay laid over the archives
- the client's .pk2 archives        every native input the build parses
- <rebuild>/scripts/build (+entry) the pipeline code itself, plus every file
  outside it the entries can run (codeStamp.mjs codeClosure: the converter,
  sro_paths.py, scripts/lib), which a change there once skipped past
- SRO_ASSET_PACK_BASELINE's file  the layout baseline a release builds against
- <rebuild>/.generated/client-public       the published browser projection
- external source/codegen files read or written by character asset builders
- what the build reads of the Go server: the sro-evidence exports' bytes
  (serverExportsKey), the overlay data folders and the pet design
plus every build setting's answer (buildSettings.mjs). The skip is for
the whole build, so it cannot know what a lane that replayed or ran a
child would have read: any setting that moves misses it, by name, and
each lane then replays by the settings it read itself. It is recorded only
AFTER a successful build, so it always describes real on-disk state; any
external touch (content, timestamp, add, delete) misses and forces a full
build. Per-root hashes (and, for a directory root, per-folder hashes two
levels down) are persisted with the aggregate, and a miss prints what moved
(movedRoots): "fingerprint miss over 243133 files" alone left a release's
seven-minute rebuild unexplained (#4337). False rebuilds are therefore possible (a pure touch),
silent stale skips are not - short of an actor rewriting bytes while faking
the old mtime, which no build tool here does.

A root marked source (the checkout's own files: scripts, server sources,
survival art) is hashed by content, (path, size, sha256), not by mtime:
a checkout's mtimes say when it was checked out, so every fresh release
worktree moved them and reran every memoized lane on content that had not
changed (release 67b727e6c: all seven, "data survival-art changed"). The
hashes come from a file hash cache of their own, so a stat sweep vouches
for an unchanged file.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { cachedServerExportsKey } from "../char/npcModelRoster.mjs";
import { codeClosure } from "./codeStamp.mjs";
import { openFileHashCache } from "./fileHashCache.mjs";
import { sha256File } from "./hash.mjs";
import { answerDigests, buildSettings, setting } from "../../lib/buildSettings.mjs";
import { readJsonOrUndefined } from "./jsonOut.mjs";
import { writeStateFile } from "./stateFile.mjs";
import { ledgerRoot } from "./publicationLedger.mjs";
import { gitRootLines, gitWorkTreeIdentity, producedTreeLines, publishedTreeLines } from "./treeIdentity.mjs";
import {
	extractedRoot,
	gameArchiveRoot,
	gameRoot,
	generatedRoot,
	nativeMusicRoot,
	publicRoot,
	rebuildRoot,
	serverSourceRoot as serverTree
} from "../world/paths.mjs";
import { ARCHIVE_SUFFIX, GAME_ARCHIVES } from "../../lib/gameTree.mjs";

// The live pack index a release lays its packs out against (build-settings.json).
const PACK_BASELINE_ENV = "SRO_ASSET_PACK_BASELINE";
const PUBLISHED_IDENTITIES_ENV = "SRO_PUBLISHED_IDENTITIES";
// The settings document's kind of a row that names a source (build_env.py).
const SOURCE_KIND = "source";
// A source setting's root label: the setting's name, never its path text.
const SOURCE_ROOT_PREFIX = "source:";
// The Go server tree the overlay roots sit in (world/paths.mjs owns it).
const serverSourceRoot = serverTree();
// Beside the generated tree it describes, so a fresh worktree that reads the
// shared tree finds the last build's fingerprint (generatedRoot.mjs).
const statePath = buildStatePath( "resource-build-fingerprint.json" );

// v13: roots name their identity instead of being walked (treeIdentity.mjs,
// #4337): source roots by git, extracted/ by the variant content ledger,
// the public tree by the publication ledger and the pack manifest, the
// converted images by the converter's manifests.
// v12: the server exports' bytes replace the Go sources behind them (#4337).
// v11: source roots hash by content; rebuild-assets is the image conversion only.
// v10: the effective tomb posture joined the knobs (#2024 follow-up).
// v9: the pet design joined; it moved from scripts/build into the server (#1631).
// v8: the Qin-Shi tomb overlay knob and the enterworld roots joined.
// v7: the code closure and the pack-layout baseline joined the roots.
// v14: every setting's answer and every named source's files replace the env
// knobs and postures.
// v15: a heard build keys only the settings it read (settingsHeard, #5659).
const FINGERPRINT_VERSION = 15;
// A heard read whose setting no longer answers (its row is gone): it
// equals no answer's digest, so the next build misses.
const MISSING_ANSWER = "missing";
const DIRECTORY_CONCURRENCY = 32;
// How deep a directory root's recorded folder hashes go: two levels name
// "public/assets/images" rather than "public", without one row per file.
const MOVED_FOLDER_DEPTH = 2;
// How many moved roots a miss names before it counts the rest.
const MOVED_ROOTS_SHOWN = 12;
// The content hashes of the source roots: their own cache, so the lanes
// keying themselves at once never race the pack builder's.
const SOURCE_HASH_CACHE_PATH = buildStatePath( "source-hash-cache.json" );
// The code closure under the checkout's identity (codeEntriesClosure). The
// file name holds the checkout's name: worktrees share the build state, so
// each checkout keeps one file inside the one code-closure entry
// (state-layout.json).
const CODE_CLOSURE_CACHE_PATH = buildStatePath(
	"code-closure",
	`${createHash( "sha256" ).update( path.resolve( rebuildRoot ) ).digest( "hex" ).slice( 0, 12 )}.json`
);
const CODE_CLOSURE_CACHE_VERSION = 1;

// The entries whose source closure the fingerprint covers beyond scripts/build.
const CODE_ENTRIES = [
	path.join( rebuildRoot, "scripts", "build", "build_sro_resources.mjs" ),
	path.join( rebuildRoot, "scripts", "build", "build_outdoor_world_resources.mjs" )
];

const BUILD_SCRIPTS = "build-scripts";
const CATALOGUE_PREFIX = BUILD_SCRIPTS + "/catalogue/";

const FINGERPRINT_ROOTS = [
	{
		label: "survival-art",
		absolutePath: path.join( rebuildRoot, "docs", "features", "assets", "survival" ),
		source: true
	},
	{
		label: "pet-art",
		absolutePath: path.join( rebuildRoot, "docs", "pet-expansion", "assets" ),
		source: true
	},
	// The overlay laid over the archives: named by the record its producer
	// (the variant build) writes last; a game root's own overlay is walked.
	{ label: "extracted", absolutePath: extractedRoot, produced: true },
	// The archives the game tree reads in place, and the native client's
	// converted music a variant's music lookup falls back to.
	...GAME_ARCHIVES.map( name => ({
		label: `archive-${name.toLowerCase()}`,
		absolutePath: path.join( gameArchiveRoot, `${name}${ARCHIVE_SUFFIX}` )
	}) ),
	{ label: "native-music", absolutePath: nativeMusicRoot },
	{ label: "client-executable", absolutePath: path.join( gameRoot, "SRO_Client.exe" ) },
	// The effects builder checks the archive itself against its evidence.
	{ label: "particle-archive", absolutePath: path.join( gameRoot, "Particles.pk2" ) },
	{
		// The sro-evidence exports (rosters, unique nests) as bytes, not the
		// Go sources behind them: keyed on all of internal/game/world, any
		// server change there rebuilt every step, though no export moved
		// (r204m2: about seven minutes, #4337).
		label: "server-exports",
		key: "serverExports"
	},
	{
		// The monster overlay TSV the character bake reads with SRO_QINSHI_TOMB on.
		label: "server-monster-data",
		absolutePath: path.join( serverSourceRoot, "internal", "game", "world", "monster", "data" ),
		source: true
	},
	{
		// The skill overlay TSV the skill bake reads with SRO_QINSHI_TOMB on.
		label: "server-enterworld",
		absolutePath: path.join( serverSourceRoot, "internal", "game", "enterworld", "data" ),
		source: true
	},
	{
		// The teleportlink overlay TSV the teleport bake reads with SRO_QINSHI_TOMB on.
		label: "server-action-data",
		absolutePath: path.join( serverSourceRoot, "internal", "game", "action", "data" ),
		source: true
	},
	{
		// The pet design the pet gear rows read (portItemRows.mjs).
		label: "server-pet-design",
		absolutePath: path.join( serverSourceRoot, "internal", "game", "companion", "petdesign.json" ),
		source: true
	},
	{ label: BUILD_SCRIPTS, absolutePath: path.join( rebuildRoot, "scripts", "build" ), source: true },
	{
		label: "build-entry",
		absolutePath: path.join( rebuildRoot, "scripts", "build", "build_sro_resources.mjs" ),
		source: true
	},
	{
		label: "outdoor-entry",
		absolutePath: path.join( rebuildRoot, "scripts", "build", "build_outdoor_world_resources.mjs" ),
		source: true
	},
	{ label: "lock-helper", absolutePath: path.join( rebuildRoot, "scripts", "lib", "rebuildLock.mjs" ), source: true },
	// Named by the publication ledger (publishedTreeLines).
	{ label: "public", absolutePath: publicRoot, published: true }
];

// The retail and converted inputs every lane may read (laneMemo.mjs): not
// the code, not the public tree, and not the server sources, which only
// the NPC lane's roster export runs (serverRosterRoots).
const DATA_ROOT_LABELS = new Set( [
	"extracted",
	...GAME_ARCHIVES.map( name => `archive-${name.toLowerCase()}` ),
	"native-music",
	"client-executable",
	"particle-archive",
	"rebuild-assets",
	"survival-art",
	"pet-art"
] );

/*
================
hashRoots

The hash over the given roots, absent ones included: (path, size, mtime)
per file, or (path, size, sha256) for a source root. hashes is the
source hash cache (tests pass their own); by default the build state's.
================
*/
export async function hashRoots( roots, hashes = undefined ) {
	const hash = createHash( "sha256" );
	hashes ??= await sourceHashes();
	for ( const root of roots ) {
		const rootLines = [];
		await collectRoot( root, rootLines, hashes );
		rootLines.sort();
		hash.update( `${root.label}\n${hashFingerprintLines( rootLines )}\n` );
	}
	await hashes.save();
	return hash.digest( "hex" );
}

/*
================
folderHashes

A directory root's sorted fingerprint lines ("<label>/<path>|size|stamp"),
hashed per folder or file depth levels inside it (one by default), as
"<label>/<name>"; a file above that depth is its own entry. An identity
root's lines ("<label>|ledger/<owner>.json|sha", "<label>|pack/<name>|..",
treeIdentity.mjs) group the same way by their second field, so a miss
names the ledger entry or pack that moved: until 2026-12-04 the public
tree had no entries and a miss said only "moved: public" (a rehearsal's
asset build spent 694 s with nothing to name, ops #625).
================
*/
export function folderHashes( label, lines, depth = 1 ) {
	const folders = new Map();
	for ( const line of lines ) {
		const name = entryName( label, line, depth );
		if ( name === null ) continue;
		if ( !folders.has( name ) ) folders.set( name, [] );
		folders.get( name ).push( line );
	}
	return Object.fromEntries(
		[ ...folders ].map( ( [name, rows] ) => [ `${label}/${name}`, hashFingerprintLines( rows ) ] )
	);
}

/*
================
entryName

The entry a fingerprint line belongs to inside its root, its first depth
path segments: after "<label>/" for a walked root, the second field after
"<label>|" for an identity root. Null for another root's line.
================
*/
function entryName( label, line, depth ) {
	if ( !line.startsWith( label + "/" ) && !line.startsWith( label + "|" ) ) return null;
	return line.slice( label.length + 1 ).split( "|", 1 )[0].split( "/" ).slice( 0, depth ).join( "/" );
}

/*
================
dataRootsHash

The stat hash of each data root, by label, and of each top folder (or
file) inside a directory root, as "<label>/<name>", so a lane that runs
says which folder moved: "data extracted changed" alone hid that the
asset build's own optional-teleport import rewrote one file under
extracted/ on every run, rerunning all three lanes (#4337).
================
*/
export async function dataRootsHash() {
	const hashes = {}, files = await sourceHashes();
	for ( const root of FINGERPRINT_ROOTS.filter( root => DATA_ROOT_LABELS.has( root.label ) ) ) {
		// One walk: the root's hash as hashRoots( [ root ] ) gives it.
		const lines = [];
		await collectRoot( root, lines, files );
		lines.sort();
		hashes[root.label] = createHash( "sha256" ).update( `${root.label}\n${hashFingerprintLines( lines )}\n` )
			.digest( "hex" );
		Object.assign( hashes, folderHashes( root.label, lines ) );
	}
	await files.save();
	return hashes;
}

/*
================
computeResourceBuildFingerprint

keys names the functions behind the key roots (a root hashed from a
function's output rather than from files); tests pass their own so no
Go tool runs. select, when given, keeps only the roots it accepts, and
codeRoots false leaves out the build entries' code closure (walking it
costs about 4 s): a test of how the parts combine (a baseline, an
exports key, a source) reads a few roots instead of the whole tree's
147,000 files. The build passes neither.
================
*/
export async function computeResourceBuildFingerprint(
	keys = { serverExports: cachedServerExportsKey },
	{ select = undefined, codeRoots = true } = {}
) {
	const startedAt = performance.now();
	const lines = [];
	const roots = [];
	const hashes = await sourceHashes();

	const every = [ ...FINGERPRINT_ROOTS, ...(await dynamicRoots( codeRoots )) ];
	for ( const root of select ? every.filter( select ) : every ) {
		const rootLines = [];
		if ( root.key ) rootLines.push( `${root.label}|key|${await keys[root.key]()}` );
		else await collectRoot( root, rootLines, hashes );
		rootLines.sort();
		lines.push( ...rootLines );
		// A key root is one line: its label already says what moved.
		const folders = root.key ? {} : folderHashes( root.label, rootLines, MOVED_FOLDER_DEPTH );
		roots.push( {
			label: root.label,
			hash: hashFingerprintLines( rootLines ),
			fileCount: rootLines.length,
			...(Object.keys( folders ).length > 0 ? { folders } : {})
		} );
	}

	await hashes.save();
	lines.sort();

	const hash = createHash( "sha256" );
	hash.update( `v${FINGERPRINT_VERSION}\n` );
	for ( const line of lines ) {
		hash.update( line );
		hash.update( "\n" );
	}

	return {
		hash: hash.digest( "hex" ),
		fileCount: lines.length,
		settings: answerDigests(),
		roots,
		elapsedMs: Math.round( performance.now() - startedAt )
	};
}

/*
================
movedRoots

What a miss moved, against the recorded fingerprint: each setting read
whose answer moved, each root that changed, appeared or went, and for a
changed directory root the recorded folders that moved instead of the
whole root. A record without a root's folders (a recorder that predates
them) names less, never wrongly: the root alone.
================
*/
export function movedRoots( recorded, current ) {
	const moved = [];
	moved.push( ...movedSettings( recorded, current ) );
	const before = new Map( (recorded.roots ?? []).map( ( root ) => [ root.label, root ] ) );
	for ( const root of current.roots ) {
		const old = before.get( root.label );
		before.delete( root.label );
		if ( old === undefined ) {
			moved.push( `${root.label} (new)` );
			continue;
		}
		if ( old.hash === root.hash ) continue;
		const folders = movedFolders( old.folders, root.folders );
		moved.push( ...(folders.length > 0 ? folders : [ root.label ]) );
	}
	for ( const label of before.keys() ) moved.push( `${label} (gone)` );
	return moved;
}

/*
================
movedFolders

The folder names whose hash differs between two recorded folder maps,
either side's extra names included; none when either map is missing.
================
*/
function movedFolders( before, after ) {
	if ( before === undefined || after === undefined ) return [];
	const names = new Set( [ ...Object.keys( before ), ...Object.keys( after ) ] );
	return [ ...names ].filter( ( name ) => before[name] !== after[name] ).sort();
}

/*
================
describeMovedRoots

movedRoots as one log phrase, the first MOVED_ROOTS_SHOWN named and the
rest counted.
================
*/
export function describeMovedRoots( moved ) {
	if ( moved.length === 0 ) return "nothing recorded moved";
	const shown = moved.slice( 0, MOVED_ROOTS_SHOWN ).join( ", " );
	const rest = moved.length - MOVED_ROOTS_SHOWN;
	return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/*
================
packBaselineRoot

The pack-layout baseline (SRO_ASSET_PACK_BASELINE) as a fingerprint root,
hashed by content as the source roots are. The release road fetches the
live manifest into this file on every run, so its mtime moves even when the
live packs have not; compared by stat, that rewrite rebuilt every lane (353 s
on the #4337 bench after a test-only change, "moved: pack-baseline").
================
*/
export function packBaselineRoot( baseline ) {
	return { label: "pack-baseline", absolutePath: path.resolve( baseline ), source: true };
}

/*
================
dynamicRoots

The code closure of the build entries (each file its own root, so a miss
names it), every named source (sourceRoots) and the pack-layout baseline
when one is set.
================
*/
async function dynamicRoots( withCode = true ) {
	const files = new Set( withCode ? await codeEntriesClosure() : [] );
	const roots = [ ...files ].sort().map( ( absolutePath ) => ({
		label: `code:${path.relative( rebuildRoot, absolutePath ).split( path.sep ).join( "/" )}`,
		absolutePath,
		source: true
	}) );
	roots.push( ...sourceRoots() );
	const baseline = setting( PACK_BASELINE_ENV );
	if ( baseline ) roots.push( packBaselineRoot( baseline ) );
	return roots;
}

/*
================
sourceRoots

Each named source setting (a client folder, a database, a font face) as
a root under its name, keyed by its files' size and mtime. The settings
part answers a source only as named, so that a path's spelling never
misses the skip; the files it names are keyed here instead, wherever
they sit. The small identity pin travels with the freeze. Read its bytes
even when a checkout preserves its size and timestamp (ops #625). The
pack baseline has its own root (packBaselineRoot).
================
*/
function sourceRoots() {
	const { values, kinds } = buildSettings();
	const named = Object.keys( kinds ).filter( name =>
		kinds[name] === SOURCE_KIND && values[name] && name !== PACK_BASELINE_ENV
	);
	return named.sort().map( name => ({
		label: SOURCE_ROOT_PREFIX + name,
		contentFile: name === PUBLISHED_IDENTITIES_ENV,
		absolutePath: path.resolve( rebuildRoot, values[name] )
	}) );
}

/*
================
codeEntriesClosure

The code closure of CODE_ENTRIES, memoised under the checkout's git
identity (gitWorkTreeIdentity): the closure is a function of the
checkout's sources alone, and walking it read every module on each call
(0.85 s of a 1.25 s warm fingerprint, #4337). Outside a git work tree it
is walked every time.
================
*/
async function codeEntriesClosure() {
	const walk = async () => {
		const files = new Set();
		for ( const entry of CODE_ENTRIES ) {
			for ( const file of await codeClosure( entry ) ) files.add( file );
		}
		return [ ...files ].sort();
	};
	const identity = await gitWorkTreeIdentity( rebuildRoot );
	if ( identity === null ) return walk();
	const recorded = await readJsonOrUndefined( CODE_CLOSURE_CACHE_PATH );
	if (
		recorded?.version === CODE_CLOSURE_CACHE_VERSION && recorded.identity === identity &&
		Array.isArray( recorded.files )
	) {
		return recorded.files.map( file => path.join( rebuildRoot, file ) );
	}
	const files = await walk();
	const relative = files.map( file => path.relative( rebuildRoot, file ).split( path.sep ).join( "/" ) );
	await writeStateFile(
		CODE_CLOSURE_CACHE_PATH,
		`${JSON.stringify( { version: CODE_CLOSURE_CACHE_VERSION, identity, files: relative } )}
`
	);
	return files;
}

/*
================
readRecordedFingerprint
================
*/
export async function readRecordedFingerprint() {
	const recorded = await readJsonOrUndefined( statePath );
	if ( recorded?.version === FINGERPRINT_VERSION && typeof recorded.hash === "string" ) {
		return recorded;
	}
	return null;
}

/*
================
writeRecordedFingerprint
================
*/
export async function writeRecordedFingerprint( fingerprint ) {
	const payload = `${
		JSON.stringify(
			{
				comment: "Stat fingerprint of the SRO resource build's inputs and outputs, written after a " +
					"successful build by scripts/build/build_sro_resources.mjs. When the current tree matches, " +
					"the build is skipped; delete this file or set SRO_FORCE_RESOURCE_BUILD=1 to force.",
				version: FINGERPRINT_VERSION,
				hash: fingerprint.hash,
				fileCount: fingerprint.fileCount,
				settings: fingerprint.settings,
				...(fingerprint.settingsHeard ? { settingsHeard: true } : {}),
				roots: fingerprint.roots,
				recordedAt: new Date().toISOString()
			},
			null,
			2
		)
	}\n`;
	await writeStateFile( statePath, payload );
}

/*
================
movedSettings

The reads whose digest differs between a recorded fingerprint's settings
and the current answers, as "setting <read>". A record whose build heard
its reads (settingsHeard, heardSettingsPart) compares those reads alone,
a read that no longer answers included: a row nothing read moves nothing
(#5659). Any other record compares every read either side holds.
================
*/
function movedSettings( recorded, current ) {
	const was = recorded.settings ?? {};
	const reads = recorded.settingsHeard === true ?
		Object.keys( was ) :
		[ ...new Set( [ ...Object.keys( was ), ...Object.keys( current.settings ) ] ) ];
	return reads.sort().filter( read => was[read] !== current.settings[read] ).map( read => `setting ${read}` );
}

/*
================
heardSettingsPart

The fingerprint a heard build records (build_sro_resources.mjs, through
heardSettings.mjs hearBuild): its settings narrowed to the reads it heard,
each by its answer, and marked settingsHeard. A build whose account is
partial (unheard: a child with no sink, a lane keyed on every answer)
keeps every answer, as before.
================
*/
export function heardSettingsPart( fingerprint, { settings, unheard } ) {
	if ( unheard ) return fingerprint;
	const heard = Object.fromEntries( settings.map( read => [ read, fingerprint.settings[read] ?? MISSING_ANSWER ] ) );
	return { ...fingerprint, settings: heard, settingsHeard: true };
}

/*
================
settingsMoved

Whether any setting answers otherwise than the recorded fingerprint
says, or is new or gone: a miss even when every root holds.
================
*/
export function settingsMoved( recorded, current ) {
	return movedSettings( recorded, current ).length > 0;
}

/*
================
hashFingerprintLines
================
*/
function hashFingerprintLines( lines ) {
	const hash = createHash( "sha256" );
	for ( const line of lines ) {
		hash.update( line );
		hash.update( "\n" );
	}
	return hash.digest( "hex" );
}

/*
================
sourceHashes

The source roots' hash cache, opened once per process and shared by every
caller (the lanes key themselves concurrently; each save writes the whole
in-memory set atomically).
================
*/
let sourceHashCache;
function sourceHashes() {
	sourceHashCache ??= openFileHashCache( SOURCE_HASH_CACHE_PATH );
	return sourceHashCache;
}

/*
================
fileLine

One file's line: its size and mtime, or its size and content hash for a
source root.
================
*/
async function fileLine( name, filePath, fileStat, source, hashes ) {
	const stamp = source ? await hashes.hashFile( filePath, fileStat ) : fileStat.mtimeMs;
	return `${name}|${fileStat.size}|${stamp}`;
}

/*
================
collectRoot

A root's lines; a root with parts collects only those entries below it,
each named under the root's label.
================
*/
async function collectRoot( root, lines, hashes ) {
	if ( root.label !== BUILD_SCRIPTS ) return collectAll( root, lines, hashes );

	// The website catalogue consumes the finished package. Its encoders
	// cannot change the resources it reads. Limit this exception to the
	// broad script sweep, keeping every actual code dependency separately.
	const scripts = [];
	await collectAll( root, scripts, hashes );
	lines.push( ...scripts.filter( line => !line.startsWith( CATALOGUE_PREFIX ) ) );
}

/*
================
collectAll

Collect the same line format from git metadata and unpacked sources.
================
*/
async function collectAll( root, lines, hashes ) {
	if ( root.parts ) {
		for ( const part of root.parts ) {
			const entry = { label: `${root.label}/${part}`, absolutePath: path.join( root.absolutePath, part ) };
			await collectRoot( { ...entry, source: root.source }, lines, hashes );
		}
		return;
	}
	const named = await namedLines( root );
	if ( named !== null ) {
		lines.push( ...named );
		return;
	}
	let rootStat;
	try {
		rootStat = await stat( root.absolutePath );
	} catch {
		// An absent root is itself part of the state (e.g. no Media_extracted
		// checkout): record the absence so its appearance invalidates the skip.
		lines.push( `${root.label}|<absent>` );
		return;
	}

	if ( rootStat.isFile() ) {
		if ( root.contentFile ) {
			lines.push( `${root.label}|sha256|${await sha256File( root.absolutePath )}` );
		} else {
			lines.push( await fileLine( root.label, root.absolutePath, rootStat, root.source, hashes ) );
		}
		return;
	}

	await walkDirectory( root, lines, hashes );
}

/*
================
namedLines

A root's lines from the owner of its identity (treeIdentity.mjs), or null
when none can name it and the root is walked: a source root outside a git
work tree, a produced tree without its producer's record.
================
*/
async function namedLines( root ) {
	if ( root.source ) return gitRootLines( root );
	if ( root.produced ) return producedTreeLines( root );
	if ( root.published ) {
		return publishedTreeLines( root, {
			ledgerRoot: ledgerRoot(),
			assetsRoot: path.join( root.absolutePath, "assets" )
		} );
	}
	return null;
}

/*
================
walkDirectory

Parallel breadth-first walk: directories are read DIRECTORY_CONCURRENCY at a
time and every file is stat()ed. On Windows each stat is a slow syscall, so the
fan-out is what keeps ~120k files in the low seconds instead of half a minute.
================
*/
async function walkDirectory( root, lines, hashes ) {
	const rootPath = root.absolutePath;
	const pending = [ rootPath ];

	while ( pending.length > 0 ) {
		const batch = pending.splice( 0, DIRECTORY_CONCURRENCY );
		const results = await Promise.all(
			batch.map( async ( directory ) => {
				const entries = await readdir( directory, { withFileTypes: true } ).catch( () => [] );
				const subdirectories = [];
				const files = [];
				for ( const entry of entries ) {
					if ( entry.isSymbolicLink() ) {
						continue;
					}
					const absolutePath = path.join( directory, entry.name );
					if ( entry.isDirectory() ) {
						subdirectories.push( absolutePath );
					} else if ( entry.isFile() ) {
						files.push( absolutePath );
					}
				}
				const statted = await Promise.all(
					files.map( async ( filePath ) => {
						try {
							const fileStat = await stat( filePath );
							const relativePath = path.relative( rootPath, filePath ).split( path.sep ).join( "/" );
							return await fileLine(
								`${root.label}/${relativePath}`,
								filePath,
								fileStat,
								root.source,
								hashes
							);
						} catch {
							return null;
						}
					} )
				);
				return { subdirectories, statted };
			} )
		);

		for ( const result of results ) {
			pending.push( ...result.subdirectories );
			for ( const line of result.statted ) {
				if ( line !== null ) {
					lines.push( line );
				}
			}
		}
	}
}
