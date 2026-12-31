/*
===========================================================================

state-index.ts - per-batch indices of the delivered entity and gameplay rows

Derived indices belong to delivered state, not the render clock: entities,
casts and vitals by gid. No actor or effect timer, and no interpolated pose,
is cached here.

An index is rebuilt only when its rows change. The presentation owner
publishes frozen arrays (presentation.ts), so the same frozen array proves
unchanged rows without being read. Any other array (tests and non-journal
producers may edit one in place) is compared row by row, as before.

Each index carries the per-batch sets later phases read from it: the
structures among the entities, the prediction tokens the server's casts
adopt, and the gids whose delivered hp is zero.

A rebuilt index is a new map, never the old one cleared and refilled: V8
allocates a long-lived map's next table in the old generation, so every
rebuild left a table only a full collection frees. Readers take the maps
from update's result each frame; none keeps one across frames.

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";

type Cast = GameplayState["casts"][number];
type Vital = GameplayState["vitals"][number];

/*
================
unchangedFrozen

True when rows is the frozen array adopted last time: it cannot have
changed since.
================
*/
function unchangedFrozen<T>( rows: readonly T[] | undefined, adopted: readonly T[] | undefined ) {
	return rows !== undefined && rows === adopted && Object.isFrozen( rows );
}

/*
================
createCharacterStateIndex
================
*/
export function createCharacterStateIndex() {
	let entities: readonly EntityState[] | undefined;
	let casts: readonly Cast[] | undefined;
	let vitals: readonly Vital[] | undefined;
	const tokens: number[] = [];
	const value = {
		entitiesByGid: new Map<number, EntityState>(),
		castByActor: new Map<number, Cast>(),
		vitalsByGid: new Map<number, Vital>(),
		castTokens: new Set<number>(),
		structures: [] as EntityState[],
		adoptingTokens: new Set<number | undefined>(),
		deadGids: new Set<number>()
	};
	/*
	================
	entitiesChanged
	================
	*/
	function entitiesChanged( next: readonly EntityState[] ) {
		if ( unchangedFrozen( next, entities ) ) return false;
		if ( entities !== next || next.length !== value.entitiesByGid.size ) return true;
		return next.some( row => value.entitiesByGid.get( row.gid ) !== row );
	}
	/*
	================
	castsChanged
	================
	*/
	function castsChanged( next: readonly Cast[] | undefined ) {
		if ( unchangedFrozen( next, casts ) ) return false;
		if ( casts !== next || tokens.length !== (next?.length ?? 0) ) return true;
		return next !== undefined &&
			next.some( ( row, i ) => value.castByActor.get( row.caster ) !== row || tokens[i] !== row.token );
	}
	/*
	================
	vitalsChanged
	================
	*/
	function vitalsChanged( next: readonly Vital[] | undefined ) {
		if ( unchangedFrozen( next, vitals ) ) return false;
		if ( vitals !== next || (next?.length ?? 0) !== value.vitalsByGid.size ) return true;
		return next !== undefined && next.some( row => value.vitalsByGid.get( row.gid ) !== row );
	}
	/*
	================
	indexEntities
	================
	*/
	function indexEntities( next: readonly EntityState[] ) {
		value.entitiesByGid = new Map();
		value.structures = [];
		for ( let i = 0; i < next.length; i++ ) {
			const entity = next[i]!;
			value.entitiesByGid.set( entity.gid, entity );
			if ( entity.kind === "structure" ) value.structures.push( entity );
		}
		entities = next;
	}
	/*
	================
	indexCasts

	A result-only cast holds a token but never animates its caster.
	================
	*/
	function indexCasts( next: readonly Cast[] | undefined ) {
		value.castByActor = new Map();
		value.castTokens = new Set();
		value.adoptingTokens = new Set();
		tokens.length = 0;
		for ( const cast of next ?? [] ) {
			if ( !cast.resultOnly ) value.castByActor.set( cast.caster, cast );
			value.castTokens.add( cast.token );
			value.adoptingTokens.add( cast.predictedToken );
			tokens.push( cast.token );
		}
		casts = next;
	}
	/*
	================
	indexVitals
	================
	*/
	function indexVitals( next: readonly Vital[] | undefined ) {
		value.vitalsByGid = new Map();
		value.deadGids = new Set();
		for ( const vital of next ?? [] ) value.vitalsByGid.set( vital.gid, vital );
		for ( const vital of next ?? [] ) if ( vital.hp === 0 ) value.deadGids.add( vital.gid );
		vitals = next;
	}
	return {
		/*
		================
		update
		================
		*/
		update( next: readonly EntityState[], gameplay: GameplayState | null | undefined ) {
			if ( entitiesChanged( next ) ) indexEntities( next );
			if ( castsChanged( gameplay?.casts ) ) indexCasts( gameplay?.casts );
			if ( vitalsChanged( gameplay?.vitals ) ) indexVitals( gameplay?.vitals );
			return value;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			entities = casts = vitals = undefined;
			tokens.length = 0;
			value.entitiesByGid.clear();
			value.castByActor.clear();
			value.vitalsByGid.clear();
			value.castTokens.clear();
			value.structures = [];
			value.adoptingTokens.clear();
			value.deadGids.clear();
		}
	};
}
