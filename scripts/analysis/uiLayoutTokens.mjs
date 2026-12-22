/*
===========================================================================

uiLayoutTokens.mjs - the native UI's design numbers, counted from its layouts

Prints the token tables of docs/agents/native-ui-cookbook.md: fonts, text
colours, alignment, frame families, body tiles and button art. It reads
only the published if*.txt and ps*.txt layouts (assets/cif/layouts), so a
refresh of the guide is a rerun and a diff. Run:

	node scripts/analysis/uiLayoutTokens.mjs <layouts folder>

A layout file lists each control three times (by section, id and name).
Only the sections are counted.

===========================================================================
*/

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Rows a table shows before the rest is summed into one line.
const TOP_ROWS = 12;
// Sizes a button family's row lists.
const TOP_SIZES = 4;
const BUTTON = "CIFButton";
const TILE = "CIFNormalTile";
const RING_TYPES = [ "CIFFrame", "CIFSubFrame", "CIFStretchWnd", "CIFBarWnd" ];
const H_ALIGN = [ "left", "centre", "right" ];
const V_ALIGN = [ "top", "centre", "bottom" ];

/*
================
readControls

Every control of every layout in folder, each with its layout's name.
================
*/
export function readControls( folder ) {
	return readdirSync( folder ).filter( name => name.endsWith( ".json" ) ).sort().flatMap( name => {
		const layout = JSON.parse( readFileSync( path.join( folder, name ), "utf8" ) );
		return layout.sections.flatMap( section => section.nodes )
			.map( node => ({ ...node, layout: path.basename( name, ".json" ) }) );
	} );
}

/*
================
count

[key, how many, in how many layouts] of the controls key names, most
used first; a control key answers undefined for is left out.
================
*/
export function count( controls, key ) {
	const rows = new Map();
	for ( const control of controls ) {
		const name = key( control );
		if ( name === undefined ) continue;
		const row = rows.get( name ) ?? { total: 0, layouts: new Set() };
		row.total++;
		row.layouts.add( control.layout );
		rows.set( name, row );
	}
	return [ ...rows ].map( ( [name, row] ) => [ name, row.total, row.layouts.size ] )
		.sort( ( a, b ) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1) );
}

/*
================
table

A markdown table of count's rows, the ones past TOP_ROWS summed.
================
*/
export function table( title, name, rows ) {
	const shown = rows.slice( 0, TOP_ROWS ), rest = rows.slice( TOP_ROWS );
	const lines = shown.map( row => `| ${row.join( " | " )} |` );
	if ( rest.length ) {
		lines.push( `| ${rest.length} more | ${rest.reduce( ( sum, row ) => sum + row[1], 0 )} | |` );
	}
	return [ `### ${title}`, "", `| ${name} | Controls | Layouts |`, "| --- | --- | --- |", ...lines, "" ].join( "\n" );
}

/*
================
art
================
*/
function art( control ) {
	return control.ddj?.sourcePath ? "`" + control.ddj.sourcePath.replace( /^interface\//, "" ) + "`" : undefined;
}

/*
================
buttonRows

Each button image with the sizes it is laid out at, most used first.
================
*/
export function buttonRows( controls ) {
	const buttons = controls.filter( control => control.type === BUTTON );
	return count( buttons, art ).map( ( [name, total, layouts] ) => {
		const sizes = count(
			buttons.filter( button => art( button ) === name ),
			button => `${button.rect.width}x${button.rect.height}`
		);
		const listed = sizes.slice( 0, TOP_SIZES ).map( ( [size, uses] ) => `${size} (${uses})` );
		if ( sizes.length > TOP_SIZES ) listed.push( `${sizes.length - TOP_SIZES} more` );
		return [ `${name}: ${listed.join( ", " )}`, total, layouts ];
	} );
}

/*
================
report
================
*/
export function report( controls ) {
	const texts = controls.filter( control => control.text !== "" ),
		captioned = texts.filter( control => control.type === BUTTON ),
		align = control => `${H_ALIGN[control.hAlign]}, ${V_ALIGN[control.vAlign]}`,
		inset = ( { clientRect: r } ) => `${r.x},${r.y},${r.width},${r.height}`,
		rgb = ( { fontColor: c } ) => `${c.r},${c.g},${c.b}`;
	return [
		`${controls.length} controls in ${new Set( controls.map( control => control.layout ) ).size} layouts; ` +
		`${texts.length} carry a text, ${captioned.length} of them buttons.`,
		"",
		table( "Control types", "Type", count( controls, control => control.type ) ),
		table( "Fonts of controls with a text", "`fontIndex`", count( texts, control => control.fontIndex ) ),
		table( "Text colours", "RGB", count( texts, rgb ) ),
		table( "Text alignment", "Across, down", count( texts, align ) ),
		table( "Button caption alignment", "Across, down", count( captioned, align ) ),
		table( "Button caption `ClientRect`", "x, y, width, height", count( captioned, inset ) ),
		table( "Button art and sizes", "Image: sizes (uses)", buttonRows( controls ) ),
		...RING_TYPES.map( type =>
			table( `${type} art`, "Image prefix", count( controls.filter( control => control.type === type ), art ) )
		),
		table( "Body tiles", "Image", count( controls.filter( control => control.type === TILE ), art ) ),
		table( "`Style` values", "Value", count( controls, control => control.style ) )
	].join( "\n" );
}

/*
================
main
================
*/
function main() {
	const folder = process.argv[2];
	if ( !folder ) {
		console.error( "usage: node scripts/analysis/uiLayoutTokens.mjs <layouts folder>" );
		process.exit( 2 );
	}
	console.log( report( readControls( folder ) ) );
}

if ( process.argv[1] && import.meta.url === pathToFileURL( process.argv[1] ).href ) main();
