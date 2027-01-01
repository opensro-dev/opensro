/*
===========================================================================

craft-wire.ts - crafting's packets (#4575)

Port-only, later-native: the v1.696 client's own packets, answered under the
server's SRO_CRAFTING (item/alchemy/craftwire.go).

	0x7534  [u32 NPC][u32 recipe][text code]              learn a recipe
	0xB534  [1][u32 recipe][text code]                    learned
	0x7538  [1][u32 recipe][text code]
	        [u8 slots][slot ...][u8 pieces]               craft
	0x7538  [2]                                           stop
	0xB538  [1][1][u8 came out][u8 n][u8 slot, u16 amount ...]
	        [u8 used][...]                                one piece finished
	0xB538  [1][2]                                        stopped
	0x3535  [u8 n][u32 recipe][u32 wait ...]              what is learned
	either answer: [2][u16 code]                          refused

A text is a u16 length and its bytes.

===========================================================================
*/
import type { CraftRecipe } from "@/engine/contracts/crafting";
import { CRAFT_LESSON_RESULT_OPCODE, CRAFT_RESULT_OPCODE } from "@/engine/contracts/opcodes";
import type { SystemNotice } from "./system-notices";

const DONE = 1;
const REFUSED = 2;
const START = 1;
const STOP = 2;
const PIECE = 1;
const STOPPED = 2;

const REFUSED_LENGTH = 3;
const STOPPED_LENGTH = 2;
const PIECE_HEADER = 4;
const PIECE_ROW = 3;
const LEARNED_HEADER = 7;
const LIST_ROW = 8;
// A request's fields before and after the recipe's code.
const ID_BYTES = 4;
const LENGTH_BYTES = 2;

// The later client's own line for each refusal (item/alchemy/craft.go).
const REFUSAL_TEXTS = [
	[ 0x8803, "UIIT_MSG_MK_ERR_CANT_LEARN_RECIPE_LOW_CHARLEVEL" ],
	[ 0x8804, "UIIT_MSG_MK_ERR_CANT_LEARN_RECIPE_NOT_ENOUTH_COST" ],
	[ 0x8805, "UIIT_MSG_MK_ERR_NOTEXITS_RC" ],
	[ 0x8806, "UIIT_MSG_MK_ERR_ALREADY_LEARNED_RECIPE" ],
	[ 0x8808, "UIIT_MSG_MK_ERR_CANT_MAKE" ],
	[ 0x8810, "UIIT_MSG_MK_ERR_NOT_ENOUGH_SLOT" ]
] as const;
const OTHER_REFUSAL_TEXT = "UIIT_MSG_MK_ERR_CONDITION";
const LEARNED_TEXT = "UIIT_STT_MK_RC_LEARN_CONFIRM";
const STOPPED_TEXT = "UIIT_MSG_MK_MAKE_CANCEL";
const FAILED_TEXT = "UIIT_MSG_ULTRA_SMITH_PRODUCT_FAIL";

export type CraftAnswer =
	| { readonly kind: "refused"; readonly code: number; }
	| { readonly kind: "learned"; readonly recipe: number; }
	| { readonly kind: "stopped"; }
	| { readonly kind: "piece"; readonly made: boolean; };

/*
================
recipeBytes
================
*/
function recipeBytes( recipe: CraftRecipe ): Uint8Array {
	const code = new TextEncoder().encode( recipe.code );
	const out = new Uint8Array( ID_BYTES + LENGTH_BYTES + code.length ), view = new DataView( out.buffer );
	view.setUint32( 0, recipe.id, true );
	view.setUint16( ID_BYTES, code.length, true );
	out.set( code, ID_BYTES + LENGTH_BYTES );
	return out;
}

/*
================
craftLessonPayload
================
*/
export function craftLessonPayload( npc: number, recipe: CraftRecipe ): Uint8Array {
	const body = recipeBytes( recipe ), out = new Uint8Array( ID_BYTES + body.length );
	new DataView( out.buffer ).setUint32( 0, npc, true );
	out.set( body, ID_BYTES );
	return out;
}

/*
================
craftStartPayload
================
*/
export function craftStartPayload( recipe: CraftRecipe, slots: readonly number[], count: number ): Uint8Array {
	return Uint8Array.from( [ START, ...recipeBytes( recipe ), slots.length, ...slots, count ] );
}

/*
================
craftStopPayload
================
*/
export function craftStopPayload(): Uint8Array {
	return Uint8Array.of( STOP );
}

/*
================
refusal
================
*/
function refusal( payload: Uint8Array ): CraftAnswer | null {
	if ( payload[0] !== REFUSED ) return null;
	if ( payload.length !== REFUSED_LENGTH ) throw Error( "Invalid craft refusal" );
	return { kind: "refused", code: payload[1]! | payload[2]! << 8 };
}

/*
================
decodeCraftLesson
================
*/
export function decodeCraftLesson( payload: Uint8Array ): CraftAnswer {
	const refused = refusal( payload );
	if ( refused ) return refused;
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	if (
		payload[0] !== DONE || payload.length < LEARNED_HEADER ||
		payload.length !== LEARNED_HEADER + view.getUint16( 1 + ID_BYTES, true )
	) throw Error( "Invalid craft lesson answer" );
	return { kind: "learned", recipe: view.getUint32( 1, true ) };
}

/*
================
decodeCraftResult

The bag's own packets carry the changed slots, so the ones listed here are
only measured.
================
*/
export function decodeCraftResult( payload: Uint8Array ): CraftAnswer {
	const refused = refusal( payload );
	if ( refused ) return refused;
	if ( payload[0] === DONE && payload[1] === STOPPED && payload.length === STOPPED_LENGTH ) {
		return { kind: "stopped" };
	}
	const usedAt = PIECE_HEADER + PIECE_ROW * (payload[PIECE_HEADER - 1] ?? 0);
	if (
		payload[0] !== DONE || payload[1] !== PIECE || payload[usedAt] === undefined ||
		payload.length !== usedAt + 1 + PIECE_ROW * payload[usedAt]
	) throw Error( "Invalid craft answer" );
	return { kind: "piece", made: payload[2] !== 0 };
}

/*
================
decodeCraftLearned

Every learned recipe and the seconds before it can be crafted again.
================
*/
export function decodeCraftLearned( payload: Uint8Array ): readonly (readonly [number, number])[] {
	const count = payload[0];
	if ( count === undefined || payload.length !== 1 + count * LIST_ROW ) throw Error( "Invalid learned recipes" );
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	return Array.from( { length: count }, ( _, i ) => {
		const at = 1 + i * LIST_ROW;
		return [ view.getUint32( at, true ), view.getUint32( at + ID_BYTES, true ) ] as const;
	} );
}

/*
================
craftNotice

The line an answer prints; a piece that came out has none of its own. Recipe
is the one the answer is about.
================
*/
export function craftNotice( answer: CraftAnswer, recipe: CraftRecipe | undefined ): SystemNotice | null {
	switch ( answer.kind ) {
		case "learned":
			return { key: LEARNED_TEXT, value: 0, text: recipe?.name ?? "" };
		case "stopped":
			return { key: STOPPED_TEXT, value: 0 };
		case "refused":
			return {
				key: REFUSAL_TEXTS.find( ( [code] ) => code === answer.code )?.[1] ?? OTHER_REFUSAL_TEXT,
				value: 0,
				nativeType: 0
			};
		case "piece":
			return answer.made ? null : { key: FAILED_TEXT, value: 0, text: recipe?.results[0]?.name ?? "" };
	}
}

/*
================
craftAnswer

Null for a frame that is not one of crafting's two answers.
================
*/
export function craftAnswer( opcode: number, payload: Uint8Array ): CraftAnswer | null {
	if ( opcode === CRAFT_LESSON_RESULT_OPCODE ) return decodeCraftLesson( payload );
	return opcode === CRAFT_RESULT_OPCODE ? decodeCraftResult( payload ) : null;
}
