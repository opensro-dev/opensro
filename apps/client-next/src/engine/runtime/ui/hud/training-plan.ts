/*
===========================================================================
training-plan.ts - quote the consecutive ranks of one selected skill or mastery.

Use the same admission checks as a single click. No guesses across missing
ranks, prerequisites or prices. A quote never spends points.
===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiView } from "@/engine/contracts/ui";
import {
	createSkillTrainingContext,
	masteryTrainingReason,
	skillMetadataById,
	type SkillMetadata
} from "@/engine/foundation/gameplay/skill-catalog";
import { masteryPractice, PRACTICE_MASTERY, type PracticeRequest } from "@/engine/foundation/ui/practice-box";

// The native server refuses a Chinese total past 330 (progression.TotalMasteryCapChina);
// the v1.150 label showed 300, which was never the rule.
const CHINA_LIMIT = 330;
const EUROPE_PER_LEVEL = 2;
const EUROPE_LIMIT = 240;
const MAX_LEVEL = 120;
const NO_DATA = "Training data unavailable";

export type Costs = Readonly<Record<number, number>>;
export interface TrainingStep {
	readonly id: number;
	readonly level: number;
	readonly cost: number;
	readonly total: number;
}

/*
================
masteryBudget

Both the board and the practice box use the live shard override.
================
*/
export function masteryBudget( view: UiView, countries: Readonly<Record<number, number>> ) {
	const game = view.gameplay;
	if ( game?.masteryTotalOverride !== undefined ) return game.masteryTotalOverride;
	const model = view.entities.find( e => e.gid === game?.localGid )?.refObjId;
	const country = (model === undefined ? undefined : countries[model]) ?? game?.guide?.country;
	if ( country === 0 ) return CHINA_LIMIT;
	if ( country === 1 ) return Math.min( EUROPE_PER_LEVEL * (game?.progression?.level ?? 0), EUROPE_LIMIT );
	return 0;
}

/*
================
masteryQuote
================
*/
function masteryQuote( id: number, game: GameplayState, costs: Costs, cap: number ) {
	const steps: TrainingStep[] = [];
	const p = game.progression;
	const row = p?.masteries.find( m => m.id === id );
	if ( !p || !row || p.skillPoints === undefined ) return { steps, limit: NO_DATA };
	// Without country data keep the native single click. Never guess a bulk allowance.
	let remaining = !cap ? 1 : cap - p.masteries.reduce( ( n, m ) => n + m.level, 0 );
	let total = 0;
	for ( let level = row.level; level < MAX_LEVEL; level++ ) {
		if ( remaining-- <= 0 ) return { steps, limit: cap ? "Total mastery limit" : "Waiting for mastery limit" };
		const current = { ...p, skillPoints: p.skillPoints - total, masteries: [ { id, level } ] };
		const reason = masteryTrainingReason( id, current, costs );
		const next = masteryPractice( level, costs );
		if ( reason || !next ) return { steps, limit: reason ?? NO_DATA };
		total += next.cost;
		steps.push( { id, level: next.nextLevel, cost: next.cost, total } );
	}
	return { steps, limit: "Maximum level" };
}

/*
================
skillQuote

Only the selected chain and already learned skills can participate in
the prerequisite checks. Index by level, never by consecutive row ID.
================
*/
function skillQuote( id: number, game: GameplayState ) {
	const steps: TrainingStep[] = [];
	const p = game.progression, start = skillMetadataById( game, id );
	if ( !p || !start || p.skillPoints === undefined ) return { steps, limit: NO_DATA };
	const learned = new Set( game.skills ?? [] );
	const relevant = (game.skillCatalog ?? []).filter( s => learned.has( s.id ) || s.group === start.group );
	const ranks = new Map<number, SkillMetadata | null>();
	for ( const row of relevant ) {
		if ( row.group !== start.group || !row.trainable ) continue;
		ranks.set( row.level, ranks.has( row.level ) ? null : row );
	}
	let total = 0;
	for ( let level = start.level; level <= MAX_LEVEL; level++ ) {
		const row = level === start.level ? start : ranks.get( level );
		if ( !row ) return { steps, limit: row === null ? "Choose next rank manually" : "Last available rank" };
		const reason = createSkillTrainingContext( [ ...learned ], relevant ).reason( row, {
			...p,
			skillPoints: p.skillPoints - total
		} );
		if ( reason ) return { steps, limit: reason };
		total += row.spCost;
		steps.push( { id: row.id, level, cost: row.spCost, total } );
		learned.add( row.id );
	}
	return { steps, limit: "Maximum level" };
}

/*
================
trainingQuote
================
*/
export function trainingQuote( request: PracticeRequest, game: GameplayState, costs: Costs, cap: number ) {
	if ( game.trainingPending ) return { steps: [], limit: "Waiting for server" };
	return request.mode === PRACTICE_MASTERY ?
		masteryQuote( request.id, game, costs, cap ) :
		skillQuote( request.id, game );
}
