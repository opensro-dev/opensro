/*
===========================================================================

combat-residue.mjs - what a combat benchmark left alive, and its record

fps-bench --combat loads GM monsters that have no nest: anything alive
stays until a GameWorld restart and skews every later measurement. This
module owns the verdict after a combat session: the deaths the client
shows, the GameWorld's own monster list (the local observatory) and the
client's view, classified by combat-cleanup.mjs combatResidue, written to
its own artifact and onto the location's result rows.

===========================================================================
*/
import { mkdir, writeFile } from "node:fs/promises";
import { combatResidue } from "./combat-cleanup.mjs";

// The local GameWorld's own view, for counting GM-loaded residue; its snapshot is cached.
const OBSERVATORY_URL = process.env.SRO_BENCH_OBSERVATORY ??
	"http://127.0.0.1:8791/internal/diagnostics/observatory";
const OBSERVATORY_CACHE_MS = 2000;
const OBSERVATORY_TIMEOUT_MS = 10000;
// The client's life state for a dead entity (appearanceState[0]).
const LIFE_STATE_DEAD = 2;
// Extra wait past the observatory's cache so the list postdates the window.
const OBSERVATORY_CACHE_MARGIN_MS = 250;

/*
================
sceneAlive

The scene's monsters still alive anywhere in view (gids). The residue
check: wider than the fight radius, so one that wandered off still counts.
================
*/
function sceneAlive( page, scene ) {
	return page.evaluate( ( [gids, dead] ) => {
		const ids = new Set( gids );
		return globalThis.__benchRuntime.entities().filter( e => ids.has( e.gid ) && e.appearanceState?.[0] !== dead )
			.map( e => e.gid );
	}, [ scene.gids, LIFE_STATE_DEAD ] );
}

/*
================
sceneDead

The scene gids the client shows dead (life state 2): positive evidence of
a kill, which a monster that only left view range never gives.
================
*/
function sceneDead( page, scene ) {
	return page.evaluate( ( [gids, dead] ) => {
		const ids = new Set( gids );
		return globalThis.__benchRuntime.entities().filter( e => ids.has( e.gid ) && e.appearanceState?.[0] === dead )
			.map( e => e.gid );
	}, [ scene.gids, LIFE_STATE_DEAD ] );
}

/*
================
recordResidue

Decides what the session left from three sources: the deaths the client
shows (native life state 2), the GameWorld's monster list, and the
client's view. GM-loaded monsters have no nest, so anything alive stays
until a restart. A gid alive in either, or absent from a truncated server
list without a seen death, is residue and fails the run. The record goes
to its own artifact (a rejected window has no result row) and onto each of
the location's results.
================
*/
export async function recordResidue( page, scene, location, results, options ) {
	const dead = new Set( [ ...await sceneDead( page, scene ), ...(scene.cleanup?.dead ?? []) ] );
	const inView = new Set( await sceneAlive( page, scene ) );
	const server = await serverMonsters();
	const classified = combatResidue( scene, server );
	// Positive server HP outranks all earlier death observations. A live
	// client observation also prevents a clean report until it reconciles.
	const alive = [ ...new Set( [ ...classified.alive, ...inView ] ) ];
	const unknown = classified.unknown.filter( gid => !dead.has( gid ) && !inView.has( gid ) );
	const unaccounted = classified.unaccounted;
	const residue = {
		codename: scene.codename,
		loaded: scene.count,
		dead: dead.size,
		alive,
		unknown,
		unaccounted,
		cleanup: scene.cleanup
	};
	if ( alive.length || unknown.length || unaccounted ) process.exitCode = 1;
	await mkdir( options.out, { recursive: true } );
	await writeFile( `${options.out}/${location.name}-residue.json`, JSON.stringify( residue, null, 2 ) );
	for ( const result of results ) {
		if ( result.name.startsWith( `${location.name}/` ) ) result.residue = residue;
	}
	if ( options.json ) await writeFile( options.json, JSON.stringify( results, null, 2 ) );
	console.log(
		!alive.length && !unknown.length && !unaccounted ?
			`  combat residue: none; all ${scene.count} GM-loaded ${scene.codename} are dead or gone from the server` :
			`  combat residue: ${alive.length} alive, ${unknown.length} unknown, ${unaccounted} unaccounted of ` +
			`${scene.count} GM-loaded ` +
			`${scene.codename}; restart the GameWorld (announce it first) before other measurements`
	);
}

/*
================
serverMonsters

The GameWorld's own monster list (the local observatory), read after its
snapshot cache has turned over so it postdates the window.
================
*/
export async function serverMonsters( timeoutMs = OBSERVATORY_TIMEOUT_MS ) {
	const started = Date.now();
	await new Promise( resolve =>
		setTimeout( resolve, Math.min( OBSERVATORY_CACHE_MS + OBSERVATORY_CACHE_MARGIN_MS, timeoutMs ) )
	);
	const remaining = timeoutMs - (Date.now() - started);
	if ( remaining <= 0 ) throw Error( "observatory deadline exceeded before cache expiry" );
	const response = await fetch( OBSERVATORY_URL, {
		headers: { "X-SRO-Local-Diagnostics": "1" },
		signal: AbortSignal.timeout( Math.max( 1, Math.min( OBSERVATORY_TIMEOUT_MS, Math.floor( remaining ) ) ) )
	} );
	if ( !response.ok ) throw Error( `observatory ${response.status}` );
	const population = (await response.json()).population;
	return {
		truncated: !!population.truncated,
		monsters: new Map( population.monsters.map( row => [ row.gid, row ] ) )
	};
}
