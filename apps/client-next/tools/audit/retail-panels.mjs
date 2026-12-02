/*
===========================================================================

retail-panels.mjs - published panel layouts against the retail resinfo

An independent resinfo comparison, not a snapshot of the current UI output:
it discovers the requested panel families and every control and section in
each file, then checks the published layouts field by field. It certifies
publication fields only; a resource match is not raster or branch parity.
Never change those statuses merely because this audit passes.

The client check runs it as verify:retail-panels.

===========================================================================
*/

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { applyCifPreprocessor, loadCifDefines } from "../../../../scripts/build/shared/cifPreprocessor.mjs";
import { clientV150ResinfoRoot } from "../../../../scripts/build/world/paths.mjs";
import { readPublishedAssetBytes } from "../../../../scripts/lib/publishedAsset.mjs";
import { reportFolder, sha256, writeReport } from "./harness.mjs";

// NPC conversation, quest, guide, merchant and shared popup resources.
const PANEL_FILES = /^if(?:_npc(?:talk|window)|quest\w*|store|gameguide|ggmenu|mainpopup|messagebox)\.txt$/i;
const SCOPE = "NPC conversation, quest, guide, merchant and shared confirmation/popup resources";
const FONT_ATLAS = "/assets/fonts/native-ui-font-atlas.json";
const LAYOUTS = "/assets/cif/layouts/";

// One control block in a resinfo file: name : type { properties }.
const CONTROL_BLOCK = /(\w+)\s*:\s*(\w+)\s*\{([^{}]*)\}/g;
// One property line: Key = Type, "value".
const PROPERTY = /(\w+)\s*=\s*(\w+)\s*,\s*"([^"\r\n]*)"/g;
const SCALAR_FIELDS = [ [ "FontIndex", "fontIndex" ], [ "HAlign", "hAlign" ], [ "VAlign", "vAlign" ] ];

/*
================
decodeResinfo

Retail resinfo files are UTF-16LE with a byte-order mark, or plain text.
================
*/
function decodeResinfo( bytes ) {
	const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
	return bytes.toString( utf16 ? "utf16le" : "utf8" );
}

/*
================
rect
================
*/
function rect( value ) {
	return [ value.x, value.y, value.width, value.height ];
}

/*
================
checkControl

One retail control block against its published node, field by field.
Returns the control's audited row.
================
*/
function checkControl( name, match, { section, node }, atlas ) {
	const where = `${name}/${node.name}`;
	assert.equal( node.name, match[1], `${name}: control order` );
	assert.equal( node.type, match[2], `${name}: control type` );
	const properties = Object.fromEntries( [ ...match[3].matchAll( PROPERTY ) ].map( m => [ m[1], m[3] ] ) );
	const list = key => {
		assert.ok( properties[key] !== undefined, `${where}: missing ${key}` );
		return properties[key].split( "," ).map( Number );
	};
	assert.deepEqual( rect( node.rect ), list( "Rect" ), `${where}: position/extent` );
	assert.deepEqual( rect( node.clientRect ), list( "ClientRect" ), `${where}: text insets` );
	for ( const [key, field] of SCALAR_FIELDS ) {
		assert.equal( node[field], Number( properties[key] ), `${where}: ${key}` );
	}
	const color = node.fontColor;
	assert.deepEqual( [ color.a, color.r, color.g, color.b ], list( "FontColor" ), `${where}: font color` );
	assert.equal( node.text ?? "", properties.Text, `${where}: text symbol` );
	assert.ok( atlas.fonts[node.fontIndex], `${where}: absent bitmap font` );
	return {
		section,
		name: node.name,
		type: node.type,
		rect: rect( node.rect ),
		client: rect( node.clientRect ),
		font: node.fontIndex,
		align: [ node.hAlign, node.vAlign ],
		text: node.text ?? "",
		color: list( "FontColor" )
	};
}

/*
================
auditPanel

One retail resinfo file against its published layout.
================
*/
async function auditPanel( name, defines, atlas ) {
	const bytes = await readFile( path.join( clientV150ResinfoRoot, name ) );
	const text = applyCifPreprocessor( decodeResinfo( bytes ), defines );
	const jsonBytes = await readPublishedAssetBytes( LAYOUTS + name.replace( /\.txt$/, ".json" ) );
	const layout = JSON.parse( jsonBytes );
	const nodes = layout.sections.flatMap( section => section.nodes.map( node => ({ section: section.name, node }) ) );
	const blocks = [ ...text.matchAll( CONTROL_BLOCK ) ];
	assert.equal( blocks.length, nodes.length, `${name}: section/control inventory drift` );
	return {
		name,
		sourceSha256: sha256( bytes ),
		publicationSha256: sha256( jsonBytes ),
		authoredFields: "matched",
		raster: "unverified",
		interactionBranches: "requires-native-and-live-evidence",
		controls: blocks.map( ( match, i ) => checkControl( name, match, nodes[i], atlas ) )
	};
}

/*
================
main
================
*/
async function main() {
	const names = (await readdir( clientV150ResinfoRoot )).filter( name => PANEL_FILES.test( name ) ).sort();
	const fontBytes = await readPublishedAssetBytes( FONT_ATLAS );
	const atlas = JSON.parse( fontBytes );
	const defines = await loadCifDefines();
	const defineBytes = await readFile( path.resolve( clientV150ResinfoRoot, "../config/define.txt" ) );
	const panels = [];
	for ( const name of names ) panels.push( await auditPanel( name, defines, atlas ) );
	assert.ok( panels.length > 0, "No retail panel resources discovered" );
	writeReport( reportFolder( "retail-panels" ), {
		scope: SCOPE,
		defineSha256: sha256( defineBytes ),
		fontAtlasSha256: sha256( fontBytes ),
		fontSlots: Object.fromEntries(
			Object.entries( atlas.fonts ).map( ( [key, font] ) => [
				key,
				{ recordHeight: font.recordHeight, ascent: font.ascent, descent: font.descent }
			] )
		),
		panels
	}, "authored-audit.json" );
	const controls = panels.reduce( ( n, p ) => n + p.controls.length, 0 );
	console.log(
		`Matched ${panels.length} retail resources / ${controls} controls. Raster and branch parity remain separately qualified.`
	);
}

await main();
