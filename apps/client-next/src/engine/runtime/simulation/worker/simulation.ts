/*
===========================================================================

simulation.ts - fixed-step session execution and bounded snapshot publication

Owns the worker clock, input acknowledgements and snapshot buffer pool.
Between-tick commands use the same time origin as displayed movement;
the session preserves monotonic time when a queued tick catches up.

===========================================================================
*/
import { createSession } from "./session/session";
import { createSimulationInput } from "./input/input";
import { createClock } from "./clock/clock";
import { PROTOCOL_VERSION, SIMULATION_STEP_MS } from "@/engine/contracts/simulation";
import type { HostMessage, WorkerMessage } from "@/engine/contracts/simulation";

// How often the transport's frame journal goes to the host (simulation ms).
const NET_JOURNAL_PUSH_MS = 1000;

/*
================
createSimulation
================
*/
export function createSimulation( send: ( message: WorkerMessage, transfer: Transferable[] ) => void ) {
	const session = createSession();
	const input = createSimulationInput();
	let sequence = 0, timeMs = 0, started = false, stopped = false, journalSentAtMs = 0;
	/*
	================
	fail
	================
	*/
	const fail = ( error: unknown ) => {
		stopped = true;
		clock.dispose();
		session.dispose();
		send( { kind: "failure", message: String( error ) }, [] );
	};
	/*
	================
	step
	================
	*/
	function step( skippedMs: number ) {
		// Expiry and authoritative sampling follow elapsed time, not the number
		// of callbacks Chrome allowed while the tab was suspended.
		timeMs += skippedMs;
		const sessionState = session.step( timeMs );
		const batch = session.takeWorld();
		if ( batch ) send( { kind: "world", batch }, [] );
		// Bug-report frame journal: one transfer a second, not one per frame.
		if ( timeMs - journalSentAtMs >= NET_JOURNAL_PUSH_MS ) {
			journalSentAtMs = timeMs;
			const records = session.takeNetJournal();
			if ( records ) send( { kind: "net-journal", records }, [ records.buffer ] );
		}
		if ( sessionState ) {
			send( { kind: "session", state: sessionState }, [] );
		}
		for ( let event = session.takeReplay(); event; event = session.takeReplay() ) {
			send( { kind: "replay", event }, event.kind === "stopped" ? [ ...event.take.chunks ] : [] );
		}
		// Escape is UI-only, as CGInterface_HandleEscapeKey (69F450) is: it closes
		// windows or opens the system menu and never cancels the action.
		const acceptedInputSequence = input.commit();
		timeMs += SIMULATION_STEP_MS;
		sequence++;
		const publishedAtMs = performance.timeOrigin + performance.now();
		const snapshot = { sequence, timeMs, publishedAtMs, acceptedInputSequence };
		send( { kind: "snapshot", snapshot, clock: clock.sample() }, [] );
	}
	const clock = createClock( step, fail );
	return {
		/*
		================
		receive
		================
		*/
		receive( message: HostMessage ) {
			// A worker that failed first has nothing left to send.
			if ( stopped ) {
				if ( message.kind === "stop" ) send( { kind: "stopped" }, [] );
				return;
			}
			if ( message.kind === "start" ) {
				if ( message.version !== PROTOCOL_VERSION ) {
					fail( "Unsupported host protocol" );
					return;
				}
				if ( !started ) {
					started = true;
					clock.start();
				}
			} else if ( message.kind === "session" ) {
				if ( message.command.kind === "world-ready" ) {
					timeMs += clock.reanchor?.() ?? 0;
				}
				const origin = clock.sample().originMs;
				const rawAt = origin ? Math.max( 0, performance.timeOrigin + performance.now() - origin ) : undefined;
				// Between-tick commands belong to the current simulation step
				// window [timeMs - SIMULATION_STEP_MS, timeMs]. Clamping to
				// timeMs prevents positive worker clock debt (rawAt > timeMs)
				// from advancing world.now ahead of the next scheduled step and
				// freezing world.step(timeMs) until timeMs catches up.
				const at = rawAt !== undefined ? Math.min( Math.max( timeMs, SIMULATION_STEP_MS ), rawAt ) : undefined;
				session.command( message.command, at );
				if (
					message.command.kind === "world-ready" ||
					(message.command.kind === "gameplay" && message.command.command.kind === "navigation")
				) {
					timeMs += clock.reanchor?.() ?? 0;
				}
			} else if ( message.kind === "world-ack" ) {
				try {
					session.ackWorld( message.sequence );
				} catch ( error ) {
					fail( error );
				}
			} else if ( message.kind === "input" ) {
				try {
					input.receive( message.batch );
				} catch ( error ) {
					fail( error );
				}
			} else {
				// stop: the reports filed before the end are sent first; the
				// host terminates the worker on stopped (host.ts).
				stopped = true;
				clock.dispose();
				void session.stop().then( () => send( { kind: "stopped" }, [] ) );
			}
		}
	};
}
