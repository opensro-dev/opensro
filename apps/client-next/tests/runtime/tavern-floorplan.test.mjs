import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { innPoint, innClip } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );

test("the public aisle, bartender lane and kitchen entrance are open without crossing furniture", () => {
	for (
		const [x, z, u, v] of [
			[ -68, -15, 22, -15 ],
			[ -53, -15, -53, -24.6 ],
			[ -53, -24.6, -26, -24.6 ],
			[ 47.5, -12, 47.5, -27.4 ],
			[ 47.5, -27.4, 37, -27.4 ]
		]
	) {
		const goal = innPoint( u, v, 230 );
		assert.deepEqual( innClip( innPoint( x, z, 230 ), goal ), goal );
	}
	for (
		const [x, z, u, v] of [
			[ -30, -19, -30, -24.6 ],
			[ -30, -24.6, -30, -30 ],
			[ -30, -24.6, -17, -24.6 ],
			[ 43, -27, 43, -24 ],
			[ 48, -27, 48, -31 ]
		]
	) {
		const goal = innPoint( u, v, 230 );
		assert.notDeepEqual( innClip( innPoint( x, z, 230 ), goal ), goal );
	}
});
