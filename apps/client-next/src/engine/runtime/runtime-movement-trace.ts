/*
===========================================================================

runtime-movement-trace.ts - the local player's movement, traced per frame

Two read-only observers of the local walk: the bug reporter's movement
journal, which records each visible frame that arrived late enough to
show as a hitch while the player had a pose, and the benchmark's frame
probe (frame-probes.ts), which samples the worker's pose against the one
drawn every frame. Neither changes what is drawn.

===========================================================================
*/
import type { GameplayState, MovementTransition, Pose } from "@/engine/contracts/gameplay";
import type { MovementDiagnostic } from "@/engine/contracts/movement-diagnostic";

// A visible frame this much later than the last one is a spike worth a
// journal entry.
const MOVEMENT_FRAME_SPIKE_MS = 25;

/*
================
MovementSample

The frame probe's sample: the worker's pose and when it was published,
against the pose drawn this frame.
================
*/
export type MovementSample = {
	atMs: number;
	workerAtMs: number;
	workerDebtMs: number;
	revision: number;
	transition?: MovementTransition;
	logical: Pose;
	displayed: Pose | null;
	pending: number;
	acknowledged: number;
};

/*
================
TracePorts

The worker's clock as the last snapshot gave it, when the previous frame
ran, and the two observers. probing says whether a benchmark probe
listens: outside one no sample is built.
================
*/
export type TracePorts = {
	lastFrameAt(): number;
	workerDebtMs(): number;
	simulationTimeMs(): number;
	journal( record: MovementDiagnostic | Readonly<Record<string, unknown>> ): void;
	probing(): boolean;
	probe( sample: MovementSample ): void;
};

/*
================
Follow

The camera's followed body this frame, and its yaw.
================
*/
type Follow = { readonly pose?: Pose; readonly yaw?: number; } | null | undefined;

/*
================
createMovementTrace
================
*/
export function createMovementTrace( ports: TracePorts ) {
	/*
	================
	spike
	================
	*/
	function spike( now: number, follow: Follow, movement: GameplayState, pose: Pose ) {
		const lastFrameAt = ports.lastFrameAt();
		if ( !lastFrameAt || now - lastFrameAt <= MOVEMENT_FRAME_SPIKE_MS ) return;
		ports.journal( {
			event: "frame-spike",
			frameAtMs: now,
			durationMs: now - lastFrameAt,
			workerDebtMs: ports.workerDebtMs(),
			revision: movement.movementRevision,
			localGid: movement.localGid,
			logical: { ...pose },
			displayed: follow?.pose ? { ...follow.pose } : undefined,
			bodyYaw: follow?.yaw,
			pending: movement.pendingMoves,
			visibility: document.visibilityState
		} );
	}

	return {
		/*
		================
		step
		================
		*/
		step( now: number, visible: boolean, follow: Follow, movement: GameplayState | null | undefined ) {
			const pose = movement?.pose;
			if ( !movement || !pose ) return;
			if ( visible ) spike( now, follow, movement, pose );
			if ( !ports.probing() ) return;
			ports.probe( {
				atMs: now,
				workerAtMs: movement.poseAtMs ?? ports.simulationTimeMs(),
				workerDebtMs: ports.workerDebtMs(),
				revision: movement.movementRevision ?? 0,
				transition: movement.movementTransition,
				logical: pose,
				displayed: follow?.pose ?? null,
				pending: movement.pendingMoves,
				acknowledged: movement.acknowledgedMove
			} );
		}
	};
}
