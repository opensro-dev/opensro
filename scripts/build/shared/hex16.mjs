/*
===========================================================================

hex16.mjs - a 16-bit id as the 0x-prefixed text the game data uses

Kept apart from world/paths.mjs (which re-exports it) so a parser that
names a region id needs no path resolver in its module closure: the
resource audit's kept outcomes are keyed on that closure (ops #625).

===========================================================================
*/

// Hex digits of a 16-bit id.
const HEX16_DIGITS = 4;
const HEX_RADIX = 16;

/*
================
toHex16
================
*/
export function toHex16( value ) {
	return `0x${value.toString( HEX_RADIX ).padStart( HEX16_DIGITS, "0" )}`;
}
