/*
===========================================================================

presentation.ts - the main thread's projection of the simulation journal

Applies complete world batches from the worker (entities, gameplay
snapshots, feedback, effective HP) and owns no simulation decisions. It also
indexes the skill catalog once per catalog for per-frame UI lookups.

===========================================================================
*/
import { createEffectiveHp } from "./effective-hp";
import { keepUnchanged } from "@/engine/foundation/world/record-identity";
import { mergeGameplaySnapshots } from "@/engine/foundation/gameplay/gameplay-snapshot";
import type { EntityState, WorldBatch, WorldEvent } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";
// A live batch spans one publication interval (16 ms steps, ~100 ms at the
// hidden maintenance pace). Past a second in the queue, a one-shot effect
// is older than its natural lifetime: apply the batch's state, but do not
// replay its one-shots on the return frame.
const STALE_PRESENTATION_MS = 1000;
// The browser has no permanent raw-packet consumer. Retain a diagnostic
// tail, never an ever-growing second copy of the world's reliable stream.
// Offline world-replay drains each batch and needs lossless capture.
const HISTORY_EVENTS = 256;
const HISTORY_BYTES = 256 << 10;
const HISTORY_OPCODES = 16;
const CAPTURE_EVENTS = 8192;
const CAPTURE_BYTES = 8 << 20;

type Casts = GameplayState["casts"];
/*
================
createPresentation

Apply a complete batch before acknowledging it. Ordered lifecycle and
feedback events remain independent of coalesced gameplay snapshots.
================
*/
export function createPresentation( takeWorkerClones = false, nativeMode: "capture" | "recent" = "capture" ) {
	const hp = createEffectiveHp();
	const finishingCasts = new Map<number, import("@/engine/contracts/gameplay").CastState>();
	let disposed = false, travel: import("@/engine/contracts/world").WorldTravel | null = null;
	let gameplay: import("@/engine/contracts/gameplay").GameplayState | null = null;
	// Consumers use the projection's identity as their change signal (retained HUD,
	// vitals index), so unchanged inputs must return the same object on every call.
	let projection: {
			readonly source: import("@/engine/contracts/gameplay").GameplayState;
			readonly casts: number;
			readonly hp: number;
			readonly value: import("@/engine/contracts/gameplay").GameplayState;
		} | null = null,
		castsRevision = 0;
	let sequence = 0, epoch = 0, bootstrap: unknown = null, unhandledBytes = 0;
	let orbs: import("@/engine/contracts/orb").VisualFeedback[] = [];
	let sounds: Extract<WorldEvent, { kind: "ui-sound" | "item-sound" | "buff-ended"; }>[] = [];
	let rows: readonly EntityState[] = [];
	// The frozen copy of the merged snapshot's casts, kept while that array
	// stands, so an hp revision republishes the same casts array.
	let castsSource: Casts | undefined, castsCopy: Casts = [];
	/*
	================
	frozenCasts
	================
	*/
	const frozenCasts = ( casts: Casts | undefined ) => {
		if ( casts === castsSource ) return castsCopy;
		castsSource = casts;
		castsCopy = casts !== undefined && Object.isFrozen( casts ) ? casts : Object.freeze( [ ...(casts ?? []) ] );
		return castsCopy;
	};
	// The skill catalog arrives once and is carried across snapshots; its id
	// index is rebuilt only when the catalog itself changes.
	let indexed: {
		readonly catalog: readonly import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata[];
		readonly index: ReadonlyMap<number, import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata>;
	} | null = null;
	/*
	================
	skillIndex
	================
	*/
	const skillIndex = (
		catalog: readonly import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata[] | undefined
	) => {
		if ( !catalog ) return undefined;
		if ( indexed?.catalog !== catalog ) {
			indexed = { catalog, index: new Map( catalog.map( row => [ row.id, row ] ) ) };
		}
		return indexed.index;
	};
	let entities = new Map<number, EntityState>(), unhandled: Extract<WorldEvent, { kind: "native"; }>[] = [];
	let retiredNative = 0;
	const retiredByOpcode = new Map<number, number>();

	/*
	================
	trimHistory

	After publication, count raw diagnostic events displaced from the
	tail by opcode. No payload data goes to the report. The worker's
	reliable events and all parsed world state are unaffected.
	================
	*/

	function trimHistory() {
		let first = 0;
		while ( unhandled.length - first > HISTORY_EVENTS || unhandledBytes > HISTORY_BYTES ) {
			const event = unhandled[first++]!;
			unhandledBytes -= event.payload.byteLength;
			const count = retiredByOpcode.get( event.opcode );
			if ( count !== undefined || retiredByOpcode.size < HISTORY_OPCODES ) {
				retiredByOpcode.set( event.opcode, (count ?? 0) + 1 );
			}
		}
		if ( first ) unhandled.splice( 0, first );
		retiredNative += first;
	}
	return {
		/*
		================
		apply
		================
		*/
		apply( batch: WorldBatch ) {
			if ( disposed ) throw new Error( "Presentation disposed" );
			if ( batch.sequence !== sequence + 1 ) throw new Error( "Presentation journal gap" );
			const stale = (batch.spanMs ?? 0) > STALE_PRESENTATION_MS;
			const nextSounds = [ ...sounds ], nextOrbs = [ ...orbs ];
			let next = entities;
			/*
			================
			writable
			================
			*/
			const writable = () => {
				if ( next === entities ) next = new Map( entities );
				return next;
			};
			const pending: Extract<WorldEvent, { kind: "native"; }>[] = [];
			let nextTravel = travel,
				nextEpoch = epoch,
				nextBootstrap = bootstrap,
				nextGameplay = gameplay,
				bytes = unhandledBytes;
			for ( const event of batch.events ) {
				if ( event.kind === "reset" ) {
					if ( event.epoch <= nextEpoch ) throw new Error( "Stale world reset" );
					nextSounds.length = 0;
					nextOrbs.length = 0;
					next = new Map();
					nextEpoch = event.epoch;
					nextBootstrap = null;
					nextGameplay = null;
					nextTravel = null;
					pending.length = 0;
					bytes = 0;
				} else if ( event.kind === "travel" ) nextTravel = { ...event.travel };
				else if (
					event.kind === "pet-crow-effect" || event.kind === "item-effect" || event.kind === "level-up" ||
					event.kind === "system-effect" || event.kind === "spirit-effect" ||
					event.kind === "enraged-blast" ||
					event.kind === "orb-feedback"
				) {
					// One-shot presentation: a stale batch drops it instead of
					// replaying every queued effect on the return frame.
					if ( !stale ) nextOrbs.push( event );
				} else if ( event.kind === "orb-clear" || event.kind === "orb-gauge" ) nextOrbs.push( event );
				else if ( event.kind === "ui-sound" || event.kind === "item-sound" || event.kind === "buff-ended" ) {
					nextSounds.push( event );
				} else if ( event.kind === "gameplay" ) {
					const state = mergeGameplaySnapshots( nextGameplay, event.state, event.delta );
					nextGameplay = {
						...state,
						skillIndex: skillIndex( state.skillCatalog ),
						shop: state.shop
					};
				} else if ( event.kind === "movement-diagnostic" ) { /* Runtime journals this ordered evidence. */ }
				else if ( event.kind === "cast-finalize" ) { /* Retained across coalesced gameplay snapshots. */ }
				else if (
					event.kind === "hp-seed" || event.kind === "hp-result" || event.kind === "hp-refresh" ||
					event.kind === "hp-revive"
				) { /* Applied after complete batch validation below. */ } else if ( event.kind === "bootstrap" ) {
					nextBootstrap = event.value;
				} else if ( event.kind === "spawn" || event.kind === "state" ) {
					if (
						event.kind === "spawn" && next.has( event.entity.gid ) ||
						event.kind === "state" && !next.has( event.entity.gid )
					) throw new Error( "Invalid entity lifecycle transition" );
					// Unchanged parts keep their objects (record-identity.ts): the
					// update is a fresh clone, and identity is what retained
					// presentation work compares.
					const kept = keepUnchanged( next.get( event.entity.gid ), event.entity, takeWorkerClones );
					writable().set( event.entity.gid, Object.freeze( kept ) );
				} else if ( event.kind === "despawn" ) { if ( next.has( event.gid ) ) writable().delete( event.gid ); }
				else if ( event.kind === "native" ) {
					bytes += event.payload.byteLength;
					pending.push( event );
				} else if ( event.epoch !== nextEpoch ) throw new Error( "World synchronization epoch mismatch" );
			}
			const reset = epoch !== nextEpoch;
			const count = pending.length + (reset ? 0 : unhandled.length);
			if ( nativeMode === "capture" && (bytes > CAPTURE_BYTES || count > CAPTURE_EVENTS) ) {
				throw new Error( "Unimplemented native packet consumer backlog" );
			}
			if ( nextOrbs.length > 8192 ) throw new Error( "Orb presentation backlog" );
			if ( nextSounds.length > 8192 ) throw new Error( "Sound presentation backlog" );
			for ( const event of batch.events ) {
				if ( event.kind === "reset" ) {
					hp.clear();
					finishingCasts.clear();
					castsRevision++;
				} else if ( event.kind === "cast-finalize" ) {
					finishingCasts.set( event.cast.token, event.cast );
					castsRevision++;
				} else if ( event.kind === "despawn" ) hp.remove( event.gid );
				else if (
					event.kind === "hp-seed" || event.kind === "hp-result" || event.kind === "hp-refresh" ||
					event.kind === "hp-revive"
				) hp.receive( event );
			}
			// Frozen: readers (state-index.ts) take an unchanged array as proof
			// of unchanged rows without reading it.
			if ( next !== entities ) rows = Object.freeze( [ ...next.values() ] );
			travel = nextTravel;
			orbs = nextOrbs;
			sounds = nextSounds;
			gameplay = nextGameplay;
			entities = next;
			epoch = nextEpoch;
			bootstrap = nextBootstrap;
			sequence = batch.sequence;
			// Do not mutate the prior tail until the entire batch has
			// passed validation. A normal frame copies no historical events.
			if ( reset ) {
				unhandled = [];
				retiredNative = 0;
				retiredByOpcode.clear();
			}
			for ( const event of pending ) unhandled.push( event );
			unhandledBytes = bytes;
			if ( nativeMode === "recent" ) trimHistory();
			return reset;
		},
		/*
		================
		travel
		================
		*/
		travel: () => travel,
		/*
		================
		takeFeedback
		================
		*/
		takeFeedback() {
			const result = orbs;
			orbs = [];
			return result;
		},
		/*
		================
		takeSounds
		================
		*/
		takeSounds() {
			const result = sounds;
			sounds = [];
			return result;
		},
		impact: hp.impact,
		currentResult: hp.currentResult,
		/*
		================
		finishedCasts
		================
		*/
		finishedCasts() {
			if ( finishingCasts.size ) {
				finishingCasts.clear();
				castsRevision++;
			}
		},
		release: hp.release,
		dead: hp.dead,
		step: hp.step,
		/*
		================
		dispose
		================
		*/
		dispose() {
			hp.clear();
			finishingCasts.clear();
			projection = null;
			travel = null;
			orbs = [];
			sounds = [];
			disposed = true;
			entities.clear();
			rows = [];
			unhandled = [];
			unhandledBytes = 0;
			bootstrap = null;
			gameplay = null;
		},
		/*
		================
		entities
		================
		*/
		entities: () => rows,
		/*
		================
		read
		================
		*/
		read: ( gid: number ) => entities.get( gid ),
		/*
		================
		count
		================
		*/
		count: () => entities.size,
		/*
		================
		bootstrap
		================
		*/
		bootstrap: () => bootstrap,
		/*
		================
		gameplay
		================
		*/
		gameplay() {
			const source = gameplay, hpRevision = hp.revision();
			if ( !source ) return null;
			if ( projection?.source !== source || projection.casts !== castsRevision || projection.hp !== hpRevision ) {
				// Frozen copies, made once per revision: readers take an unchanged
				// projection's arrays as proof of unchanged rows (state-index.ts).
				const casts = Object.freeze(
					finishingCasts.size ?
						[
							...(source.casts ?? []).filter( c => !finishingCasts.has( c.token ) ),
							...finishingCasts.values()
						] :
						frozenCasts( source.casts )
				);
				const vitals = source.vitals?.map( row => {
					const value = hp.hp( row.gid ), deathState = hp.dead( row.gid );
					return (value === undefined || value === row.hp) && !deathState ?
						row :
						{
							...row,
							...(value === undefined ? {} : { hp: value }),
							...(deathState ? { deathState } : {})
						};
				} );
				if ( vitals ) Object.freeze( vitals );
				projection = { source, casts: castsRevision, hp: hpRevision, value: { ...source, casts, vitals } };
			}
			return projection.value;
		},
		// Totals only. Neither payloads nor player identifiers enter reports.
		nativeHistory: () => ({
			retained: unhandled.length,
			bytes: unhandledBytes,
			retired: retiredNative,
			opcodes: Object.fromEntries( retiredByOpcode )
		}),
		/*
		================
		takeNative
		================
		*/
		takeNative() {
			const result = unhandled;
			unhandled = [];
			unhandledBytes = 0;
			return result;
		}
	};
}
