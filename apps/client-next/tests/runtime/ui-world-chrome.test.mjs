/*
===========================================================================

ui-world-chrome.test.mjs - tests for frame-ring.ts, ui-glyphs.ts, text.ts,
normal-tile.ts, ...

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { configuredLevelCap } from "../../../../scripts/build/shared/levelCap.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { defined } from "../helpers/defined.mjs";
import {
	publishedAssetExistsSync,
	readPublishedAssetBytesSync,
	readPublishedAssetJsonSync
} from "../../../../scripts/lib/publishedAsset.mjs";
const { frameRing, frameParts } = await import( "../../src/engine/foundation/ui/frame-ring.ts" );
const { decodeUiFont, titleText, resolveTextOverlaps } = await import(
	"../../src/engine/foundation/rendering/ui-glyphs.ts"
);
const { expandTextRuns } = await import( "../../src/engine/foundation/rendering/text-run.ts" );
const { createUiText } = await import( "../../src/engine/runtime/ui/text/text.ts" );
const { normalTile } = await import( "../../src/engine/foundation/ui/normal-tile.ts" );
const { partyProposalLayout, proposalLayout } = await import( "../../src/engine/foundation/ui/party-proposal.ts" );
const { decodeAuthoredLayout, authoredRect } = await import( "../../src/engine/foundation/ui/authored-layout.ts" );
const { createGuideResources } = await import( "../../src/engine/runtime/ui/guide/resources.ts" );
const { createHudResources } = await import( "../../src/engine/runtime/ui/hud/resources.ts" );
const { hotbarSlot } = await import( "../../src/engine/foundation/gameplay/quickslots.ts" );
const atlas = readPublishedAssetJsonSync( "/assets/fonts/native-ui-font-atlas.json" );
const layout = readPublishedAssetJsonSync( "/assets/cif/layouts/ifsystemwnd.json" );

test("HUD admission retains native atlas UVs and natural-size controls, rejects malformed input", () => {
	const raw = readPublishedAssetJsonSync( "/assets/cif/layouts/ginterface.json" ),
		decoded = decodeAuthoredLayout( raw );
	assert.deepEqual( decoded.GDR_PLAYER_MINI_INFO.uv, [ .723633, 0, .930664 - .723633, .136719 ] );
	raw.controlsByName.GDR_PLAYER_MINI_INFO.rect.width = 999;
	assert.equal( decoded.GDR_PLAYER_MINI_INFO.rect[2], 212, "admitted layout owns its snapshot" );
	const bar = decodeAuthoredLayout(
		readPublishedAssetJsonSync( "/assets/cif/layouts/ifunderbar.json" )
	);
	assert.deepEqual( authoredRect( bar.GDR_DECORATE_3, 112, 716 ), [ 789, 676, ...bar.GDR_DECORATE_3.size ] );
	raw.controlsByName.GDR_PLAYER_MINI_INFO.properties.UV_LT.value.x = "bad";
	assert.throws( () => decodeAuthoredLayout( raw ), /number/ );
});

test("native hotbar keeps common slot zero and covers exactly four numbered pages", () => {
	const seen = new Set();
	for ( let page = 0; page < 4; page++ ) {
		assert.equal( hotbarSlot( page, 0 ), 0 );
		for ( let key = 1; key <= 10; key++ ) seen.add( hotbarSlot( page, key ) );
	}
	assert.deepEqual( [ ...seen ], Array.from( { length: 40 }, ( _, i ) => i + 1 ) );
	assert.throws( () => hotbarSlot( 4, 1 ), /index/ );
	assert.throws( () => hotbarSlot( 0, 11 ), /index/ );
});

test("HUD metadata disposal cancels each owned request and cannot publish late results", () => {
	for ( const capacity of [ 4, 16 ] ) {
		const cancelled = [], pending = new Set();
		let serial = 0, takes = 0;
		const hud = createHudResources( {
			available: () => capacity - pending.size,
			request: () => {
				assert.ok( pending.size < capacity );
				pending.add( ++serial );
				return serial;
			},
			take: () => {
				takes++;
				return null;
			},
			cancel: id => {
				assert.ok( pending.delete( id ) );
				cancelled.push( id );
			}
		}, "http://fixture.invalid" );
		hud.step();
		assert.ok( serial > 0 && serial <= capacity );
		const issued = [ ...pending ];
		assert.equal( hud.data(), null );
		hud.dispose();
		hud.step();
		assert.deepEqual( cancelled, issued );
		assert.equal( pending.size, 0 );
		assert.equal( takes, 0 );
		assert.equal( hud.data(), null );
	}
});

test("new published popup resources prepare automatically without a runtime filename list", () => {
	const jobs = new Map();
	let serial = 0;
	const future = "/assets/images/Media_extracted/interface/new-published-control.texture";
	const hud = createHudResources( {
		available: () => 4 - jobs.size,
		/*
		================
		request
		================
		*/
		request( url ) {
			const path = decodeURIComponent( new URL( url ).pathname );
			if ( !publishedAssetExistsSync( path ) ) {
				jobs.set( ++serial, { kind: "error", id: serial, error: "absent", absent: true } );
				return serial;
			}
			if ( !path.endsWith( ".json" ) ) {
				const bytes = readPublishedAssetBytesSync( path );
				jobs.set( ++serial, {
					kind: "bytes",
					buffer: bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength )
				} );
				return serial;
			}
			const raw = readPublishedAssetJsonSync( path );
			if ( path.endsWith( "/ifmainpopup.json" ) ) {
				raw.resourcesByDdjPath["new-control.ddj"] = { publicPath: future };
			}
			if ( path.endsWith( "/iftw_commonenemy.json" ) ) {
				raw.resourcesByDdjPath["new-target.ddj"] = { publicPath: future.replace( "control", "target" ) };
			}
			const buffer = new TextEncoder().encode( JSON.stringify( raw ) ).buffer;
			jobs.set( ++serial, { kind: "bytes", buffer } );
			return serial;
		},
		/*
		================
		take
		================
		*/
		take( id ) {
			const value = jobs.get( id );
			jobs.delete( id );
			return value;
		},
		cancel: id => jobs.delete( id )
	}, "http://fixture.invalid" );
	try {
		for ( let i = 0; i < 100 && !hud.data(); i++ ) hud.step();
		assert.equal( hud.error(), null );
		assert.ok( defined( hud.data() ).warmPaths.includes( future ) );
		assert.ok( defined( hud.data() ).warmPaths.includes( future.replace( "control", "target" ) ) );
		assert.equal( defined( hud.data() ).warmPaths.filter( path => path === future ).length, 1 );
	} finally {
		hud.dispose();
	}
});

/*
================
publishedHudAssets

An asset loader over the published tree for createHudResources, with
`edit` given each JSON document before the HUD reads it.
================
*/
function publishedHudAssets( edit ) {
	const jobs = new Map();
	let serial = 0;
	return {
		available: () => 4 - jobs.size,
		/*
		================
		request
		================
		*/
		request( url ) {
			const path = decodeURIComponent( new URL( url ).pathname );
			if ( !publishedAssetExistsSync( path ) ) {
				jobs.set( ++serial, { kind: "error", id: serial, error: "absent", absent: true } );
				return serial;
			}
			if ( !path.endsWith( ".json" ) ) {
				const bytes = readPublishedAssetBytesSync( path );
				jobs.set( ++serial, {
					kind: "bytes",
					buffer: bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength )
				} );
				return serial;
			}
			const raw = readPublishedAssetJsonSync( path );
			edit( path, raw );
			jobs.set( ++serial, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( raw ) ).buffer } );
			return serial;
		},
		/*
		================
		take
		================
		*/
		take( id ) {
			const value = jobs.get( id );
			jobs.delete( id );
			return value;
		},
		cancel: id => jobs.delete( id )
	};
}

test("the renewal Item Mall's whole image list is warm before F10 opens it", t => {
	if ( !publishedAssetExistsSync( "/assets/data/renewal-mall.json" ) ) {
		t.skip( "no renewal mall catalogue published" );
		return;
	}
	// A picture only the catalogue's own list names, as most of its 97 are.
	const listed = "/assets/images/Media_extracted/later/interface/mall/listed-only.texture";
	const hud = createHudResources(
		publishedHudAssets( ( path, raw ) => {
			if ( path.endsWith( "/renewal-mall.json" ) ) raw.images.push( { path: listed } );
		} ),
		"http://fixture.invalid"
	);
	try {
		for ( let i = 0; i < 100 && !hud.data(); i++ ) hud.step();
		assert.equal( hud.error(), null );
		const data = defined( hud.data() ), warm = new Set( data.warmPaths );
		assert.ok( data.renewalMall, "the published catalogue decodes" );
		assert.ok( warm.has( listed ) );
		assert.deepEqual( data.renewalMall.images.filter( path => !warm.has( path ) ), [] );
	} finally {
		hud.dispose();
	}
});

test("normal-tile projection covers its interior exactly without scaling source texels", () => {
	fc.assert(
		fc.property( fc.integer( { min: 1, max: 800 } ), fc.integer( { min: 1, max: 600 } ), ( w, h ) => {
			// One repeating quad: the whole interior, one texel per unit.
			const quads = normalTile( [ 17, 23, w, h ], "tile", [ 128, 128 ], [ 0, 0, 1000, 1000 ] );
			assert.equal( quads.length, 1 );
			const [q] = quads;
			assert.deepEqual( q.rect, [ 17, 23, w, h ] );
			assert.equal( q.tiled, true );
			assert.equal( q.uv[2] * 128, w );
			assert.equal( q.uv[3] * 128, h );
		} ),
		{ seed: 150686, numRuns: 150 }
	);
	assert.deepEqual(
		normalTile( [ 0, 0, 148, 112 ], "tile", [ 128, 128 ], [ 0, 0, 200, 200 ] ).map(
			q => [ q.rect, q.uv, q.tiled ]
		),
		[ [ [ 0, 0, 148, 112 ], [ 0, 0, 1.15625, .875 ], true ] ]
	);
	assert.deepEqual( normalTile( [ 0, 0, 0, 10 ], "tile", [ 128, 128 ], [ 0, 0, 1, 1 ] ), [] );
	assert.deepEqual( normalTile( [ 0, 0, 1, 1 ], "tile", undefined, [ 0, 0, 1, 1 ] ), [] );
	assert.throws( () => normalTile( [ 0, 0, 1, 1 ], "tile", [ 0, 128 ], [ 0, 0, 1, 1 ] ), /extent/ );
});

test("party popup uses native runtime positions and natural option artwork with client insets", () => {
	const texture = readPublishedAssetBytesSync(
		"/assets/images/Media_extracted/interface/messagebox/msgbox_blackbox.texture"
	);
	// The NTX header: magic, then little-endian width and height.
	const size = [ texture.readUInt32LE( 4 ), texture.readUInt32LE( 8 ) ], p = partyProposalLayout( 1200, 900, size );
	assert.deepEqual( p.frame, [ 450, 362, 300, 176 ] );
	assert.deepEqual( p.background, [ 466, 402, 268, 120 ] );
	assert.deepEqual( p.accept, [ 522, 501, 76, 24 ] );
	assert.deepEqual( p.refuse, [ 602, 501, 76, 24 ] );
	assert.deepEqual( p.options[0].image, [ 494, 455, ...size ] );
	assert.deepEqual( p.options[0].text, [ 497, 462, size[0] - 6, size[1] - 13 ] );
	const authored = readPublishedAssetJsonSync( "/assets/cif/layouts/ifmessagebox.json" )
		.sections.find( s => s.name === "MsgBoxINIF" ).nodes;
	assert.equal( p.name[2], authored.find( n => n.id === 1 ).rect.width );
	assert.equal( p.question[2], authored.find( n => n.id === 2 ).rect.width );
	assert.deepEqual( partyProposalLayout( 1200, 900, undefined ).options, [] );
	const resized = partyProposalLayout( 900, 600, size );
	assert.equal( resized.accept[0] - resized.frame[0], 72 );
	assert.equal( resized.accept[1] - resized.frame[1], 139 );
});

test("exchange popup keeps the authored 308x148 box its seed opens", () => {
	// 7644E0 type 1 -> 52F460 kind 7: texts only, never a resize, so the
	// box is the 5C82D0 seed with every control at its MsgBoxINIF place.
	const p = proposalLayout( 1, 1200, 900, undefined );
	assert.deepEqual( p.frame, [ 446, 376, 308, 148 ] );
	assert.deepEqual( p.name, [ 446, 428, 300, 12 ] );
	assert.deepEqual( p.question, [ 452, 446, 300, 12 ] );
	assert.deepEqual( p.accept, [ 518, 475, 76, 24 ] );
	assert.deepEqual( p.refuse, [ 598, 475, 76, 24 ] );
	assert.deepEqual( p.options, [] );
	const authored = readPublishedAssetJsonSync( "/assets/cif/layouts/ifmessagebox.json" )
		.sections.find( s => s.name === "MsgBoxINIF" ).nodes;
	const rect = id => authored.find( n => n.id === id ).rect;
	for ( const [placed, id] of [ [ p.name, 1 ], [ p.question, 2 ], [ p.accept, 200 ], [ p.refuse, 201 ] ] ) {
		const r = rect( id );
		assert.deepEqual( placed, [ p.frame[0] + r.x, p.frame[1] + r.y, r.width, r.height ] );
	}
	// The party invitation keeps its own resized box.
	assert.deepEqual( proposalLayout( 2, 1200, 900, undefined ).frame, [ 450, 362, 300, 176 ] );
	assert.deepEqual( proposalLayout( 3, 1200, 900, undefined ).frame, [ 450, 362, 300, 176 ] );
});

test("frame remainders preserve native texel scale and leave the interior undrawn at every size", () => {
	const prefix = "/assets/images/Media_extracted/interface/frame/mframe_wnd_";
	// Independent natural extents published with the authored layout.
	const metadata = Object.values( layout ).find( v =>
		v && typeof v === "object" && !Array.isArray( v ) &&
		Object.values( v ).some( s => s?.sourcePath === "interface/frame/mframe_wnd_mid_up.ddj" )
	);
	assert.ok( metadata, "missing authored sprite catalogue" );
	const sizes = new Map( Object.values( metadata ).map( s => [ s.publicPath, [ s.width, s.height ] ] ) );
	fc.assert(
		fc.property( fc.integer( { min: 80, max: 1200 } ), fc.integer( { min: 116, max: 900 } ), ( w, h ) => {
			const quads = frameRing(
				[ 7, 11, w, h ],
				frameParts().map( part => prefix + part + ".texture" ),
				frameParts().map( part => sizes.get( prefix + part + ".texture" ) ),
				[ 0, 0, 1600, 1200 ]
			);
			assert.equal( quads.reduce( ( sum, q ) => sum + q.rect[2] * q.rect[3], 0 ), w * h - (w - 80) * (h - 116) );
			for ( const q of quads ) {
				const size = sizes.get( q.texture );
				assert.equal( q.rect[2], q.uv[2] * defined( size )[0] );
				assert.equal( q.rect[3], q.uv[3] * defined( size )[1] );
				assert.ok(
					q.rect[0] >= 7 && q.rect[1] >= 11 && q.rect[0] + q.rect[2] <= 7 + w &&
						q.rect[1] + q.rect[3] <= 11 + h
				);
				assert.deepEqual( q.color, [ 1, 1, 1, 1 ] );
			}
		} ),
		{ seed: 1506740, numRuns: 150 }
	);
	assert.deepEqual(
		frameRing( [ 0, 0, 380, 420 ], frameParts().map( part => prefix + part + ".texture" ), [], [
			0,
			0,
			1200,
			900
		] ),
		[]
	);
	assert.throws(
		() =>
			frameRing(
				[ 0, 0, 380, 420 ],
				frameParts().map( part => prefix + part + ".texture" ),
				frameParts().map( () => [ 0, 128 ] ),
				[ 0, 0, 1200, 900 ]
			),
		/extent/
	);
	assert.equal( frameParts().length, 8 );
});

test("world text uses the same published mask/advance contract for caret and glyph placement", () => {
	const font = decodeUiFont( atlas ), jobs = new Map();
	let next = 0;
	const owner = createUiText( {
		available: () => 1,
		/*
		================
		request
		================
		*/
		request() {
			jobs.set( ++next, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( atlas ) ).buffer } );
			return next;
		},
		take: id => {
			const result = jobs.get( id );
			jobs.delete( id );
			return result;
		},
		cancel: id => jobs.delete( id )
	}, "http://fixture.invalid" );
	assert.deepEqual( owner.quads( "Loading", [ 0, 0, 100, 24 ], [ 0, 0, 100, 24 ], [ 1, 1, 1, 1 ] ), [] );
	// What a label publishes: its quads through overlap resolution, with text
	// runs expanded into their glyphs (text-run.ts).
	const published = quads => expandTextRuns( resolveTextOverlaps( quads ) );
	owner.step();
	assert.equal( owner.step(), true );
	for ( const value of [ "Inventory", "Guild notice", "A B", "", "日本語" ] ) {
		const expected = Array.from(
			value,
			c => font.fonts["0"].glyphs[String( c.codePointAt( 0 ) )] ?? font.fonts["0"].glyphs["63"]
		).reduce( ( n, g ) => n + g.advanceX, 0 );
		assert.equal( owner.run( value ).width, expected );
		assert.deepEqual(
			published( owner.quads( value, [ 10, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] ) ),
			published( titleText( font, value, [ 10, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] ) )
		);
	}
	// The layout memo: a repeat is equal, each caller owns its array, and the
	// shared quads cannot be edited.
	const first = owner.quads( "Inventory", [ 10, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] );
	first.push( { marker: true } );
	const again = owner.quads( "Inventory", [ 10, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] );
	assert.notEqual( again, first );
	assert.deepEqual(
		published( again ),
		published( titleText( font, "Inventory", [ 10, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] ) )
	);
	assert.equal( again.length, 1, "a string travels as one run quad" );
	assert.ok( again.every( quad => Object.isFrozen( quad ) ) );
	assert.notDeepEqual(
		owner.quads( "Inventory", [ 11, 20, 200, 24 ], [ 0, 0, 500, 500 ], [ 1, 1, 1, 1 ] ),
		again
	);
	for ( let i = 0; i < 2300; i++ ) {
		const value = "Glyph " + i;
		const expected = Array.from(
			value,
			c => font.fonts["0"].glyphs[String( c.codePointAt( 0 ) )] ?? font.fonts["0"].glyphs["63"]
		).reduce( ( n, g ) => n + g.advanceX, 0 );
		assert.equal( owner.run( value ).width, expected );
		assert.equal( owner.run( value ).width, expected );
	}
	owner.dispose();
	assert.equal( owner.path(), null );
	assert.equal( owner.step(), false );
	assert.equal( owner.run( "Inventory" ).width, 0 );
});

test("font admission rejects malformed atlas bounds and disposed loading cannot publish a late result", () => {
	const invalid = structuredClone( atlas );
	invalid.fonts["0"].glyphs["63"].x = invalid.atlasWidth;
	assert.throws( () => decodeUiFont( invalid ), /outside atlas/ );
	const cancelled = [];
	let takes = 0;
	const owner = createUiText( {
		available: () => 1,
		request: () => 7,
		take: () => {
			takes++;
			return null;
		},
		cancel: id => cancelled.push( id )
	}, "http://fixture.invalid" );
	owner.step();
	owner.dispose();
	owner.step();
	assert.deepEqual( cancelled, [ 7 ] );
	assert.equal( takes, 0 );
});

const { comboBoxChrome } = await import( "../../src/engine/foundation/ui/combo-box.ts" );
test("native combo children reserve the arrow and draw their authored border inside the list", () => {
	const size = p => p.includes( "arrow" ) ? [ 20, 20 ] : p.includes( "side" ) ? [ 1, 4 ] : [ 2, 3 ];
	const c = comboBoxChrome( [ 100, 80, 156, 20 ], size, [ 0, 0, 800, 600 ] );
	assert.deepEqual( c.textRect, [ 105, 80, 126, 20 ] );
	assert.deepEqual( c.quads[0].rect, [ 100, 80, 136, 20 ] );
	assert.deepEqual( c.quads[0].color, [ 0, 0, 0, 1 ] );
	assert.deepEqual( c.quads[1].rect, [ 100, 80, 2, 3 ] );
	assert.deepEqual( c.quads[2].rect, [ 234, 80, 2, 3 ] );
	assert.deepEqual( c.quads[5].rect, [ 100, 83, 1, 14 ] );
	assert.deepEqual( defined( c.quads.at( -1 ) ).rect, [ 236, 80, 20, 20 ] );
	assert.ok( c.paths.some( p => p.endsWith( "_focus.texture" ) ) );
	assert.ok( c.paths.some( p => p.endsWith( "_press.texture" ) ) );
});

const { barChrome, barParts } = await import( "../../src/engine/foundation/ui/bar.ts" );
const { matchingSlots } = await import( "../../src/engine/foundation/ui/matching-slots.ts" );
test("empty and partially filled party/academy pages retain every authored slot", () => {
	for (
		const [name, type] of [ [ "ifpartymatch", "CIFPartyMatchSlot" ], [ "ifmentormatch", "CIFMentorMatchSlot" ] ]
	) {
		const layout = decodeAuthoredLayout(
			readPublishedAssetJsonSync( "/assets/cif/layouts/" + name + ".json" )
		);
		const empty = matchingSlots( layout, type, [], 100, 200 ),
			filled = matchingSlots( layout, type, [ { id: 7 } ], 100, 200 );
		assert.equal( empty.length, 12 );
		assert.deepEqual( empty[0].rect, [ 128, 344, 715, 24 ] );
		assert.deepEqual( defined( empty.at( -1 ) ).rect, [ 128, 597, 715, 24 ] );
		assert.deepEqual( filled.map( s => s.rect ), empty.map( s => s.rect ) );
		assert.equal( filled.filter( s => s.row ).length, 1 );
		assert.throws( () => matchingSlots( layout, type, Array( 13 ).fill( { id: 7 } ), 0, 0 ), /authored slots/ );
	}
});
test("Academy and matching title bars cover their middle without stretching the tail texels", () => {
	const out = barChrome(
		[ 10, 20, 326, 24 ],
		barParts().map( p => "/bar_" + p + ".texture" ),
		p => p.endsWith( "mid.texture" ) ? [ 24, 24 ] : [ 12, 24 ],
		[
			0,
			0,
			800,
			600
		]
	);
	assert.equal( out.quads.reduce( ( sum, q ) => sum + q.rect[2], 0 ), 326 );
	assert.ok( out.quads.some( q => q.texture === "/bar_mid.texture" ) );
	assert.equal( defined( out.quads.at( -1 ) ).uv[2], 14 / 24 );
	// The pieces tile edge to edge and sample nearest, as the stretch-ring
	// chrome does: the area sampler fades a tiled piece's edge pixels, so
	// ordinary sampling leaves every seam partly see-through (#2437).
	const byX = [ ...out.quads ].sort( ( a, b ) => a.rect[0] - b.rect[0] );
	for ( const [i, q] of byX.entries() ) {
		assert.equal( q.sampling, "nearest", q.texture );
		if ( i ) assert.equal( q.rect[0], byX[i - 1].rect[0] + byX[i - 1].rect[2], "pieces share an edge" );
	}
});
test("a CIFBarWnd taller than its 24-pixel parts stretches them to its own height", () => {
	// The fortress smith's 340 x 32 rows (iffortressmakeitemwndslot id 10)
	// and its order bar (iffortressmakeitemwnd id 211) use com_bar01_.
	const out = barChrome(
		[ 0, 100, 340, 32 ],
		barParts().map( p => "/bar_" + p + ".texture" ),
		p => p.endsWith( "mid.texture" ) ? [ 24, 24 ] : [ 4, 24 ],
		[ 0, 0, 800, 600 ]
	);
	for ( const q of out.quads ) {
		assert.equal( q.rect[1], 100, q.texture );
		assert.equal( q.rect[3], 32, q.texture );
	}
});
test("Skills selects Create and MainSkillWnd without importing Withdrawal overrides", () => {
	const raw = readPublishedAssetJsonSync( "/assets/cif/layouts/ifskill.json" );
	const main = decodeAuthoredLayout( raw, [ "Create", "MainSkillWnd" ] );
	assert.deepEqual( main.GDR_SKILL_BG.rect, [ 27, 12, 319, 17 ] );
	assert.ok( main.GDR_SKILL_BOTTOM_BOX.texture.endsWith( "/skill/skl_wnd_box.texture" ) );
	assert.deepEqual( authoredRect( main.GDR_SKILL_BOTTOM_BOX, 0, 0 ), [ 0, 299, 364, 36 ] );
	assert.throws( () => decodeAuthoredLayout( raw, [ "absent" ] ), /Missing authored section/ );
});

const { decodeQuestPresentation } = await import( "../../src/engine/foundation/ui/quest-presentation.ts" );
test("quest presentation uses the quest catalog, reward symbols and byte-joined warning variant", () => {
	const raw = readPublishedAssetJsonSync( "/assets/data/questData.json" ),
		catalog = decodeQuestPresentation( raw ),
		row = raw.rows.find( r => r.startsWith( "3\t" ) ).split( "\t" );
	assert.equal( catalog.records[3].title, raw.textEntries[row[2]] );
	assert.equal( catalog.records[3].rewardBody, raw.textEntries[row[4]] );
	assert.ok( catalog.records[3].rewardBody.length > 0 );
	assert.throws( () => decodeQuestPresentation( { ...raw, giveupWarnBytes: [] } ), /Invalid quest presentation/ );
});

test("guide reuse follows all eight sources and the session cap without sharing requests", () => {
	const buffers = new Map();
	let requests = 0;
	/*
	================
	load
	================
	*/
	function load( cap = configuredLevelCap() ) {
		const jobs = new Map();
		const guide = createGuideResources( {
			available: () => 4 - jobs.size,
			request( url ) {
				const path = new URL( url ).pathname;
				if ( !buffers.has( path ) ) {
					const bytes = readPublishedAssetBytesSync( path );
					buffers.set( path, bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength ) );
				}
				const id = ++requests;
				jobs.set( id, { kind: "bytes", buffer: buffers.get( path ) } );
				return id;
			},
			take( id ) {
				const reply = jobs.get( id );
				jobs.delete( id );
				return reply;
			},
			cancel: id => jobs.delete( id )
		}, "http://fixture.invalid" );
		for ( let i = 0; i < 5 && !guide.data() && !guide.error(); i++ ) guide.step( true, cap );
		assert.equal( jobs.size, 0 );
		return guide;
	}
	const cap = configuredLevelCap();
	const first = load( cap );
	assert.equal( first.error(), null );
	const copy = load( cap );
	assert.equal( requests, 16 );
	assert.equal( defined( copy.data() ).articles, defined( first.data() ).articles );
	first.dispose();
	assert.ok( copy.data() );
	const lower = load( 1 );
	assert.match( lower.error() ?? "", /Invalid quest guide record/ );
	lower.dispose();
	const path = "/assets/text/textuisystem.en.json";
	const original = buffers.get( path );
	const edited = readPublishedAssetJsonSync( path );
	edited.entries.UIIT_STT_HELP = "Replacement guide caption";
	buffers.set( path, new TextEncoder().encode( JSON.stringify( edited ) ).buffer );
	const changed = load( cap );
	assert.equal( defined( changed.data() ).caption, "Replacement guide caption" );
	assert.notEqual( defined( copy.data() ).caption, defined( changed.data() ).caption );
	buffers.set( path, original );
	const restored = load( cap );
	assert.equal( defined( restored.data() ).caption, defined( copy.data() ).caption );
	for ( const guide of [ copy, changed, restored ] ) guide.dispose();
});
