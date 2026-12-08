/*
===========================================================================

action-schedule.ts - skill phase callbacks and character animation layers

Owns READY/WAIT/SHOT presentation clocks. Server release and cancellation
remain authoritative; one-shot clip time excludes the native entry blend.

===========================================================================
*/
import { actionCursor, actionStageEvents } from "./action-time";
import type { AnimationMetadata } from "./animation-metadata";
import type { CharacterLayer, LayerClock } from "@/engine/contracts/character";
import { animationActivation, type AnimationActivation } from "./animation-activation";
import { NO_CLOCK_END } from "./gpu-pose-layers";
const ACTION_BLEND_MS = 200;
const ACTION_BLEND_SECONDS = 0.2;
const MS_PER_SECOND = 1000;

/*
================
ActionPhase
================
*/
export interface ActionPhase {
	readonly clip: string;
	readonly definition: AnimationMetadata;
	// The published BAN a native clip loads from, when it is not resident on
	// the body. The cast owner re-checks admission against the caster's
	// current body before it publishes the phase (presentation-actions.ts).
	readonly banUrl?: string;
}
/*
================
ActionSchedule
================
*/
export interface ActionSchedule {
	caster?: number;
	glb?: string;
	wait?: ActionInstallation;
	initialized?: boolean;
	readonly phases: readonly (ActionPhase | null)[];
	phase: number;
	started: number;
	previous: number;
	entered: boolean;
	// The actor rate changes independently; an installation captures it once.
	animationRate?: number;
	phaseRate?: number;
	phaseSuperseded?: boolean;
	cancelledAt?: number;
	activation?: AnimationActivation;
	outgoing?: ActionInstallation[];
	// The current phase's line, anchored at its start (phaseClock).
	phaseLine?: LayerClock;
}
/*
================
ActionInstallation

The animation mixer owns an installed clip independently of the skill's
command stage. A WAIT is installed before READY (8E06E0).
================
*/
interface ActionInstallation {
	phase: ActionPhase;
	started: number;
	stopped: number;
	loop: boolean;
	rate: number;
	exitRate?: number;
	activation: AnimationActivation;
	// The installation's line and the stop it was made for (installationClock).
	line?: LayerClock;
	lineStopped?: number;
}
/*
================
reconcileActionInstallations

ADECF0 resets an existing installation rather than inserting a duplicate.
An actor's motion binding owns that identity; cast tokens do not. Retire the
replaced producer permanently so it cannot return after the new clip ends.
================
*/
export function reconcileActionInstallations( clocks: Iterable<ActionSchedule> ): void {
	const owners = new Map<number | undefined, Map<string, { started: number; remove: () => void; }>>();
	for ( const clock of clocks ) {
		let actor = owners.get( clock.caster );
		if ( !actor ) owners.set( clock.caster, actor = new Map() );
		/*
		================
		install
		================
		*/
		function install( clip: string, started: number, remove: () => void ) {
			const previous = actor!.get( clip );
			if ( previous && previous.started > started ) {
				remove();
				return;
			}
			previous?.remove();
			actor!.set( clip, { started, remove } );
		}
		const phase = clock.phases[clock.phase];
		if (
			phase && clock.phase !== 1 && clock.entered && !clock.phaseSuperseded && clock.cancelledAt === undefined
		) {
			install( phase.clip, clock.started, () => {
				clock.phaseSuperseded = true;
			} );
		}
		const wait = clock.wait;
		if ( wait ) {
			install( wait.phase.clip, wait.started, () => {
				clock.wait = undefined;
			} );
		}
		for ( let rowIndex = 0, rowList = clock.outgoing ?? []; rowIndex < rowList.length; rowIndex++ ) {
			const row = rowList[rowIndex]!;
			install( row.phase.clip, row.started, () => {
				clock.outgoing = clock.outgoing?.filter( candidate => candidate !== row );
			} );
		}
	}
}
/*
================
actionPhaseTime

AE0890..AE0905 consumes the entry countdown before integrating a one-shot
cursor. The cyclic WAIT cursor advances during its blend (AE05D0).
================
*/
function actionPhaseTime( age: number, loop: boolean, rate = 1 ): number {
	return Math.max( 0, (age * 1000 - (loop ? 0 : ACTION_BLEND_MS)) * rate / 1000 );
}

/*
================
actionSampleTime

ADF3A0 clamps one-shot sampling to length - 1, including its natural exit.
================
*/
function actionSampleTime( phase: ActionPhase, age: number, loop: boolean, rate = 1 ): number {
	const cursor = actionPhaseTime( age, loop, rate );
	return loop ? cursor : Math.min( cursor, (phase.definition.durationMs - 1) / 1000 );
}

/*
================
phaseClock

The line the current phase's layer follows (LayerClock), anchored at the
phase's start: time and weight are linear in the frame clock for the
whole phase, so one line object serves it from entry to exit, as an
Unreal montage instance lives for its whole play (FAnimMontageInstance),
and the layer's published time and weight are read from it
(lineFollows: actionSampleTime and its weight sit on it within rounding).
================
*/
function phaseClock( clock: ActionSchedule, phase: ActionPhase ): LayerClock {
	const rate = clock.phaseRate ?? 1, end = (phase.definition.durationMs - 1) / MS_PER_SECOND;
	const line = clock.phaseLine;
	if ( line && line.at === clock.started && line.rate === rate && line.end === end ) return line;
	return clock.phaseLine = {
		at: clock.started,
		time: -ACTION_BLEND_MS * rate / MS_PER_SECOND,
		rate,
		weight: 0,
		weightRate: 1 / ACTION_BLEND_SECONDS,
		end
	};
}

/*
================
installationClock

The line an installed WAIT or outgoing action follows: anchored at its
start with the entry ramp while it runs, and at its stop with the exit
ramp after; each is made once, when the installation enters that piece.
================
*/
function installationClock( row: ActionInstallation, now: number ): LayerClock {
	const stopped = now < row.stopped ? Infinity : row.stopped;
	if ( row.line && row.lineStopped === stopped ) return row.line;
	const rate = row.rate, entry = row.loop ? row.rate : 1;
	const start = -(row.loop ? 0 : ACTION_BLEND_MS) * rate / MS_PER_SECOND;
	const end = row.loop ? NO_CLOCK_END : (row.phase.definition.durationMs - 1) / MS_PER_SECOND;
	row.lineStopped = stopped;
	if ( stopped === Infinity ) {
		const weightRate = entry / ACTION_BLEND_SECONDS;
		return row.line = { at: row.started, time: start, rate, weight: 0, weightRate, end };
	}
	const exit = row.exitRate ?? entry;
	const entered = Math.min( 1, Math.max( 0, row.stopped - row.started ) * entry / ACTION_BLEND_SECONDS );
	return row.line = {
		at: row.stopped,
		time: start + rate * (row.stopped - row.started),
		rate,
		weight: entered,
		weightRate: -entered * exit / ACTION_BLEND_SECONDS,
		end
	};
}

/*
================
actionLayers

Pose sampling and key dispatch must use the same held clip cursor. Each
layer carries its line (phaseClock, installationClock), so the GPU runs a
steady phase with no new sample.
================
*/
export function actionLayers( clock: ActionSchedule, now: number ): CharacterLayer[] {
	clock.outgoing = clock.outgoing?.filter( row =>
		now * 1000 < row.stopped * 1000 + ACTION_BLEND_MS / (row.exitRate ?? (row.loop ? row.rate : 1))
	);
	const layers: CharacterLayer[] = [];
	const phase = clock.phases[clock.phase];
	if ( phase && clock.phase !== 1 && !clock.phaseSuperseded && clock.cancelledAt === undefined ) {
		const age = Math.max( 0, now - clock.started ), weight = Math.min( 1, age / ACTION_BLEND_SECONDS );
		if ( weight > 0 ) {
			const line = phaseClock( clock, phase );
			layers.push( {
				clip: phase.clip,
				time: actionSampleTime( phase, age, false, clock.phaseRate ),
				loop: false,
				rate: line.rate,
				weight,
				lane: "event",
				activation: clock.activation ??= animationActivation( clock.started ),
				clock: line
			} );
		}
	}
	if ( clock.wait ) pushInstallation( layers, clock.wait, now );
	for ( let i = 0, rows = clock.outgoing ?? []; i < rows.length; i++ ) pushInstallation( layers, rows[i]!, now );
	return layers;
}

/*
================
installationWeight

An installation's weight: up its entry ramp until it stops, down its exit
ramp after (as installationClock's lines give it).
================
*/
function installationWeight( row: ActionInstallation, now: number ): number {
	const entry = row.loop ? row.rate : 1, exit = row.exitRate ?? entry;
	const entered = Math.min(
		1,
		Math.max( 0, Math.min( now, row.stopped ) - row.started ) * entry / ACTION_BLEND_SECONDS
	);
	return entered * Math.min( 1, Math.max( 0, 1 - (now * 1000 - row.stopped * 1000) * exit / ACTION_BLEND_MS ) );
}

/*
================
pushInstallation

An installed WAIT or outgoing action's layer, while its weight is not zero.
================
*/
function pushInstallation( layers: CharacterLayer[], row: ActionInstallation, now: number ) {
	const weight = installationWeight( row, now );
	if ( !weight ) return;
	const line = installationClock( row, now );
	layers.push( {
		clip: row.phase.clip,
		time: actionSampleTime( row.phase, now - row.started, row.loop, row.rate ),
		loop: row.loop,
		rate: row.rate,
		weight,
		lane: row.loop ? "timed" : "event",
		activation: row.activation,
		clock: line
	} );
}
/*
================
advanceAction

8DF480/8DF430 dispatch stage zero on entry, even with no motion. Authored
keys and completion follow the one-shot entry hold; B505 can still release
WAIT or cancel before a natural animation boundary.
================
*/
export function advanceAction( clock: ActionSchedule, now: number, shotAt?: number, cancelledAt?: number ) {
	const events: { phase: string; event: number; at: number; }[] = [];
	if ( !clock.initialized ) {
		clock.initialized = true;
		const wait = clock.phases[1];
		if ( wait ) {
			clock.wait = {
				phase: wait,
				started: clock.started,
				stopped: Infinity,
				loop: true,
				rate: clock.animationRate ?? 1,
				activation: animationActivation( clock.started )
			};
		}
	}
	/*
    ================
    retire
    ================
    */
	function retire( phase: ActionPhase, stopped: number, cancelled = false ) {
		if ( clock.phase === 1 || clock.phaseSuperseded ) return;
		// 8D97D0 retires WAIT by ID, then installs SHOT. ADECF0 leaves a
		// different earlier one-shot in the mixer's event list.
		const rate = clock.phaseRate ?? 1;
		let exitRate = 1;
		// AE08E4 changes back to state 4 when the entry countdown expires,
		// even if ADF370 requested state 9 during that countdown.
		if ( clock.phase === 0 || cancelled && (stopped - clock.started) * 1000 < ACTION_BLEND_MS ) {
			stopped = clock.started + (ACTION_BLEND_MS + phase.definition.durationMs / rate) / 1000;
		} else if ( cancelled ) {
			// AE0B5F consumes the integer cursor advance, then multiplies by
			// rate again. Natural exit uses the unscaled wall-clock countdown.
			exitRate = rate * rate;
		}
		(clock.outgoing ??= []).push( {
			phase,
			started: clock.started,
			stopped,
			loop: clock.phase === 1,
			rate,
			exitRate,
			activation: clock.activation ??= animationActivation( clock.started )
		} );
	}
	if ( clock.cancelledAt !== undefined ) {
		return {
			events,
			phase: clock.phases[clock.phase],
			loop: false,
			time: actionPhaseTime( clock.cancelledAt - clock.started, clock.phase === 1, clock.phaseRate )
		};
	}
	const cancel = cancelledAt !== undefined && cancelledAt <= now ? cancelledAt : undefined;
	if ( cancel !== undefined ) now = Math.max( clock.started, cancel );
	while ( clock.phase < 3 ) {
		const phase = clock.phases[clock.phase],
			name = clock.phase === 0 ? "READY" : clock.phase === 1 ? "WAIT" : "SHOT";
		const release = clock.phase < 2 && clock.phases[1] && shotAt !== undefined && shotAt <= now ?
			Math.max( clock.started, shotAt ) :
			undefined;
		const until = release ?? now;
		if ( clock.phaseSuperseded && release === undefined ) break;
		if ( !clock.entered ) {
			clock.phaseRate = clock.animationRate ?? 1;
			events.push( { phase: name, event: 0, at: clock.started } );
			clock.entered = true;
		}
		if ( phase && clock.phase !== 1 && !clock.phaseSuperseded ) {
			const cursor = actionCursor(
				actionPhaseTime( until - clock.started, false, clock.phaseRate ) * 1000,
				phase.definition.durationMs
			);
			const marks = phase.definition.trackEvents.filter( row => row.eventCode === 1 );
			for (
				let eventIndex = 0,
					eventList = actionStageEvents(
						phase.definition,
						clock.previous,
						Math.min( cursor, phase.definition.durationMs - 1 ),
						false
					);
				eventIndex < eventList.length;
				eventIndex++
			) {
				const event = eventList[eventIndex]!;
				events.push( {
					phase: name,
					event,
					at: clock.started + (ACTION_BLEND_MS + marks[event - 1]!.cursorMs / (clock.phaseRate ?? 1)) / 1000
				} );
			}
			clock.previous = cursor;
			if ( cursor < phase.definition.durationMs && release === undefined ) break;
		} else if ( phase && release === undefined ) break;
		if ( phase ) {
			retire(
				phase,
				release ??
					clock.started + (ACTION_BLEND_MS + phase.definition.durationMs / (clock.phaseRate ?? 1)) / 1000
			);
		}
		if ( release !== undefined ) {
			if ( clock.wait ) {
				clock.wait.stopped = release;
				(clock.outgoing ??= []).push( clock.wait );
				clock.wait = undefined;
			}
			clock.phase = 2;
			clock.started = release;
		} else {
			if ( phase ) {
				clock.started += (ACTION_BLEND_MS + phase.definition.durationMs / (clock.phaseRate ?? 1)) / 1000;
			}
			clock.phase++;
		}
		clock.previous = 0;
		clock.entered = false;
		clock.phaseSuperseded = false;
		clock.activation = undefined;
	}
	const phase = clock.phases[clock.phase];
	if ( cancel !== undefined ) {
		if ( clock.wait ) {
			clock.wait.stopped = cancel;
			(clock.outgoing ??= []).push( clock.wait );
			clock.wait = undefined;
		}
		if ( phase ) retire( phase, cancel, true );
		clock.cancelledAt = cancel;
	}
	return {
		events,
		phase,
		loop: clock.phase === 1,
		time: phase ? actionPhaseTime( now - clock.started, clock.phase === 1, clock.phaseRate ) : 0
	};
}
