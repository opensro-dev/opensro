/*
===========================================================================

stretch-raster.mjs - checks the outer border against the retail geometry
and published source pixels, independently of the scene's stretchRing.

===========================================================================
*/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const oracle = JSON.parse(
	readFileSync( new URL( "../fixtures/native/native-menu-geometry.json", import.meta.url ), "utf8" )
);
const MIN_SAMPLES = 20;
const RASTER = {
	border: 2, // later controls can cover the inside of the ring
	gamma: 2.2, // ui-quads averages in linear light
	opaque: 255,
	channels: 4,
	rgb: [ 0, 1, 2 ],
	tolerance: 1,
	maxDifferences: 8
};

/*
================
readBorders

Runs in the browser so screenshot and source use the same canvas decoder.
================
*/
async function readBorders( { png, cases, parts, uvs, foreground, raster } ) {
	const { publishedBitmap } = await import( "/tests/browser/published-bitmap.mjs" );
	const shot = await createImageBitmap(
		new Blob( [ Uint8Array.from( atob( png ), c => c.charCodeAt( 0 ) ) ], { type: "image/png" } )
	);
	const actual = pixels( shot );

	/*
	================
	pixels
	================
	*/
	function pixels( bitmap ) {
		const canvas = new OffscreenCanvas( bitmap.width, bitmap.height ), ctx = canvas.getContext( "2d" );
		if ( !ctx ) throw Error( "2D canvas unavailable" );
		ctx.drawImage( bitmap, 0, 0 );
		bitmap.close();
		return ctx.getImageData( 0, 0, canvas.width, canvas.height );
	}

	/*
	================
	borderColor

Only the length stretches. Count coverage in integer units of 1/length
of a source texel. A pixel straddling a boundary takes both colours,
including exact half-way ties. Transparent texels depend on the scene.
	================
	*/
	function borderColor( tile, column, along, length ) {
		const start = along * tile.height, end = start + tile.height;
		const first = Math.floor( start / length ), last = Math.ceil( end / length ) - 1;
		const a = (first * tile.width + column) * raster.channels;
		const b = (last * tile.width + column) * raster.channels;
		const alpha = raster.channels - 1;
		if ( tile.data[a + alpha] !== raster.opaque || tile.data[b + alpha] !== raster.opaque ) return null;
		if ( a === b ) return raster.rgb.map( c => tile.data[a + c] );
		const weight = ((first + 1) * length - start) / tile.height;
		return raster.rgb.map( c => {
			const linear = weight * tile.data[a + c] ** raster.gamma + (1 - weight) * tile.data[b + c] ** raster.gamma;
			return Math.round( linear ** (1 / raster.gamma) );
		} );
	}

	/*
	================
	checkPixel
	================
	*/
	function checkPixel( part, px, py ) {
		const { row, tile, i, turned, length, result } = part;
		const [rx, ry] = row.quads[i];
		const dx = rx + px - row.rect[0], dy = ry + py - row.rect[1];
		if ( Math.min( dx, dy, row.rect[2] - 1 - dx, row.rect[3] - 1 - dy ) >= raster.border ) return;
		const x = rx + px + row.origin[0], y = ry + py + row.origin[1];
		if ( foreground.some( ( [gx, gy, gw, gh] ) => x >= gx && x < gx + gw && y >= gy && y < gy + gh ) ) return;
		const expected = borderColor( tile, turned ? py : px, turned ? length - 1 - px : py, length );
		if ( !expected ) return;
		const dst = (y * actual.width + x) * raster.channels;
		const color = raster.rgb.map( c => actual.data[dst + c] );
		result.compared++;
		if ( color.every( ( value, c ) => Math.abs( value - expected[c] ) <= raster.tolerance ) ) return;
		result.mismatched++;
		if ( result.differences.length < raster.maxDifferences ) {
			result.differences.push( { part: i, x, y, actual: color, expected } );
		}
	}

	/*
	================
	checkPart

Retail UVs are upright or a quarter turn on the horizontal strips.
	================
	*/
	async function checkPart( row, i, result ) {
		const tile = pixels( await publishedBitmap( row.prefix + parts[i] + ".texture" ) );
		const [, , w, h] = row.quads[i];
		const turned = uvs[i][0][1] === 1, length = turned ? w : h;
		if ( (turned ? h : w) !== tile.width || length < tile.height ) throw Error( "Unexpected border scale" );
		const part = { row, tile, i, turned, length, result };
		for ( let py = 0; py < h; py++ ) {
			for ( let px = 0; px < w; px++ ) checkPixel( part, px, py );
		}
	}

	const results = [];
	for ( const row of cases ) {
		const result = { id: row.id, compared: 0, mismatched: 0, differences: [] };
		for ( const i of parts.keys() ) await checkPart( row, i, result );
		results.push( result );
	}
	return results;
}

/*
================
assertNativeStretchRaster
================
*/
export async function assertNativeStretchRaster( page, png, windows, foreground = [] ) {
	const cases = windows.map( ( { id, origin } ) => {
		const row = oracle.cases.find( row => row.id === id );
		assert.ok( row, id );
		return { ...row, origin };
	} );
	const result = await page.evaluate( readBorders, {
		png: png.toString( "base64" ),
		cases,
		parts: oracle.textureInstaller.parts,
		uvs: oracle.uvs,
		foreground,
		raster: RASTER
	} );
	for ( const row of result ) {
		assert.ok( row.compared > MIN_SAMPLES, row.id + " opaque raster samples" );
		assert.equal( row.mismatched, 0, JSON.stringify( row ) );
	}
	return result;
}
