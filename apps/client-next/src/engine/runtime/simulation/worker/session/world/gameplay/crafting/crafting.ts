/*
===========================================================================

crafting.ts - the player's recipes and the running batch (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. The server
makes one piece after another and answers each; its bag packets change the
bag, so this owner keeps only what is learned and how far the batch is.

A batch leaves the bag free: the server reads the materials again for every
piece and ends the batch when they are gone.

===========================================================================
*/
import type { CraftBatch, CraftCommand, CraftRecipe, CraftState, CraftWait } from "@/engine/contracts/crafting";
import type { WireFrame } from "@/engine/contracts/network";
import {
	CRAFT_LEARNED_OPCODE,
	CRAFT_LESSON_REQUEST_OPCODE,
	CRAFT_REQUEST_OPCODE,
	CRAFT_RESULT_OPCODE
} from "@/engine/contracts/opcodes";
import {
	type CraftAnswer,
	craftAnswer,
	craftLessonPayload,
	craftNotice,
	craftStartPayload,
	craftStopPayload,
	decodeCraftLearned
} from "@/engine/foundation/gameplay/craft-wire";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";

const MS_PER_SECOND = 1000;
// A death or a teleport ends a batch without an answer, so a piece this late
// no longer counts as running. A late answer still prints its line.
export const CRAFT_ANSWER_TIMEOUT_MS = 10_000;
const NONE_LEARNED: readonly number[] = [];
const NO_WAITS: readonly CraftWait[] = [];

/*
================
createCrafting
================
*/
export function createCrafting() {
	let recipes: readonly CraftRecipe[] = [], learned = NONE_LEARNED, waits = NO_WAITS;
	let batch: CraftBatch | null = null, notice: SystemNotice | null = null;

	/*
	================
	known
	================
	*/
	function known( id: number | undefined ): CraftRecipe | undefined {
		return recipes.find( recipe => recipe.id === id );
	}

	/*
	================
	wanted
	================
	*/
	function wanted( id: number ): CraftRecipe {
		const recipe = known( id );
		if ( !recipe ) throw Error( "Unknown craft recipe" );
		return recipe;
	}

	/*
	================
	settle

	One answer: the batch's next piece begins when its last one is finished.
	A refused lesson leaves a running batch alone.
	================
	*/
	function settle( answer: CraftAnswer, lesson: boolean, now: number ) {
		if ( answer.kind === "learned" ) learned = [ ...new Set( [ ...learned, answer.recipe ] ) ];
		if ( lesson || !batch ) return;
		const done = batch.done + 1;
		batch = answer.kind === "piece" && done < batch.count ? { ...batch, done, pieceStartedAtMs: now } : null;
	}

	/*
	================
	knownNow

	The server's list: what is learned, and which of it waits.
	================
	*/
	function knownNow( rows: readonly (readonly [number, number])[], now: number ) {
		learned = rows.map( ( [recipe] ) => recipe );
		waits = rows.filter( ( [, seconds] ) => seconds > 0 )
			.map( ( [recipe, seconds] ) => ({ recipe, endsAtMs: now + seconds * MS_PER_SECOND }) );
	}

	return {
		/*
		================
		setRecipes
		================
		*/
		setRecipes( value: readonly CraftRecipe[] ) {
			recipes = value;
		},
		/*
		================
		request
		================
		*/
		request( command: CraftCommand, now: number ): WireFrame | null {
			if ( command.kind === "craft-stop" ) {
				return batch ? { opcode: CRAFT_REQUEST_OPCODE, payload: craftStopPayload() } : null;
			}
			const recipe = wanted( command.recipe );
			if ( command.kind === "craft-learn" ) {
				return { opcode: CRAFT_LESSON_REQUEST_OPCODE, payload: craftLessonPayload( command.gid, recipe ) };
			}
			if ( batch || !command.slots.length || command.count < 1 ) return null;
			batch = { recipe: recipe.id, count: command.count, done: 0, pieceStartedAtMs: now };
			return { opcode: CRAFT_REQUEST_OPCODE, payload: craftStartPayload( recipe, command.slots, command.count ) };
		},
		/*
		================
		receive
		================
		*/
		receive( frame: WireFrame, now: number ): boolean {
			if ( frame.opcode === CRAFT_LEARNED_OPCODE ) {
				knownNow( decodeCraftLearned( frame.payload ), now );
				return true;
			}
			const answer = craftAnswer( frame.opcode, frame.payload );
			if ( !answer ) return false;
			notice = craftNotice( answer, known( answer.kind === "learned" ? answer.recipe : batch?.recipe ) );
			settle( answer, frame.opcode !== CRAFT_RESULT_OPCODE, now );
			return true;
		},
		/*
		================
		takeNotice
		================
		*/
		takeNotice(): SystemNotice | null {
			const taken = notice;
			notice = null;
			return taken;
		},
		/*
		================
		step
		================
		*/
		step( now: number ): boolean {
			if ( !batch ) return false;
			const pieceMs = (known( batch.recipe )?.seconds ?? 0) * MS_PER_SECOND;
			if ( now - batch.pieceStartedAtMs < pieceMs + CRAFT_ANSWER_TIMEOUT_MS ) return false;
			batch = null;
			return true;
		},
		/*
		================
		view

		Null on a shard that does not craft.
		================
		*/
		view(): { readonly craftRecipes: readonly CraftRecipe[]; readonly craft: CraftState; } | null {
			return recipes.length ? { craftRecipes: recipes, craft: { learned, waits, batch } } : null;
		},
		/*
		================
		clear

		The recipes are the shard's and stay; the rest is the character's.
		================
		*/
		clear() {
			learned = NONE_LEARNED;
			waits = NO_WAITS;
			batch = notice = null;
		}
	};
}
