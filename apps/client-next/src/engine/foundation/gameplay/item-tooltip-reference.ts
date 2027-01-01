import type { ItemFieldValues } from "@/engine/contracts/item-wire-fields";
// A reference names at most this many recipe parts.
const MAX_RECIPE_PARTS = 5;
const MAX_TEXT = 256;
const MAX_COUNT = 0xffffffff;

export interface ItemTooltipReference {
	readonly descriptionSymbol?: string;
	readonly fields: ItemFieldValues;
	readonly recipe?: ItemRecipe;
}
// What a tablet or monster material is worked into, resolved by the server
// (enterworld/itemrecipe.go).
export interface ItemRecipe {
	readonly product?: string;
	readonly productDescription?: string;
	readonly parts: readonly { readonly name: string; readonly count: number; }[];
}
export interface ItemMagicReference {
	readonly paramId: number;
	readonly optionName: string;
	readonly paramName: string;
	readonly degree: number;
	readonly rangeWords?: readonly [number, number, number];
}
/*
================
itemRecipe

Checks a reference's recipe; absent on every item that has none.
================
*/
function itemRecipe( value: unknown ): ItemRecipe | undefined {
	if ( value === undefined ) return undefined;
	const recipe = value as Partial<ItemRecipe> | null;
	if ( !recipe || !Array.isArray( recipe.parts ) || recipe.parts.length > MAX_RECIPE_PARTS ) {
		throw Error( "Invalid item recipe" );
	}
	const text = ( s: unknown ) => typeof s === "string" && s.length <= MAX_TEXT;
	if ( [ recipe.product, recipe.productDescription ].some( s => s !== undefined && !text( s ) ) ) {
		throw Error( "Invalid item recipe product" );
	}
	for ( const part of recipe.parts ) {
		if ( !text( part?.name ) || !Number.isInteger( part.count ) || part.count < 0 || part.count > MAX_COUNT ) {
			throw Error( "Invalid item recipe part" );
		}
	}
	return recipe as ItemRecipe;
}
export function itemTooltipReference(
	value: unknown,
	descriptionSymbol?: unknown,
	recipe?: unknown
): ItemTooltipReference | undefined {
	if ( value === undefined ) return undefined;
	if ( !value || typeof value !== "object" || Array.isArray( value ) || Object.keys( value ).length > 256 ) {
		throw Error( "Invalid item tooltip reference" );
	}
	const fields: Record<string, number> = {};
	for ( const [key, n] of Object.entries( value ) ) {
		if ( !/^[a-zA-Z][a-zA-Z0-9_]*$/.test( key ) || typeof n !== "number" || !Number.isFinite( n ) ) {
			throw Error( "Invalid item tooltip field" );
		}
		fields[key] = n;
	}
	if (
		descriptionSymbol !== undefined && (typeof descriptionSymbol !== "string" || descriptionSymbol.length > 256)
	) throw Error( "Invalid item description symbol" );
	const made = itemRecipe( recipe );
	return { fields, descriptionSymbol: descriptionSymbol as string | undefined, ...(made ? { recipe: made } : {}) };
}
export function itemMagicReferences( value: unknown ): ReadonlyMap<number, ItemMagicReference> {
	if ( value === undefined ) return new Map();
	if ( !Array.isArray( value ) || value.length > 65536 ) throw Error( "Invalid item magic references" );
	const result = new Map<number, ItemMagicReference>();
	for ( const row of value ) {
		if (
			!row || !Number.isInteger( row.paramId ) || row.paramId < 1 || row.paramId > 65535 ||
			result.has( row.paramId ) || !Number.isInteger( row.degree ) || row.degree < 0 || row.degree > 255 ||
			[ row.optionName, row.paramName ].some( s => typeof s !== "string" || s.length > 256 )
		) throw Error( "Invalid item magic reference" );
		if ( row.rangeWords !== undefined && (!Array.isArray( row.rangeWords ) || row.rangeWords.length !== 3) ) {
			throw Error( "Invalid magic option bounds" );
		}
		if ( row.rangeWords !== undefined ) {
			for ( const n of row.rangeWords ) {
				if ( typeof n !== "number" || !Number.isInteger( n ) || n < 0 || n > 0xffffffff ) {
					throw Error( "Invalid magic option bounds" );
				}
			}
		}
		result.set( row.paramId, {
			rangeWords: row.rangeWords ? [ ...row.rangeWords ] as [number, number, number] : undefined,
			paramId: row.paramId,
			optionName: row.optionName,
			paramName: row.paramName,
			degree: row.degree
		} );
	}
	return result;
}
