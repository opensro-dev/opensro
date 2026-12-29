/*
===========================================================================

party-settings-launcher.test.mjs - Set leaves an open settings box alone

The Party window's Set button opens the settings box. While the box was
open the button behind it still answered, and a second press put back the
saved rules over the ones just picked.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { OFF } from "../helpers/experimental-off.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { topmostControlAt } = await import( "../../src/engine/foundation/ui/hit-test.ts" );

const LAUNCHER = "party-settings";
const EXP_SHARE = "party-setting:1:0";
const STEP_MS = 50;
// Enough steps for the later skin's layout to arrive.
const OPEN_STEPS = 80;
const PRESS_STEPS = 10;

for ( const v1696Interface of [ false, true ] ) {
	for ( const flexibleGameWindows of [ false, true ] ) {
		test(`a second Set keeps the picked rules: later skin ${v1696Interface}, movable ${flexibleGameWindows}`, t => {
			const f = uiFixture();
			t.after( () => f.dispose() );
			let now = 0;
			const steps = count => {
				for ( let i = 0; i < count; i++ ) f.ui.step( f.state, now += STEP_MS );
				return f.presented()?.controls ?? [];
			};
			const press = id => {
				f.ui.event( { kind: "activate", id } );
				return steps( PRESS_STEPS );
			};
			const picked = controls => controls.find( c => c.id === EXP_SHARE )?.selected;
			f.ui.event( { kind: "experimental-preferences", value: { ...OFF, v1696Interface, flexibleGameWindows } } );
			steps( OPEN_STEPS );
			f.ui.event( { kind: "activate", id: "open-window:Party" } );
			const launcher = steps( OPEN_STEPS ).find( c => c.id === LAUNCHER );
			assert.ok( launcher );
			assert.equal( picked( press( LAUNCHER ) ), false );
			const open = press( EXP_SHARE );
			assert.equal( picked( open ), true );
			const [x, y, w, h] = launcher.rect;
			const hit = topmostControlAt( open, x + w / 2, y + h / 2 )?.id;
			assert.equal( hit, flexibleGameWindows ? LAUNCHER : undefined, "a modal box covers the button" );
			assert.equal( picked( press( LAUNCHER ) ), true, "the picked rule stays" );
		});
	}
}
