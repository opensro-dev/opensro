/*
===========================================================================

pet-window.test.mjs - the pet window's frame, information and bag pages

Each part runs with a painter that only notes what it is asked to draw. The
window offers the tabs the pet's class has and none beside a trade, and its
title bar sorts a bag. The information page shows the blocks of the class.
The bag page ends at the bag's size, and a transport adds its cargo.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
const { drawPetWindow, petTabsOffered, PET_TAB_BAG, PET_TAB_INFO } = await import(
	"../../src/engine/runtime/ui/hud/pet-window.ts"
);
const { drawPetInfoPage } = await import( "../../src/engine/runtime/ui/hud/pet-info-page.ts" );
const { drawPetBagPage } = await import( "../../src/engine/runtime/ui/hud/pet-bag-page.ts" );

const RIDING = 1, TRANSPORT = 2, ATTACK = 3, PICKUP = 4;
const AT = { ox: 100, oy: 50 };
const SCREEN = /** @type {const} */ ([ 0, 0, 1600, 900 ]);
const PLACED = [ 300, 200, 371, 440 ];
const ITEM_SLOTS = /** @type {any} */ ({});
const LOW = 0x99 / 255;

const node = ( id, more = {} ) => ({
	id,
	name: "N" + id,
	text: "T" + id,
	rect: [ id, 0, 100, 10 ],
	texture: "",
	client: [ 0, 0, 0, 0 ],
	...more
});
const layout = ( ...nodes ) => /** @type {any} */ (Object.fromEntries( nodes.map( n => [ n.name, n ] ) ));

/*
================
painted

Runs draw with a painter that notes every call by name.
================
*/
function painted( draw ) {
	/** @type {Record<string, any[]>} */ const calls = {};
	const painter = /** @type {any} */ (new Proxy( {}, {
		get: ( _, name ) => ( frame, ...rest ) => {
			(calls[String( name )] ??= []).push( rest.at( -1 ) );
			return name === "windowOrigin" ? PLACED : undefined;
		}
	} ));
	const frame = /** @type {any} */ ({
		w: SCREEN[2],
		h: SCREEN[3],
		full: SCREEN,
		quads: [],
		controls: [],
		blocks: [],
		paths: [],
		hover: null,
		pressed: null,
		copy: key => key,
		resources: { has: () => true }
	});
	const result = draw( frame, painter );
	const texts = Object.fromEntries( (calls.authoredText ?? []).map( t => [ t.node.id, t.value ] ) );
	return { result, calls, frame, texts, control: id => frame.controls.find( c => c.id === id ) };
}

/*
================
pet
================
*/
function pet( band, more = {} ) {
	return /** @type {any} */ ({
		gid: 7,
		band,
		refObjId: 70,
		hp: 50,
		name: "Rex",
		inventorySlot: 20,
		status: 28,
		...more
	});
}

const INFO_PAGE = layout(
	...[ 26, 27, 35, 36, 37, 41, 43, 45, 52, 65, 66, 67, 68, 76, 77, 78 ].map( id => node( id ) )
);
const REFERENCE = /** @type {any} */ ({
	icon: "",
	maxHp: 100,
	rideable: false,
	physicalDefence: 40,
	magicalDefence: 30,
	parry: 20,
	hit: 10,
	skills: [ 1 ]
});

/*
================
infoPage
================
*/
function infoPage( record, view = {} ) {
	return painted( ( frame, draw ) =>
		drawPetInfoPage( frame, draw, {
			...AT,
			page: INFO_PAGE,
			game: null,
			record,
			training: undefined,
			references: new Map( [ [ 70, REFERENCE ] ] ),
			entities: [],
			now: 1000,
			nextLevel: "200",
			attack: () => /** @type {any} */ ({ flags: 0xffff, minimum: 10, maximum: 20 }),
			busy: false,
			...view
		} )
	);
}

/*
================
bagPage
================
*/
function bagPage( record, view = {}, nodes = [ node( 6 ), node( 17 ) ] ) {
	return painted( ( frame, draw ) =>
		drawPetBagPage( frame, draw, {
			...AT,
			page: layout( ...nodes ),
			game: null,
			record,
			bagPage: 0,
			picked: -1,
			blocked: "blocked.ddj",
			itemSlots: ITEM_SLOTS,
			selling: false,
			busy: false,
			...view
		} )
	);
}

/*
================
petWindow
================
*/
function petWindow( record, view = {} ) {
	return painted( ( frame, draw ) =>
		drawPetWindow( frame, draw, {
			root: /** @type {any} */ (node( 1, { rect: [ 0, 0, 371, 440 ] } )),
			layouts: { window: layout(), info: INFO_PAGE, bag: layout( node( 6 ), node( 17 ) ), setup: layout() },
			place: "alone",
			open: true,
			game: /** @type {any} */ ({ inventorySort: true }),
			record,
			training: undefined,
			tab: PET_TAB_BAG,
			info: { references: new Map(), entities: [], now: 0, nextLevel: undefined, attack: () => undefined },
			bag: { bagPage: 0, picked: -1, blocked: "blocked.ddj", selling: false },
			draft: 0,
			levelButton: /** @type {any} */ (node( 2 )),
			sockets: {},
			quickslotTime: 0,
			itemSlots: ITEM_SLOTS,
			titleButtons: null,
			...view
		} )
	);
}

test("a pet's class decides its tabs, and a trained pet has all three", () => {
	const offered = ( band, trained = false ) => petTabsOffered( pet( band, { inventory: [] } ), trained );
	assert.deepEqual( offered( RIDING ), [ true, false, false ] );
	assert.deepEqual( offered( TRANSPORT ), [ true, true, false ] );
	assert.deepEqual( offered( PICKUP ), [ true, true, true ] );
	assert.deepEqual( offered( ATTACK ), [ true, false, false ] );
	assert.deepEqual( offered( ATTACK, true ), [ true, true, true ] );
});

test("beside a trade no tab opens and the bag has no title buttons", () => {
	const pickup = pet( PICKUP, { inventory: [] } );
	const shown = place => {
		const asked = [];
		const { calls, control } = petWindow( pickup, { place, titleButtons: ( ...at ) => asked.push( at ) } );
		const tabs = defined( calls.nativeTab ).map( t => t.style.disabled );
		return { tabs, sort: !!control( "inventory-sort:cos" ), asked, x: defined( calls.windowOrigin )[0].initial[0] };
	};
	const closeAt = [ PLACED[0] + 371 - 26, PLACED[1] + 10 ];
	const open = { tabs: [ false, false, false ], sort: true, asked: [ [ pickup, ...closeAt ] ] };
	assert.deepEqual( shown( "alone" ), { ...open, x: 1600 - 388 - 371 } );
	assert.deepEqual( shown( "shop" ), { ...open, x: 1600 - 388 - 254 - 16 - 371 - 8 } );
	assert.deepEqual( shown( "trade" ), { tabs: [ true, true, true ], sort: false, asked: [], x: 1600 - 371 } );
	const carrier = [];
	petWindow( pet( TRANSPORT, { inventory: [] } ), { titleButtons: ( ...at ) => carrier.push( at ) } );
	assert.deepEqual( carrier, [] );
});

test("the bag page is kept on another tab and shortened to the bag's size on its own", () => {
	const small = pet( PICKUP, { inventory: [], status: 28 } );
	assert.equal( petWindow( small, { bag: { bagPage: 2, picked: -1, blocked: "", selling: false } } ).result, 0 );
	const kept = { tab: PET_TAB_INFO, bag: { bagPage: 2, picked: -1, blocked: "", selling: false } };
	assert.equal( petWindow( small, kept ).result, 2 );
});

test("a cell past the bag's size is blocked and disabled", () => {
	const item = { slot: 29, refObjId: 5, quantity: 1 };
	const { result, calls } = bagPage( pet( PICKUP, { status: 30, inventory: [ item ] } ), { bagPage: 9, picked: 28 } );
	const cells = defined( calls.nativeItem );
	assert.equal( result, 1 );
	assert.deepEqual( cells.slice( 0, 3 ).map( c => [ c.id, c.item, c.disabled, !!c.selected ] ), [
		[ "cos-slot:28", undefined, false, true ],
		[ "cos-slot:29", item, false, false ],
		[ "cos-slot:30", undefined, true, false ]
	] );
	assert.deepEqual( cells[8].r, [ 100 + 41 + 36, 50 + 59 + 36, 32, 32 ] );
	assert.equal( calls.image?.length, 26 );
	assert.deepEqual( [ calls.nativeSpin?.[0].page, calls.nativeSpin?.[0].pages ], [ 1, 2 ] );
});

test("a transport shows its cargo's cost, its stars and when it can sell", () => {
	const goods = { slot: 3, refObjId: 5, quantity: 2, price: 100, maxStack: 40, tooltip: { fields: {} } };
	const nodes = [ 6, 17, 23, 25, 26, 27, 28, 29, 30, 35 ].map( id =>
		node( id, { creationSection: id > 20 ? 1 : 0 } )
	);
	const game = /** @type {any} */ ({ tradeStars: 2 });
	const carrier = pet( TRANSPORT, { inventory: [ goods ] } );
	const selling = { ...game, shop: { cosGid: 7 } };
	const trading = bagPage( carrier, { game: selling }, nodes );
	assert.deepEqual( trading.calls.authoredImage?.map( i => i.node.id ), [ 26, 27 ] );
	assert.ok( trading.texts[23] );
	assert.deepEqual( trading.calls.nativePage?.[0].exclude, [ 26, 27, 28, 29, 30, 35 ] );
	const sell = view => bagPage( carrier, view, nodes ).calls.authoredLabeledButton?.[0].disabled;
	assert.equal( sell( { game: selling } ), false );
	assert.equal( sell( { game: selling, selling: true } ), true );
	assert.equal( sell( { game } ), true );
	const pickup = bagPage( pet( PICKUP, { inventory: [ goods ] } ), { game }, nodes );
	assert.deepEqual( pickup.calls.nativePage?.[0].exclude, [ 23, 25, 26, 27, 28, 29, 30, 35 ] );
	assert.equal( pickup.calls.authoredLabeledButton, undefined );
});

test("each class shows its own blocks", () => {
	const hidden = band => new Set( infoPage( pet( band ) ).calls.nativePage?.[0].exclude );
	const has = ( band, id ) => hidden( band ).has( id );
	assert.deepEqual( [ RIDING, PICKUP, ATTACK ].map( band => has( band, 41 ) ), [ false, true, false ] );
	assert.deepEqual( [ RIDING, PICKUP, ATTACK ].map( band => has( band, 52 ) ), [ true, false, true ] );
	assert.deepEqual( [ RIDING, PICKUP, ATTACK ].map( band => has( band, 65 ) ), [ true, true, false ] );
	assert.deepEqual( [ RIDING, PICKUP, ATTACK ].map( band => has( band, 100 ) ), [ false, false, true ] );
});

test("only a nameless attack or pickup pet can be named; the others' button is grey", () => {
	const grey = ( band, name, view = {} ) =>
		defined( infoPage( pet( band, { name } ), view ).calls.authoredLabeledButton )[0].disabled;
	const classes = [ RIDING, TRANSPORT, ATTACK, PICKUP ];
	assert.deepEqual( classes.map( band => grey( band, "" ) ), [ true, true, false, false ] );
	assert.deepEqual( classes.map( band => grey( band, "Rex" ) ), [ true, true, true, true ] );
	assert.equal( grey( ATTACK, "", { busy: true } ), true );
	assert.equal( infoPage( pet( ATTACK, { name: "" } ) ).texts[27], "UIIT_STT_COSNEWUI_TITLE" );
});

test("a shield lies on the health gauge behind the health", () => {
	const shield = { amount: 25, maxHp: 100, untilMs: 2000 };
	const entities = /** @type {any} */ ([ { gid: 8 }, { gid: 7, shield } ]);
	const { calls, frame, texts } = infoPage( pet( ATTACK ), { entities } );
	const health = defined( calls.gauge?.find( g => g.slot === "cos-info-hp" ) );
	assert.equal( health.fraction, 0.5 );
	const [x, , width] = frame.quads[0].rect;
	assert.deepEqual( [ x, width ], [ 100 + 35 + 50, 25 ] );
	assert.match( texts[41], / \(\+25\)$/ );
	assert.equal( infoPage( pet( ATTACK ), { entities, now: 2000 } ).frame.quads.length, 0 );
});

test("the rent is the summoner's that names the pet, else the one in its slot", () => {
	const scroll = ( slot, gid, days ) => ({ slot, summon: { state: 1, gid, remainingSeconds: days * 86400 } });
	const rent = inventory => infoPage( pet( PICKUP ), { game: /** @type {any} */ ({ inventory }) } ).texts[52];
	assert.match( rent( [ scroll( 20, 9, 3 ), scroll( 21, 7, 5 ) ] ), /^5/ );
	assert.match( rent( [ scroll( 20, 9, 3 ), scroll( 21, 8, 5 ) ] ), /^3/ );
});

test("a hungry pet's abilities are halved and grey", () => {
	const page = satiety => {
		const { calls, texts } = infoPage( pet( ATTACK, { satiety, level: 4, experience: [ 50, 0 ] } ) );
		const hit = defined( calls.authoredText?.find( t => t.node.id === 66 ) );
		const experience = defined( calls.gauge?.find( g => g.slot === "cos-info-exp" ) );
		return { hit: texts[66], level: texts[65], color: hit.node.color?.[0], experience: experience.fraction };
	};
	assert.deepEqual( page( 10000 ), { hit: "10", level: "4", color: undefined, experience: 0.25 } );
	assert.deepEqual( page( 0 ), { hit: "5", level: "4", color: LOW, experience: 0.25 } );
});

test("only a trained pet's attacks name themselves", () => {
	const training = /** @type {any} */ ({ gid: 7, skills: [], gear: [], rows: [] });
	const fed = pet( ATTACK, { satiety: 10000, level: 4 } );
	const regions = view => infoPage( fed, view ).frame.controls.map( c => c.id );
	assert.deepEqual( regions( {} ), [] );
	assert.deepEqual( regions( { training } ), [ "pet-stat:67", "pet-stat:77" ] );
});
