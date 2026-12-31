/*
===========================================================================

xp-curve.mjs - select a level 100 beta XP curve before freezing a release

Run node scripts/local/xp-curve.mjs fast (pre-6338) or smooth (#6338).
Keep the separate skill EXP rate and all other operator choices intact.

===========================================================================
*/
import fs from "node:fs";

const profile = new URL( "../../apps/server/config/shard-settings.json", import.meta.url );
const key = "SRO_BETA_GROWTH_BANDS";
// The cap both presets reach (the shipped profile's SRO_LEVEL_CAP).
const LEVEL_CAP = "100";
const curves = new Map( [
	[ "fast", "1-59:pace,60-69:1639,70-79:1215,80-89:748,90-100:kills=20160..20160" ],
	[ "smooth", "1-59:pace,60-69:kills=8..58,70-79:kills=65..164,80-90:kills=180..530,91-100:kills=530..530" ]
] );

/*
================
selectCurve

Refuse an unknown tuning or a different cap. Change just the band string.
================
*/
function selectCurve( name ) {
	const bands = curves.get( name );
	if ( !bands ) throw new Error( "Expected fast or smooth" );
	const source = fs.readFileSync( profile, "utf8" );
	const settings = JSON.parse( source );
	const current = settings[key];
	if ( settings.SRO_LEVEL_CAP !== LEVEL_CAP || ![ ...curves.values() ].includes( current ) ) {
		throw new Error( "Review the custom shard settings before selecting a preset" );
	}
	if ( current === bands ) return;
	const updated = source.replace( JSON.stringify( current ), JSON.stringify( bands ) );
	if ( JSON.parse( updated )[key] !== bands ) throw new Error( "Ambiguous growth profile" );
	fs.writeFileSync( profile, updated );
}

selectCurve( process.argv[2] );
