/*
===========================================================================
inn-badges.mjs - Draw the Black Gull brass and enamel medallions.

Artwork is in a 24 unit design grid, centred at the origin. Render at
double resolution with sixteen coverage samples per texel. Store in the
same NTX1 BGRA format as the client's uncompressed interface artwork.
===========================================================================
*/
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { withGeneratedAssetsLock } from "../../../../scripts/lib/rebuildLock.mjs";
import { imagePackGroup } from "../../../../scripts/build/assetPackOwnership.mjs";
import { PACK_INDEX_PATH, refreshPackGroups } from "../../../../scripts/build/shared/packGroupRefresh.mjs";
import { join } from "node:path";
import { CLIENT_PUBLIC_ROOT } from "../../../../scripts/lib/generatedRoot.mjs";
const output = join( CLIENT_PUBLIC_ROOT, "assets", "black-gull-badges" );
mkdirSync( output, { recursive: true } );
const radius = Math.hypot, a = Math.abs;
const disk = ( x, y, r ) => x * x + y * y <= r * r;
const ring = ( x, y, r, w ) => a( radius( x, y ) - r ) <= w / 2;
const bar = ( x, y, w, h ) => a( x ) <= w / 2 && a( y ) <= h / 2;
const line = ( x, y, u, v, s, t, w = 1.6 ) => {
	const dx = s - u, dy = t - v;
	const k = Math.max( 0, Math.min( 1, ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy) ) );
	return disk( x - u - dx * k, y - v - dy * k, w / 2 );
};
const stair = ( x, y ) =>
	line( x, y, -6, 5, -2, 5 ) || line( x, y, -2, 5, -2, 2 ) || line( x, y, -2, 2, 2, 2 ) ||
	line( x, y, 2, 2, 2, -1 ) || line( x, y, 2, -1, 6, -1 ) || line( x, y, -6, .2, 0, -5.8 ) ||
	line( x, y, 0, -5.8, -3.6, -5.8 ) || line( x, y, 0, -5.8, 0, -2.2 );
const glyphs = {
	seat: ( x, y ) =>
		bar( x, y + 3.8, 11, 3.8 ) || bar( x, y - .8, 14, 2.1 ) || bar( a( x ) - 4.5, y - 3.5, 2, 4.7 ) ||
		bar( a( x ) - 4, y + 1.6, 1.5, 3 ),
	food: ( x, y ) =>
		y >= 0 && y < 5.2 && disk( x, y + 1, 7 ) || bar( x, y - 6, 6, 1.2 ) ||
		y < -1.6 && y > -5.8 && a( a( x - .52 * Math.sin( 1.3 * y ) ) - 3.5 ) < .76 ||
		y < -1.6 && y > -7 && a( x - .52 * Math.sin( 1.3 * y ) ) < .76,
	bell: ( x, y ) => bar( x, y - 4.9, 14, 1.7 ) || y < 3.1 && disk( x, y - 2.7, 6 ) || disk( x, y + 5, 1.7 ),
	target: ( x, y ) =>
		disk( x, y, 1.7 ) || ring( x, y, 4.1, 1.3 ) || ring( x, y, 6.9, 1.4 ) || line( x, y, .4, -.4, 6, -6, 1.4 ) ||
		bar( x - 5.8, y + 5.8, 2, 2 ),
	up: stair,
	down: ( x, y ) => stair( -x, -y ),
	door: ( x, y ) =>
		bar( x, y + 5.6, 11.8, 1.7 ) || bar( a( x ) - 4.7, y, 1.6, 12 ) || bar( x, y - 6, 13, 1.6 ) ||
		(x > -3.4 && x < 1.6 && a( y ) < 4.4 - x * .23 && !disk( x - .2, y, .87 )),
	music: ( x, y ) =>
		bar( x - 1, y + 4.4 + x * .24, 9, 2.7 ) || bar( x + 2.7, y + .1, 1.6, 8.4 ) ||
		bar( x - 4.9, y + 1.8, 1.6, 8.4 ) || disk( (x + 4.3) * .84, y - 4, 2.2 ) ||
		disk( (x - 3.3) * .84, y - 2.2, 2.2 ),
	flower: ( x, y ) =>
		disk( x, y, 1.6 ) || [ 0, 1, 2, 3, 4, 5 ].some( i => {
			const t = i * Math.PI / 3;
			return disk(
				x * Math.cos( t ) + y * Math.sin( t ),
				(y * Math.cos( t ) - x * Math.sin( t ) - 4.9) * .74,
				2
			);
		} ),
	cup: ( x, y ) =>
		bar( x + 1.3, y - 1.6, 8.3, 8.3 ) || bar( x + 1.3, y + 4.5, 9.3, 2 ) || ring( x - 3.1, y - .5, 3.2, 1.7 ),
	anchor: ( x, y ) =>
		ring( x, y + 4.8, 2, 1.55 ) || bar( x, y - 2, 1.8, 10 ) || bar( x, y + 1.6, 8.4, 1.55 ) ||
		y > 1 && ring( x, y, 6.4, 1.8 ) || line( a( x ), y, 6.5, .4, 4.6, 2.6, 1.5 ),
	helm: ( x, y ) =>
		ring( x, y, 5.1, 1.6 ) || disk( x, y, 2 ) ||
		disk( x, y, 7.6 ) && (a( x ) < .68 || a( y ) < .68 || a( a( x ) - a( y ) ) < .94),
	ship: ( x, y ) =>
		y >= 2.2 && y <= 5.7 && a( x ) < 9.2 - y * .8 || bar( x, y + 2, 1.35, 10 ) ||
		y <= .6 && y >= -6.3 && a( x ) > 1.5 && a( x ) < 6 + y * .65
};
const mix = ( lo, hi, k ) => lo.map( ( v, i ) => v + (hi[i] - v) * Math.max( 0, Math.min( 1, k ) ) );
/*
================
sample
================
*/
function sample( glyph, x, y, hot, red ) {
	const r = radius( x, y );
	if ( r > 11.8 ) return [ 0, 0, 0, 0 ];
	if ( r > 10.9 ) return [ 20, 10, 5, 205 ];
	const glint = .56 - .025 * x - .046 * y + .22 * Math.sin( 4 * Math.atan2( y, x ) );
	if ( r > 9.3 ) {
		return [ ...mix( hot ? [ 217, 143, 45 ] : [ 139, 77, 27 ], [ 255, 245, 181 ], glint + (hot ? .3 : 0) ), 255 ];
	}
	if ( r > 8.6 ) return [ 57, 30, 13, 255 ];
	if ( r > 8.2 ) return [ 215, 159, 74, 255 ];
	if ( glyph( x, y ) ) {
		return [ ...mix( hot ? [ 255, 207, 95 ] : [ 238, 166, 64 ], [ 255, 255, 219 ], .65 - y * .085 ), 255 ];
	}
	if ( glyph( x, y - .76 ) ) return [ 13, 8, 7, 255 ];
	const k = 1 - radius( x + 2, y + 5 ) / 15;
	return [
		...(hot ?
			mix( [ 56, 17, 13 ], [ 174, 67, 23 ], k ) :
			red ?
			mix( [ 40, 9, 22 ], [ 128, 35, 52 ], k ) :
			mix( [ 9, 17, 23 ], [ 30, 75, 77 ], k )),
		255
	];
}
/*
================
texture
================
*/
function texture( name, glyph, hot ) {
	const width = 48;
	const bytes = Buffer.alloc( 20 + width * width * 4 );
	[ 0x3158544e, width, width, 21, 1 ].forEach( ( v, i ) => bytes.writeUInt32LE( v, 4 * i ) );
	for ( let j = 0; j < width; j++ ) {
		for ( let i = 0; i < width; i++ ) {
			let a = 0, r = 0, g = 0, b = 0;
			for ( let v = 0; v < 4; v++ ) {
				for ( let u = 0; u < 4; u++ ) {
					const [R, G, B, A] = sample(
						glyph,
						(4 * i + u + .5) / 8 - 12,
						(4 * j + v + .5) / 8 - 12,
						hot,
						name === "flower" || name === "target"
					);
					r += R * A;
					g += G * A;
					b += B * A;
					a += A;
				}
			}
			if ( a ) bytes.set( [ b / a, g / a, r / a, a / 16 ].map( Math.round ), 20 + 4 * (j * width + i) );
		}
	}
	writeFileSync( join( output, name + (hot ? "-lit" : "") + ".texture" ), bytes );
}
// The HUD loads textures through the pack index, unlike the streamed meshes.
await withGeneratedAssetsLock( "Black Gull interaction icons", async () => {
	const files = [];
	for ( const [name, glyph] of Object.entries( glyphs ) ) {
		for ( const hot of [ false, true ] ) {
			texture( name, glyph, hot );
			files.push( "/assets/black-gull-badges/" + name + (hot ? "-lit" : "") + ".texture" );
		}
	}
	if ( existsSync( PACK_INDEX_PATH ) ) {
		await refreshPackGroups( {
			name: "black-gull-badges",
			deltas: [ { groupName: imagePackGroup( files[0] ), files } ]
		} );
	}
} );
