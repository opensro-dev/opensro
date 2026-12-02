/*
===========================================================================

assetStepCommand.test.mjs - assets:step refuses what it cannot run alone

assets:step (scripts/build/assetCommands.mjs step) runs one producer of the
full build by its RESOURCE_BUILD_STEPS name, in place of the producers' own
standalone mains. These pin its refusals, each raised by the argument check
before the generated-assets lock is taken, so none of them writes anything.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { runAssetCommand } from "../../build/assetCommands.mjs";

test("an unknown step is refused with the known names", async () => {
	await assert.rejects(
		runAssetCommand( "step", [ "noSuchStep" ] ),
		/Unknown resource step "noSuchStep"\. Known: .*buildSkillDataAsset/
	);
});

test("a step that takes another step's output runs only in the full build", async () => {
	await assert.rejects(
		runAssetCommand( "step", [ "buildTitleWorldRegionResources" ] ),
		/takes another step's output/
	);
});

test("an option the steps do not take is refused", async () => {
	await assert.rejects(
		runAssetCommand( "step", [ "buildSkillDataAsset", "--bogus" ] ),
		/Unknown step option --bogus/
	);
});

test("a missing step name is refused", async () => {
	await assert.rejects( runAssetCommand( "step", [] ), /Unknown resource step ""/ );
});
