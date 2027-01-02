import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { boardable, innMarkers, diningPage } = await import( "../../src/engine/runtime/ui/inn-interactions.ts" );
const { tableSeats } = await import( "../../src/engine/foundation/gameplay/tavern-dining.ts" );
const seats = tableSeats();
const matrix = new Float32Array( 16 );
matrix[0] = matrix[9] = .001;
matrix[14] = .5;
matrix[15] = 1;
const camera = { matrix, originRegion: 0x609c };
const game = {
	pose: seats[10].approach,
	boat: /** @type {const} */ (1),
	localGid: 1,
	darts: {
		Room: 1,
		Invite: null,
		Mine: { Name: "Diner", Best: 0, Wins: 0, Losses: 0, Secret: false, Finished: false },
		Solo: null,
		Pvp: null,
		People: [ { GID: 1, Name: "Diner" } ],
		Game: null
	},
	inventory: []
};
function markers( seated = false, secret = false, view = camera ) {
	return innMarkers(
		game,
		[ {
			gid: 1,
			refObjId: 1,
			heading: 0,
			name: "Patron",
			kind: "player",
			movementMode: seated ? 4 : 0,
			...game.pose
		}, {
			gid: 2,
			refObjId: 1,
			heading: 0,
			name: "Patron",
			kind: "player",
			movementMode: 4,
			...seats[11].approach
		} ],
		view,
		1300,
		800,
		secret,
		0
	).map( m => m.id );
}
test("Free bench, private invitation and board are world targets", () => {
	const ids = markers();
	assert.ok( ids.includes( "inn-seat:10" ) );
	assert.ok( !ids.includes( "inn-seat:11" ) && !ids.includes( "inn-seat:8" ) );
	assert.ok( ids.includes( "inn-stairs" ) && ids.includes( "gull-darts" ) );
	assert.ok( !ids.includes( "kali-invite" ) && markers( false, true ).includes( "kali-invite" ) );
	assert.deepEqual( markers( false, true, { ...camera, matrix: new Float32Array( 16 ) } ), [] );
});
test("Seated player can call waitress and only order on their turn", () => {
	const ids = markers( true );
	assert.ok( ids.includes( "inn-call" ) && ids.includes( "inn-table" ) );
	assert.ok( !ids.includes( "gull-darts" ) && !ids.some( id => id.startsWith( "inn-seat:" ) ) );
	const page = gid =>
		diningPage(
			{
				...game,
				waitress: {
					Now: 0,
					received: 0,
					Idle: 0,
					Position: gid === 1 ? 1 : 2,
					Trip: { GID: gid, Stage: "menu", Start: 0, Due: 6000, Seat: 10, Slot: 0, Keys: [] }
				}
			},
			true,
			0
		);
	assert.match( page( 2 ).prompt, /number 2/ );
	assert.ok( !page( 2 ).rows.some( x => x.id.startsWith( "inn-order:" ) ) );
	assert.equal( page( 1 ).rows.filter( x => x.id.startsWith( "inn-order:" ) ).length, 4 );
});

test("Every gangway offers its own ship first and names its numbered berth", async () => {
	const { berths: berthPositions, landingAt, innPoint } = await import(
		"../../src/engine/foundation/gameplay/tavern-walk.ts"
	);
	const berths = berthPositions();
	const ships = berths.map( ( pose, i ) => ({
		gid: i + 2,
		name: "Captain" + i,
		board: true,
		crew: [],
		yaw: Math.PI / 4,
		pose
	}) );
	assert.equal( ships.length, 10 );
	assert.deepEqual( boardable( { ...game, pose: innPoint( -62, -17, 230 ), ships } ), [] );
	assert.deepEqual( boardable( { ...game, pose: innPoint( 14, 15, 230 ), ships } ), [] );
	for ( const [i, ship] of ships.entries() ) {
		const guest = { ...game, pose: landingAt( ship.pose ), ships };
		const nearby = boardable( guest );
		assert.equal( nearby[0].id, "boat-board:" + ship.gid );
		assert.equal( nearby[0].label, "Board " + ship.name + " (100 gold)  (" + (i + 1) + ")" );
		assert.equal( boardable( { ...guest, localGid: ship.gid } )[0].label, "Return to ship  (" + (i + 1) + ")" );
	}
});
test("Interactions have distinct pictograms and illuminated hover states", async () => {
	const { badgePath } = await import( "../../src/engine/runtime/ui/inn-badges.ts" );
	const ids = [
		"inn-seat:5",
		"inn-waitress",
		"inn-table",
		"gull-darts",
		"inn-stairs",
		"inn-down",
		"inn-front",
		"bram",
		"kali",
		"kali-invite",
		"boat-board:22",
		"boat-helm",
		"inn-land"
	];
	const files = ids.flatMap( id => [ badgePath( id, true ), badgePath( id, false ) ] );
	assert.equal( new Set( files ).size, 26 );
	for ( const path of files ) assert.match( path, /^\/assets\/black-gull-badges\/.*\.texture$/ );
});

test("each long bench place has an independent badge that disappears when taken", () => {
	const view = { ...camera, matrix: matrix.slice() };
	view.matrix[0] = view.matrix[9] = .006;
	const pose = seats[22].approach;
	const me = { gid: 1, refObjId: 1, heading: 0, name: "Patron", kind: "player", movementMode: 0, ...pose };
	const show = others => innMarkers( { ...game, pose }, [ me, ...others ], view, 1300, 800, false, 0 );
	for ( let i = 22; i < 30; i++ ) {
		const id = "inn-seat:" + i;
		assert.ok( show( [] ).some( m => m.id === id ), id );
		assert.ok( !show( [ { ...me, ...seats[i].approach, gid: 2, movementMode: 4 } ] ).some( m => m.id === id ) );
	}
});
