/*
===========================================================================

weatherEvents.mjs - the weather flags an NPC model carries

Reads the characterInfo section of the game's weather events file: each
row's first flag bit marks the NPC whose model takes the weather effect.

  SRO_Client 91B830: characterInfo final flag byte bit 0 -> record+39.

===========================================================================
*/

// The section holding the NPC rows.
const CHARACTER_INFO_SECTION = "characterInfo";
// The row whose flags carry the bit: the first of the comma-joined list
// in the twelfth column.
const FLAGS_COLUMN = 11;
const WEATHER_FLAG = 1;

/*
================
parseWeatherEvents

The characterInfo rows' weather flag, by NPC code name. A row with no
integer flag is a broken file, never a quiet no.
================
*/
export function parseWeatherEvents( text ) {
	const rows = new Map();
	let active = false;
	for ( const line of text.replace( /^\uFEFF/, "" ).split( /\r?\n/ ) ) {
		const cells = line.split( "\t" );
		if ( cells[0] === "#section" ) {
			active = cells[1] === CHARACTER_INFO_SECTION;
			continue;
		}
		if ( !active || !cells[0] || cells[0].startsWith( "//" ) ) continue;
		const flags = Number( cells[FLAGS_COLUMN]?.split( "," )[0] );
		if ( !Number.isInteger( flags ) ) throw new Error( "Invalid characterInfo weather flags: " + cells[0] );
		rows.set( cells[0], (flags & WEATHER_FLAG) !== 0 );
	}
	return rows;
}
