/*
===========================================================================

children.mjs - the local runner's server processes: start, watch, stop

pnpm local (run.mjs) starts the Agent, the GameWorld and Vite as child
processes. This module owns their lifecycle: spawning one with its
output prefixed and its last lines kept, failing the run when one exits
early, waiting for a readiness URL, and stopping them in order (graceful
first, then by tree). Why a Windows stop has no graceful channel is in
run.mjs's file banner.

===========================================================================
*/

import { spawn, spawnSync } from "node:child_process";

// A first GameWorld boot fills the world; it may take a few minutes.
const readyTimeoutMs = 300_000;
// How often a readiness URL is asked again.
const readyPollMs = 400;
// The grace a gracefully signalled child gets before its tree is killed.
const stopTimeoutMs = 30_000;
// Output lines kept per child for the dump when it exits early.
const childOutputTail = 40;

/*
================
stopAnnouncement

What a stop prints when it begins. A stdin close (no terminal) names
itself (#3081): it is the runner working as designed, and the fix is a
terminal, not a process hunt.
================
*/
export function stopAnnouncement( reason ) {
	return reason === "stdin" ?
		"stdin closed: stopping (start with a terminal, or keep stdin open)" :
		"stopping...";
}

/*
================
startChild

One server process: the local settings file's environment first, the
runner's computed environment over it, output prefixed by name. The
last output lines are kept for a failure dump.
================
*/
export function startChild( name, command, args, options ) {
	const child = spawn( command, args, {
		cwd: options.cwd,
		env: { ...process.env, ...Object.fromEntries( options.settings.env ), ...options.env },
		stdio: [ "ignore", "pipe", "pipe" ],
		windowsHide: false
	} );
	child.sroName = name;
	child.sroTail = [];
	prefixOutput( child, name, child.sroTail );
	return child;
}

/*
================
prefixOutput
================
*/
export function prefixOutput( child, name, tail ) {
	for ( const stream of [ child.stdout, child.stderr ] ) {
		let pending = "";
		stream.setEncoding( "utf8" );
		stream.on( "data", chunk => {
			pending += chunk;
			const lines = pending.split( /\r?\n/ );
			pending = lines.pop();
			for ( const line of lines ) {
				if ( line !== "" ) {
					tail.push( line );
					if ( tail.length > childOutputTail ) {
						tail.shift();
					}
				}
				console.log( `[${name}] ${line}` );
			}
		} );
	}
}

/*
================
watchChildren

A child that exits while the run should be up fails the run: dump its
last output and stop the rest, so nothing is left orphaned either way.
started names the children to watch now (the Agent boots alone, the
rest join later); children is the run's whole list, which a stop reads.
================
*/
export function watchChildren( children, state, started = children ) {
	for ( const child of started ) {
		child.on( "exit", ( code, signal ) => {
			child.sroExited = true;
			if ( state.stopping ) {
				maybeStopped( children, state );
				return;
			}
			state.failed = `${child.sroName} exited early (code ${code}, signal ${signal})`;
			console.error( `pnpm local: ${state.failed}` );
			for ( const line of child.sroTail ) {
				console.error( `[${child.sroName}] ${line}` );
			}
			void stopChildren( children, state ).then( () => process.exit( 1 ) );
		} );
		child.on( "error", error => {
			if ( !state.stopping ) {
				state.failed = `${child.sroName} failed to start: ${error.message}`;
				console.error( `pnpm local: ${state.failed}` );
				void stopChildren( children, state ).then( () => process.exit( 1 ) );
			}
		} );
	}
}

/*
================
failStartup

A child that never became ready ends the run. A stdin-closed stop
already printed its own reason; a "never became ready" line after it
only sends the reader hunting for a crashed process (#3081).
================
*/
export async function failStartup( error, children, state ) {
	if ( state.stopReason !== "stdin" ) {
		console.error( `pnpm local: ${error.message}` );
	}
	await stopChildren( children, state );
	process.exit( 1 );
}

/*
================
installStopHandlers

Ctrl+C (and SIGTERM/SIGBREAK, and the runner's stdin closing under a
harness) stop the run. A console signal already reached the children
through the shared console, so it only marks the stop graceful - the
runner then waits for their own shutdown. A stdin close is a
programmatic stop: POSIX children still get a forwarded SIGTERM, but
on Windows no graceful channel exists (see the file banner), so the
stop goes straight to killing trees.
================
*/
export function installStopHandlers( children, state ) {
	const begin = ( graceful, reason ) => {
		if ( !state.stopping ) {
			state.consoleStop = graceful;
			state.stopReason = reason;
			console.log( stopAnnouncement( reason ) );
			void stopChildren( children, state );
		}
	};
	process.on( "SIGINT", () => begin( true, "console" ) );
	process.on( "SIGTERM", () => begin( true, "console" ) );
	process.on( "SIGBREAK", () => begin( true, "console" ) );
	if ( !process.stdin.isTTY ) {
		process.stdin.resume();
		process.stdin.once( "end", () => begin( false, "stdin" ) );
		process.stdin.once( "close", () => begin( false, "stdin" ) );
	}
}

/*
================
stopChildren

GameWorld first (its store closes on its own signal handling), then
Agent, then Vite. The grace period is the full stop timeout whenever
the children had a graceful signal (a console stop, or the SIGTERM
the POSIX path just sent); a programmatic stop on Windows has no
graceful signal to wait on, so it goes straight to the kill.
Anything still alive after the grace period is killed by tree.
================
*/
async function stopChildren( children, state ) {
	if ( state.stopping ) {
		return;
	}
	state.stopping = true;
	const order = [ "gameworld", "agent", "vite" ]
		.map( name => children.find( child => child.sroName === name ) )
		.filter( Boolean );
	for ( const child of order ) {
		signalChild( child );
	}
	const graceMs = process.platform === "win32" && !state.consoleStop ? 0 : stopTimeoutMs;
	const deadline = Date.now() + graceMs;
	while ( Date.now() < deadline && children.some( child => !child.sroExited ) ) {
		await new Promise( resolve => setTimeout( resolve, 200 ) );
	}
	for ( const child of children ) {
		if ( !child.sroExited ) {
			killTree( child );
		}
	}
	maybeStopped( children, state );
	if ( state.onStopped ) {
		state.onStopped( state.failed ? 1 : 0 );
	}
}

/*
================
maybeStopped
================
*/
function maybeStopped( children, state ) {
	if ( state.stopping && state.onStopped && children.every( child => child.sroExited ) ) {
		const done = state.onStopped;
		state.onStopped = null;
		done( state.failed ? 1 : 0 );
	}
}

/*
================
signalChild

Ask one child to stop gracefully where a targeted signal exists:
POSIX gets SIGTERM. On Windows there is none - a real Ctrl+C already
reached the children through the shared console (the stop is marked
graceful and this stays a no-op so stopChildren simply waits), and
GenerateConsoleCtrlEvent cannot be aimed at one child or group: a
pid-targeted broadcast at a detached child never arrives, and a
group-0 broadcast hits every process on the console, parent shells
included. Windows programmatic stops therefore rely on killTree;
its /F terminate is safe for the local stores (bbolt commits are
atomic; a dev world loses at most the in-flight tick).
================
*/
function signalChild( child ) {
	if ( child.sroExited || process.platform === "win32" ) {
		return;
	}
	child.kill( "SIGTERM" );
}

/*
================
killTree
================
*/
function killTree( child ) {
	if ( process.platform === "win32" ) {
		spawnSync( "taskkill", [ "/PID", String( child.pid ), "/T", "/F" ], { stdio: "ignore" } );
	} else {
		child.kill( "SIGKILL" );
	}
}

/*
================
waitReady

Poll a readiness URL until it answers 200, a child dies, or the boot
times out (a first GameWorld boot fills the world; it may take a few
minutes).
================
*/
export async function waitReady( url, label, children, state ) {
	const deadline = Date.now() + readyTimeoutMs;
	console.log( `waiting for ${label}...` );
	while ( Date.now() < deadline ) {
		if ( state.failed ) {
			throw new Error( state.failed );
		}
		if ( children.some( child => child.sroExited ) ) {
			throw new Error( `${label} never became ready (a process exited)` );
		}
		try {
			const response = await fetch( url, { signal: AbortSignal.timeout( 2000 ) } );
			if ( response.status === 200 ) {
				console.log( `${label} is ready` );
				return;
			}
		} catch {
			// Not up yet; keep polling.
		}
		await new Promise( resolve => setTimeout( resolve, readyPollMs ) );
	}
	throw new Error( `${label} did not become ready in ${Math.round( readyTimeoutMs / 1000 )}s (${url})` );
}
