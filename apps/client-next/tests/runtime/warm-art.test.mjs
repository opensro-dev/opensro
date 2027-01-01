/*
===========================================================================

warm-art.test.mjs - what a phone keeps decoded of the windows that are shut

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createWarmArt } = await import( "../../src/engine/foundation/ui/warm-art.ts" );
const { nativeImage } = await import( "../../src/engine/foundation/assets/native-image-path.ts" );

const GUIDE_PICTURE = nativeImage( "Media/interface/image/eguide_trader.ddj" );
const SHUT = [
	GUIDE_PICTURE,
	nativeImage( "Media/interface/guide/gd_paper.ddj" ),
	nativeImage( "Media/interface/mall/mall_pirate_avatawindow.ddj" ),
	nativeImage( "Media/later/interface/mall/mall_back_wnd.ddj" )
];
const KEPT = [
	nativeImage( "Media/interface/ifcommon/window_all.ddj" ),
	nativeImage( "Media/interface/guide/gd_button_press.ddj" ),
	nativeImage( "Media/interface/mall/mall_button_focus.ddj" ),
	nativeImage( "Media/interface/worldmap/map/map_jangan.ddj" ),
	nativeImage( "Media/icon/icon_default.ddj" )
];

test("a desktop keeps every window's art: the same list comes back", () => {
	const paths = [ ...SHUT, ...KEPT ];
	assert.equal( createWarmArt( false )( paths ), paths );
});

test("a phone leaves the guide's and the mall's pictures for their window", () => {
	assert.deepEqual( createWarmArt( true )( [ ...SHUT, ...KEPT ] ), KEPT );
});

test("a phone's shorter list is the same one on every ask, so it can be remembered", () => {
	const warm = createWarmArt( true ), paths = [ GUIDE_PICTURE, ...KEPT ];
	assert.equal( warm( paths ), warm( paths ) );
});
