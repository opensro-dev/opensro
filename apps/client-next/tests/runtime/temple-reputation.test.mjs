/*
===========================================================================

temple-reputation.test.mjs - the Egypt temple area-point window (#5994)

Port-only, not native to v1.150. The worker lane decodes the server's
0xB4DF snapshot (mode 0, two 17-byte rows) strictly; the foundation formats the slot words and the
CNIFBothSidesGauge ratio; the later window draws res-ui-v1696/reputation
under the later skin, and the v1.150 fallback draws the same feed. The
Feature menu entry follows the off-by-default Experimental row.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fontAtlas, readServedBytes, uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const STEPS = 80;
// The gauge's two arts. A tree built before the orange one was published
// lacks it, so the fixture serves the green one's bytes: the same 12x16.
const GAUGE_ART = "/assets/images/v1696/interface/ifcommon/com_";
const GREEN_ART = GAUGE_ART + "green_grad_gage.texture", ORANGE_ART = GAUGE_ART + "orange_grad_gage.texture";
const { experimentalOptions } = await import(
	sourceFileUrl( "src/engine/foundation/ui/experimental-options.ts" ).href
);
const { featureMenuEntries } = await import(
	sourceFileUrl( "src/engine/foundation/ui/feature-menu.ts" ).href
);
const {
	encodeTempleReputationAsk,
	createTempleReputation,
	OP_TEMPLE_REPUTATION_SNAPSHOT
} = await import(
	sourceFileUrl(
		"src/engine/runtime/simulation/worker/session/world/gameplay/temple-reputation/temple-reputation.ts"
	)
		.href
);
const {
	templeCopy,
	templeEnteringText,
	templeGaugeRatio,
	templePeriodText,
	templeStateKey,
	templeTotalText,
	templeZoneText
} = await import( sourceFileUrl( "src/engine/foundation/gameplay/temple-reputation.ts" ).href );

const START = { month: 12, day: 5, hour: 20, minute: 30 };
const END = { month: 12, day: 6, hour: 4, minute: 0 };
const ZERO = { month: 0, day: 0, hour: 0, minute: 0 };

/** @typedef {{ month: number, day: number, hour: number, minute: number }} StampFixture */

/**
 * @param {StampFixture} stamp
 * @returns {number[]}
 */
function stampBytes( stamp ) {
	return [ stamp.month, stamp.day, stamp.hour, stamp.minute ];
}

/**
 * @param {number} value
 * @returns {number[]}
 */
function u32( value ) {
	return [ value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255 ];
}

/**
 * @param {{ state: number, start: StampFixture, end: StampFixture, hunter: number, robber: number }} area
 * @returns {number[]}
 */
function rowBytes( area ) {
	return [
		area.state,
		...stampBytes( area.start ),
		...stampBytes( area.end ),
		...u32( area.hunter ),
		...u32( area.robber )
	];
}

const ANUBIS = { state: 1, start: START, end: END, hunter: 400, robber: 0 };
const HAROERIS = { state: 0, start: ZERO, end: ZERO, hunter: 0, robber: 500 };
const FEED = { anubis: ANUBIS, haroeris: HAROERIS, revision: 1 };

test("the ask is the native one-byte tag {1}", () => {
	assert.deepEqual( [ ...encodeTempleReputationAsk() ], [ 1 ] );
});

test("the lane decodes the mode-0 snapshot and refuses a malformed one whole", () => {
	const temple = createTempleReputation();
	assert.equal( temple.current(), null );
	assert.equal( temple.receive( { opcode: 0x1234, payload: new Uint8Array( 0 ) } ), false );
	const payload = new Uint8Array( [
		0,
		...rowBytes( ANUBIS ),
		...rowBytes( HAROERIS )
	] );
	assert.equal( temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload } ), true );
	const feed = temple.current();
	assert.deepEqual( feed?.anubis, ANUBIS );
	assert.deepEqual( feed?.haroeris, HAROERIS );
	assert.equal( feed?.revision, 1 );
	assert.throws(
		() =>
			temple.receive( {
				opcode: OP_TEMPLE_REPUTATION_SNAPSHOT,
				payload: payload.subarray( 0, payload.length - 1 )
			} ),
		/Invalid|Truncated/
	);
	assert.deepEqual( temple.current(), feed, "a refused frame changed nothing" );
	const badState = payload.slice();
	badState[1] = 4;
	assert.throws(
		() => temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload: badState } ),
		/state/
	);
	assert.deepEqual( temple.current(), feed );
});

test("mode 1 and unknown modes are consumed without changing the feed", () => {
	const temple = createTempleReputation();
	const payload = new Uint8Array( [ 0, ...rowBytes( ANUBIS ), ...rowBytes( HAROERIS ) ] );
	temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload } );
	const before = temple.current();
	assert.equal(
		temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload: new Uint8Array( [ 1, 0 ] ) } ),
		true
	);
	assert.deepEqual( temple.current(), before );
	temple.clear();
	assert.equal( temple.current(), null );
	temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload } );
	assert.equal( temple.current()?.revision, 2, "the revision survives a clear" );
});

test("the temple event notices update the feed and leave their notices to unique-notices", () => {
	const temple = createTempleReputation();
	const snapshot = new Uint8Array( [ 0, ...rowBytes( ANUBIS ), ...rowBytes( HAROERIS ) ] );
	temple.receive( { opcode: OP_TEMPLE_REPUTATION_SNAPSHOT, payload: snapshot } );
	const before = temple.current();
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.of( 0x18, 0, 10 ) } ),
		false,
		"a countdown is presented by unique-notices, not consumed"
	);
	assert.deepEqual( temple.current(), before );
	const start = { month: 1, day: 2, hour: 3, minute: 4 };
	const end = { month: 5, day: 6, hour: 7, minute: 8 };
	const stamps = [ ...stampBytes( start ), ...stampBytes( end ) ];
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.from( [ 0x17, 0, 2, ...stamps ] ) } ),
		false,
		"a union notice is also presented by unique-notices"
	);
	const anubis = temple.current();
	assert.equal( anubis?.revision, 2 );
	assert.equal( anubis?.anubis.state, 2 );
	assert.deepEqual( anubis?.anubis.start, start );
	assert.deepEqual( anubis?.anubis.end, end );
	assert.equal( anubis?.anubis.hunter, ANUBIS.hunter );
	assert.equal( anubis?.anubis.robber, ANUBIS.robber );
	assert.deepEqual( anubis?.haroeris, HAROERIS );
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.from( [ 0x17, 1, 3, ...stamps ] ) } ),
		false
	);
	const haroeris = temple.current();
	assert.equal( haroeris?.revision, 3 );
	assert.equal( haroeris?.haroeris.state, 3 );
	assert.deepEqual( haroeris?.haroeris.start, start );
	assert.deepEqual( haroeris?.haroeris.end, end );
	assert.equal( haroeris?.haroeris.robber, HAROERIS.robber );
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.of( 0x17, 2, 3 ) } ),
		false
	);
	assert.deepEqual( temple.current(), haroeris, "Selkis has no area in the feed" );
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.of( 0x19, 0, 0 ) } ),
		true,
		"the close resets the state silently"
	);
	const closed = temple.current();
	assert.equal( closed?.revision, 4 );
	assert.equal( closed?.anubis.state, 0 );
	assert.deepEqual( closed?.anubis.start, start );
	assert.equal( closed?.anubis.hunter, ANUBIS.hunter );
	assert.equal( closed?.haroeris.state, 3 );
	assert.equal( closed?.haroeris.robber, HAROERIS.robber );
	assert.equal(
		temple.receive( { opcode: 0x3058, payload: Uint8Array.of( 0x19, 2, 0 ) } ),
		true
	);
	assert.deepEqual( temple.current(), closed, "Selkis close changes nothing" );
	for (
		const bad of [
			[ 0x18, 0 ],
			[ 0x17, 0, 1 ],
			[ 0x17, 3, 1, ...stamps ],
			[ 0x17, 0, 4, ...stamps ],
			[ 0x17, 2, 3, 0 ],
			[ 0x19, 0 ],
			[ 0x19, 0, 4 ]
		]
	) {
		assert.throws(
			() => temple.receive( { opcode: 0x3058, payload: Uint8Array.from( bad ) } ),
			/Invalid temple/
		);
	}
	assert.deepEqual( temple.current(), closed, "refused frames changed nothing" );
	const empty = createTempleReputation();
	assert.equal(
		empty.receive( { opcode: 0x3058, payload: Uint8Array.from( [ 0x17, 0, 1, ...stamps ] ) } ),
		false
	);
	assert.equal( empty.current(), null );
});

test("the foundation words: state labels, zone names and schedule stamps", () => {
	assert.equal( templeStateKey( 0 ), "UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY" );
	assert.equal( templeStateKey( 1 ), "UIIT_PAG_COMPANY_HENTER" );
	assert.equal( templeStateKey( 2 ), "UIIT_PAG_COMPANY_THIEF" );
	assert.equal( templeStateKey( 3 ), "UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_ALL" );
	const copy = /** @type {(key: string) => string} */ (key => key);
	assert.equal( templeZoneText( 0, copy ), "sanctum of Atonement / sanctum of punishment" );
	assert.equal( templeZoneText( 1, copy ), "sanctum of Dark / sanctum of Immortality" );
	assert.equal(
		templeCopy( key => key === "UIIT_PAG_COMPANY_HENTER" ? "Hunter Guild" : "", "UIIT_PAG_COMPANY_HENTER" ),
		"Hunter Guild"
	);
	assert.equal( templeCopy( key => key, "UIIT_PAG_COMPANY_THIEF" ), "Thief Guild" );
	assert.equal( templeEnteringText( ANUBIS ), "12-05 20:30" );
	assert.equal( templePeriodText( ANUBIS ), "12-06 04:00 ~ 12-05 20:30" );
	assert.equal( templeEnteringText( HAROERIS ), "00-00 00:00" );
	assert.equal( templeTotalText( 400 ), "400pt" );
});

test("the two-sided gauge uses the native equal-totals centre ratio", () => {
	assert.equal( templeGaugeRatio( { ...ANUBIS } ), 0.9, "a side without points keeps a tenth" );
	assert.equal( templeGaugeRatio( { ...ANUBIS, hunter: 500, robber: 500 } ), 0.5 );
	assert.equal( templeGaugeRatio( { ...ANUBIS, hunter: 0, robber: 0 } ), 0.5 );
	assert.equal( templeGaugeRatio( { ...ANUBIS, hunter: 0, robber: 500 } ), 0.1 );
	assert.equal( templeGaugeRatio( { ...ANUBIS, hunter: 300, robber: 100 } ), 0.75 );
});

test("the Experimental row is off by default and lists the temple entry only on", () => {
	assert.equal( experimentalOptions( {} ).templeReputation, false );
	assert.equal( experimentalOptions( { templeReputation: true } ).templeReputation, true );
	assert.equal( experimentalOptions( { templeReputation: false } ).templeReputation, false );
	const entries = featureMenuEntries( {
		world: true,
		panel: "",
		consignment: false,
		marketOpen: false,
		eventCalendar: false,
		uniqueStatus: false,
		uniqueHistory: false,
		dynamicRanking: false,
		jobHonor: false,
		news: false,
		collectionBook: false,
		laterBar: false,
		templeReputation: true
	} );
	assert.deepEqual( entries?.map( entry => entry.id ), [
		"toggle-window:Temple area Point",
		"toggle-window:Title"
	] );
	assert.equal( entries?.[0].icon, "temple" );
});

/*
================
open

The production UI with the temple row on, a chosen interface and an
optional feed, stepped until the requested controls settle.
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {boolean} v1696
 * @param {typeof FEED | null} [feed]
 */
function open( t, v1696, feed = FEED ) {
	const sent = [], unset = undefined;
	const f = uiFixture( message => sent.push( message ), unset, unset, unset, unset, unset, unset, unset, {
		[ORANGE_ART]: readServedBytes( GREEN_ART )
	} );
	t.after( () => f.dispose() );
	f.state.width = 1024;
	f.state.height = 768;
	if ( feed ) f.state.gameplay.templeReputation = feed;
	let now = 1000, last = null;
	/** @param {(out: any) => boolean} [until] */
	const step = ( until = () => true ) => {
		for ( let i = 0; i < STEPS; i++ ) {
			last = f.ui.step( f.state, now += 1600 ) ?? last;
			if ( last && until( last ) ) break;
		}
		return defined( last );
	};
	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: v1696, templeReputation: true }
		})
	);
	step();
	return { f, step, sent };
}

/*
================
control

One published control, or a failure.
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

test("opening the window asks 0x74DF and the v1.150 fallback draws the feed", t => {
	const { f, step, sent } = open( t, false );
	f.ui.event( { kind: "activate", id: "toggle-window:Temple area Point" } );
	const out = step( o => o.controls.some( c => c.id === "close-window:Temple area Point" ) );
	control( out, "window-drag:v1696-temple-reputation" );
	assert.ok( sent.some( message => message.command?.kind === "temple-reputation-request" ) );
	assert.ok( f.hasText( "sanctum of Atonement / sanctum of punishment" ) );
	assert.ok( f.hasText( "Hunter Guild" ) );
	assert.ok( f.hasText( "400pt" ) );
	assert.ok( !f.requested.some( path => path.includes( "res-ui-v1696/reputation.json" ) ) );
});

test("with the v1.696 interface the window draws the authored reputation layout", t => {
	const { f, step } = open( t, true );
	f.ui.event( { kind: "activate", id: "toggle-window:Temple area Point" } );
	const out = step( o =>
		o.controls.some( c => c.id === "window-drag:v1696-temple-reputation" && c.rect[2] === 385 )
	);
	const drag = control( out, "window-drag:v1696-temple-reputation" );
	assert.equal( drag.rect[2], 385 );
	control( out, "close-window:Temple area Point" );
	assert.ok( f.requested.some( path => path.includes( "res-ui-v1696/reputation.json" ) ) );
	assert.ok( f.hasText( "sanctum of Atonement / sanctum of punishment" ) );
	assert.ok( f.hasText( "Hunter Guild" ) );
	assert.ok( f.hasText( "400pt" ) );
	const quads = defined( f.scenes.at( -1 ) ).quads;
	const fills = quads.filter( quad => quad.texture.includes( "_grad_gage." ) );
	assert.deepEqual( fills.map( quad => quad.texture.match( /com_(\w+)_grad_gage/ )?.[1] ), [
		"orange",
		"green",
		"orange",
		"green"
	], "each slot draws the orange art, then the green over its share" );
	const [orange, green, , second] = fills;
	assert.deepEqual( [ orange.rect[2], green.rect[2], second.rect[2] ], [ 302, 271, 30 ] );
	assert.deepEqual( [ orange.uv, green.uv ], [ [ 0, 0, 1, 1 ], [ 0, 0, 271 / 302, 1 ] ] );
	for ( const quad of fills ) assert.deepEqual( quad.color, [ 1, 1, 1, 1 ], "neither art is tinted" );
	// The frame's unset authored text is transparent, so only visible ink counts.
	for ( const slot of [ 0, 1 ] ) {
		const [x, y, width, height] = fills[slot * 2].rect, last = quads.indexOf( fills[slot * 2 + 1] );
		const ink = quads.flatMap( ( quad, i ) =>
			quad.texture === fontAtlas.image && quad.color[3] > 0 && quad.rect[0] >= x && quad.rect[0] < x + width &&
				quad.rect[1] >= y - 2 && quad.rect[1] < y + height ?
				[ { i, left: quad.rect[0] < x + width / 2 } ] :
				[]
		);
		assert.ok( ink.some( glyph => glyph.left ) && ink.some( glyph => !glyph.left ), "both totals are written" );
		assert.ok( ink.every( glyph => glyph.i > last ), "the totals stand over the gauge, not under it" );
	}
});

test("no request is sent while the Experimental row is off", t => {
	const sent = [], f = uiFixture( message => sent.push( message ) );
	t.after( () => f.dispose() );
	let now = 1000;
	f.ui.event( { kind: "activate", id: "open-window:Temple area Point" } );
	for ( let i = 0; i < 8; i++ ) f.ui.step( f.state, now += 1600 );
	assert.ok( !sent.some( message => message.command?.kind === "temple-reputation-request" ) );
});

test("with no answer the window waits instead of inventing points", t => {
	const { f, step } = open( t, false, null );
	f.ui.event( { kind: "activate", id: "toggle-window:Temple area Point" } );
	step( o => o.controls.some( c => c.id === "close-window:Temple area Point" ) );
	assert.ok( f.hasText( "Waiting for the shard's answer..." ) );
	assert.ok( !f.hasText( "sanctum of Atonement / sanctum of punishment" ) );
});
