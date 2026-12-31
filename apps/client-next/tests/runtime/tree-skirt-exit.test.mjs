/*
===========================================================================

tree-skirt-exit.test.mjs - a terrain walker over a sealed sunken lane walks
out of it, as the server lets it (#6127)

Region 0x5EA3 near Jangan, at (429.2, 1867.4): a tree's object surface
lies 9.6 units under the terrain (891.57 against 901.15), a lane with no
exit back to the ground. The server (objectnav_collision.go, #4148) lets
a terrain walker standing there leave in every direction; the client
walled 10 of 16 directions within 0 to 5 units, so a transport following
its owner there pressed into the trunk and every server position snapped
it back. A walker started on the buried surface itself stays walled, on
both sides.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetBytesSync as bytes } from "../../../../scripts/lib/publishedAsset.mjs";
const { createNavigationResources } = await import( "../../src/engine/runtime/assets/worker/navigation/navigation.ts" );
const { createNavigation } = await import( "../../src/engine/foundation/navigation/clipper.ts" );

const REGION = 0x5ea3;
// The report's snap spot, where the transport stuck against the trunk.
const SPOT = { regionId: REGION, x: 429.2, y: 0, z: 1867.4, angle: 0 };
// The terrain and the buried tree surface at the spot.
const TERRAIN_Y = 901.15;
const BURIED_Y = 891.57;
// The probe: a step this long in each of this many directions.
const STEP = 10;
const DIRECTIONS = 16;
// A step counts as walled when it stops this far short.
const SHORT_BY = .1;

const product = await createNavigationResources().resolve(
	bytes( `/assets/world/outdoor/regions/region-${REGION.toString( 16 )}.json` ),
	REGION,
	async p => bytes( p )
);

/*
================
walledDirections

The direction numbers in which a fresh walker started at height y stops
short of a full step.
================
*/
function walledDirections( navigation, y ) {
	const walled = [];
	for ( let k = 0; k < DIRECTIONS; k++ ) {
		const angle = k * 2 * Math.PI / DIRECTIONS, from = { ...SPOT, y };
		const to = { ...from, x: SPOT.x + STEP * Math.cos( angle ), z: SPOT.z + STEP * Math.sin( angle ) };
		const rest = navigation.clip( from, to, { slide: false, sourceTerrainRetained: false, status: 0 } );
		const walked = rest ? Math.hypot( rest.x - SPOT.x, rest.z - SPOT.z ) : 0;
		if ( walked < STEP - SHORT_BY ) walled.push( k );
	}
	return walled;
}

test("a terrain walker over the buried tree lane leaves in every direction (#6127)", () => {
	const navigation = createNavigation();
	navigation.install( REGION, product );
	assert.ok( Math.abs( navigation.surface( { ...SPOT, y: TERRAIN_Y + 4 } ).y - TERRAIN_Y ) < .01 );
	assert.deepEqual( walledDirections( navigation, TERRAIN_Y ), [] );
	navigation.clear();
});

test("a walker on the buried tree surface itself stays walled in", () => {
	const navigation = createNavigation();
	navigation.install( REGION, product );
	assert.ok( walledDirections( navigation, BURIED_Y ).length > DIRECTIONS / 2 );
	navigation.clear();
});
