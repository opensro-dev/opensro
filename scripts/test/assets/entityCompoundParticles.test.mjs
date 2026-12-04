/*
===========================================================================

entityCompoundParticles.test.mjs - entity readers take a .cpd entity

The npc manifest carries a compound model once the tomb flamemaster is on
the roster (#2024): res/char/china/shinmu.cpd. The effect builder used to
read every npc model as a BSR and stopped the asset build on it. These
tests read the retail compound through its branches, with and without
the tomb posture that supplies the degree-9 stand-ins. The modifier
refresh (publishEntityBsrModifiers) reads a compound's body branch, the
BSR the npc builder bakes into a compound row.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { dataAssetExists } from "../../build/shared/jmxAssetIO.mjs";
import { entitySource } from "../../build/char/publishEntityBsrModifiers.mjs";
import { collectEntityParticleReferences, readEntityModel } from "../../build/effects/buildEffectPrograms.mjs";

const SHINMU = "res/char/china/shinmu.cpd";
// A shinmu branch the v1.150 archive lacks (a degree-10 item).
const ABSENT_BRANCH = "res/item/china/man_item/heavy_10_aa.bsr";
const HAIR_PARTICLES = 1;
const SHINMU_BODY = "res/char/china/chinaman_warrior.bsr";
// The switches behind the tomb combat posture (qinshiTomb.mjs).
const POSTURE_ENV = [ "SRO_QINSHI_TOMB", "SRO_SOOK_SURVIVAL_ARENA" ];

/*
================
withTomb

Runs body with the tomb combat posture set to value, restoring it
afterwards. The degree-9 stand-in follows qinshiTombCombatEnabled: the
tomb OR the Sook arena, which the shard deploys on. So "off" pins both,
or the shard's arena keeps the stand-in and the refusal never fires.
================
*/
function withTomb( value, body ) {
	const previous = POSTURE_ENV.map( ( name ) => process.env[name] );
	for ( const name of POSTURE_ENV ) process.env[name] = value;
	try {
		return body();
	} finally {
		POSTURE_ENV.forEach( ( name, index ) => {
			if ( previous[index] === undefined ) delete process.env[name];
			else process.env[name] = previous[index];
		} );
	}
}

/*
================
compound entity joins its branches' modifiers
================
*/
test("a compound entity joins its branches' particle modifiers", () => {
	const model = withTomb( "on", () => readEntityModel( SHINMU ) );
	// Only the hwan hair branch authors a particle; the body and the
	// degree-9 stand-ins author none.
	assert.equal( model.particleModifiers.length, HAIR_PARTICLES );
	for ( const modifier of model.particleModifiers ) {
		for ( const entry of modifier.entries ) {
			assert.match( entry.effectPath, /\.efp$/i );
		}
	}
});

/*
================
compound entity without the tomb refuses its absent branches
================
*/
test("a compound entity refuses a branch v1.150 lacks when the tomb is off", () => {
	// The tree is injected: a variant that imports later-client degree-10
	// items ships this branch, and then reading it is right. The rule under
	// test is the refusal when the branch is absent.
	const v150 = gamePath => gamePath !== ABSENT_BRANCH && dataAssetExists( gamePath );
	assert.throws(
		() => withTomb( "off", () => readEntityModel( SHINMU, undefined, v150 ) ),
		/compound branch absent: res\/item\/china\/man_item\/heavy_10_aa\.bsr/
	);
});

/*
================
npc manifest with a compound collects its references
================
*/
test("the npc manifest's compound row yields references instead of stopping the build", () => {
	const manifests = {
		itemdrop: { models: {} },
		npc: { models: { "char/china/shinmu.cpd": { bsr: SHINMU } } },
		skillfx: { models: {} }
	};
	const references = withTomb( "on", () => collectEntityParticleReferences( ( domain ) => manifests[domain] ) );
	assert.ok( references.length > 0 );
	for ( const reference of references ) {
		assert.equal( reference.domain, "npc" );
		assert.equal( reference.modelPath, SHINMU );
	}
});

/*
================
modifier refresh reads a compound's body branch
================
*/
test("the modifier refresh reads a compound entity through its body branch", async () => {
	const source = await entitySource( SHINMU );
	assert.equal( source.path, SHINMU_BODY );
	assert.equal( source.buffer.subarray( 0, 12 ).toString( "latin1" ), "JMXVRES 0109" );
});
