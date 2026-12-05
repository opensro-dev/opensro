/*
===========================================================================

runtime-simulation-clock.ts - the worker's clock, as the latest snapshot gave it

The simulation publishes a snapshot with its tick, its time, the input it
acknowledged and how far its clock runs behind. Its clock origin is
simulation time zero in epoch milliseconds: the presentation places a
pose published on the simulation clock on the main frame clock with it,
so every snapshot's origin is followed (#1441b).

===========================================================================
*/
import type { SimulationObservation } from "@/engine/contracts/runtime";

/*
================
ClockPorts

origin hands a new origin on: epochMs as published, frameMs on the main
frame clock.
================
*/
export type ClockPorts = {
	origin( epochMs: number, frameMs: number ): void;
};

/*
================
createSimulationClock
================
*/
export function createSimulationClock( ports: ClockPorts ) {
	let tick = 0, timeMs = 0, acknowledged = 0, debtMs = 0;
	let originMs: number | undefined;

	return {
		/*
		================
		receive
		================
		*/
		receive( snapshot: SimulationObservation | null | undefined ) {
			if ( !snapshot ) return;
			debtMs = snapshot.clock?.debtMs ?? 0;
			tick = snapshot.sequence;
			timeMs = snapshot.timeMs;
			acknowledged = snapshot.acceptedInputSequence;
			const epochMs = snapshot.clock?.originMs;
			if ( !epochMs ) return;
			originMs = epochMs - performance.timeOrigin;
			ports.origin( epochMs, originMs );
		},
		tick: () => tick,
		timeMs: () => timeMs,
		acknowledged: () => acknowledged,
		debtMs: () => debtMs,
		originMs: () => originMs
	};
}
