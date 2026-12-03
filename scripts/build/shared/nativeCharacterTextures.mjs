/*
===========================================================================

nativeCharacterTextures.mjs - shared native mip publication for character images

Material owners resolve retail paths before calling this module. DXT1/3/5
sources use the existing D3DX generator, while other authored image formats
keep the PNG route. Every authored compressed mip is checked byte-for-byte;
only the absent suffix may be generated. The outer build owns the asset lock.

A warm build generates nothing, but confirming that read every DDJ under
the data root and every cached entry it maps to, and validated each pair
again. The verdict belongs to the bytes, so it is kept by content hash, as
worldSkyFiles.mjs keeps its sky verdicts: a hash cache of its own gives a
file's sha256 from a stat, and the ledger maps a DDJ's sha256 to "not a
compressed source" or "validated against the entry with this sha256". A
DDJ is read only when its hash or verdict is unknown or its entry moved.
The ledger is void when the generators or this module's code change, and
a portable entry on Windows is always read, since D3DX may replace it.
SRO_BUILD_HASH_CACHE=0 reads everything, as before.

A source whose stat moved but whose bytes did not (a re-extraction, a copy,
a fresh checkout of the same archive) keeps its verdict once its bytes are
read: the verdict is keyed by those bytes, so re-reading and re-validating
its entry proves nothing new (#5204 item 7: run 9 spent 46.5 s here and
generated nothing). The sweep says what it did and, when the ledger was
void, why.

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { fileHashCacheDisabled, openFileHashCache } from "./fileHashCache.mjs";
import { readJsonOrUndefined } from "./jsonOut.mjs";
import { writeStateJson } from "./stateFile.mjs";
import { dataGamePath, readDataAssetSync } from "./jmxAssetIO.mjs";
import { gameImagePngSync } from "../textures/gameImages.mjs";
import { noteRead } from "../graph/reads.mjs";
import { characterTextureRoot } from "../world/paths.mjs";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { publishFileFromTemp } from "./atomicPublish.mjs";
import { removeIdleEntries } from "./cacheRetention.mjs";
import {
	candidateGenerators,
	D3DX,
	generatorHash,
	PORTABLE,
	runMipGenerator,
	selectMipGenerator
} from "./nativeMipGenerator.mjs";
import { publishBytesAtomically } from "./atomicPublish.mjs";
import {
	D3DFMT_DXT1,
	D3DFMT_DXT3,
	D3DFMT_DXT5,
	DDJ_HEADER_BYTES,
	DDS_HEADER_BYTES
} from "../textures/nativeTextureSource.mjs";
import { NTX_HEADER_BYTES, NTX_MAGIC } from "../textures/textureContainers.mjs";

const MAX_DIMENSION = 8192;
// Texels along one edge of a DXT block; D3DX pads a smaller surface.
const BLOCK_EDGE = 4;
const NATIVE_MIME = "application/x-sro-texture";
// Entries are named by the generator's hash and the source bytes, so trees
// may share them (world/paths.mjs characterTextureRoot).
const cacheRoot = characterTextureRoot;
// Source bytes and generator code both govern generated mip cache identity.
// D3DX and the portable native_texture_mips.py never share entries
// (nativeMipGenerator.mjs); a reader takes the first candidate it finds.
const GENERATOR_HASHES = Object.fromEntries( [ D3DX, PORTABLE ].map( kind => [ kind, generatorHash( kind ) ] ) );
const LEDGER_FORMAT = "sro-native-character-texture-ledger";
const LEDGER_VERSION = 1;
// An entry no verdict names is pruned once no build has touched it for this
// long: trees share the cache folder, so the age keeps a concurrent build
// of an older branch (another generator, other names) from losing entries
// it is still using (#5029, the block-texture rule of #5033).
const LEDGER_PATH = buildStatePath( "native-character-texture-ledger.json" );
const HASH_CACHE_PATH = buildStatePath( "native-character-texture-hash-cache.json" );
// The validation rules live in this file, so its bytes void the ledger.
// The sweep's outcomes for one source, counted for its report line.
const SWEEP_OUTCOMES = [ "byDigest", "validated", "missing", "plain", "duplicate" ];
// The character textures' archive, and the source suffix the sweep reads.
const DATA_ARCHIVE = "Data";
const DDJ_SUFFIX = ".ddj";
const MODULE_DIGEST = createHash( "sha256" ).update( fs.readFileSync( fileURLToPath( import.meta.url ) ) ).digest(
	"hex"
);

/*
================
compressedSource

Only authored BC formats enter this route. DXT2 lightmaps have premultiplied
alpha and belong to the existing world publisher, not the character contract.
================
*/
export function compressedSource( bytes ) {
	if (
		bytes.length < DDJ_HEADER_BYTES + DDS_HEADER_BYTES ||
		bytes.toString( "ascii", 0, 12 ) !== "JMXVDDJ 1000" ||
		bytes.toString( "ascii", DDJ_HEADER_BYTES, DDJ_HEADER_BYTES + 4 ) !== "DDS "
	) return null;
	const format = bytes.readUInt32LE( DDJ_HEADER_BYTES + 84 );
	if ( ![ D3DFMT_DXT1, D3DFMT_DXT3, D3DFMT_DXT5 ].includes( format ) ) return null;
	const width = bytes.readUInt32LE( DDJ_HEADER_BYTES + 16 );
	const height = bytes.readUInt32LE( DDJ_HEADER_BYTES + 12 );
	const levels = Math.max( 1, bytes.readUInt32LE( DDJ_HEADER_BYTES + 28 ) );
	const fullLevels = 1 + Math.floor( Math.log2( Math.max( width, height ) ) );
	if (
		!width || !height || width > MAX_DIMENSION || height > MAX_DIMENSION ||
		levels > fullLevels ||
		bytes.readUInt32LE( DDJ_HEADER_BYTES + 112 ) !== 0
	) {
		throw Error( "Unsupported compressed character dimensions, mip count or surface kind" );
	}
	// The existing world PNG path owns non-power-of-two building textures.
	// D3DX would resize these; they cannot claim byte-preserving block upload.
	if ( (width & (width - 1)) || (height & (height - 1)) ) return null;
	// D3DX pads a surface smaller than one block (three 2x2 D3DFMT_DXT5 item
	// textures in the avatar archive) to 4x4, so its chain cannot be byte-preserved either.
	if ( width < BLOCK_EDGE || height < BLOCK_EDGE ) return null;
	return { width, height, format, levels, fullLevels, blockBytes: format === D3DFMT_DXT1 ? 8 : 16 };
}

/*
================
validateCharacterTexture

The generator may extend a chain, but it must not reinterpret or recompress
the source levels. Validate the complete output before publishing its cache.
================
*/
export function validateCharacterTexture( source, output ) {
	const info = compressedSource( source );
	if (
		!info || output.length < NTX_HEADER_BYTES || output.readUInt32LE( 0 ) !== NTX_MAGIC ||
		output.readUInt32LE( 4 ) !== info.width || output.readUInt32LE( 8 ) !== info.height ||
		output.readUInt32LE( 12 ) !== info.format || output.readUInt32LE( 16 ) !== info.fullLevels
	) {
		throw Error( "Native character texture changed its source contract" );
	}
	let targetOffset = NTX_HEADER_BYTES, sourceOffset = DDJ_HEADER_BYTES + DDS_HEADER_BYTES;
	for ( let level = 0; level < info.fullLevels; level++ ) {
		const width = Math.max( 1, info.width >> level ), height = Math.max( 1, info.height >> level );
		const size = Math.ceil( width / 4 ) * Math.ceil( height / 4 ) * info.blockBytes;
		if ( targetOffset + size > output.length ) throw Error( "Truncated native character mip chain" );
		if ( level < info.levels ) {
			if (
				sourceOffset + size > source.length ||
				!source.subarray( sourceOffset, sourceOffset + size ).equals(
					output.subarray( targetOffset, targetOffset + size )
				)
			) {
				throw Error(
					"Native character generator changed authored mip " + level + " (" + width + "x" + height + ")"
				);
			}
			sourceOffset += size;
		}
		targetOffset += size;
	}
	if ( targetOffset !== output.length ) throw Error( "Trailing native character mip bytes" );
	return info;
}

/*
================
preserveAuthoredMips

D3DX can normalize padding selectors in a mip smaller than one block.
Take authored blocks directly from DDS, including their padding, and use
the native loader only for the missing suffix. Validate the assembled
resource before the caller publishes it.
================
*/
export function preserveAuthoredMips( source, generated ) {
	const info = compressedSource( source );
	if (
		!info || generated.length < NTX_HEADER_BYTES ||
		generated.readUInt32LE( 0 ) !== NTX_MAGIC ||
		generated.readUInt32LE( 4 ) !== info.width ||
		generated.readUInt32LE( 8 ) !== info.height ||
		generated.readUInt32LE( 12 ) !== info.format ||
		generated.readUInt32LE( 16 ) !== info.fullLevels
	) {
		throw Error( "Native generator changed source dimensions or format" );
	}
	const output = Buffer.from( generated );
	let sourceOffset = DDJ_HEADER_BYTES + DDS_HEADER_BYTES, targetOffset = NTX_HEADER_BYTES;
	for ( let level = 0; level < info.levels; level++ ) {
		const width = Math.max( 1, info.width >> level ), height = Math.max( 1, info.height >> level );
		const size = Math.ceil( width / 4 ) * Math.ceil( height / 4 ) * info.blockBytes;
		if ( sourceOffset + size > source.length || targetOffset + size > output.length ) {
			throw Error( "Truncated authored native mip" );
		}
		source.copy( output, targetOffset, sourceOffset, sourceOffset + size );
		sourceOffset += size;
		targetOffset += size;
	}
	validateCharacterTexture( source, output );
	return output;
}

/*
================
cachePath

Bind generated mip resources to their full source bytes and the generator
that wrote them. A changed DDJ cannot silently reuse an old texture merely
because its path or timestamp is stable.
================
*/
function cachePath( bytes, kind ) {
	return path.join(
		cacheRoot,
		createHash( "sha256" ).update( GENERATOR_HASHES[kind] ).update( bytes ).digest( "hex" ) + ".texture"
	);
}

/*
================
cachedPath

The entry an earlier build published for these bytes, preferring D3DX's,
among the generators this host reads (candidateGenerators).
================
*/
function cachedPath( bytes ) {
	return cachedEntry( bytes )?.target ?? null;
}

/*
================
cachedEntry

cachedPath with the generator that wrote the entry.
================
*/
function cachedEntry( bytes ) {
	for ( const kind of candidateGenerators() ) {
		const target = cachePath( bytes, kind );
		// Which generator's entry is used depends on the probe (graph/reads.mjs).
		noteRead( target );
		if ( fs.existsSync( target ) ) return { target, kind };
	}
	return null;
}

/*
================
readCharacterTexture

All base, reflection and equipment-glow publishers use the same selection.
A missing native cache fails the build instead of silently publishing PNGs.
================
*/
export function readCharacterTexture( gamePath ) {
	if ( gamePath ) {
		const source = readDataAssetSync( gamePath );
		if ( compressedSource( source ) ) {
			const target = cachedPath( source );
			if ( !target ) {
				throw Error(
					"Missing native character texture; run the native character texture prerequisite: " + gamePath
				);
			}
			const bytes = fs.readFileSync( target );
			validateCharacterTexture( source, bytes );
			return { bytes, mime: NATIVE_MIME };
		}
	}
	return { bytes: gameImagePngSync( dataGamePath( gamePath ) ), mime: "image/png" };
}

/*
================
pendingTextures

Which textures this build generates, and with which generator. entries are
{ item, cached } with cached the generator of the entry found (null when
none). On Windows a portable entry is regenerated once select finds D3DX,
and kept while it does not; select runs only when something may need
generating, and its refusal (no D3DX, no opt-in) fails the build. Returns
null when nothing is generated.
================
*/
export async function pendingTextures( entries, platform, select ) {
	const missing = entries.filter( entry => !entry.cached );
	const portable = platform === "win32" ? entries.filter( entry => entry.cached === PORTABLE ) : [];
	if ( !missing.length && !portable.length ) return null;
	const kind = await select();
	const pending = kind === D3DX ? [ ...missing, ...portable ] : missing;
	return pending.length ? { kind, items: pending.map( entry => entry.item ) } : null;
}

/*
================
openTextureLedger

The sha256 -> verdict map of the last sweep; empty when absent, of another
format, written under other generators or code, or when the hash cache is
bypassed.
================
*/
export async function openTextureLedger( ledgerPath ) {
	return (await readTextureLedger( ledgerPath )).verdicts;
}

/*
================
readTextureLedger

The verdicts and, when they are void, why (ledgerVoidReason).
================
*/
async function readTextureLedger( ledgerPath ) {
	const verdicts = Object.create( null );
	if ( fileHashCacheDisabled() ) return { verdicts, reason: "hash cache disabled" };
	const parsed = await readJsonOrUndefined( ledgerPath );
	const reason = ledgerVoidReason( parsed );
	if ( !reason ) Object.assign( verdicts, parsed.verdicts );
	return { verdicts, reason };
}

/*
================
ledgerVoidReason

Why a parsed ledger cannot be used, or null when it can.
================
*/
export function ledgerVoidReason( parsed ) {
	if ( !parsed ) return "no ledger";
	if ( parsed.format !== LEDGER_FORMAT || parsed.version !== LEDGER_VERSION || !parsed.verdicts ) {
		return "another ledger format";
	}
	if ( parsed.module !== MODULE_DIGEST ) return "this module's code changed";
	const moved = Object.keys( GENERATOR_HASHES ).filter( kind =>
		parsed.generators?.[kind] !== GENERATOR_HASHES[kind]
	);
	return moved.length ? "generator code changed: " + moved.join( ", " ) : null;
}

/*
================
verdictHolds

Whether a recorded verdict still stands without reading: a non-compressed
source always does; a validated one while its entry still holds the
recorded bytes (by stat, through the hash cache), unless it is a portable
entry on Windows, which buildNativeCharacterTextures may regenerate.
root names another cache folder (tests).
================
*/
export async function verdictHolds( verdict, hashCache, root = cacheRoot ) {
	if ( verdict.plain ) return true;
	if ( verdict.kind === PORTABLE && process.platform === "win32" ) return false;
	const target = path.join( root, verdict.target );
	let targetStat;
	try {
		targetStat = await fs.promises.stat( target );
	} catch {
		return false;
	}
	return hashCache.peekFileHash( target, targetStat ) === verdict.targetSha256;
}

/*
================
saveSweep

The hash cache and the verdicts this sweep saw, which replace the ledger:
it holds exactly the tree it last confirmed. Entries generated after the
sweep are confirmed by the next one.
================
*/
export async function saveSweep( { hashCache, ledgerPath, verdicts } ) {
	await hashCache.save();
	if ( fileHashCacheDisabled() ) return;
	await writeStateJson( ledgerPath, {
		format: LEDGER_FORMAT,
		version: LEDGER_VERSION,
		module: MODULE_DIGEST,
		generators: GENERATOR_HASHES,
		verdicts
	} );
}

/*
================
pruneUnnamedTextures

Remove the folder's .texture entries that no verdict of the written ledger
names as its target, once they have been idle (cacheRetention.mjs). A
named entry is kept however old it is; the idle guard exists because trees
share this folder, and a concurrent build under another generator names
entries this ledger cannot know (#5029: a dead 10-09 generation of 6,267
files sat here). Entries this sweep is about to generate do not exist yet
and are confirmed by the next sweep, so they are never at risk. root names
another cache folder (tests). Returns the removed file names.
================
*/
export async function pruneUnnamedTextures( verdicts, root = cacheRoot, now = Date.now() ) {
	const named = new Set();
	for ( const verdict of Object.values( verdicts ) ) {
		if ( verdict.target ) named.add( verdict.target );
	}
	return removeIdleEntries( root, {
		accept: name => name.endsWith( ".texture" ),
		keep: name => named.has( name ),
		now
	} );
}

/*
================
heldVerdict

A recorded verdict that still stands (verdictHolds), or null.
================
*/
async function heldVerdict( verdict, sweep ) {
	if ( !verdict ) return null;
	return (await verdictHolds( verdict, sweep.hashCache, sweep.root )) ? verdict : null;
}

/*
================
sweepSource

One DDJ's verdict for this sweep, and how it was reached: by its stat
(not read), by its digest after a read (its stat moved, its bytes did
not), validated against its entry, missing an entry, not a compressed
source, or a duplicate of a source already seen. sweep holds the hash
cache, the old verdicts, the new ones, the entries to generate, the
digests seen and the cache folder.
================
*/
export async function sweepSource( source, sweep ) {
	const { known, verdicts, seen, tree } = sweep;
	// An archive entry's digest is cached by its pinned extent (gameTree.mjs).
	const digest = await tree.digest( source );
	const byDigest = await heldVerdict( known[digest], sweep );
	if ( byDigest ) {
		verdicts[digest] = byDigest;
		seen.add( digest );
		return "byDigest";
	}
	const bytes = Buffer.from( tree.read( source ) );
	if ( !compressedSource( bytes ) ) {
		verdicts[digest] = { plain: true };
		return "plain";
	}
	if ( seen.has( digest ) ) return "duplicate";
	seen.add( digest );
	return validateSource( source, bytes, digest, sweep );
}

/*
================
validateSource

A compressed source with no standing verdict: validate its cached entry
when there is one, and queue it for generation when there is none or it
is a portable entry on Windows (pendingTextures decides).
================
*/
async function validateSource( source, bytes, digest, sweep ) {
	const cached = cachedEntry( bytes );
	if ( cached ) {
		const entry = await fs.promises.readFile( cached.target );
		validateCharacterTexture( bytes, entry );
		const targetStat = await fs.promises.stat( cached.target );
		const targetSha256 = sweep.hashCache.noteFileBytes( cached.target, targetStat, entry );
		sweep.verdicts[digest] = { kind: cached.kind, target: path.basename( cached.target ), targetSha256 };
		// Only an entry that may be regenerated keeps its bytes in memory.
		if ( cached.kind === D3DX || process.platform !== "win32" ) return "validated";
	}
	sweep.entries.push( { item: { source, bytes }, cached: cached?.kind ?? null } );
	return cached ? "validated" : "missing";
}

/*
================
sweepReport

The sweep's line: how many sources each path took, and why the ledger was
void when it was. A slow sweep that generated nothing names its cause.
================
*/
export function sweepReport( total, counts, ledgerReason ) {
	const parts = SWEEP_OUTCOMES.filter( outcome => counts[outcome] ).map( outcome => counts[outcome] + " " + outcome );
	return "Native character textures: " + total + " sources (" + (parts.join( ", " ) || "none") + "); ledger " +
		(ledgerReason ?? "current");
}

/*
================
buildNativeCharacterTextures

Generate missing content-addressed entries in one generator session (D3DX
or the portable generator, nativeMipGenerator.mjs), probed only when an
entry is missing. Private staging prevents a failed process from leaving an
admissible cache. On Windows a portable entry (an opted-in build's) is kept
only while D3DX stays unavailable: once the probe finds D3DX it is
regenerated, and readers prefer the D3DX entry. options name other hash
cache and ledger files (tests and proofs).
================
*/
export async function buildNativeCharacterTextures( options = {} ) {
	const hashCache = await openFileHashCache( options.hashCachePath ?? HASH_CACHE_PATH );
	const ledgerPath = options.ledgerPath ?? LEDGER_PATH;
	const { verdicts: known, reason: ledgerReason } = await readTextureLedger( ledgerPath );
	const verdicts = Object.create( null );
	await fs.promises.mkdir( cacheRoot, { recursive: true } );
	const staging = await fs.promises.mkdtemp( path.join( cacheRoot, ".build-" ) );
	try {
		const tree = buildGameTree();
		const sweep = { hashCache, known, verdicts, entries: [], seen: new Set(), root: cacheRoot, tree };
		const counts = Object.fromEntries( SWEEP_OUTCOMES.map( outcome => [ outcome, 0 ] ) );
		const sources = tree.files( DATA_ARCHIVE ).filter( gamePath => gamePath.toLowerCase().endsWith( DDJ_SUFFIX ) );
		for ( const source of sources ) counts[await sweepSource( source, sweep )]++;
		console.log( sweepReport( sources.length, counts, ledgerReason ) );
		const entries = sweep.entries;
		const pending = await pendingTextures( entries, process.platform, selectMipGenerator );
		await saveSweep( { hashCache, ledgerPath, verdicts } );
		const pruned = await pruneUnnamedTextures( verdicts );
		if ( pruned.length ) {
			console.log( "Native character textures: pruned " + pruned.length + " unnamed cache entries" );
		}
		if ( !pending ) return;
		const kind = pending.kind;
		// The mip generators open each DDJ on disk: its bytes are laid in
		// the job's own staging, named by the target they generate.
		const jobs = [];
		for ( const { bytes } of pending.items ) {
			const target = cachePath( bytes, kind );
			const source = path.join( staging, path.basename( target ) + DDJ_SUFFIX );
			await fs.promises.writeFile( source, bytes );
			jobs.push( { source, target: path.join( staging, path.basename( target ) ), published: target } );
		}
		const manifest = path.join( staging, "jobs.json" );
		await fs.promises.writeFile( manifest, JSON.stringify( jobs ) );
		await runMipGenerator( kind, { manifest }, "native character texture mip generation" );
		for ( const job of jobs ) {
			const source = await fs.promises.readFile( job.source );
			const output = preserveAuthoredMips( source, await fs.promises.readFile( job.target ) );
			await publishBytesAtomically( job.target, output, { skipIfUnchanged: false, claim: false } );
		}
		for ( const job of jobs ) await publishFileFromTemp( job.target, job.published );
		console.log( "Native character textures: published " + jobs.length + " verified mip resources" );
	} finally {
		await fs.promises.rm( staging, { recursive: true, force: true } );
	}
}
