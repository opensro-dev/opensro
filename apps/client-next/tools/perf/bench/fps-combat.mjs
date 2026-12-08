/*
===========================================================================

fps-combat.mjs - the combat location's GM monster scene

--combat codename:count:type loads a repeatable heavy fight with the
native GM /LOADMONSTER command around the character, once per session on
a fresh isolated server: GM-loaded monsters have no nest and would
accumulate across runs. This owns the scene's request, its load, the
evidence a row records, and the end of the session: the scene written
out, its monsters killed (cleanupCombat), and whatever residue is left
recorded, for rejected windows too.

===========================================================================
*/
import { mkdir, writeFile } from "node:fs/promises";
import { loadCombat, localAlive, mobKill } from "./scenarios.mjs";
import { cleanupCombat } from "../core/combat-cleanup.mjs";
import { recordResidue, serverMonsters } from "../core/combat-residue.mjs";

// A codename --combat may load, the most monsters it may ask for, and the
// monster ranks it names.
const CODENAME_PATTERN = /^MOB_[A-Z0-9_]+$/;
const MAX_COMBAT_COUNT = 250;
const COMBAT_TYPES = [ "CHAMP", "GIANT", "NORMAL" ];
// The GameWorld's transport metrics; its tick count dates the server's start
// (artifacts record minutes since start: a fresh server measures boot state).
const METRICS_URL = process.env.SRO_BENCH_GAMEWORLD_METRICS ?? "http://127.0.0.1:8788/transport/metrics";
const TICKS_PER_MINUTE = 600;
// Uptime is reported to a tenth of a minute.
const UPTIME_TENTHS = 10;
// The JSON artifacts' indentation.
const JSON_INDENT = 2;

/*
================
combatScene

--combat codename:count:type (type CHAMP, GIANT or NORMAL); --vulnerable
keeps the character mortal so incoming damage is part of the load.
================
*/
export function combatScene( options ) {
	const [codename, count, type] = options.combat.split( ":" );
	if ( !CODENAME_PATTERN.test( codename ?? "" ) ) throw Error( `invalid --combat codename ${codename}` );
	const n = Number( count );
	if ( !Number.isInteger( n ) || n < 1 || n > MAX_COMBAT_COUNT ) throw Error( `invalid --combat count ${count}` );
	if ( !COMBAT_TYPES.includes( type ) ) throw Error( `invalid --combat type ${type}` );
	return { codename, count: n, type, vulnerable: options.vulnerable };
}

/*
================
loadScene

Loads bench's combat scene. From the GM command on, a failure of any kind
leaves the request unaccounted until the load returns its gids, so the
bench holds the request first and the load's partial scene on failure.
================
*/
export async function loadScene( bench ) {
	const requested = combatScene( bench.options );
	bench.scene = { ...requested, refObjId: null, gids: [], ambient: null };
	try {
		bench.scene = await loadCombat( bench.page, requested );
	} catch ( error ) {
		if ( error.scene ) bench.scene = error.scene;
		throw error;
	}
}

/*
================
serverUptimeMinutes
================
*/
async function serverUptimeMinutes() {
	try {
		const metrics = await (await fetch( METRICS_URL )).json();
		return Math.round( metrics.tick_count / TICKS_PER_MINUTE * UPTIME_TENTHS ) / UPTIME_TENTHS;
	} catch {
		return null;
	}
}

/*
================
recordScene

A row's combat evidence: the server's uptime, the scene loaded and the
window's combat evidence.
================
*/
export async function recordScene( result, scene ) {
	result.serverUptimeMinutes = await serverUptimeMinutes();
	result.scene = {
		codename: scene.codename,
		count: scene.count,
		type: scene.type,
		vulnerable: scene.vulnerable,
		refObjId: scene.refObjId,
		gids: scene.gids,
		ambient: scene.ambient
	};
	result.combat = scene.evidence;
}

/*
================
failed

Marks the run failed and says why.
================
*/
function failed( message ) {
	process.exitCode = 1;
	console.log( `  ${message}` );
}

/*
================
reason
================
*/
function reason( error ) {
	return error?.message ?? error;
}

/*
================
writeArtifact
================
*/
async function writeArtifact( dir, name, value ) {
	await mkdir( dir, { recursive: true } ).catch( () => {} );
	await writeFile( `${dir}/${name}`, JSON.stringify( value, null, JSON_INDENT ) );
}

/*
================
observedMonsters

The server's monster rows, completed by the client for a truncated list:
the local observatory lists at most its cap (50,000 rows on the shared
field), so a monster /MOBKILL removed is simply absent and reads as
unknown. A scene monster absent from a truncated list and gone from the
client's own entities, which hold everything around the character, was
removed: it counts as dead.
================
*/
async function observedMonsters( page, scene, timeoutMs ) {
	const population = await serverMonsters( timeoutMs );
	if ( !population.truncated ) return population;
	const missing = scene.gids.filter( gid => !population.monsters.has( gid ) );
	const present = await page.evaluate( gids => {
		const ids = new Set( gids );
		return globalThis.__benchRuntime.entities().filter( e => ids.has( e.gid ) ).map( e => e.gid );
	}, missing );
	const seen = new Set( present );
	for ( const gid of missing ) {
		if ( !seen.has( gid ) ) population.monsters.set( gid, { gid, hp: 0 } );
	}
	return population;
}

/*
================
cleanScene

Kills the scene's monsters; a run that leaves any, or cannot tell, fails.
================
*/
async function cleanScene( bench ) {
	const page = bench.page, scene = bench.scene;
	try {
		scene.cleanup = await cleanupCombat( {
			scene,
			read: timeoutMs => observedMonsters( page, scene, timeoutMs ),
			// Cleanup only kills: no imbue recast (imbuedAt in the future).
			attack: gids => mobKill( page, gids ),
			isAlive: () => localAlive( page ),
			pause: ms => page.waitForTimeout( ms )
		} );
		if ( scene.cleanup.status !== "clean" ) process.exitCode = 1;
	} catch ( error ) {
		process.exitCode = 1;
		scene.cleanup = { status: "error", error: String( reason( error ) ) };
	}
}

/*
================
unknownResidue

The residue record when the check itself failed: every loaded gid is
unknown, and the record still lands so the restart decision has an
artifact.
================
*/
function unknownResidue( scene, error ) {
	return {
		codename: scene.codename,
		loaded: scene.count,
		alive: [],
		unknown: scene.gids,
		unaccounted: scene.count - scene.gids.length,
		cleanup: scene.cleanup,
		error: String( reason( error ) )
	};
}

/*
================
finishScene

The session's end for a combat scene, after every measured window and
trace, so its falling monster count cannot score: the scene written out,
cleaned up, and its residue recorded. The residue report never replaces
the window's own exception.
================
*/
export async function finishScene( bench, results ) {
	const { options, location, scene } = bench;
	await writeArtifact( options.out, `${location.name}-combat.json`, scene ).catch( error =>
		failed( `combat evidence write failed: ${reason( error )}` )
	);
	await cleanScene( bench );
	try {
		await recordResidue( bench.page, scene, location, results, options );
	} catch ( error ) {
		failed( `combat residue: unknown (${reason( error )})` );
		await writeArtifact( options.out, `${location.name}-residue.json`, unknownResidue( scene, error ) ).catch(
			() => {}
		);
	}
}
