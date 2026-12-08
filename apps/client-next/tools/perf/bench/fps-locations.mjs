/*
===========================================================================

fps-locations.mjs - where fps-bench measures, and which scenarios run there

The table of benchmark locations (a fixture the scratch character is
reset to, and the scenarios run there), the scenario names, the native
graphic options --hide may switch off, and the selection --at and --only
make of them.

===========================================================================
*/
import { MISSION_MOVEMENT_FIXTURES } from "../../../../../scripts/lib/missionMovementFixture.mjs";
import { COMBAT_LOADOUT } from "./scenarios.mjs";

// Every scenario fps-bench knows (scenarios.mjs).
export const SCENARIOS = [ "still", "drag", "move", "skill", "cross", "combat" ];
// Scenarios whose input can run a second window: cross ends at its
// destination, and combat's monsters may be dead after the first.
export const REPEATABLE_SCENARIOS = [ "still", "drag", "move", "skill" ];
// --hide names: the native graphic options a bench may switch off
// (foundation/rendering/graphic-options.ts GRAPHIC_OPTION_*).
export const HIDE_MODES = Object.freeze( { ground: 0x13, sky: 0x14, objects: 0x15, characters: 0x16 } );
// The fixtures' movement mode (missionMovementFixture.mjs).
const FIXTURE_MOVEMENT_MODE = 3;
// Locations that run only when named: combat needs a GM character and an
// isolated server, since its monsters stay until that server stops; crowd
// needs the provisioning endpoint or a crowd host.
const NAMED_ONLY = [ "combat", "crowd" ];
// The hunt field, with a live monster: the scratch character's skills
// all need a target. The combat scene loads there too.
const HUNT_START = { regionId: 0x62a6, x: 863, y: 20, z: 1746 };

/*
================
fixtureAt

A benchmark fixture standing at start, facing yaw 0.
================
*/
function fixtureAt( id, start ) {
	return { id, movementMode: FIXTURE_MOVEMENT_MODE, start, startYawRadians: 0 };
}

// A quiet Europe field with a measured region crossing, the water ghost
// field outside Jangan (a busier scene), and a field with a live monster.
export const LOCATIONS = [ {
	name: "field",
	fixture: MISSION_MOVEMENT_FIXTURES.region_cross,
	scenarios: [ "still", "drag", "move", "cross" ]
}, {
	name: "jangan",
	fixture: fixtureAt( "fps-bench-jangan-water-ghost-field", { regionId: 25511, x: 1110, y: 64, z: 1800 } ),
	scenarios: [ "still", "drag", "move" ]
}, {
	name: "hunt",
	fixture: fixtureAt( "fps-bench-hunt-field", HUNT_START ),
	scenarios: [ "skill" ]
}, {
	// A repeatable heavy fight: the native GM /LOADMONSTER scene (--combat)
	// around the character at the hunt field, measured only while every
	// loaded monster is alive and the server accepts damaging casts.
	name: "combat",
	// The character fights with a level-40 loadout: the sword, the imbue
	// and sword skills (scenarios.mjs COMBAT_LOADOUT).
	fixture: { ...fixtureAt( "fps-bench-combat-field", HUNT_START ), loadout: COMBAT_LOADOUT },
	scenarios: [ "combat" ]
}, {
	// Donwhang Stone Cave 4F (0x8001, floor y 420): a room block over three
	// lower floors, where the dungeon room and floor culling decide the frame.
	name: "cave",
	fixture: fixtureAt( "fps-bench-donwhang-cave-4f", { regionId: 0x8001, x: 1299.7, y: 420, z: 202.4 } ),
	scenarios: [ "still", "drag", "move" ]
}, {
	// Qin-Shi Tomb floor 3 (0x8005, the 59 MB floor): a Snake Woman nest
	// field, for the cave-lag profile (#2788). The pose is a shipped nest
	// point, so the character stands where the floor's monsters spawn.
	name: "tomb",
	fixture: fixtureAt( "fps-bench-qinshi-tomb-f3", { regionId: 0x8005, x: 14122.1, y: 667.43, z: -174.86 } ),
	scenarios: [ "still", "drag", "move" ]
}, {
	// A crowd of real peers (--crowd) on the acceptance bench's Europe field:
	// the per-character cost of the renderer, the labels and the actors.
	name: "crowd",
	fixture: MISSION_MOVEMENT_FIXTURES.movement,
	crowd: true,
	scenarios: [ "still", "drag" ]
} ];

// The locations a run measures when --at names none.
export const DEFAULT_LOCATIONS = LOCATIONS.map( location => location.name ).filter( name =>
	!NAMED_ONLY.includes( name )
);

/*
================
selectLocations

The locations --at names that run a scenario --only names, the crowd's
at crowdFixture when one is given. Throws on an unknown name or an empty
selection.
================
*/
export function selectLocations( at, only, crowdFixture ) {
	const unknown = at.find( name => !LOCATIONS.some( location => location.name === name ) );
	if ( unknown ) throw Error( `unknown location ${unknown}` );
	const runs = location => at.includes( location.name ) && location.scenarios.some( name => only.includes( name ) );
	const placed = location => location.crowd && crowdFixture ? { ...location, fixture: crowdFixture } : location;
	const selected = LOCATIONS.filter( runs ).map( placed );
	if ( !selected.length ) throw Error( "no scenarios match --at and --only" );
	return selected;
}
