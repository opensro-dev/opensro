/*
===========================================================================

flagwar-timer-plate.test.mjs - the flag war timer's digit reading

The native painter (CIFEventTimer_UpdateDigitTextures 0x5182C0) reads
the remainder as MM:SS, one timer_<d> texture per digit. Its red
urgent tint under a minute is behind the timer's mode byte
(0x5184DD: the block runs only when +0x37D == 2), and the flag war
arms mode 1, so these tests pin plain digits at every remainder:
the full match, the last minute, the expiry instant and a remainder
past the plate's two minute digits; and where the viewport layout
(6A0BC0) places the plate, which (port-only) stands under the companion
status row the port lowered onto its native spot.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawTimerPlate } = await import( "../../src/engine/runtime/ui/hud/timer-plate.ts" );
const { flagWarTimerReading, flagWarTimerDigitTexture, timerPlateOrigin, TIMER_PLATE_TOP } = await import(
	"../../src/engine/foundation/ui/flagwar-timer-plate.ts"
);
const cos = await import( "../../src/engine/foundation/ui/cos-command.ts" );

// The plate's width and its digits' height (ginterface GDR_TIMER_WND,
// timer_<d>), and the companions a row can show.
const PLATE_WIDTH = 120, PLATE_HEIGHT = 52, ROW_ICONS = 4;
const COS_CLASSES = [
	cos.COS_CLASS_RIDING,
	cos.COS_CLASS_TRANSPORT,
	cos.COS_CLASS_PICKUP,
	cos.COS_CLASS_ATTACK,
	cos.COS_CLASS_GUILD
];

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

test("a fresh match reads 20:00", () => {
	assert.deepEqual( flagWarTimerReading( 0x124f80 ), {
		minTens: 2,
		minOnes: 0,
		secTens: 0,
		secOnes: 0
	} );
	// Sub-second remainders floor into the running second.
	assert.equal( flagWarTimerReading( 0x124f80 - 1 ).secOnes, 9 );
});

test("the last minute reads plain digits down to expiry", () => {
	assert.deepEqual( flagWarTimerReading( 60000 ), {
		minTens: 0,
		minOnes: 1,
		secTens: 0,
		secOnes: 0
	} );
	// Under a minute nothing changes but the digits: the painter's
	// red block is mode-2 only and the flag war arms mode 1.
	assert.deepEqual( flagWarTimerReading( 59999 ), {
		minTens: 0,
		minOnes: 0,
		secTens: 5,
		secOnes: 9
	} );
	assert.deepEqual( flagWarTimerReading( 5000 ), {
		minTens: 0,
		minOnes: 0,
		secTens: 0,
		secOnes: 5
	} );
	assert.equal( flagWarTimerReading( 0 ).secOnes, 0 );
	assert.equal( flagWarTimerReading( -5000 ).secOnes, 0 );
});

test("minutes clamp at the plate's two digits", () => {
	const reading = flagWarTimerReading( 100 * 60 * 1000 );
	assert.equal( reading.minTens, 9 );
	assert.equal( reading.minOnes, 9 );
});

test("each digit names its own texture", () => {
	assert.equal(
		flagWarTimerDigitTexture( 7 ),
		"/assets/images/Media_extracted/interface/timer/timer_7.texture"
	);
});

test("the plate sits beside the minimap, not at its ginterface point", () => {
	// CGInterface_LayoutWindowsForViewport 6A0BC0: screen width - 0x81 -
	// the plate's width (120, ginterface GDR_TIMER_WND), 0x44 down. On an
	// 800-wide screen the original shows the clock's left edge near x 551.
	assert.equal( timerPlateOrigin( 800, 120 )[0], 551 );
	assert.equal( timerPlateOrigin( 1366, 120 )[0], 1117 );
	// A wider plate keeps its right edge against the minimap.
	const [x] = timerPlateOrigin( 1024, 160 );
	assert.equal( x + 160, 1024 - 0x81 );
});

test("the plate stands clear under the companion status row", () => {
	// The port's row hangs under its HUD tool strip (BUG-087), over the
	// plate's native 0x44; an attack pet's icon covered the duel countdown.
	const width = 1920, [x, y] = timerPlateOrigin( width, PLATE_WIDTH );
	const plate = [ x, y, PLATE_WIDTH, PLATE_HEIGHT ];
	assert.ok( y > TIMER_PLATE_TOP, `lowered under the row: ${y}` );
	for ( const cls of COS_CLASSES ) {
		const outline = cos.cosStatusChrome( cls ).outlineSize;
		for ( let i = 0; i < ROW_ICONS; i++ ) {
			const icon = cos.cosStatusRect( width, i, cls, cos.cosStatusDesktopTop() );
			const ring = [
				icon[0] - cos.COS_STATUS_OUTLINE_MARGIN,
				icon[1] - cos.COS_STATUS_OUTLINE_MARGIN,
				outline[0],
				outline[1]
			];
			assert.ok( !overlaps( plate, icon ) && !overlaps( plate, ring ), `class ${cls} icon ${i}` );
		}
	}
});

test("the clock draws the colon and its four digits on the plate", () => {
	const names = [ "MIN_0", "MIN_1", "CENTER", "SEC_0", "SEC_1" ].map( part => `GDR_TIMER_${part}_STA` );
	const statics = layout( ...names.map( ( name, i ) => node( i, { name } ) ) );
	const window = /** @type {any} */ (node( 9, { rect: [ 0, 0, PLATE_WIDTH, PLATE_HEIGHT ] } ));
	const { calls, frame } = painted( ( frame, draw ) =>
		drawTimerPlate( frame, draw, { window, statics, remainingMs: (12 * 60 + 34) * 1000 } )
	);
	const [ox, oy] = timerPlateOrigin( frame.w, PLATE_WIDTH );
	const drawn = Object.fromEntries( calls.authoredImage.map( image => [ image.node.name, image.path ] ) );
	assert.ok( calls.authoredImage.every( image => image.ox === ox && image.oy === oy ) );
	assert.equal( calls.authoredImage.length, names.length );
	assert.deepEqual( names.map( name => drawn[name] ), [
		flagWarTimerDigitTexture( 1 ),
		flagWarTimerDigitTexture( 2 ),
		undefined,
		flagWarTimerDigitTexture( 3 ),
		flagWarTimerDigitTexture( 4 )
	] );
});
