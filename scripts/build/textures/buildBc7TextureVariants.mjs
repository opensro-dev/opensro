/*
===========================================================================

buildBc7TextureVariants.mjs - BC7 re-encodings of the BC2 textures

Port-only, not native (#2060). Only the retail BC2 (DXT3) textures are
re-encoded, as BC7 for a device that samples BC behind the Experimental
"BC7 textures" row (client foundation/assets/texture-variants.ts), and
written to their variant paths beside the originals, so each path keeps
one owning pack group. BC2 and BC7 are both 8 bits a texel: the set
costs the same bytes as the sources it replaces, and the retail files
never change. Every authored level is decoded with the client's own
NTX decoder and encoded by the pinned texconv (encoders.mjs) with its
CPU codec, so a variant keeps its source's level count and dimensions
exactly (bc7VariantEncode.mjs); results are cached by the source's
SHA-256 under the encoder pin.

The set is opt-in (SRO_BC7_TEXTURES=1, build-settings.json), the way
the HD set is: an ordinary build encodes nothing and publishes no
variants, the pack index lists no texture-variants-bc7 group and a
release uploads none of the set's bytes. A client whose Experimental
"BC7 textures" row is on reads the original texture where no variant
is published, so the row stays harmless against such a build. A build
that opts in keeps the set exactly as it was.

A variant has no CPU decoder, so picking cannot read its alpha back.
Each one whose source has any alpha below 255 carries that alpha
(level 0, one byte a texel, decoded bit-exactly from the BC2 blocks)
after its levels, so a variant picks exactly as the original; an
opaque source carries none (native-texture.ts NTX_PICK_ALPHA). The
mask has its own cache beside the encoder's, keyed by the source's
SHA-256 and by the code hash of the byte code (bc7VariantEncode.mjs,
with the decoder it imports).

Rebuilt variants are the expensive part, so each BC2 texture is also
an action (graph/store.mjs) keyed by its source and the encoder
module, as the ASTC pass's textures are (buildTextureVariants.mjs). A
warm build lays the stored variant down and reads no source; the
digest cache underneath still serves an action miss whose levels are
recorded, and a miss on both encodes. The round trip never uses the
store: it needs the decoded mirror, which no record holds.

	node scripts/lib/runMain.mjs scripts/build/textures/buildBc7TextureVariants.mjs
		[--jobs N] [--only /assets/prefix] [--limit N]
		[--out DIR] [--roundtrip DIR]

--out writes the variants (and their cache) below DIR instead of the
published tree: a private build that leaves the shared tree untouched.

--roundtrip writes, for each texture, the BC7 result decoded back to an
uncompressed BGRA NTX at DIR/<published path>: the texels a GPU sampling
the variant reads, for side-by-side frames on a machine without BC7.

===========================================================================
*/
import { buildJobs } from "../shared/buildParallelism.mjs";
import { codeHash } from "../shared/codeStamp.mjs";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, rmSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { defineAction, outputPath } from "../graph/action.mjs";
import { keyOf, materialize, openStore, readRecord, storeOutputs } from "../graph/store.mjs";
import path from "node:path";
import { CLIENT_PUBLIC_ROOT, generatedPath, sharedCachePath } from "../../lib/generatedRoot.mjs";
import { switchOn } from "../../lib/buildSettings.mjs";
import { claimPublicFile, isPublicationOpen } from "../shared/publicationLedger.mjs";
import { ENCODERS, encoderPath } from "./encoders.mjs";
import { BC7_ENCODE_MODULE, BC7_SOURCE_FORMAT, encodeBc7Texture, pickAlphaSection } from "./bc7VariantEncode.mjs";
import { NTX_HEADER_BYTES, NTX_MAGIC } from "./textureContainers.mjs";
import { cachedPickAlpha, maskCacheRoot, publishVariant, writeCacheFile } from "./buildTextureVariants.mjs";
import { decodeNativeTexture } from "../../../apps/client-next/src/engine/foundation/assets/native-texture.ts";
import { textureVariantPath } from "../../../apps/client-next/src/engine/foundation/assets/texture-variants.ts";
import { compareText } from "../shared/textOrder.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { removeIdleEntries } from "../shared/cacheRetention.mjs";

const VARIANT = "bc7";
// The retail BC2 container code (client native-texture.ts D3DFMT_DXT3).
const D3DFMT_DXT3 = 0x33545844;
// The fourcc's offset in an NTX header (textureContainers.mjs ntxContainer).
const NTX_FORMAT_OFFSET = 12;

// The build setting that opts into this set (build-settings.json).
export const BC7_TEXTURES_FLAG = "SRO_BC7_TEXTURES";

/*
================
bc7TexturesEnabled

The BC7 lane is opt-in (SRO_BC7_TEXTURES=1): its encode re-encodes
every BC2 texture through texconv, so ordinary builds skip it and
ship no variants, while a build that wants the set asks for it. The
default is the original BC2 textures alone.
================
*/
export function bc7TexturesEnabled( env = process.env ) {
	return switchOn( BC7_TEXTURES_FLAG, env );
}

/*
================
options
================
*/
function options( argv ) {
	/** @type {{ jobs: number, only: string, limit: number, out: string | null, roundtrip: string | null }} */
	const out = {
		jobs: buildJobs(),
		only: "/assets/",
		limit: Infinity,
		out: null,
		roundtrip: null
	};
	for ( let i = 0; i < argv.length; i++ ) {
		const value = argv[i + 1];
		if ( argv[i] === "--jobs" ) out.jobs = Math.max( 1, Number( value ) ), i++;
		else if ( argv[i] === "--only" ) out.only = value, i++;
		else if ( argv[i] === "--limit" ) out.limit = Number( value ), i++;
		else if ( argv[i] === "--roundtrip" ) out.roundtrip = path.resolve( value ), i++;
		else if ( argv[i] === "--out" ) out.out = path.resolve( value ), i++;
		else throw new Error( `Unknown option ${argv[i]}` );
	}
	return out;
}

/*
================
isBc2Texture

Whether a published .texture file holds a BC2 source: its NTX header
names the format, so the walk reads twenty bytes, never the levels.
================
*/
function isBc2Texture( file ) {
	const header = Buffer.alloc( NTX_HEADER_BYTES );
	const fd = openSync( file, "r" );
	try {
		readSync( fd, header, 0, NTX_HEADER_BYTES, 0 );
	} finally {
		closeSync( fd );
	}
	return header.readUInt32LE( 0 ) === NTX_MAGIC && header.readUInt32LE( NTX_FORMAT_OFFSET ) === D3DFMT_DXT3;
}

/*
================
nativeTextures

Every published BC2 native texture below /assets/, as [file, public
path], leaving out the variants themselves. Other formats keep their
original on a BC7 device (the worker's per-path fallback), so the set
holds only what it re-encodes.
================
*/
function nativeTextures( root, only ) {
	const out = [];
	const walk = directory => {
		for ( const entry of readdirSync( directory, { withFileTypes: true } ) ) {
			const file = path.join( directory, entry.name );
			if ( entry.isDirectory() ) {
				if ( entry.name !== "packs" ) walk( file );
				continue;
			}
			if ( !entry.name.endsWith( ".texture" ) ) continue;
			const publicPath = "/" + path.relative( root, file ).split( path.sep ).join( "/" );
			if ( publicPath.startsWith( only ) && textureVariantPath( publicPath, VARIANT ) && isBc2Texture( file ) ) {
				out.push( [ file, publicPath ] );
			}
		}
	};
	walk( path.join( root, "assets" ) );
	return out.sort( ( a, b ) => compareText( a[1], b[1] ) );
}

/*
================
bc7MaskCodeHash

The code hash of everything that shapes a BC7 picking mask
(codeStamp.mjs): bc7VariantEncode.mjs, which holds the mask rule, the
container that writes its tag and the client's NTX decoder. A change
to any serves no stale mask.
================
*/
export function bc7MaskCodeHash() {
	return codeHash( BC7_ENCODE_MODULE );
}

/*
================
bc7TextureVariantAction

One BC2 texture as an action: its variant laid down by the pass's
workers and stored under this key (the source, and the encoder module
whose closure is the whole rule: the per-level encode and the picking
mask). Keyed as the ASTC pass's variant actions are, named apart so
the two sets never collide in the store.
================
*/
function bc7TextureVariantAction( publicPath, roots ) {
	// The walk admits only paths textureVariantPath maps; anything else
	// reaching here broke that rule, and has no output to name.
	const variantPath = textureVariantPath( publicPath, VARIANT );
	if ( !variantPath ) throw new Error( `BC7 texture variant ${publicPath} has no variant path` );
	return defineAction( {
		name: `texture-variant-bc7:${publicPath}`,
		// The pass replaces a variant whole (it removes the target
		// first): the store and the tree share one copy.
		link: true,
		inputRoot: roots.source,
		inputs: [ publicPath.slice( 1 ) ],
		outputRoot: roots.output,
		outputs: [ variantPath.replace( /^\//, "" ) ],
		code: [ BC7_ENCODE_MODULE ],
		params: { encoder: ENCODERS.texconv.version },
		run: async () => {
			throw new Error( `BC7 texture variant ${publicPath} is made by its pass, never alone` );
		}
	} );
}

/*
================
pruneEncoderCache

The encoder cache's retention (cacheRetention.mjs), as the ASTC pass
keeps its own: an entry whose source this pass covered stays however
old; any other entry, mask, abandoned .scratch- folder, superseded
mask folder or another encoder version's folder goes once idle.
================
*/
async function pruneEncoderCache( { cacheRoot, cacheName, maskRoot, usedDigests } ) {
	const used = name => usedDigests.has( name.slice( 0, name.indexOf( "." ) ) );
	await removeIdleEntries( cacheRoot, { accept: name => name.endsWith( ".ntx" ), keep: used } );
	await removeIdleEntries( maskRoot, { accept: name => name.endsWith( ".pka" ), keep: used } );
	await removeIdleEntries( cacheRoot, {
		accept: name => name.startsWith( ".scratch-" ) || name.startsWith( "pick-alpha-" ),
		keep: name => name === path.basename( maskRoot ),
		touchKept: true
	} );
	await removeIdleEntries( path.dirname( cacheRoot ), {
		accept: name => name.startsWith( "bc7-" ),
		keep: name => name === cacheName,
		touchKept: true
	} );
}

/*
================
buildBc7TextureVariants

The pass, for the resource build (resourceBuild.mjs) and the CLI below.
Each written variant is claimed in the open publication, so the claim
audit keeps it and a variant whose texture was retired is left out.
Only the windows-x64 encoder is pinned: elsewhere the pass is skipped
and clients read the originals.
================
*/
export async function buildBc7TextureVariants( flags = {} ) {
	flags = {
		jobs: buildJobs(),
		only: "/assets/",
		limit: Infinity,
		out: null,
		roundtrip: null,
		// The tree the textures are published in (a fixture's, in tests).
		publicRoot: CLIENT_PUBLIC_ROOT,
		// An open action store (graph/store.mjs) to run through, in
		// place of the shared one the pass opens for itself; tests use
		// a private one.
		store: null,
		...flags
	};
	if ( process.platform !== "win32" ) {
		console.log( "BC7 texture variants: skipped (the pinned texconv is windows-x64 only)" );
		return { skipped: true };
	}
	const texconv = await encoderPath( "texconv" );
	const cacheName = `bc7-${ENCODERS.texconv.version}`;
	const cacheRoot = flags.out ?
		path.join( flags.out, "intermediate", "texture-variants-bc7", cacheName ) :
		// Named by the source's SHA-256 under an encoder folder, so trees
		// may share it (generatedRoot.mjs sharedCachePath).
		sharedCachePath(
			path.join( "texture-variants-bc7", cacheName ),
			generatedPath( "intermediate", "texture-variants-bc7", cacheName )
		);
	const outputRoot = flags.out ? path.join( flags.out, "client-public" ) : flags.publicRoot;
	// A key whose record the pass holds means the variant is already
	// encoded: lay it down and read no source (graph/store.mjs). The
	// source inputs are hashed through the store's own stat-keyed hash
	// cache, which on an unchanged file reads nothing either.
	const store = flags.roundtrip ? null : (flags.store ?? (await openStore()));
	const roots = { source: flags.publicRoot, output: outputRoot };
	const maskRoot = maskCacheRoot( cacheRoot, await bc7MaskCodeHash() );
	mkdirSync( maskRoot, { recursive: true } );
	const textures = nativeTextures( flags.publicRoot, flags.only ).slice( 0, flags.limit );
	// One job per source digest in flight: textures of the same bytes
	// await it instead of reading a cache file another worker is writing.
	const inFlight = new Map();
	// Every source digest this pass covers: the encoder cache keeps
	// their entries (pruneEncoderCache).
	const usedDigests = new Set();
	let next = 0,
		encoded = 0,
		cached = 0,
		stored = 0,
		placed = 0,
		masked = 0,
		sourceBytes = 0,
		variantBytes = 0;
	const startedAt = performance.now();
	/*
	================
	produce

	The encoded levels, round trip and picking mask of one source, from
	the caches or encoded and recorded there.
	================
	*/
	async function produce( digest, source, texture, scratch ) {
		const cachedVariant = path.join( cacheRoot, `${digest}.ntx` ),
			cachedBack = path.join( cacheRoot, `${digest}.back.ntx` );
		const mask = await cachedPickAlpha( maskRoot, digest, () => pickAlphaSection( texture ) );
		if ( existsSync( cachedVariant ) && (!flags.roundtrip || existsSync( cachedBack )) ) {
			const variant = await readFile( cachedVariant );
			const back = flags.roundtrip ? await readFile( cachedBack ) : null;
			return { variant, back, mask, hit: true, cacheFile: cachedVariant };
		}
		const result = await encodeBc7Texture( texconv, source, scratch, !!flags.roundtrip );
		writeCacheFile( cachedVariant, result.variant );
		if ( result.roundtrip ) writeCacheFile( cachedBack, result.roundtrip );
		return { variant: result.variant, back: result.roundtrip, mask, hit: false, cacheFile: cachedVariant };
	}
	/*
	================
	worker
	================
	*/
	async function worker() {
		const scratch = mkdtempSync( path.join( cacheRoot, ".scratch-" ) );
		try {
			while ( next < textures.length ) {
				const [file, publicPath] = textures[next++];
				const action = store ? bc7TextureVariantAction( publicPath, roots ) : null;
				const key = store ? await keyOf( store, action ) : null;
				const record = store ? await readRecord( store, key ) : undefined;
				if ( record && store && action ) {
					// The source bytes stay unread; the digest still
					// reaches usedDigests so the encoder cache keeps
					// the entry a later action miss falls back on.
					const laid = await materialize( store, action, record );
					placed += laid;
					const target = outputPath( action, action.outputs[0] );
					if ( !flags.out && isPublicationOpen() ) claimPublicFile( target );
					stored++;
					const sourceDigest = await store.hashFile( file );
					if ( sourceDigest ) usedDigests.add( sourceDigest );
					const { size } = await stat( file );
					sourceBytes += size;
					variantBytes += record.outputs[0].size;
					continue;
				}
				const source = await readFile( file ), digest = sha256Hex( source );
				usedDigests.add( digest );
				const texture = decodeNativeTexture( new Uint8Array( source ) );
				if ( texture.format !== BC7_SOURCE_FORMAT ) continue;
				let job = inFlight.get( digest );
				if ( !job ) {
					job = produce( digest, source, texture, scratch ).finally( () => inFlight.delete( digest ) );
					inFlight.set( digest, job );
				}
				const { variant: levels, back, mask, hit, cacheFile } = await job;
				if ( hit ) cached++;
				else encoded++;
				if ( mask.length ) masked++;
				const variant = Buffer.concat( [ levels, mask ] );
				const variantPath = textureVariantPath( publicPath, VARIANT );
				if ( !variantPath ) throw new Error( `BC7 texture variant ${publicPath} has no variant path` );
				const target = path.join( outputRoot, ...variantPath.split( "/" ) );
				mkdirSync( path.dirname( target ), { recursive: true } );
				// A new file renamed over the target, never a write through
				// a link sharing the cache entry's bytes (publishVariant).
				await publishVariant( target, variant, mask.length ? null : cacheFile );
				if ( !flags.out && isPublicationOpen() ) claimPublicFile( target );
				if ( store ) await storeOutputs( store, action, key );
				if ( back ) {
					const mirror = path.join( flags.roundtrip, ...publicPath.split( "/" ) );
					mkdirSync( path.dirname( mirror ), { recursive: true } );
					await writeFile( mirror, back );
				}
				sourceBytes += source.length;
				variantBytes += variant.length;
				if ( (encoded + cached) % 500 === 0 ) {
					console.log( `${encoded + cached} of ${textures.length} textures produced` );
				}
			}
		} finally {
			rmSync( scratch, { recursive: true, force: true } );
		}
	}
	try {
		await Promise.all( Array.from( { length: flags.jobs }, worker ) );
	} finally {
		if ( store && !flags.store ) await store.shutdown();
	}
	// Only a pass over every published texture knows which entries are dead.
	if ( flags.only === "/assets/" && flags.limit === Infinity ) {
		await pruneEncoderCache( { cacheRoot, cacheName, maskRoot, usedDigests } );
	}
	const mb = bytes => (bytes / 1048576).toFixed( 1 );
	console.log(
		`texture variants (bc7 texconv ${ENCODERS.texconv.version}): ${textures.length} BC2 textures, ` +
			`${encoded} encoded, ${cached} from the encoder cache, ` +
			`${stored} from the action store (${placed} laid down), ${masked} carry a picking mask, ` +
			`${mb( sourceBytes )} MB BC2 -> ${mb( variantBytes )} MB BC7, ` +
			`${((performance.now() - startedAt) / 1000).toFixed( 1 )} s`
	);
	return { textures: textures.length, encoded, cached, stored, placed, masked, sourceBytes, variantBytes };
}

/*
================
main

One standalone pass with its options (--jobs, --only, --limit, --out, --roundtrip).
================
*/
export async function main( argv ) {
	await buildBc7TextureVariants( options( argv ) );
}
