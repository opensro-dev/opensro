/*
===========================================================================

enraged-appear-queue.test.mjs - the Enraged appearance lines take turns

Port-only, custom (SRO_SERVER_MISSIONS, Enraged Unique Hunt; owner
2026-12-12): the event's uniques appear in one tick, and the unique banner
shows their lines one after another, first in first out, each for the
native 7000 ms with its 2000 ms fade. Any other line keeps the native
rule: the latest replaces the current one at once.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createNoticeBanner } = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );
const { ENRAGED_APPEAR_KEY } = await import( "../../src/engine/foundation/gameplay/unique-notices.ts" );

/** @typedef {import("../../src/engine/foundation/gameplay/system-notices.ts").SystemNotice} SystemNotice */

/*
================
enraged

An Enraged appearance line, as unique-notices.ts decodes one.
================
*/
/** @returns {SystemNotice} */
function enraged( name, sequence ) {
	return {
		key: ENRAGED_APPEAR_KEY,
		value: 0,
		nativeType: 0,
		arguments: [ name, "Jangan" ],
		banner: true,
		sequence
	};
}

/*
================
classic

A native unique appearance line.
================
*/
/** @returns {SystemNotice} */
function classic( sequence ) {
	return {
		key: "UIIT_MSG_APPEAR_UNIC",
		value: 0,
		nativeType: 0,
		arguments: [ "Tiger Girl" ],
		banner: true,
		sequence
	};
}

/*
================
line

The banner's current line, by its first argument (the unique's name).
================
*/
function line( banner ) {
	return banner.value( () => "%s" );
}

test("Enraged lines arriving together show one after another, each for its whole time", () => {
	const banner = createNoticeBanner();
	const notices = [ enraged( "STR Tiger Girl", 1 ), enraged( "INT Tiger Girl", 2 ), enraged( "STR Uruchi", 3 ) ];
	const name = now => {
		banner.step( notices, now, true );
		return banner.alpha() > 0 ? line( banner ) : "";
	};
	assert.equal( name( 0 ), "STR Tiger Girl", "the first in shows first" );
	assert.equal( name( 6900 ), "STR Tiger Girl", "still fading" );
	assert.equal( name( 7000 ), "INT Tiger Girl", "the next takes over once the first is gone" );
	assert.equal( banner.alpha(), 1, "and starts opaque" );
	assert.equal( name( 13900 ), "INT Tiger Girl" );
	assert.equal( name( 14000 ), "STR Uruchi" );
	assert.equal( name( 21000 ), "", "the queue is empty" );
});

test("a native line still replaces at once, and the waiting Enraged lines follow it", () => {
	const banner = createNoticeBanner();
	const notices = [ enraged( "STR Tiger Girl", 1 ), enraged( "INT Tiger Girl", 2 ) ];
	banner.step( notices, 0, true );
	notices.push( classic( 3 ) );
	banner.step( notices, 1000, true );
	assert.equal( line( banner ), "Tiger Girl", "the native line replaces the Enraged one" );
	banner.step( notices, 8000, true );
	assert.equal( line( banner ), "INT Tiger Girl", "the waiting Enraged line follows" );
});

test("native lines keep replacing each other", () => {
	const banner = createNoticeBanner();
	banner.step( [ classic( 1 ), { ...classic( 2 ), arguments: [ "Uruchi" ] } ], 0, true );
	assert.equal( line( banner ), "Uruchi", "the latest wins" );
	assert.equal( banner.alpha(), 1 );
});

test("reset drops the waiting lines", () => {
	const banner = createNoticeBanner();
	banner.step( [ enraged( "STR Tiger Girl", 1 ), enraged( "INT Tiger Girl", 2 ) ], 0, true );
	banner.reset();
	banner.step( [], 0, true );
	banner.step( [], 8000, true );
	assert.equal( banner.alpha(), 0 );
});
