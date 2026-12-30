/*
===========================================================================

crafting.ts - crafting's commands and published state

Port-only, later-native (v1.696, #4575), behind the server's SRO_CRAFTING and
SRO_JOB_EQUIPMENT. The shard lists its recipes when the player enters; the
player learns one from an NPC, or knows it from the start, and then crafts
with materials from the bag, several pieces in a row.

===========================================================================
*/

/*
================
CraftItem

One item a recipe takes or makes. Degree is an alchemy element's. Chance is a
result's, out of 1.
================
*/
export interface CraftItem {
	readonly refObjId: number;
	readonly name: string;
	readonly icon?: string;
	readonly amount: number;
	readonly degree?: number;
	readonly chance?: number;
}

/*
================
CraftMaterials

One takes exactly one of the items; otherwise the piece needs all of them. A
group with a caption, a text key, takes one of many alike: any job weapon.
================
*/
export interface CraftMaterials {
	readonly one: boolean;
	readonly caption?: string;
	readonly items: readonly CraftItem[];
}

/*
================
CraftRecipe

Name is the recipe's own, in English. Tab is the later client's page it
stands on. Lessons is the gold each NPC asks for the
recipe, by the NPC's codename.
================
*/
export interface CraftRecipe {
	readonly id: number;
	readonly code: string;
	readonly name: string;
	readonly tab: number;
	readonly level: number;
	readonly seconds: number;
	readonly materials: readonly CraftMaterials[];
	readonly results: readonly CraftItem[];
	readonly lessons: Readonly<Record<string, number>>;
}

export type CraftCommand =
	| { readonly kind: "craft-learn"; readonly gid: number; readonly recipe: number; }
	| {
		readonly kind: "craft-start";
		readonly recipe: number;
		readonly slots: readonly number[];
		readonly count: number;
	}
	| { readonly kind: "craft-stop"; };

/*
================
CraftBatch

The running batch: how many pieces it makes, how many are finished, and when
the current one was begun (simulation time).
================
*/
export interface CraftBatch {
	readonly recipe: number;
	readonly count: number;
	readonly done: number;
	readonly pieceStartedAtMs: number;
}

/*
================
CraftState
================
*/
export interface CraftState {
	readonly learned: readonly number[];
	readonly batch: CraftBatch | null;
}
