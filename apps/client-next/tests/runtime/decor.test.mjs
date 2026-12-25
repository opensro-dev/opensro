/*
===========================================================================

decor.test.mjs - the decorations of a shard's own program (contracts/decor.ts)

The roster frame, the book of sheets, their owner's loading and limits, and
where the interface and a weapon draw them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const runtime = file => import( `../../${file}` );

const BOOK = {
	plate: {
		a: {
			tinted: true,
			gain: 2,
			sizes: [
				{ file: "a-wide.webp", frames: 4, columns: 2, seconds: 2, x: [ 30, -190, 30 ], y: [ 34, -14, 16 ] },
				{ file: "a-small.webp", frames: 4, columns: 2, seconds: 2, x: [ 30, -80, 30 ], y: [ 34, -14, 16 ] }
			]
		}
	},
	side: { b: { file: "b.webp", frames: 4, columns: 4, seconds: 5, size: 18 }, bad: { file: "../b.webp", size: 18 } },
	words: {
		c: { file: "c.webp", frames: 1, columns: 1, seconds: 1, pad: 10, x: [ 22, -20, 22 ], y: [ 22, -16, 22 ] }
	},
	weapon: {
		d: {
			frames: 4,
			columns: 4,
			seconds: 5,
			plus: 9,
			end: [ "d9.webp", "d10.webp" ],
			middle: [ "m9.webp", "m10.webp" ]
		}
	},
	blade: { length: 668, edge: 26, guard: 200, tip: 60, side: 200 }
};
const OPTIONS = { ownTitle: true, otherTitles: true };

/*
================
frameOf
================
*/
function frameOf( book, rows ) {
	const utf8 = new TextEncoder(), out = [];
	const long = text => {
		const bytes = utf8.encode( text );
		out.push( bytes.length & 255, bytes.length >> 8, ...bytes );
	};
	long( book );
	out.push( rows.length & 255, rows.length >> 8 );
	for ( const [name, decor] of rows ) {
		out.push( name.length, ...utf8.encode( name ) );
		long( typeof decor === "string" ? decor : JSON.stringify( decor ) );
	}
	return new Uint8Array( out );
}

/*
================
ownerOf

An owner whose loads end when the test lets them.
================
*/
async function ownerOf( size = 100 ) {
	const { createDecorPictures } = await runtime( "src/engine/runtime/decor/decor.ts" );
	const published = [], asked = [], clock = { ms: 0 };
	const image = url => {
		asked.push( url );
		return Promise.resolve( { width: size, height: size, url, close() {} } );
	};
	const pictures = createDecorPictures( {
		origin: "https://game.example",
		publish: ( id, picture ) => published.push( [ id, !!picture ] ),
		now: () => clock.ms,
		load: { book: async url => (asked.push( url ), BOOK), image }
	} );
	pictures.open( "/pictures/book.json" );
	await settle();
	return { pictures, published, asked, clock };
}

const settle = () => new Promise( resolve => setImmediate( resolve ) );

test("a roster names the book and what each character wears", async () => {
	const { decodeDecor, createDecor, OP_DECOR } = await runtime(
		"src/engine/runtime/simulation/worker/session/world/gameplay/decor/decor.ts"
	);
	const payload = frameOf( "/book.json", [
		[ "Hero", {
			lead: { text: "Hello", color: 255, end: 1 },
			plate: { sheet: "a", tint: 5, strength: 150 },
			x: 1
		} ],
		[ "Sage", "no json" ],
		[ "Bard", {
			lead: { text: "h\u00e9", color: 1 },
			tag: { text: "Hi", color: 0x1000000 },
			weapon: { sheet: "d" }
		} ]
	] );
	assert.deepEqual( decodeDecor( payload ), {
		book: "/book.json",
		worn: [
			{
				name: "Hero",
				lead: { text: "Hello", color: 255, end: 1 },
				plate: { sheet: "a", tint: 5, strength: 150 }
			},
			{ name: "Sage" },
			{ name: "Bard", weapon: { sheet: "d", tint: 0xffffff, strength: 100 } }
		]
	} );
	assert.throws( () => decodeDecor( payload.subarray( 0, -1 ) ) );
	assert.throws( () => decodeDecor( new Uint8Array( [ ...payload, 0 ] ) ) );
	const decor = createDecor();
	assert.equal( decor.receive( { opcode: 1, payload } ), false );
	assert.equal( decor.receive( { opcode: OP_DECOR, payload } ), true );
	assert.equal( decor.roster().worn.length, 3 );
	decor.clear();
	assert.equal( decor.roster(), undefined );
});

test("a book keeps what it can read and never leaves its folder", async () => {
	const { readDecorBook } = await runtime( "src/engine/foundation/decor/decor-book.ts" );
	const book = readDecorBook( BOOK );
	assert.deepEqual( [ ...book.badges.keys() ], [ "b" ] );
	assert.equal( book.lights.get( "d" ).loop.rows, 2, "a light holds two layers" );
	assert.equal( readDecorBook( null ).plates.size, 0 );
	const broken = structuredClone( BOOK );
	broken.plate.a.sizes[0].x = [ 30, 190, 30 ];
	broken.weapon.d.middle = [ "m9.webp" ];
	const rest = readDecorBook( broken );
	assert.equal( rest.plates.get( "a" ).length, 1 );
	assert.equal( rest.lights.size, 0 );
});

test("sheets load when asked for, in the nearest size", async () => {
	const { pictures, published, asked } = await ownerOf();
	assert.deepEqual( asked, [ "https://game.example/pictures/book.json" ] );
	assert.equal( pictures.open( "/pictures/book.json" ), true, "the book came" );
	assert.equal( pictures.open( "/pictures/book.json" ), false, "said once" );
	pictures.layout();
	assert.equal( pictures.plate( "a", 90, 14 ), undefined );
	assert.equal( pictures.plate( "a", 90, 14 ), undefined );
	await settle();
	assert.deepEqual( asked.slice( 1 ), [ "https://game.example/pictures/a-small.webp" ], "asked for once" );
	assert.equal( pictures.open( "/pictures/book.json" ), true, "a sheet came" );
	assert.equal( pictures.plate( "a", 90, 14 ).texture, "decor:a-small.webp" );
	assert.equal( pictures.plate( "a", 200, 14 ).texture, "decor:a-small.webp", "another size until its own is here" );
	await settle();
	assert.equal( pictures.plate( "a", 200, 14 ).texture, "decor:a-wide.webp" );
	assert.equal( pictures.plate( "unknown", 200, 14 ), undefined );
	pictures.open( "" );
	assert.deepEqual( published.filter( ( [, here] ) => !here ).length, 2 );
	assert.equal( pictures.plate( "a", 90, 14 ), undefined );
});

test("the interface's sheets stay within their memory", async () => {
	// 16 MiB each: only one fits.
	const { pictures, published } = await ownerOf( 2048 );
	pictures.layout();
	pictures.badge( "b" );
	pictures.board( "c" );
	await settle();
	assert.ok( pictures.badge( "b" ) );
	assert.equal( pictures.board( "c" ), undefined, "both are in use" );
	assert.equal( published.length, 1 );
});

test("a sheet nobody uses makes room", async () => {
	const { pictures, published } = await ownerOf( 2048 );
	pictures.layout();
	pictures.badge( "b" );
	await settle();
	pictures.layout();
	pictures.board( "c" );
	await settle();
	assert.ok( pictures.board( "c" ) );
	assert.deepEqual( published, [ [ "decor:b.webp", true ], [ "decor:b.webp", false ], [ "decor:c.webp", true ] ] );
});

test("a weapon's light follows its plus, and a new one is a new answer", async () => {
	const { pictures } = await ownerOf();
	const first = pictures.lights( "d" );
	assert.equal( first, pictures.lights( "d" ) );
	assert.equal( first.at( 8 ), undefined );
	assert.equal( first.at( 9 ), undefined );
	await settle();
	const second = pictures.lights( "d" );
	assert.notEqual( first.key, second.key );
	assert.match( second.at( 9 ).end.url, /d9/ );
	second.at( 15 );
	await settle();
	assert.match( pictures.lights( "d" ).at( 15 ).middle.url, /m10/, "the last file serves every higher plus" );
	assert.equal( pictures.lights( "unknown" ), undefined );
});

test("the name's decorations stand around its board", async () => {
	const { namePlate, plateQuads, speechBoard, speechTop, leadLetters } = await runtime(
		"src/engine/foundation/ui/decor-layout.ts"
	);
	const { pictures } = await ownerOf();
	const hero = { gid: 7, kind: "player", name: "Hero" };
	const sheet = name => ({ sheet: name, tint: 0xff0000, strength: 100 });
	const roster = {
		book: "",
		worn: [ { name: "Hero", plate: sheet( "a" ), badge: sheet( "b" ), board: sheet( "c" ) } ]
	};
	const view = { roster, pictures, localGid: 1, options: OPTIONS }, clip = [ 0, 0, 999, 999 ];
	const rect = [ -40, -14, 80, 14 ], draw = () => namePlate( rect, clip, hero, view );
	pictures.layout();
	assert.equal( draw().length, 1, "the board alone until the sheet is here" );
	plateQuads( draw(), 0, hero, view );
	speechBoard( rect, clip, 7, [ hero ], view );
	await settle();
	const [badge, board] = draw();
	assert.deepEqual( badge.rect, [ -62, -16, 18, 18 ] );
	assert.deepEqual( board.rect, rect );
	const plate = plateQuads( [ board ], 0, hero, view );
	assert.equal( plate.length, 9 );
	assert.deepEqual( plate[0].rect, [ -70, -48, 30, 34 ] );
	assert.deepEqual( plate[4].rect, rect, "the middle stretches to the name" );
	assert.deepEqual( plate[0].color, [ 1, 0, 0, 0.5 ] );
	const words = speechBoard( [ -3, -60, 6, 12 ], clip, 7, [ hero ], view );
	assert.ok( words.every( quad => quad.rect[2] > 0 && quad.rect[3] > 0 ) );
	assert.equal( words[0].rect[0], -22, "never narrower than its corners" );
	assert.ok( speechTop( 0, 12, 7, [ hero ], view ) < speechTop( 0, 12, 8, [ hero ], view ) );
	const hidden = { ...view, options: { ...OPTIONS, otherTitles: false } };
	assert.equal( namePlate( rect, clip, hero, hidden ).length, 1 );
	assert.deepEqual( plateQuads( [ board ], 0, hero, hidden ), [] );
	const letters = leadLetters(
		[ { ...board, rect: [ 0, 0, 10, 9 ], color: [ 0, 0, 0, 1 ] }, {
			...board,
			rect: [ 10, 0, 10, 9 ],
			color: [ 0, 0, 0, 1 ]
		} ],
		7,
		{ text: "Hi", color: 0, end: 0xffffff }
	);
	assert.deepEqual( letters.map( quad => quad.color[0] ), [ 0, 0.5 ] );
	assert.equal( letters[1].rightColor[0], 1 );
	const run = { glyphs: [ { x: 0, y: 0, width: 5, height: 9, uv: [ 0, 0, 1, 1 ] } ] };
	const whole = { ...board, run, textLayout: { box: rect } };
	const { resolveTextOverlaps } = await runtime( "src/engine/foundation/rendering/ui-glyphs.ts" );
	assert.equal( resolveTextOverlaps( leadLetters( [ whole ], 7, { text: "H", color: 0, end: 1 } ) ).length, 1 );
});

test("own words lead the name and the chat line, before any other title", async () => {
	const { nameLineTitleFormat, leadColor } = await runtime( "src/engine/foundation/ui/overhead-layout.ts" );
	const roster = { book: "", worn: [ { name: "Hero", lead: { text: "Hello", color: 0xff0000 } } ] };
	const hero = { gid: 7, kind: "player", name: "Hero", characterTitleFormat: "Rich %s" };
	assert.equal( nameLineTitleFormat( hero, [], 1, OPTIONS, roster ), "Hello %s" );
	assert.equal( nameLineTitleFormat( hero, [], 1, { ...OPTIONS, otherTitles: false }, roster ), undefined );
	assert.equal( nameLineTitleFormat( { ...hero, name: "Sage" }, [], 1, OPTIONS, roster ), "Rich %s" );
	assert.deepEqual( leadColor( roster.worn[0].lead ), [ 1, 0, 0, 1 ] );
});

test("a weapon's strip lays the drawn blade on the metal", async () => {
	const { weaponLightStrip } = await runtime( "src/engine/foundation/rendering/weapon-light.ts" );
	const loop = { columns: 4, rows: 2, frames: 4, seconds: 5, tinted: false };
	const light = { end: { name: "end" }, middle: { name: "middle" }, loop, blade: BOOK.blade };
	const weapon = ( low, high ) => ({
		name: "w",
		node: 0,
		joints: [ 3 ],
		inverseBind: [],
		image: 0,
		geometry: {
			positions: new Float32Array( [ -1, 0, low, 1, 0, low, -1, 0, high, 1, 0, high ] ),
			indices: new Uint32Array( [ 0, 1, 2, 2, 1, 3 ] ),
			joints: new Uint32Array( 16 ),
			weights: new Float32Array( 16 ).fill( 1 ),
			transform: null,
			material: {}
		}
	});
	const sword = weaponLightStrip( weapon( -0.4, 12 ), light, 5 );
	assert.equal( sword.sheet, light.end );
	assert.equal( sword.primitive.image, 5 );
	const { uvs, colors, positions } = sword.primitive.geometry;
	const along = [ ...uvs ].filter( ( _, i ) => i % 2 === 0 );
	assert.equal( along[0], 0 );
	assert.equal( Math.max( ...along ), 1 );
	assert.ok( Math.abs( along[2] - 200 / 928 ) < 1e-6, "the blade begins where the picture's does" );
	assert.deepEqual( [ colors[2], colors[3] ], [ 4, 2 ] );
	assert.ok( [ ...positions, ...colors ].every( Number.isFinite ) );
	assert.equal( weaponLightStrip( weapon( -6, 6 ), light, 5 ).sheet, light.middle );
});
