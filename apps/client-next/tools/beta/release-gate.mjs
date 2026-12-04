/*
===========================================================================

release-gate.mjs - prove a browser release works, without rendering it

The release gate a candidate must pass before publication. A browser loads
the staged candidate and must boot its runtime without errors (title); the
rest runs the release's own simulation worker headlessly
(headless-simulation.mjs): login, the probe's single-character roster,
world entry, a server-confirmed move and back (gameplay), and a reload that
restores the session into the world (resume). Scene rendering is not part
of this gate: under software WebGPU it made the gate slower with every
player in view. The rendered flow runs as release-smoke.mjs where a GPU is
available.

The report has the phases and shape the host records as browser evidence
(the release tooling's client smoke record).

	node release-gate.mjs CANDIDATE_JSON OUTPUT_DIRECTORY

===========================================================================
*/
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import {
	assertCandidateEntry,
	createProbeResult,
	HTTP_OK,
	PROBE_VIEWPORT,
	readProbeInputs,
	recordPhase,
	routeCandidateAssets,
	watchRuntimeErrors
} from "./release-probe.mjs";
import { bootstrapSource, simulationWorkerPath, startHeadlessSimulation } from "./headless-simulation.mjs";

const GATE_FORMAT = "headless-gate-v1";
// The whole gate, and each of its waits, is bounded. A release that cannot
// boot, log in, enter the world and act within these is not ready. The
// budgets cover a gate run from the operator's own machine: with no GitHub
// Actions runner, each request from there is a ~1.35 s cold round trip
// (0.93 s of it the TLS handshake), against 0.03 s from the host. F6's
// operator runs took 25 to 28 s before the last phase (2026-10-13).
const GATE_BUDGET_MS = 90_000;
const BOOT_BUDGET_MS = 30_000;
const STEP_BUDGET_MS = 30_000;
const MOVE_BUDGET_MS = 8_000;
// A short, server-confirmed move and back: small enough to stay walkable in
// the probe's town, large enough to be a real movement.
export const MOVE_DISTANCE = 4;
// How far from the goal a receipt may report the probe: the probe walks out
// and back, so the server has it at most two legs from any goal, plus the
// whole-unit rounding of the request.
const MOVE_REACH = 2 * MOVE_DISTANCE + 1;

/*
================
readEntry

The staged entry, fetched over HTTPS, must be the approved bytes. Returns the
application script it names.
================
*/
async function readEntry( url, candidate ) {
	const response = await fetch( url, { headers: { "Cache-Control": "no-cache" } } );
	if ( response.status !== HTTP_OK ) throw Error( "Candidate entry is unavailable" );
	const entry = Buffer.from( await response.arrayBuffer() );
	assertCandidateEntry( entry, candidate );
	const script = /src="([^"]+\.js)"/.exec( entry.toString( "utf8" ) )?.[1];
	if ( !script ) throw Error( "Candidate entry names no application script" );
	return new URL( script, url ).href;
}

/*
================
bootInBrowser

The runtime must start in a real browser without page or runtime errors. It
runs beside the headless flow; neither waits for the other.
================
*/
async function bootInBrowser( url, result ) {
	const started = Date.now();
	const { browser, page } = await launchProbeBrowser( {
		// Booting needs no visible compositor surface; headless starts faster.
		headed: false,
		viewport: PROBE_VIEWPORT,
		...(process.env.RELEASE_CHROME ? { executablePath: process.env.RELEASE_CHROME } : {})
	} );
	const errors = [];
	watchRuntimeErrors( page, errors );
	await routeCandidateAssets( page.context(), url );
	result.boot = { launchMs: Date.now() - started };
	try {
		const response = await page.goto( url, { waitUntil: "commit", timeout: BOOT_BUDGET_MS } );
		result.boot.commitMs = Date.now() - started;
		if ( !response || response.status() !== HTTP_OK ) {
			throw Error( "Candidate entry is unavailable in the browser" );
		}
		await page.waitForFunction(
			() => document.querySelector( "output" )?.textContent?.startsWith( "Replacement runtime: running" ),
			null,
			{ timeout: BOOT_BUDGET_MS }
		);
		result.boot.runningMs = Date.now() - started;
		if ( errors.length ) throw Error( "Runtime errors while booting: " + errors.join( "; " ) );
	} finally {
		await browser.close();
	}
}

/*
================
prepareWorker

Fetch the release's simulation worker exactly as served, with the preamble
the headless runner loads first.
================
*/
async function prepareWorker( origin, script, directory ) {
	const application = await fetch( script );
	if ( !application.ok ) throw Error( "Application script is unavailable" );
	const workerPath = simulationWorkerPath( await application.text() );
	const worker = await fetch( new URL( workerPath, origin ) );
	if ( !worker.ok ) throw Error( "Simulation worker is unavailable: " + workerPath );
	const workerFile = path.join( directory, "simulation-worker.mjs" ),
		bootstrapFile = path.join( directory, "bootstrap.mjs" );
	await writeFile( workerFile, Buffer.from( await worker.arrayBuffer() ) );
	await writeFile( bootstrapFile, bootstrapSource() );
	return {
		workerUrl: pathToFileURL( workerFile ).href,
		bootstrapUrl: pathToFileURL( bootstrapFile ),
		workerPath
	};
}

/*
================
enterWorld

Tell the server this client is ready as soon as the session is in the world
(the page does so once its scene is drawn), then wait for our own spawn.
================
*/
async function enterWorld( simulation, name, label ) {
	await simulation.waitFor( state => state.session?.phase === "world", STEP_BUDGET_MS, label );
	simulation.ready();
	return simulation.waitFor( () => simulation.entityNamed( name ), STEP_BUDGET_MS, label + " spawn" );
}

/*
================
openTab

Starts a session the way the page does at boot (runtime.ts): the tab's
own entry mark first, then the server list. The mark is what the tab
keeps in sessionStorage, which survives its reload: undefined on a fresh
tab, the character it entered after one. Since #5496 a restore resumes
only that character, so a reload that omitted the mark stopped at
character select and failed the gate's resume (2026-12-04 rehearsal of
d1532a7a0).
================
*/
export function openTab( simulation, apiBase, tabCharacter ) {
	simulation.session( { kind: "tab-character", name: tabCharacter } );
	simulation.session( { kind: "servers", apiBase } );
}

/*
================
moveConfirmed

The server's answer to one move, read from the gameplay state: null until
a receipt later than acknowledged has arrived, the state once it has. A
refused move throws the server's reason.

The gate asserts only what the client itself relies on, the receipt
(movement.ts receive): it acknowledges the command by id, a refusal sets
the error, and the pose beside it is where the server has the probe at
that moment - at the goal, or on the way to it. Nothing may be expected
after it. The original sends nothing when a destination walk arrives, and
the server sends its arrival correction only with the port-only position
stream (#3721). Until 2026-11-18 this check waited for that correction to
put the pose on the goal, so it could not pass on the first release that
turned the stream off, and that release's maintenance window found out
(opensro-ops RUNBOOK.md, incident 2026-11-18).

A receipt with no acknowledgedMove is not one: compare with >, so a
missing field never reads as acknowledged.
================
*/
export function moveConfirmed( gameplay, acknowledged, destination ) {
	if ( !gameplay || !(gameplay.acknowledgedMove > acknowledged) ) return null;
	// The error belongs to the receipt just counted: an older refusal stays
	// in the state until the next receipt replaces it.
	if ( gameplay.error ) throw Error( "gameplay error: " + gameplay.error );
	const at = gameplay.authoritativePose;
	if ( !at || at.regionId !== destination.regionId ) return null;
	// The request carries whole units.
	const distance = Math.hypot( at.x - Math.trunc( destination.x ), at.z - Math.trunc( destination.z ) );
	return distance <= MOVE_REACH ? gameplay : null;
}

/*
================
moveAndConfirm

One server-confirmed move: the server must acknowledge this command and
report the probe at or near its goal (moveConfirmed).
================
*/
export async function moveAndConfirm( simulation, destination, budgetMs = MOVE_BUDGET_MS ) {
	const acknowledged = simulation.state.gameplay?.acknowledgedMove ?? 0,
		batches = simulation.state.batches;
	simulation.session( { kind: "gameplay", command: { kind: "move", destination } } );
	try {
		return await simulation.waitFor(
			state => moveConfirmed( state.gameplay, acknowledged, destination ),
			budgetMs,
			"gameplay move"
		);
	} catch ( error ) {
		const gameplay = simulation.state.gameplay;
		const seen = gameplay ?
			{
				acknowledgedMove: gameplay.acknowledgedMove,
				pendingMoves: gameplay.pendingMoves,
				authoritativePose: gameplay.authoritativePose,
				pose: gameplay.pose,
				error: gameplay.error
			} :
			null;
		throw Error(
			`${error.message}; destination ${JSON.stringify( destination )}; gameplay ${JSON.stringify( seen )}; ` +
				`${simulation.state.batches - batches} world batches since the request`
		);
	}
}

/*
================
exercise
================
*/
async function exercise( inputs, result ) {
	const script = await readEntry( inputs.entryUrl, inputs.candidate );
	const boot = bootInBrowser( inputs.entryUrl, result ).then( () => recordPhase( result, "title" ) );
	// Report the flow's failure first; a boot failure fails an otherwise
	// passing gate.
	let failure = null;
	try {
		await flow( inputs, result, script );
	} catch ( error ) {
		failure = error;
	}
	try {
		await boot;
	} catch ( error ) {
		failure ??= error;
	}
	if ( failure ) throw failure;
}

/*
================
flow

The game flow through the release's own simulation worker, headless.
================
*/
async function flow( inputs, result, script ) {
	const { credentials, origin } = inputs;
	const worker = await prepareWorker( origin, script, inputs.destination );
	result.simulationWorker = worker.workerPath;
	const apiBase = origin + "/api";
	let simulation = await startHeadlessSimulation( { origin, ...worker } ), reloaded = false;
	try {
		openTab( simulation, apiBase, undefined );
		await simulation.waitFor(
			state => state.session?.servers?.some( row => row.id === credentials.shard ),
			STEP_BUDGET_MS,
			"server list"
		);
		simulation.session( {
			kind: "login",
			apiBase,
			id: credentials.username,
			password: credentials.password,
			serverId: credentials.shard
		} );
		await simulation.waitFor( state => state.session?.phase === "character-select", STEP_BUDGET_MS, "login" );
		recordPhase( result, "login" );
		// As the page does: character-select without characters asks for them.
		if ( !simulation.state.session?.characters ) simulation.session( { kind: "roster" } );
		const characters = await simulation.waitFor(
			state =>
				state.session?.phase === "character-select" && Array.isArray( state.session.characters ) ?
					state.session.characters :
					null,
			STEP_BUDGET_MS,
			"roster"
		);
		if ( characters.length !== 1 || characters[0].name !== credentials.character ) {
			throw Error(
				`Release probe requires its dedicated single-character roster; got ${characters.length}: ` +
					characters.map( row => row.name ).join( ", " )
			);
		}
		recordPhase( result, "roster" );

		simulation.session( { kind: "enter-world", character: credentials.character } );
		const spawned = await enterWorld( simulation, credentials.character, "world" );
		recordPhase( result, "world" );

		// Start from the pose the server has accepted for us.
		const accepted = await simulation.waitFor(
			state => state.gameplay?.authoritativePose ?? null,
			STEP_BUDGET_MS,
			"gameplay pose"
		);
		const home = { ...accepted, angle: accepted.angle ?? spawned.heading ?? 0 };
		// Try the other direction when the first is blocked; the second
		// attempt's failure is the gate's.
		for ( const dx of [ MOVE_DISTANCE, -MOVE_DISTANCE ] ) {
			try {
				await moveAndConfirm( simulation, { ...home, x: home.x + dx } );
				break;
			} catch ( error ) {
				if ( dx < 0 ) throw error;
			}
		}
		await moveAndConfirm( simulation, home );
		recordPhase( result, "gameplay" );

		// A reload: a new worker with the same cookies restores the session.
		result.sessionTimeline = simulation.state.timeline;
		reloaded = true;
		const cookies = simulation.cookies();
		await simulation.stop();
		simulation = await startHeadlessSimulation( { origin, ...worker, cookies } );
		// The same tab reloaded: its sessionStorage still names the
		// character it entered.
		openTab( simulation, apiBase, credentials.character );
		await enterWorld( simulation, credentials.character, "resume" );
		recordPhase( result, "resume" );
	} finally {
		// Keep the timeline of whichever worker was running, especially one
		// that failed: it shows where that entry stopped.
		result[reloaded ? "resumeTimeline" : "sessionTimeline"] = simulation.state.timeline;
		result.session = simulation.state.session?.phase ?? null;
		result.worldEvents = simulation.state.events;
		await simulation.stop().catch( () => {} );
	}
}

/*
================
main
================
*/
async function main() {
	const inputs = await readProbeInputs( "release-gate.mjs" );
	const result = createProbeResult( inputs.candidate, { gate: GATE_FORMAT } );
	try {
		let watchdog;
		const expired = new Promise( ( _, reject ) => {
			watchdog = setTimeout(
				() => reject( Error( `Release gate exceeded ${GATE_BUDGET_MS / 1000} s` ) ),
				GATE_BUDGET_MS
			);
		} );
		try {
			await Promise.race( [ exercise( inputs, result ), expired ] );
		} finally {
			clearTimeout( watchdog );
		}
		result.verdict = "PASS";
	} catch ( error ) {
		result.failure = String( error );
		result.errors.push( result.failure );
		process.exitCode = 1;
	} finally {
		result.finishedAt = Date.now();
		await writeFile( path.join( inputs.destination, "report.json" ), JSON.stringify( result, null, 2 ) );
		console.log( JSON.stringify( {
			verdict: result.verdict,
			totalMs: result.finishedAt - result.startedAt,
			boot: result.boot,
			phases: result.phaseTimings,
			failure: result.failure
		} ) );
	}
}

if ( process.argv[1] && import.meta.url === pathToFileURL( path.resolve( process.argv[1] ) ).href ) {
	await main();
	// A watchdog failure can leave the browser or worker thread running.
	process.exit( process.exitCode ?? 0 );
}
