/*
===========================================================================

minimapArtCoverage.test.mjs - retail minimap coverage refuses incomplete
conversion

retailMinimapArt compares the published tiles against the retail tree's
ddj inventory: every retail tile must have converted art, and no
converted tile may lack a retail source. The inventory comes from the
game tree (#5138), so the cases run through an overlay-only tree laid
by the world fixture.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";

import { retailMinimapArt } from "../../build/world/assets/copyMissionMinimapTileImages.mjs";
import { withGameTree } from "../world/gameFiles.mjs";

test("retail coverage refuses absent conversion and foreign converted art", async () => {
	await withGameTree( { "Media/minimap/10x20.ddj": "source" }, async () => {
		const tile = { publicPath: "/assets/images/Media_extracted/minimap/10x20.texture" };

		assert.deepEqual( await retailMinimapArt( [ tile ] ), [ tile.publicPath ] );
		await assert.rejects( retailMinimapArt( [] ), /conversion missing/ );
		await assert.rejects(
			retailMinimapArt( [
				tile,
				{ publicPath: "/assets/images/Media_extracted/minimap/10x21.texture" }
			] ),
			/no retail source/
		);
	} );
});
