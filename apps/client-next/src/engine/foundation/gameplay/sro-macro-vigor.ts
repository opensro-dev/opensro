/*
===========================================================================

sro-macro-vigor.ts - character-local Auto-Potion preferences

Port-only. Keep Vigor out of the nine-row v3 potion block.

===========================================================================
*/
import type { MacroVigor } from "./sro-macro-potion";

// Same limits as the original Macro stepper.
export const MACRO_PERCENT_MIN = 5;
export const MACRO_PERCENT_MAX = 95;
export const MACRO_PERCENT_DEFAULT = 50;
const MAX_REF = 0xffffffff;
export type MacroVigorBook = Readonly<Record<string, MacroVigor>>;

/*
================
validThreshold
================
*/
function validThreshold( value: number ): boolean {
	return Number.isInteger( value ) && value >= 0 && value <= 100;
}

/*
================
vigorPreferences
================
*/
export function vigorPreferences( value: unknown ): { macroVigor?: MacroVigorBook; } {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) return {};
	const entries: [string, MacroVigor][] = [];
	for ( const [name, raw] of Object.entries( value ) ) {
		if ( !name || !raw || typeof raw !== "object" ) continue;
		const { item, on, hp, mp, mpOn } = raw as MacroVigor;
		if ( !Number.isInteger( item ) || item < 0 || item > MAX_REF || typeof on !== "boolean" ) continue;
		if ( !validThreshold( hp ) || !validThreshold( mp ) || (mpOn !== undefined && typeof mpOn !== "boolean") ) {
			continue;
		}
		entries.push( [ name, {
			item,
			on,
			...(mpOn === undefined ? {} : { mpOn }),
			hp: Math.max( 1, Math.min( 99, hp ) ),
			mp: Math.max( 1, Math.min( 99, mp ) )
		} ] );
	}
	return entries.length ? { macroVigor: Object.fromEntries( entries ) } : {};
}
