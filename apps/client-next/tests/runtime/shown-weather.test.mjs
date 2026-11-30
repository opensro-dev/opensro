/*
===========================================================================

shown-weather.test.mjs - Experimental > Hide weather

Off, the renderer is handed the server's weather unchanged (the native
frame). On, every weather is drawn clear, a character's own rain too, and
an unpresented world stays unpresented.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { shownWeather } = await import( "../../src/engine/foundation/rendering/shown-weather.ts" );
const { experimentalOptions, experimentalVideo } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);

const CLEAR = { mode: 1, amount: 0 };
/** @type {import("../../src/engine/foundation/gameplay/weather.ts").WeatherOptions[]} */
const WEATHERS = [
	{ mode: 1, amount: 0 },
	{ mode: 2, amount: 120 },
	{ mode: 3, amount: 255 },
	{ mode: 1, amount: 0, eventRain: true },
	{ mode: 3, amount: 40, eventRain: true }
];

/*
================
Off
================
*/
test("with the option off the weather reaches the renderer unchanged", () => {
	const hidden = experimentalVideo( experimentalOptions() ).hideWeather;
	assert.equal( hidden, false );
	for ( const weather of WEATHERS ) {
		assert.equal( shownWeather( weather, hidden ), weather );
	}
	assert.equal( shownWeather( null, hidden ), null );
});

/*
================
On
================
*/
test("with the option on rain, snow and a character's own rain are drawn clear", () => {
	const hidden = experimentalVideo( experimentalOptions( { hideWeather: true } ) ).hideWeather;
	assert.equal( hidden, true );
	for ( const weather of WEATHERS ) {
		const shown = shownWeather( weather, hidden );
		assert.deepEqual( shown, CLEAR, JSON.stringify( weather ) );
		assert.equal( shown?.eventRain, undefined );
	}
	// No world presented: nothing to draw either way.
	assert.equal( shownWeather( null, hidden ), null );
});

/*
================
Saved values
================
*/
test("only an explicit true hides the weather", () => {
	for (
		const value of [ undefined, null, {}, { hideWeather: 1 }, { hideWeather: "true" }, { hideWeather: false } ]
	) {
		assert.equal( experimentalOptions( value ).hideWeather, false, JSON.stringify( value ) );
	}
});
