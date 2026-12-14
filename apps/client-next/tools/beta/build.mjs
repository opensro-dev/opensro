/*
===========================================================================

build.mjs - verified browser release assembly

Freezes application inputs and projects public assets before creating the
release archive. The client is AGPL source and public on purpose: each
chunk carries the license banner and names its source map, which ships
beside it with the readable source it was compiled from (NOTICE.md;
policy.mjs inspectSourceMap). A private copy of every map stays outside
the package too, for symbolicate.mjs.

Assets are served as packs: the client reads every asset through its verified
pack reader. Only the few files the browser loads by URL itself
(foundation/assets/native-assets.ts) also get a URL of their own.

===========================================================================
*/
import { CLIENT_PUBLIC_ROOT } from "../../../../scripts/lib/generatedRoot.mjs";
import { requireRuntimeTextAssets } from "../../../../scripts/build/assetPackOwnership.mjs";
import { indexedPaths } from "../../../../scripts/build/assetPackAliases.mjs";
import { verifyIndexClaims } from "../../../../scripts/build/shared/publicationAudit.mjs";
import { linkRefused } from "../../../../scripts/build/shared/fileLink.mjs";
import {
	decodeStoredMember,
	parsePackHeader,
	sameStoredForm,
	storedMemberBytes
} from "../../../../scripts/build/shared/packFormat.mjs";
import { clientBuildDefinitions, clientStamp, releaseSourceOutput } from "../build-metadata.mjs";
import { readFile, writeFile, mkdir, link } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import {
	files,
	inspect,
	inspectSourceMap,
	publicIndex,
	safeName,
	sha,
	releaseIdentity,
	verifyDirectory
} from "./policy.mjs";
import { ASSET_SCHEMA, RELEASE_PROTOCOL } from "../../src/engine/foundation/release/protocol.ts";
import { nativeAssetUrls } from "../../src/engine/foundation/assets/native-assets.ts";
import { archiveRelease } from "./archive.mjs";
import { compressRoutes } from "./compression.mjs";
import { projectPack } from "./public-data.mjs";
import { openPackMemo } from "./pack-memo.mjs";
import {
	backgroundInstallDocument,
	BACKGROUND_INSTALL_PUBLIC_PATH
} from "../../../../scripts/build/data/buildBackgroundInstallAsset.mjs";
const root = path.resolve( import.meta.dirname, "../.." );
// The release manifest's format, written into every package and
// required of a previous package whose payloads are linked (#4337).
const RELEASE_FORMAT = "sro-beta-release-v1";
// Package paths under this prefix are content-named payloads; only
// they may link from a previous package.
const PAYLOAD_PREFIX = "payload/";
/*
================
write
================
*/
const write = async ( p, b ) => {
	await mkdir( path.dirname( p ), { recursive: true } );
	await writeFile( p, b, { flag: "wx" } );
};

/*
================
unchangedPack

The pack's file when its public payload is the pack byte for byte (the
common case: projection drops nothing), else null.
================
*/
export const unchangedPack = ( bytes, packBytes, packFile ) =>
	bytes === packBytes || bytes.equals( packBytes ) ? packFile : null;

/*
================
linkOrWrite

A package file whose bytes are exactly an existing pack's: a hard link to
that pack, not a second copy. Until 2026-12-02 every package wrote its
4.46 GB payload out again beside the 4.46 GB of packs it was read from
(11 of 12 sampled payload files were byte copies). Safe because both
sides are replaced whole, never written in place: the package is a fresh
folder written with "wx", and assetPacks.mjs writes a pack by rename. A
link the volume refuses (another drive) falls back to the copy.
================
*/
export const linkOrWrite = async ( p, b, source ) => {
	await mkdir( path.dirname( p ), { recursive: true } );
	try {
		await link( source, p );
	} catch ( error ) {
		if ( !linkRefused( error ) ) throw error;
		await writeFile( p, b, { flag: "wx" } );
	}
};

/*
================
previousPayloadInventory

The payload files a previous package already holds, by path, from the
release manifest its build verified. Successive generations of one
release share most payloads, and a payload the new package produces
byte for byte is linked from the previous package instead of written
again (#4337; the pack link above only covers payloads their pack
already holds unchanged, never a decoded member or a projection the
code moved). A previous package that is not there yet inventories
nothing; one whose manifest is not this release's format is refused,
because its inventory cannot be trusted to name the bytes it claims.
================
*/
export async function previousPayloadInventory( previous ) {
	if ( !previous ) return new Map();
	const text = await readFile( path.join( previous, "release.json" ), "utf8" ).catch( error => {
		if ( error?.code === "ENOENT" ) return null;
		throw error;
	} );
	if ( text === null ) return new Map();
	const manifest = JSON.parse( text );
	if ( manifest.format !== RELEASE_FORMAT || !Array.isArray( manifest.files ) ) {
		throw Error( "The previous package's manifest is not a beta release: " + previous );
	}
	const inventory = new Map();
	for ( const entry of manifest.files ) {
		const file = entry?.path;
		if ( typeof file !== "string" || !file.startsWith( PAYLOAD_PREFIX ) ) continue;
		if ( file.slice( PAYLOAD_PREFIX.length ).includes( "/" ) ) continue;
		inventory.set( file, { length: entry.length, sha256: entry.sha256 } );
	}
	return inventory;
}

/*
================
previousPayloadSource

The previous package's file to link `file` from, when its inventory
holds the payload under this path with these exact bytes (the length
and sha256 the builder just computed for them); else null, and the
payload is written. Only payloads link: content-named, a path names
one byte string in every generation. verifyDirectory re-hashes what
landed on disk, so a previous file changed since its own build fails
this package instead of shipping.
================
*/
export function previousPayloadSource( previous, inventory, file, length, digest ) {
	if ( !previous || !file.startsWith( PAYLOAD_PREFIX ) ) return null;
	const entry = inventory.get( file );
	if ( !entry || entry.length !== length || entry.sha256 !== digest ) return null;
	return path.join( previous, file );
}
// The application's pages: the game, and the embeddable 3D viewer
// (docs/guides/VIEWER.md) served beside it at /play/viewer.html.
const APPLICATION_PAGES = [ "index.html", "viewer.html" ];

/*
================
freezeSource
================
*/
export async function freezeSource( base = root ) {
	const source = {};
	for ( const f of await files( path.join( base, "src" ) ) ) {
		source["src/" + f] = await readFile( path.join( base, "src", f ), "utf8" );
	}
	for ( const page of APPLICATION_PAGES ) source[page] = await readFile( path.join( base, page ), "utf8" );
	return source;
}
/*
================
buildApplication
================
*/
export async function buildApplication( { base = root, directory, source, mode = "beta" } ) {
	/*
	================
	normal
	================
	*/
	const normal = p => p.replaceAll( "\\", "/" ),
		inputs = new Map( Object.entries( source ).map( ( [n, s] ) => [ normal( path.join( base, n ) ), s ] ) );
	const maps = new Map();
	/*
	================
	plugin
	================
	*/
	const plugin = () => ({
		name: "beta-frozen-inputs",
		enforce: "pre",
		/*
		================
		resolveId
		================
		*/
		resolveId( id, importer ) {
			const p = id.startsWith( "/src/" ) ?
				path.join( base, id.slice( 1 ) ) :
				id.startsWith( "@/" ) ?
				path.join( base, "src", id.slice( 2 ) ) :
				id.startsWith( "." ) && importer ?
				path.resolve( path.dirname( importer.split( "?" )[0] ), id ) :
				id;
			if ( !path.isAbsolute( p ) ) return;
			for (
				const suffix of [ "", ".ts", ".tsx", ".js", "/index.ts" ]
			) if ( inputs.has( normal( p + suffix ) ) ) return normal( p + suffix );
		},
		/*
		================
		load
		================
		*/
		load( id ) {
			if ( id.includes( "?" ) ) return;
			const p = normal( id );
			if ( p.startsWith( normal( path.join( base, "src" ) ) + "/" ) && !inputs.has( p ) ) {
				throw Error(
					"Unfrozen source dependency " + p
				);
			}
			return inputs.get( p );
		},
		transformIndexHtml: {
			order: "pre",
			// Each page builds from its own frozen copy, never the game's.
			handler: ( _html, context ) => {
				const page = normal( path.relative( base, context.filename ) );
				if ( source[page] === undefined ) throw Error( "Unfrozen application page " + page );
				return source[page];
			}
		},
		/*
		================
		generateBundle
		================
		*/
		generateBundle( _options, bundle ) {
			for ( const [name, entry] of Object.entries( bundle ) ) {
				if ( name.endsWith( ".map" ) ) {
					safeName( name );
					maps.set( name, entry.source );
					delete bundle[name];
				}
			}
		}
	});
	const staging = path.resolve( directory, "../../private/compiled-" + mode );
	await mkdir( staging, { recursive: true } );
	// The banner and the published source paths, for page and worker chunks alike.
	const output = releaseSourceOutput( base, clientStamp( base ).revision );
	await build( {
		root: base,
		configFile: false,
		define: clientBuildDefinitions( base ),
		envDir: false,
		envPrefix: [],
		mode,
		publicDir: false,
		logLevel: "warn",
		plugins: [ plugin() ],
		resolve: { alias: { "@": path.join( base, "src" ) } },
		worker: { plugins: () => [ plugin() ], rollupOptions: { output } },
		build: {
			outDir: staging,
			emptyOutDir: false,
			sourcemap: true,
			minify: "esbuild",
			rollupOptions: {
				// The frozen pages (freezeSource holds every APPLICATION_PAGES entry).
				input: Object.fromEntries(
					APPLICATION_PAGES.filter( page => source[page] !== undefined ).map( page => [
						page.replace( /\.html$/, "" ),
						path.join( base, page )
					] )
				),
				output
			}
		},
		// frame-probes.ts folds its probe lookup away outside development, so
		// no diagnostic global name reaches the release (policy.mjs checks it).
		esbuild: { legalComments: "eof" }
	} );
	// Vite may emit worker maps after generateBundle. Final filesystem outputs
	// are the authority; intermediate compiler output never enters the web root.
	for ( const name of await files( staging ) ) {
		const bytes = await readFile( path.join( staging, name ) );
		if ( name.endsWith( ".map" ) ) maps.set( name, bytes );
		else await write( path.join( directory, name ), bytes );
	}
	// Each map ships beside its chunk only when it shows exactly the frozen
	// source it was compiled from.
	for ( const [name, bytes] of maps ) {
		inspectSourceMap( name, bytes, source );
		await write( path.join( directory, name ), bytes );
	}
	for ( const name of await files( directory ) ) {
		inspect( name, await readFile( path.join( directory, name ) ), { application: true } );
	}
	return maps;
}
/*
================
documentAssetUrls

The asset URLs a built page or stylesheet makes the browser load itself.
Script literals are not listed: scripts read assets through the pack reader.
================
*/
export function documentAssetUrls( name, text ) {
	if ( !name.endsWith( ".html" ) && !name.endsWith( ".css" ) ) return [];
	return [ ...text.matchAll( /\/assets\/[A-Za-z0-9_.\/-]+/g ) ].map( match => match[0] );
}
/*
================
requireNativeAssets

Every asset URL the built application loads by itself must be declared
native, and every declared native asset must be a published member.
================
*/
export function requireNativeAssets( applicationFiles, native, members ) {
	for ( const [name, text] of applicationFiles ) {
		for ( const url of documentAssetUrls( name, text ) ) {
			if ( applicationFiles.has( url.slice( 1 ) ) ) continue;
			if ( !native.has( url ) ) {
				throw Error( `${name} loads ${url} by URL; declare it in foundation/assets/native-assets.ts` );
			}
		}
	}
	for ( const url of native ) {
		if ( !members.has( url ) ) throw Error( "Native asset is not a published member: " + url );
	}
}
/*
================
releaseMime

The type an application file is served as.
================
*/
function releaseMime( name ) {
	if ( name.endsWith( ".map" ) ) return "application/json";
	if ( name.endsWith( ".js" ) ) return "text/javascript";
	return name.endsWith( ".css" ) ? "text/css" : "text/html";
}
/*
================
buildBeta
================
*/
/** @param {{ destination?: string, assetRoot?: string, makeArchive?: boolean, sourceSnapshot?: string, packMemo?: any, previous?: string }} [options] */
export async function buildBeta(
	{
		destination = path.join( root, "temp/artifacts", "beta", new Date().toISOString().replace( /[:.]/g, "-" ) ),
		assetRoot = CLIENT_PUBLIC_ROOT,
		makeArchive = true,
		sourceSnapshot,
		// Remembered pack projections (pack-memo.mjs); a test passes its own.
		packMemo,
		// The previous package (the directory holding its release.json):
		// payloads it already holds byte for byte are linked, not
		// written again (previousPayloadSource, #4337).
		previous
	} = {}
) {
	// A fresh generation only: never delete or reuse a directory that could hold
	// someone else's artifacts. Private maps are a sibling of the deployable package.
	await mkdir( destination, { recursive: false } );
	const packageRoot = path.join( destination, "package" ), privateRoot = path.join( destination, "private" );
	// Read before anything is compiled: a refused previous package
	// stops the build here, not after the application is built.
	const previousFiles = await previousPayloadInventory( previous );
	const source = sourceSnapshot ? JSON.parse( await readFile( sourceSnapshot, "utf8" ) ) : await freezeSource(),
		inputHash = sha( JSON.stringify( source ) );
	await write( path.join( privateRoot, "source.json" ), JSON.stringify( source ) );
	// The asset base is refused before the application is compiled: a
	// release ships only what the current pipeline produced (every packed
	// asset has a build owner) and everything the pipeline claims (no
	// claimed asset missing), so an index that quietly lost claimed
	// paths is never packaged thinner (2026-11-10;
	// scripts/build/shared/publicationLedger.mjs).
	const authority = await readFile( path.join( assetRoot, "assets/packs/manifest.json" ) );
	const original = JSON.parse( authority ), index = publicIndex( original );
	requireRuntimeTextAssets( indexedPaths( index ) );
	// The client reads one data format; packaging any other would ship a
	// release whose code and data disagree.
	if ( original.assetSchema !== ASSET_SCHEMA ) {
		throw Error( `Asset data is schema ${original.assetSchema}; this client reads ${ASSET_SCHEMA}` );
	}
	const ledger = await verifyIndexClaims( original );
	if ( ledger.length > 0 ) {
		throw Error(
			`The published pack index disagrees with the publication ledger: ${ledger.join( "; " )}. ` +
				"Run `pnpm assets build full`, then package again."
		);
	}
	const applicationRoot = path.join( packageRoot, "application" ),
		maps = await buildApplication( { directory: applicationRoot, source } );
	for ( const [name, map] of maps ) await write( path.join( privateRoot, "maps", name ), map );
	const manifest = {
		format: RELEASE_FORMAT,
		// The release protocol compiled into this build; release admission
		// compares it with the declared one (the release's client bundler).
		protocol: RELEASE_PROTOCOL,
		assetSchema: ASSET_SCHEMA,
		sourceHash: inputHash,
		files: [],
		routes: [],
		excludedGroups: [],
		privateMaps: maps.size
	};
	/*
	================
	add
	================
	*/
	// What add inspected, by path and sha256: verifyDirectory below skips
	// re-inspecting a file whose bytes still match (#4337).
	const inspected = new Map();
	// vouched: the pack memo already saw these exact bytes pass inspect.
	// source: the pack file these bytes were read from, when they are that
	// pack unchanged; the package then links it instead of copying it.
	// Without one, a payload the previous package holds byte for byte
	// links from it instead (previousPayloadSource).
	const add = async ( file, bytes, kind, vouched = false, source = null ) => {
		safeName( file );
		if ( !vouched ) inspect( file, bytes, { application: kind === "application" } );
		const digest = sha( bytes );
		const linkSource = source ?? previousPayloadSource( previous, previousFiles, file, bytes.length, digest );
		if ( linkSource ) await linkOrWrite( path.join( packageRoot, file ), bytes, linkSource );
		else await write( path.join( packageRoot, file ), bytes );
		inspected.set( file, digest );
		manifest.files.push( { path: file, length: bytes.length, sha256: digest, kind } );
	};
	/*
	================
	route
	================
	*/
	const route = ( { url, file, length, mime, offset = 0, encoding } ) => {
		safeName( url.slice( 1 ) );
		manifest.routes.push( { url, file, offset, length, mime, ...(encoding ? { encoding } : {}) } );
	};
	const applicationFiles = new Map();
	for ( const name of await files( applicationRoot ) ) {
		const bytes = await readFile( path.join( applicationRoot, name ) );
		applicationFiles.set( name, bytes.toString( "utf8" ) );
		manifest.files.push( {
			path: "application/" + name,
			length: bytes.length,
			sha256: sha( bytes ),
			kind: "application"
		} );
		route( {
			url: "/" + name,
			file: "application/" + name,
			length: bytes.length,
			mime: releaseMime( name )
		} );
	}
	manifest.assetAuthorityHash = sha( authority );
	manifest.excludedGroups = original.groups.filter( g => !index.groups.includes( g ) ).map( g => g.name );
	const native = new Set( nativeAssetUrls() );
	requireNativeAssets( applicationFiles, native, new Set( indexedPaths( index ) ) );
	const memo = packMemo ?? await openPackMemo();
	/*
	================
	projectRemembered

	The pack's public payload: the memo's when it holds this pack under
	this code, else projected here; the caller records a fresh one once it
	has passed inspection (add).
	================
	*/
	const projectRemembered = async ( pack, packBytes, members ) => {
		const remembered = await memo.lookup( pack, members, packBytes );
		return remembered ? { bytes: remembered, vouched: true } : {
			bytes: projectPack( pack, packBytes, members ),
			vouched: false
		};
	};
	// A browser-loaded path served by an alias is routed to its member's
	// bytes (scripts/build/assetPackAliases.mjs).
	const membersByPack = Map.groupBy( index.assets, member => member.packPath );
	const nativeAliases = new Map();
	for ( const alias of index.aliases ?? [] ) {
		if ( !native.has( alias.path ) ) continue;
		const key = alias.of.toLowerCase();
		nativeAliases.set( key, [ ...(nativeAliases.get( key ) ?? []), alias.path ] );
	}
	// Pack members are inspected even when no loose representation remains.
	for ( const group of index.groups ) {
		for ( const pack of group.packs ) {
			console.log( "[beta] pack", group.name, pack.path );
			/*
			================
			resolve
			================
			*/
			const resolve = n => path.join( assetRoot, safeName( n.slice( 1 ) ) );
			const packBytes = await readFile( resolve( pack.path ) );
			if ( packBytes.length !== pack.bytes || sha( packBytes ) !== pack.sha256 ) {
				throw Error( "Publication pack drift " + pack.path );
			}
			const members = membersByPack.get( pack.path ) ?? [];
			const { bytes, vouched } = await projectRemembered( pack, packBytes, members );
			const file = "payload/" + pack.sha256 + ".bin";
			await add( file, bytes, "data", vouched, unchangedPack( bytes, packBytes, resolve( pack.path ) ) );
			if ( !vouched ) await memo.record( pack, members, packBytes, bytes );
			route( { url: pack.path, file, length: bytes.length, mime: "application/octet-stream" } );
			const { header, dataStart: start } = parsePackHeader( bytes, pack.path );
			if ( header.files.length !== members.length ) throw Error( "Pack membership drift" );
			const entries = new Map( header.files.map( entry => [ entry.path, entry ] ) );
			if ( entries.size !== members.length ) throw Error( "Duplicate pack member" );
			for ( const a of members ) {
				const e = entries.get( a.path );
				if (
					!e || e.offset !== a.offset || e.length !== a.length || e.sha256 !== a.sha256 ||
					!sameStoredForm( e, a )
				) {
					throw Error( "Pack index drift " + a.path );
				}
				// Members are read from the pack; only browser-loaded files get a URL,
				// and the browser needs their plain bytes: a compressed member is
				// published decoded as its own file.
				const urls = [
					...(native.has( a.path ) ? [ a.path ] : []),
					...(nativeAliases.get( a.path.toLowerCase() ) ?? [])
				];
				if ( urls.length === 0 ) continue;
				if ( !a.stored ) {
					for ( const url of urls ) {
						route( { url, file, length: a.length, mime: a.mime, offset: start + a.offset } );
					}
					continue;
				}
				const plain = decodeStoredMember( storedMemberBytes( bytes, start, a, pack.path ), a );
				const plainFile = "payload/" + a.sha256 + path.extname( a.path ).toLowerCase();
				await add( plainFile, plain, "data" );
				for ( const url of urls ) route( { url, file: plainFile, length: plain.length, mime: a.mime } );
			}
		}
	}
	for ( const group of index.groups ) {
		const members = index.assets.filter( a => a.group === group.name );
		group.totalBytes = members.reduce( ( n, a ) => n + a.length, 0 );
		group.assetCount = members.length;
	}
	const indexBytes = Buffer.from( JSON.stringify( index ) );
	await add( "publication.json", indexBytes, "data" );
	route( {
		url: "/assets/packs/manifest.json",
		file: "publication.json",
		length: indexBytes.length,
		mime: "application/json"
	} );
	if (
		sha( await readFile( path.join( assetRoot, "assets/packs/manifest.json" ) ) ) !== manifest.assetAuthorityHash
	) throw Error( "Asset publication changed during freeze; package not accepted" );
	// The HD set (#2061) ships behind its own index beside the default one,
	// under the same audience classification (policy.mjs). A build without
	// the set has no /hd routes and the client reads the missing index as
	// an empty set. Members get no routes of their own: the client reads
	// them through the pack reader, as with the ASTC variants.
	const hdAuthority = await readFile( path.join( assetRoot, "hd/packs/manifest.json" ) ).catch( error => {
		if ( error?.code === "ENOENT" ) return null;
		throw error;
	} );
	if ( hdAuthority ) {
		const hdIndex = publicIndex( JSON.parse( hdAuthority ) );
		const hdMembersByPack = Map.groupBy( hdIndex.assets, member => member.packPath );
		for ( const group of hdIndex.groups ) {
			for ( const pack of group.packs ) {
				console.log( "[beta] hd pack", group.name, pack.path );
				const resolve = n => path.join( assetRoot, safeName( n.slice( 1 ) ) );
				const packBytes = await readFile( resolve( pack.path ) );
				if ( packBytes.length !== pack.bytes || sha( packBytes ) !== pack.sha256 ) {
					throw Error( "HD publication pack drift " + pack.path );
				}
				const members = hdMembersByPack.get( pack.path ) ?? [];
				const { bytes, vouched } = await projectRemembered( pack, packBytes, members );
				const file = "payload/" + pack.sha256 + ".bin";
				await add( file, bytes, "data", vouched, unchangedPack( bytes, packBytes, resolve( pack.path ) ) );
				if ( !vouched ) await memo.record( pack, members, packBytes, bytes );
				route( { url: pack.path, file, length: bytes.length, mime: "application/octet-stream" } );
			}
		}
		const hdIndexBytes = Buffer.from( JSON.stringify( hdIndex ) );
		await add( "hd-publication.json", hdIndexBytes, "data" );
		route( {
			url: "/hd/packs/manifest.json",
			file: "hd-publication.json",
			length: hdIndexBytes.length,
			mime: "application/json"
		} );
	}
	// Required runtime metadata is derived from this release's published members.
	// A loose development sidecar cannot be assumed to survive pack projection.
	if ( !manifest.routes.some( row => row.url === BACKGROUND_INSTALL_PUBLIC_PATH ) ) {
		const installBytes = Buffer.from(
			JSON.stringify( backgroundInstallDocument( indexedPaths( index ) ) )
		);
		const installFile = "payload/" + sha( installBytes ) + ".json";
		await add( installFile, installBytes, "data" );
		route( {
			url: BACKGROUND_INSTALL_PUBLIC_PATH,
			file: installFile,
			length: installBytes.length,
			mime: "application/json"
		} );
	}
	await compressRoutes( packageRoot, manifest );
	manifest.files.sort( ( a, b ) => a.path.localeCompare( b.path ) );
	manifest.routes.sort( ( a, b ) => a.url.localeCompare( b.url ) );
	manifest.releaseId = releaseIdentity( manifest );
	await write( path.join( packageRoot, "release.json" ), JSON.stringify( manifest, null, 2 ) );
	await verifyDirectory( packageRoot, { inspected } );
	if ( makeArchive ) await archiveRelease( packageRoot, path.join( destination, "client-beta.tar" ) );
	await write( path.join( privateRoot, "release-id.txt" ), manifest.releaseId );
	await write(
		path.join( privateRoot, "debug.json" ),
		JSON.stringify(
			{
				releaseId: manifest.releaseId,
				maps: Object.fromEntries( [ ...maps ].map( ( [n, b] ) => [ n, sha( b ) ] ) )
			},
			null,
			2
		)
	);
	console.log( "[beta] verified", destination, manifest.releaseId );
	return { destination, packageRoot, privateRoot, manifest };
}
/*
================
betaArguments

The command line: [destination] [--source <snapshot>] [--no-archive]
[--previous <package>]. --no-archive skips client-beta.tar: the release
build reads only <destination>/package (ops release_data.py), and the
4.18 GB archive took about two minutes of every release build for no
reader (#4337). --previous names the previous release's package (the
directory holding its release.json); payloads it already holds byte
for byte are linked into this package, not written again (#4337).
================
*/
export function betaArguments( argv ) {
	const options = {}, rest = [ ...argv ];
	if ( rest.length && !rest[0].startsWith( "--" ) ) options.destination = path.resolve( rest.shift() );
	while ( rest.length ) {
		const flag = rest.shift();
		if ( flag === "--source" && rest.length ) options.sourceSnapshot = path.resolve( rest.shift() );
		else if ( flag === "--no-archive" ) options.makeArchive = false;
		else if ( flag === "--previous" && rest.length ) options.previous = path.resolve( rest.shift() );
		else throw Error( `build.mjs: unknown argument ${flag}` );
	}
	return options;
}
if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) {
	await mkdir( path.join( root, "temp/artifacts/beta" ), { recursive: true } );
	await buildBeta( betaArguments( process.argv.slice( 2 ) ) );
}
