/*
===========================================================================

publicationLedger.test.mjs - owners claim, replace, merge and audit

Runs the ledger against an isolated generated root: a complete run
replaces its owner's record, a partial run merges, sidecars follow their
base, and the audit reports exactly the swept files nobody claimed.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp( path.join( os.tmpdir(), "sro-ledger-" ) );
process.env.SRO_GENERATED_ROOT = root;
const ledger = await import( "../../build/shared/publicationLedger.mjs" );
const audit = await import( "../../build/shared/publicationAudit.mjs" );
const assets = path.join( root, "client-public", "assets" );
const archiveRoot = path.join( root, "archives" );

/*
================
publicFile
================
*/
async function publicFile( publicPath, bytes = "x" ) {
	const file = path.join( root, "client-public", publicPath.slice( 1 ) );
	await mkdir( path.dirname( file ), { recursive: true } );
	await writeFile( file, bytes );
	return file;
}

test.after( () => rm( root, { recursive: true, force: true } ) );

/*
================
commitEveryOwner

Every expected owner commits one complete run. claims maps an owner to
what it claims in that run; the others claim nothing.
================
*/
async function commitEveryOwner( claims = {} ) {
	for ( const owner of ledger.expectedOwners() ) {
		ledger.beginPublication( owner );
		await claims[owner]?.();
		await ledger.commitPublication();
	}
}

test("only files under client-public/assets outside the pack tail are public", () => {
	assert.equal( ledger.toPublicPath( path.join( assets, "images", "a.png" ) ), "/assets/images/a.png" );
	assert.equal( ledger.toPublicPath( path.join( assets, "packs", "x.bin" ) ), null );
	assert.equal( ledger.toPublicPath( path.join( assets, "manifest.json" ) ), null );
	assert.equal( ledger.toPublicPath( path.join( root, "intermediate", "a.png" ) ), null );
});

test("claims outside an open publication are ignored", async () => {
	ledger.claimPublicFile( path.join( assets, "stray.png" ) );
	assert.equal( (await ledger.currentClaims()).has( "/assets/stray.png" ), false );
});

test("a complete run replaces its record and a partial run merges", async () => {
	ledger.beginPublication( "outdoor-world" );
	ledger.claimPublicPaths( [ "/assets/world/a.json", "/assets/world/b.json" ] );
	await ledger.commitPublication();
	ledger.beginPublication( "outdoor-world", { complete: false } );
	ledger.claimPublicPaths( [ "/assets/world/c.json" ] );
	await ledger.commitPublication();
	let { owners } = await ledger.readClaims();
	assert.deepEqual( [ ...owners.get( "outdoor-world" ).keys() ].sort(), [
		"/assets/world/a.json",
		"/assets/world/b.json",
		"/assets/world/c.json"
	] );
	ledger.beginPublication( "outdoor-world" );
	ledger.claimPublicPaths( [ "/assets/world/a.json" ] );
	await ledger.commitPublication();
	({ owners } = await ledger.readClaims());
	assert.deepEqual( [ ...owners.get( "outdoor-world" ).keys() ], [ "/assets/world/a.json" ] );
});

test("a precompressed sidecar follows its base, and a base its packed .gz member", () => {
	const claimed = new Set( [ "/assets/data/a.json", "/assets/data/b.json.gz" ] );
	assert.ok( ledger.isClaimed( "/assets/data/a.json.gz", claimed ) );
	assert.ok( ledger.isClaimed( "/assets/data/A.json.br", claimed ) );
	assert.ok( ledger.isClaimed( "/assets/data/b.json", claimed ) );
	assert.ok( !ledger.isClaimed( "/assets/data/c.png", claimed ) );
});

test("an incomplete ledger reports unclaimed files and moves nothing", async () => {
	const stale = await publicFile( "/assets/images/stale.png", "1234" );
	await publicFile( "/assets/images/live.png" );
	ledger.beginPublication( "resource-build" );
	ledger.claimPublicPaths( [ "/assets/images/live.png" ] );
	await ledger.commitPublication();
	const groups = [ { name: "game-images", files: [ "/assets/images/live.png", "/assets/images/stale.png" ] } ];
	const report = await audit.auditClaims( groups, { archiveRoot } );
	assert.deepEqual( report.unclaimed, [ { path: "/assets/images/stale.png", group: "game-images", bytes: 4 } ] );
	assert.equal( report.archived, false );
	assert.ok( report.missingOwners.includes( "family-quickslot" ) );
	assert.deepEqual( report.groups, groups );
	await stat( stale );
	const written = JSON.parse( await readFile( path.join( root, "unclaimed-assets.json" ), "utf8" ) );
	assert.equal( written.files, 1 );
});

test("a complete ledger soft-archives unclaimed files and retired owners' records", async () => {
	const stale = await publicFile( "/assets/images/stale.png", "1234" );
	await publicFile( "/assets/images/live.png" );
	const staleBase = await publicFile( "/assets/data/stale.json", "{}" );
	const staleBrotli = await publicFile( "/assets/data/stale.json.br" );
	await publicFile( "/assets/data/stale.json.gz" );
	await commitEveryOwner( {
		"resource-build": async () => {
			ledger.claimPublicPaths( [ "/assets/images/live.png" ] );
		}
	} );
	ledger.beginPublication( "family-renamed-away" );
	ledger.claimPublicPaths( [ "/assets/images/stale.png" ] );
	await ledger.commitPublication();
	const groups = [
		{ name: "game-images", files: [ "/assets/images/live.png", "/assets/images/stale.png" ] },
		{ name: "game-data", files: [ "/assets/data/stale.json.gz" ] }
	];
	const report = await audit.auditClaims( groups, { archiveRoot } );
	assert.equal( report.archived, true );
	// The stale member's base and sibling sidecars go with it, or the next build regenerates it.
	await assert.rejects( stat( staleBase ), { code: "ENOENT" } );
	await assert.rejects( stat( staleBrotli ), { code: "ENOENT" } );
	assert.deepEqual( report.retiredOwners, [ "family-renamed-away" ] );
	assert.deepEqual( report.groups, [
		{ name: "game-images", files: [ "/assets/images/live.png" ] },
		{ name: "game-data", files: [] }
	] );
	await assert.rejects( stat( stale ), { code: "ENOENT" } );
	assert.equal( (await ledger.readClaims()).owners.has( "family-renamed-away" ), false );
	const index = { assets: [ { path: "/assets/images/live.png" }, { path: "/assets/images/gone.png" } ] };
	assert.match(
		(await audit.verifyIndexClaims( index )).join( "" ),
		/1 packed asset\(s\) claimed by no build owner/
	);
	assert.deepEqual( await audit.verifyIndexClaims( { assets: [ { path: "/assets/images/live.png" } ] } ), [] );
});

test("a file a claimed manifest names but no step produced is local-only, not garbage", async () => {
	await publicFile( "/assets/npc/Manifest.json", JSON.stringify( { models: { a: "/assets/npc/catalog.json" } } ) );
	await publicFile( "/assets/npc/catalog.json", JSON.stringify( { glb: "/assets/npc/Model.glb" } ) );
	await publicFile( "/assets/npc/Model.glb" );
	await publicFile( "/assets/npc/orphan.glb" );
	await commitEveryOwner( {
		"resource-build": async () => {
			ledger.claimPublicPaths( [ "/assets/npc/Manifest.json", "/assets/npc/catalog.json" ] );
		}
	} );
	const index = {
		assets: [ "/assets/npc/catalog.json", "/assets/npc/Model.glb", "/assets/npc/orphan.glb" ].map( path => ({
			path,
			length: 1
		}) )
	};
	const report = await audit.indexClaimReport( index );
	assert.deepEqual( report.localOnly.map( row => row.path ), [ "/assets/npc/Model.glb" ] );
	assert.deepEqual( report.unclaimed.map( row => row.path ), [ "/assets/npc/orphan.glb" ] );
	assert.match( (await audit.verifyIndexClaims( index )).join( "; " ), /produced by no current build step/ );
	const groups = [ { name: "game-models", files: [ "/assets/npc/Model.glb", "/assets/npc/orphan.glb" ] } ];
	await assert.rejects( audit.auditClaims( groups, { archiveRoot } ), /a fresh clone would not have them/ );
	await stat( path.join( assets, "npc", "orphan.glb" ) );
});

test("a kept output claims what it names, so a reusing run leaves nothing local-only", async () => {
	await publicFile(
		"/assets/world/outdoor/regions/region-1.json",
		JSON.stringify( {
			lightmap: "/assets/world/outdoor/terrain-lightmaps/1-1.Texture",
			catalog: "/assets/world/outdoor/c.json"
		} )
	);
	await publicFile( "/assets/world/outdoor/c.json", JSON.stringify( { mesh: "/assets/world/outdoor/m.json" } ) );
	await publicFile( "/assets/world/outdoor/terrain-lightmaps/1-1.Texture" );
	await publicFile( "/assets/world/outdoor/m.json", "{}" );
	await commitEveryOwner( {
		// A complete run that kept its bundle instead of rebuilding it.
		"outdoor-world": async () => {
			await ledger.claimKeptOutput( path.join( assets, "world", "outdoor", "regions", "region-1.json" ) );
		}
	} );
	const named = [
		"/assets/world/outdoor/regions/region-1.json",
		"/assets/world/outdoor/terrain-lightmaps/1-1.Texture",
		"/assets/world/outdoor/c.json",
		"/assets/world/outdoor/m.json"
	];
	const report = await audit.indexClaimReport( { assets: named.map( path => ({ path, length: 1 }) ) } );
	assert.deepEqual( report.localOnly, [] );
	assert.deepEqual( report.unclaimed, [] );
	// The spelling the manifest wrote is the one claimed (case-sensitive hosts).
	assert.ok(
		(await ledger.readClaims()).owners.get( "outdoor-world" ).has(
			"/assets/world/outdoor/terrain-lightmaps/1-1.texture"
		)
	);
});

test("inside a build the UI preload sweep lists only images a current step produced", async () => {
	const { buildUiImagePreloadManifest } = await import( "../../build/uiImagePreload.mjs" );
	const interfaceRoot = "/assets/images/Media_extracted/interface/";
	await publicFile( `${interfaceRoot}live.png` );
	await publicFile( `${interfaceRoot}stale.png` );
	ledger.beginPublication( "resource-build" );
	try {
		ledger.claimPublicPaths( [ `${interfaceRoot}live.png` ] );
		const manifest = await buildUiImagePreloadManifest();
		// The stale image stays out, so the audit archives it instead of
		// refusing the build over a dependency nothing produced.
		assert.deepEqual( manifest.images.map( image => image.path ), [ `${interfaceRoot}live.png` ] );
	} finally {
		await ledger.commitPublication();
	}
	// Outside a build the sweep keeps listing what is on disk.
	const standalone = await buildUiImagePreloadManifest();
	assert.equal( standalone.images.length, 2 );
});

test("kept outputs sharing a catalog are walked once and still claim everything", async () => {
	const regions = [ "a", "b" ].map( name => `/assets/world/shared/region-${name}.json` );
	for ( const [index, region] of regions.entries() ) {
		await publicFile(
			region,
			JSON.stringify( {
				catalog: "/assets/world/shared/catalog.json",
				lightmap: `/assets/world/shared/lm-${index}.texture`
			} )
		);
		await publicFile( `/assets/world/shared/lm-${index}.texture` );
	}
	await publicFile(
		"/assets/world/shared/catalog.json",
		JSON.stringify( { mesh: "/assets/world/shared/mesh.json" } )
	);
	await publicFile( "/assets/world/shared/mesh.json", "{}" );
	await commitEveryOwner( {
		"outdoor-world": async () => {
			// Concurrent lanes, as the outdoor builder runs them.
			await Promise.all(
				regions.map( region => ledger.claimKeptOutput( path.join( root, "client-public", region.slice( 1 ) ) ) )
			);
		}
	} );
	const named = [
		...regions,
		"/assets/world/shared/lm-0.texture",
		"/assets/world/shared/lm-1.texture",
		"/assets/world/shared/catalog.json",
		"/assets/world/shared/mesh.json"
	];
	const report = await audit.indexClaimReport( { assets: named.map( path => ({ path, length: 1 }) ) } );
	assert.deepEqual( [ ...report.localOnly, ...report.unclaimed ], [] );
});

test("an interface image only a retired family claims stays out of the preload and is archived", async () => {
	const { buildUiImagePreloadManifest } = await import( "../../build/uiImagePreload.mjs" );
	const interfaceRoot = "/assets/images/Media_extracted/interface/retired/";
	const live = `${interfaceRoot}live.png`, stale = `${interfaceRoot}stale.png`;
	await publicFile( live );
	await publicFile( stale );
	// A family that no longer exists left its record claiming the stale image.
	ledger.beginPublication( "family-retired-art" );
	ledger.claimPublicPaths( [ stale ] );
	await ledger.commitPublication();
	await commitEveryOwner( {
		"resource-build": async () => {
			ledger.claimPublicPaths( [ live ] );
			const manifest = await buildUiImagePreloadManifest();
			const listed = manifest.images.map( image => image.path ).filter( path =>
				path.startsWith( interfaceRoot )
			);
			assert.deepEqual( listed, [ live ], "the retired claim does not make the stale image current" );
		}
	} );
	// The same audit that ignores retired owners now archives instead of refusing.
	await audit.auditClaims( [ { name: "native-ui", files: [ live, stale ] } ], { archiveRoot } );
	await assert.rejects(
		stat( path.join( assets, "images", "Media_extracted", "interface", "retired", "stale.png" ) ),
		{ code: "ENOENT" }
	);
	assert.equal( (await ledger.readClaims()).owners.has( "family-retired-art" ), false );
	await stat( path.join( assets, "images", "Media_extracted", "interface", "retired", "live.png" ) );
});

test("a second open publication is refused", () => {
	ledger.beginPublication( "family-a" );
	assert.throws( () => ledger.beginPublication( "family-b" ), /still open/ );
	ledger.abandonPublication();
});

test("a family run inside the build records its own owner and the build's claims resume", async () => {
	ledger.beginPublication( "resource-build" );
	ledger.claimPublicPaths( [ "/assets/data/build.json" ] );
	await ledger.withPublication( "family-guide", async () => {
		ledger.claimPublicPaths( [ "/assets/data/guide.json" ] );
	} );
	ledger.claimPublicPaths( [ "/assets/data/after.json" ] );
	await ledger.commitPublication();
	const { owners } = await ledger.readClaims();
	assert.deepEqual( [ ...owners.get( "family-guide" ).keys() ], [ "/assets/data/guide.json" ] );
	assert.deepEqual( [ ...owners.get( "resource-build" ).keys() ].sort(), [
		"/assets/data/after.json",
		"/assets/data/build.json"
	] );
});

test("a claimed file that is not on disk refuses the pack tail", async () => {
	await publicFile( "/assets/images/live.png" );
	// The outdoor owner's record still claims the texture under its proper
	// name, but the file never reached this tree (2026-11-10).
	const claimedMissing = "/assets/world/outdoor/object-textures/rock mt/중심벽.texture";
	await commitEveryOwner( {
		"resource-build": async () => {
			await ledger.claimPublicPaths( [ "/assets/images/live.png" ] );
		},
		"outdoor-world": async () => {
			await ledger.claimPublicPaths( [ claimedMissing ] );
		}
	} );
	const message = await audit.auditClaims(
		[ { name: "game-images", files: [ "/assets/images/live.png" ] } ],
		{ archiveRoot: path.join( root, "archive" ) }
	)
		.then( () => "", error => error.message );
	assert.match( message, /claimed by a build owner but are not on disk/ );
	assert.ok( message.includes( claimedMissing ), "the refusal names the missing claimed path" );
});

test("an unclaimed non-ASCII name is a damaged copy, never archived", async () => {
	await publicFile( "/assets/images/live.png" );
	// The same texture as the copy damage of 2026-11-10 spelled it: the
	// Hangul name read through the wrong code page.
	const damagedFile = await publicFile( "/assets/world/outdoor/object-textures/rock mt/\u221E\u00F1\u00E6.texture" );
	await commitEveryOwner( {
		"resource-build": async () => {
			await ledger.claimPublicPaths( [ "/assets/images/live.png" ] );
		}
	} );
	const message = await audit.auditClaims(
		[ { name: "game-images", files: [ "/assets/images/live.png" ] } ],
		{ archiveRoot: path.join( root, "archive" ) }
	)
		.then( () => "", error => error.message );
	assert.match( message, /damaged non-ASCII names no build owner claims/ );
	await stat( damagedFile );
	await rm( damagedFile );
});

test("an unclaimed Hangul name is the source's spelling, not a damaged copy", async () => {
	await publicFile( "/assets/images/live.png" );
	// A BC7 variant of a Korean-named rock texture, left when the BC7 set
	// was turned off (#5460): the r-4f7823eff release build stopped on it.
	const stale = await publicFile( "/assets/texture-variants/bc7/rock mt/\uC911\uC2EC\uBCBD.texture" );
	await commitEveryOwner( {
		"resource-build": async () => {
			await ledger.claimPublicPaths( [ "/assets/images/live.png" ] );
		}
	} );
	const report = await audit.auditClaims(
		[ { name: "game-images", files: [ "/assets/images/live.png" ] } ],
		{ archiveRoot: path.join( root, "archive" ) }
	);
	// No refusal; a file no pack group sweeps is not packed and stays put.
	assert.deepEqual( report.suspectNames, [] );
	assert.equal( report.archived, true );
	await stat( stale );
	await rm( stale );
});

test("a named baseline refuses a still-claimed path the new index drops", async () => {
	const { buildAssetPacks } = await import( "../../build/assetPacks.mjs" );
	const publicRoot = path.join( root, "client-public" );
	const model = name => `/assets/models/${name}.glb`;
	for ( const name of [ "a", "b", "c" ] ) await publicFile( model( name ) );
	const claim = claimed => commitEveryOwner( { "resource-build": () => ledger.claimPublicPaths( claimed ) } );
	await claim( [ model( "a" ), model( "b" ), model( "c" ) ] );
	const baselinePath = path.join( root, "baseline-index.json" );
	await writeFile(
		baselinePath,
		JSON.stringify( {
			format: "sro-asset-pack-index",
			version: 1,
			assetSchema: 1,
			generatedAt: "now",
			targetPackBytes: 1500,
			groups: [],
			assets: [ model( "a" ), model( "b" ), model( "c" ) ].map( publicPath => ({ path: publicPath }) )
		} )
	);
	const build = files =>
		buildAssetPacks( {
			publicRoot,
			outputRoot: path.join( publicRoot, "assets", "packs" ),
			hashCachePath: path.join( root, "hash-cache.json" ),
			targetBytes: 1500,
			baselineIndexPath: baselinePath,
			groups: [ { name: "game-models", load: "lazy", files } ]
		} );
	const message = await build( [ model( "a" ), model( "b" ) ] ).then( () => "", error => error.message );
	assert.match( message, /no build owner retired/ );
	assert.ok( message.includes( model( "c" ) ), "the refusal names the lost path" );
	await claim( [ model( "a" ), model( "b" ) ] );
	const built = await build( [ model( "a" ), model( "b" ) ] );
	assert.equal(
		built.assetCount + built.aliasCount,
		2,
		"once the owner retires the path the same build passes"
	);
});

test("an index that lost a claimed asset is refused, loose families aside", async () => {
	await commitEveryOwner( {
		"resource-build": async () => {
			await ledger.claimPublicPaths( [
				"/assets/models/a.glb",
				"/assets/models/b.glb",
				"/assets/fonts/sro-default.ttf",
				"/assets/fonts/native-ui-font-atlas.png",
				"/assets/packs/game-data-001-abcdef.bin"
			] );
		}
	} );
	const problems = await audit.verifyIndexClaims( { assets: [ { path: "/assets/models/a.glb" } ] } );
	assert.match( problems.join( "; " ), /2 asset\(s\) claimed by a build owner but missing from the pack index/ );
	assert.ok( problems.join( "; " ).includes( "/assets/models/b.glb" ), "the refusal names the lost asset" );
	assert.ok(
		problems.join( "; " ).includes( "/assets/fonts/native-ui-font-atlas.png" ),
		"a font atlas is a pack member, not loose: its loss is named too"
	);
	assert.deepEqual(
		await audit.verifyIndexClaims( {
			assets: [
				{ path: "/assets/models/a.glb" },
				{ path: "/assets/models/b.glb" },
				{ path: "/assets/fonts/native-ui-font-atlas.png" }
			]
		} ),
		[],
		"the loose .ttf files and the pack tail's own files are not pack members and never count as missing"
	);
});

/*
================
retainedAfterPaths

Megabytes still on the heap after a child keeps namedPublicPaths' answer
for a large text and drops the text: a kept path that is a view into the
text keeps all of it (#3422).
================
*/
function retainedAfterPaths() {
	const ledgerUrl = new URL( "../../build/shared/publicationLedger.mjs", import.meta.url ).href;
	const program = `
		const { namedPublicPaths } = await import( ${JSON.stringify( ledgerUrl )} );
		const filler = "x".repeat( 64 * 1024 );
		const kept = [];
		global.gc();
		const before = process.memoryUsage().heapUsed;
		for ( let region = 0; region < 64; region++ ) {
			let text = "{";
			for ( let i = 0; i < 16; i++ ) text += '"a' + i + '":"' + filler + '","p' + i + '":"/assets/world/region-' + region + '-' + i + '.json",';
			text += '"z":0}';
			kept.push( namedPublicPaths( text ) );
		}
		global.gc();
		console.log( ( process.memoryUsage().heapUsed - before ) / 1048576, kept.length );
	`;
	const run = spawnSync( process.execPath, [ "--expose-gc", "--input-type=module", "-e", program ], {
		encoding: "utf8"
	} );
	assert.equal( run.status, 0, run.stderr );
	return Number.parseFloat( run.stdout );
}

test("kept public paths do not keep the text they were read from", () => {
	// 64 texts of 1 MB each; their 1,024 paths alone are a few tens of kilobytes.
	const retained = retainedAfterPaths();
	assert.ok( retained < 8, `${retained.toFixed( 1 )} MB stayed reachable after the texts were dropped` );
});

// ============================================================================
// Digests (version 2): the record carries each claimed file's sha256 and size.

/*
================
recordedDigests
================
*/
async function recordedDigests( owner ) {
	const record = JSON.parse( await readFile( path.join( ledger.ledgerRoot(), `${owner}.json` ), "utf8" ) );
	assert.equal( record.version, 2 );
	return record.digests;
}

/*
================
sha
================
*/
async function sha( text ) {
	const { createHash } = await import( "node:crypto" );
	return createHash( "sha256" ).update( text ).digest( "hex" );
}

test("a claim with the written bytes records their digest without reading the file", async () => {
	ledger.beginPublication( "digest-written" );
	// The file on disk differs: the bytes the writer held are the claim.
	const file = await publicFile( "/assets/data/written.json", "on disk" );
	ledger.claimPublicFile( file, Buffer.from( "written" ) );
	const { hashed } = await ledger.commitPublication();
	assert.equal( hashed, 0 );
	assert.deepEqual( (await recordedDigests( "digest-written" ))["/assets/data/written.json"], [
		await sha( "written" ),
		7
	] );
});

test("a same-size rewrite with its old time restored records the new hash", async () => {
	const file = await publicFile( "/assets/data/same-size.json", "aaaa" );
	ledger.beginPublication( "digest-restored" );
	ledger.claimPublicFile( file );
	await ledger.commitPublication();
	const before = await stat( file );
	await writeFile( file, "bbbb" );
	const { utimes } = await import( "node:fs/promises" );
	await utimes( file, before.atime, before.mtime );
	// Rewritten and claimed without bytes (a copy): hashed again, never
	// matched on size and time.
	ledger.beginPublication( "digest-restored" );
	ledger.claimPublicFile( file );
	await ledger.commitPublication();
	assert.deepEqual( (await recordedDigests( "digest-restored" ))["/assets/data/same-size.json"], [
		await sha( "bbbb" ),
		4
	] );
});

test("a kept output keeps its recorded digest; a deleted one is recorded as absent", async () => {
	const kept = await publicFile( "/assets/data/kept.json", "kept" );
	const gone = await publicFile( "/assets/data/gone.json", "gone" );
	ledger.beginPublication( "digest-kept" );
	ledger.claimPublicFile( kept, Buffer.from( "kept" ) );
	ledger.claimPublicFile( gone, Buffer.from( "gone" ) );
	await ledger.commitPublication();
	await rm( gone );
	ledger.beginPublication( "digest-kept" );
	await ledger.claimKeptOutput( kept, [] );
	ledger.claimPublicFile( gone );
	const { hashed } = await ledger.commitPublication();
	const digests = await recordedDigests( "digest-kept" );
	assert.deepEqual( digests["/assets/data/kept.json"], [ await sha( "kept" ), 4 ] );
	assert.equal( digests["/assets/data/gone.json"], undefined );
	// Only the missing file was looked for; the kept one was not read.
	assert.equal( hashed, 1 );
});

test("a file that changes owner is recorded by its new owner only", async () => {
	const file = await publicFile( "/assets/data/moved.json", "moved" );
	ledger.beginPublication( "digest-old-owner" );
	ledger.claimPublicFile( file, Buffer.from( "moved" ) );
	await ledger.commitPublication();
	ledger.beginPublication( "digest-old-owner" );
	await ledger.commitPublication();
	ledger.beginPublication( "digest-new-owner" );
	ledger.claimPublicFile( file, Buffer.from( "moved" ) );
	await ledger.commitPublication();
	assert.equal( (await recordedDigests( "digest-old-owner" ))["/assets/data/moved.json"], undefined );
	assert.deepEqual( (await recordedDigests( "digest-new-owner" ))["/assets/data/moved.json"], [
		await sha( "moved" ),
		5
	] );
});

test("an interrupted run leaves the last record whole", async () => {
	const file = await publicFile( "/assets/data/interrupted.json", "first" );
	ledger.beginPublication( "digest-interrupted" );
	ledger.claimPublicFile( file, Buffer.from( "first" ) );
	await ledger.commitPublication();
	const before = await recordedDigests( "digest-interrupted" );
	// The run fails before its commit: nothing of it is written.
	ledger.beginPublication( "digest-interrupted" );
	ledger.claimPublicFile( file, Buffer.from( "second" ) );
	ledger.abandonPublication();
	assert.deepEqual( await recordedDigests( "digest-interrupted" ), before );
});

test("a version 1 record still counts and is upgraded by its next run", async () => {
	const file = await publicFile( "/assets/data/legacy.json", "legacy" );
	await mkdir( ledger.ledgerRoot(), { recursive: true } );
	await writeFile(
		path.join( ledger.ledgerRoot(), "digest-legacy.json" ),
		JSON.stringify( {
			format: "sro-publication-ledger",
			version: 1,
			owner: "digest-legacy",
			files: [ "/assets/data/legacy.json" ]
		} )
	);
	assert.ok( (await ledger.readClaims()).owners.get( "digest-legacy" ).has( "/assets/data/legacy.json" ) );
	ledger.beginPublication( "digest-legacy" );
	await ledger.claimKeptOutput( file, [] );
	await ledger.commitPublication();
	assert.deepEqual( (await recordedDigests( "digest-legacy" ))["/assets/data/legacy.json"], [
		await sha( "legacy" ),
		6
	] );
});

// ============================================================================
// Trust: a digest is reused only from a run that finished.

/*
================
killedRun

A child process opens owner's publication, overwrites file with bytes and
claims it, then dies before the commit.
================
*/
function killedRun( owner, file, bytes ) {
	const script = `
		const ledger = await import( ${
		JSON.stringify( new URL( "../../build/shared/publicationLedger.mjs", import.meta.url ).href )
	} );
		const { writeFileSync } = await import( "node:fs" );
		ledger.beginPublication( ${JSON.stringify( owner )} );
		writeFileSync( ${JSON.stringify( file )}, ${JSON.stringify( bytes )} );
		ledger.claimPublicFile( ${JSON.stringify( file )}, Buffer.from( ${JSON.stringify( bytes )} ) );
		process.exit( 9 );`;
	const run = spawnSync( process.execPath, [ "--input-type=module", "-e", script ], {
		env: { ...process.env, SRO_GENERATED_ROOT: root }
	} );
	assert.equal( run.status, 9, String( run.stderr ) );
}

test("a run killed after overwriting an output never has those bytes blessed; the rerun restores them", async () => {
	const file = await publicFile( "/assets/data/killed.json", "good" );
	ledger.beginPublication( "trust-killed" );
	ledger.claimPublicFile( file, Buffer.from( "good" ) );
	await ledger.commitPublication();
	killedRun( "trust-killed", file, "bad!" );
	const marker = path.join( ledger.ledgerRoot(), "trust-killed.dirty" );
	assert.ok( ledger.ownerUnfinished( "trust-killed" ) );
	// A builder that keeps the file as current: the commit refuses it and
	// the marker stays, so the record never names "bad!".
	ledger.beginPublication( "trust-killed" );
	await ledger.claimKeptOutput( file, [] );
	await assert.rejects( ledger.commitPublication(), /not its last committed bytes/ );
	assert.deepEqual( (await recordedDigests( "trust-killed" ))["/assets/data/killed.json"], [
		await sha( "good" ),
		4
	] );
	assert.ok( (await stat( marker )).isFile() );
	// The rerun builder writes its output again: committed, marker gone.
	ledger.beginPublication( "trust-killed" );
	await writeFile( file, "good" );
	ledger.claimPublicFile( file, Buffer.from( "good" ) );
	await ledger.commitPublication();
	assert.deepEqual( (await recordedDigests( "trust-killed" ))["/assets/data/killed.json"], [
		await sha( "good" ),
		4
	] );
	await assert.rejects( stat( marker ), { code: "ENOENT" } );
	assert.equal( ledger.ownerUnfinished( "trust-killed" ), false );
});

test("a vouched owner keeps what its killed run finished: no builder reruns", async () => {
	// The outdoor world's case: a killed run rebuilt one region, and its own
	// record (not this ledger) proves the new bytes. The next run keeps it.
	const file = await publicFile( "/assets/world/vouched/region-1.json", "old!" );
	ledger.beginPublication( "trust-vouched", { vouched: true } );
	ledger.claimPublicFile( file, Buffer.from( "old!" ) );
	await ledger.commitPublication();
	killedRun( "trust-vouched", file, "new!" );
	assert.ok( ledger.ownerUnfinished( "trust-vouched" ) );
	ledger.beginPublication( "trust-vouched", { vouched: true } );
	await ledger.claimKeptOutput( file, [] );
	const { hashed } = await ledger.commitPublication();
	assert.equal( hashed, 1, "the kept file is hashed once, as it stands" );
	assert.deepEqual( (await recordedDigests( "trust-vouched" ))["/assets/world/vouched/region-1.json"], [
		await sha( "new!" ),
		4
	] );
	assert.equal( ledger.ownerUnfinished( "trust-vouched" ), false );
});

test("a vouched owner's kept file that is gone still refuses the commit", async () => {
	const file = await publicFile( "/assets/world/vouched/region-2.json", "here" );
	ledger.beginPublication( "trust-vouched-gone", { vouched: true } );
	ledger.claimPublicFile( file, Buffer.from( "here" ) );
	await ledger.commitPublication();
	killedRun( "trust-vouched-gone", file, "here" );
	await rm( file );
	ledger.beginPublication( "trust-vouched-gone", { vouched: true } );
	await ledger.claimKeptOutput( file, [] );
	await assert.rejects( ledger.commitPublication(), /not its last committed bytes/ );
	assert.ok( ledger.ownerUnfinished( "trust-vouched-gone" ) );
});

test("a vouched owner's partial run still refuses an untouched file a killed run overwrote", async () => {
	// No builder kept it in this run, so nothing vouches for its bytes.
	const file = await publicFile( "/assets/world/vouched/region-3.json", "old!" );
	ledger.beginPublication( "trust-vouched-partial", { vouched: true } );
	ledger.claimPublicFile( file, Buffer.from( "old!" ) );
	await ledger.commitPublication();
	killedRun( "trust-vouched-partial", file, "new!" );
	ledger.beginPublication( "trust-vouched-partial", { complete: false, vouched: true } );
	await assert.rejects( ledger.commitPublication(), /not its last committed bytes/ );
});

test("after an unfinished run a kept file that still holds its committed bytes is kept", async () => {
	const file = await publicFile( "/assets/data/untouched.json", "same" );
	ledger.beginPublication( "trust-untouched" );
	ledger.claimPublicFile( file, Buffer.from( "same" ) );
	await ledger.commitPublication();
	ledger.beginPublication( "trust-untouched" );
	ledger.abandonPublication();
	ledger.beginPublication( "trust-untouched" );
	await ledger.claimKeptOutput( file, [] );
	const { hashed } = await ledger.commitPublication();
	assert.equal( hashed, 1 );
	assert.equal( ledger.ownerUnfinished( "trust-untouched" ), false );
});

test("a refused commit records what its run wrote, so the next run keeps it without rerunning", async () => {
	const written = await publicFile( "/assets/data/refusal-written.json", "made" );
	const kept = await publicFile( "/assets/data/refusal-kept.json", "never committed" );
	// A run writes one output and keeps another that no run ever committed:
	// the commit refuses the kept one only.
	ledger.beginPublication( "trust-refusal" );
	ledger.claimPublicFile( written, Buffer.from( "made" ) );
	await ledger.claimKeptOutput( kept, [] );
	ledger.abandonPublication();
	ledger.beginPublication( "trust-refusal" );
	ledger.claimPublicFile( written, Buffer.from( "made" ) );
	await ledger.claimKeptOutput( kept, [] );
	const refusal = await ledger.commitPublication().catch( error => error );
	assert.deepEqual( refusal.refused, [ "/assets/data/refusal-kept.json" ] );
	assert.ok( ledger.ownerUnfinished( "trust-refusal" ) );
	// The next run replays the written output's lane (it keeps the file)
	// and reruns the refused one: it commits, the kept file checked by hash.
	ledger.beginPublication( "trust-refusal" );
	await ledger.claimKeptOutput( written, [] );
	ledger.claimPublicFile( kept, Buffer.from( "never committed" ) );
	await ledger.commitPublication();
	assert.deepEqual( (await recordedDigests( "trust-refusal" ))["/assets/data/refusal-written.json"], [
		await sha( "made" ),
		4
	] );
	assert.equal( ledger.ownerUnfinished( "trust-refusal" ), false );
});

test("an abandoned run keeps its marker", async () => {
	ledger.beginPublication( "trust-abandoned" );
	ledger.abandonPublication();
	assert.ok( (await stat( path.join( ledger.ledgerRoot(), "trust-abandoned.dirty" ) )).isFile() );
});

test("a kept file that is gone or changed size is refused, never rehashed", async () => {
	const gone = await publicFile( "/assets/data/kept-gone.json", "here" );
	const grown = await publicFile( "/assets/data/kept-grown.json", "small" );
	ledger.beginPublication( "trust-kept" );
	ledger.claimPublicFile( gone, Buffer.from( "here" ) );
	ledger.claimPublicFile( grown, Buffer.from( "small" ) );
	await ledger.commitPublication();
	await rm( gone );
	await writeFile( grown, "much larger" );
	ledger.beginPublication( "trust-kept" );
	await ledger.claimKeptOutput( gone, [] );
	await ledger.claimKeptOutput( grown, [] );
	await assert.rejects( ledger.commitPublication(), /2 output\(s\)/ );
	const digests = await recordedDigests( "trust-kept" );
	assert.deepEqual( digests["/assets/data/kept-grown.json"], [ await sha( "small" ), 5 ] );
	assert.ok( ledger.ownerUnfinished( "trust-kept" ) );
});

test("the full check finds a same-size outside edit with its time restored, a missing file and conflicting owners", async () => {
	const edited = await publicFile( "/assets/data/verify-edited.json", "1234" );
	const missing = await publicFile( "/assets/data/verify-missing.json", "gone" );
	const shared = await publicFile( "/assets/data/verify-shared.json", "one" );
	ledger.beginPublication( "verify-a" );
	ledger.claimPublicFile( edited, Buffer.from( "1234" ) );
	ledger.claimPublicFile( missing, Buffer.from( "gone" ) );
	ledger.claimPublicFile( shared, Buffer.from( "one" ) );
	await ledger.commitPublication();
	ledger.beginPublication( "verify-b" );
	ledger.claimPublicFile( shared, Buffer.from( "two" ) );
	await ledger.commitPublication();
	const before = await stat( edited );
	await writeFile( edited, "5678" );
	const { utimes } = await import( "node:fs/promises" );
	await utimes( edited, before.atime, before.mtime );
	await rm( missing );
	const result = await ledger.verifyRecordedDigests();
	assert.ok( result.mismatched.includes( "/assets/data/verify-edited.json" ) );
	assert.ok( result.missing.includes( "/assets/data/verify-missing.json" ) );
	assert.ok( result.conflicting.includes( "/assets/data/verify-shared.json" ) );
});

/*
================
a replayed claim set is kept: its committed digests stand and nothing is hashed

A replayed lane memo record (laneMemo.mjs) claims its run's whole claim
set at once. Kept, the commit checks each file's size against the owner's
last record instead of hashing it: same-size bytes keep the recorded
digest (no read), and a size that moved refuses the commit.
================
*/
test("a replayed claim set is kept: its committed digests stand and nothing is hashed", async () => {
	const owner = "outdoor-world";
	const kept = "/assets/world/outdoor/replayed.json";
	await publicFile( kept, "aa" );
	ledger.beginPublication( owner, { complete: false } );
	ledger.claimPublicPaths( [ kept ] );
	await ledger.commitPublication();
	const recordOf = async () =>
		JSON.parse( await readFile( path.join( ledger.ledgerRoot(), `${owner}${ledger.RECORD_SUFFIX}` ), "utf8" ) );
	const written = (await recordOf()).digests[kept];

	// Same size, other bytes: a kept claim is not read, so the record stands.
	await publicFile( kept, "bb" );
	ledger.beginPublication( owner, { complete: false } );
	ledger.claimKeptPublicPaths( [ kept ] );
	await ledger.commitPublication();
	assert.deepEqual( (await recordOf()).digests[kept], written );
	assert.equal( (await ledger.readClaims()).owners.get( owner ).has( kept ), true );

	// A size that moved is not its owner's last committed output.
	await publicFile( kept, "ccc" );
	ledger.beginPublication( owner, { complete: false } );
	ledger.claimKeptPublicPaths( [ kept ] );
	await assert.rejects( ledger.commitPublication(), /not its last committed bytes/ );
});

test("a gzip-primary .json is recorded by its .json.gz bytes, so a replay that keeps it commits", async () => {
	// The kept object index names its meshes by their .json path; the
	// disk holds only the .json.gz (ops #625: a replayed outdoor lane
	// was refused over 10,995 meshes the record held without a digest).
	const named = "/assets/world/outdoor/object-meshes/ab.json";
	await publicFile( named + ".gz", "gzip bytes" );
	ledger.beginPublication( "outdoor-world" );
	ledger.claimPublicPaths( [ named ] );
	await ledger.commitPublication();
	const record = JSON.parse( await readFile( path.join( ledger.ledgerRoot(), "outdoor-world.json" ), "utf8" ) );
	assert.ok( Array.isArray( record.digests[named] ), "the .json carries the .json.gz bytes' digest" );
	// A replay claims every recorded output kept; its commit must stand.
	ledger.beginPublication( "outdoor-world" );
	ledger.claimKeptPublicPaths( [ named ] );
	await ledger.commitPublication();
});
