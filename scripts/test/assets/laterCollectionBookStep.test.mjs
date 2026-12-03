/*
===========================================================================

laterCollectionBookStep.test.mjs - the build's Collection Book step

The book's data and art (#4898 slice 2): SRO_CAP110_TEMPLE turns the step
on, SRO_V1696_ROOT names its archive, and the catalogue it publishes names
every public path the step claims. These tests pin the plan and the
catalogue expansion without the archive.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import {
	laterCollectionBookImportPlan,
	laterCollectionBookPublicPaths,
	RESOURCE_BUILD_STEPS
} from "../../build/resourceBuild.mjs";

test("the switch off: the plan is the one skip line", () => {
	for (
		const env of [
			{ SRO_V1696_ROOT: "D:/v1696" },
			{ SRO_V1696_ROOT: "D:/v1696", SRO_CAP110_TEMPLE: "" },
			{ SRO_V1696_ROOT: "D:/v1696", SRO_CAP110_TEMPLE: "off" }
		]
	) {
		const plan = laterCollectionBookImportPlan( env, true );
		assert.equal( plan.run, false );
		assert.match( plan.line, /^Collection Book: skipped \(SRO_CAP110_TEMPLE is off\)/ );
	}
});

test("the switch on without a client refuses, as the talisman layer does", () => {
	assert.throws(
		() => laterCollectionBookImportPlan( { SRO_CAP110_TEMPLE: "on" }, true ),
		/SRO_CAP110_TEMPLE is on, but SRO_V1696_ROOT is not set/
	);
});

test("a configured folder without the archive refuses and names it", () => {
	assert.throws(
		() => laterCollectionBookImportPlan( { SRO_CAP110_TEMPLE: "on", SRO_V1696_ROOT: "D:/v1696" }, false ),
		/SRO_CAP110_TEMPLE is on, but D:\/v1696 holds no Media\.pk2/
	);
});

test("a configured archive with the switch on: the importer publishes it", () => {
	const plan = laterCollectionBookImportPlan( { SRO_CAP110_TEMPLE: "on", SRO_V1696_ROOT: "D:/v1696" }, true );
	assert.equal( plan.run, true );
	assert.deepEqual(
		plan.args,
		[ "scripts/content/temple_talisman_import.py", "--publish", "--v1696-root", "D:/v1696" ]
	);
});

test("the catalogue names the data file, the big icons and the underbar icon", () => {
	assert.deepEqual(
		laterCollectionBookPublicPaths( {
			imageRoot: "/assets/images/Media_extracted/",
			underbarIcon: "interface/underbar/ub_new_icon_collection.ddj",
			items: [
				{ bigIcon: "icon/item/etc/talisman_00.ddj" },
				{ bigIcon: "icon/item/etc/talisman_01.ddj" }
			]
		} ),
		[
			"/assets/data/collection-book.json",
			"/assets/images/Media_extracted/icon/item/etc/talisman_00.texture",
			"/assets/images/Media_extracted/icon/item/etc/talisman_01.texture",
			"/assets/images/Media_extracted/interface/underbar/ub_new_icon_collection.texture"
		]
	);
	assert.throws( () => laterCollectionBookPublicPaths( {} ), /no usable catalogue/ );
});

test("the step refuses with the switch on and no client", async ( t ) => {
	const savedSwitch = process.env.SRO_CAP110_TEMPLE;
	const savedRoot = process.env.SRO_V1696_ROOT;
	t.after( () => {
		if ( savedSwitch === undefined ) delete process.env.SRO_CAP110_TEMPLE;
		else process.env.SRO_CAP110_TEMPLE = savedSwitch;
		if ( savedRoot === undefined ) delete process.env.SRO_V1696_ROOT;
		else process.env.SRO_V1696_ROOT = savedRoot;
	} );
	process.env.SRO_CAP110_TEMPLE = "on";
	process.env.SRO_V1696_ROOT = "";
	await assert.rejects( () => RESOURCE_BUILD_STEPS.importLaterCollectionBook(), /SRO_V1696_ROOT is not set/ );
});

test("the step skips with the switch off and stays one printed line", async ( t ) => {
	const savedSwitch = process.env.SRO_CAP110_TEMPLE;
	const savedRoot = process.env.SRO_V1696_ROOT;
	const printed = [];
	const log = console.log;
	t.after( () => {
		console.log = log;
		if ( savedSwitch === undefined ) delete process.env.SRO_CAP110_TEMPLE;
		else process.env.SRO_CAP110_TEMPLE = savedSwitch;
		if ( savedRoot === undefined ) delete process.env.SRO_V1696_ROOT;
		else process.env.SRO_V1696_ROOT = savedRoot;
	} );
	console.log = ( ...args ) => printed.push( args.join( " " ) );
	process.env.SRO_CAP110_TEMPLE = "";
	process.env.SRO_V1696_ROOT = "D:/v1696";
	assert.deepEqual( await RESOURCE_BUILD_STEPS.importLaterCollectionBook(), { skipped: true } );
	assert.equal( printed.length, 1 );
	assert.match( printed[0], /SRO_CAP110_TEMPLE is off/ );
});
