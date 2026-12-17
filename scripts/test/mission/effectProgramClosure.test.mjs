import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
	collectNativeExecutableEffectReferences,
	collectModelParticleReferences
} from "../../build/effects/buildEffectPrograms.mjs";
import {
	HWAN_EFFECTS_WITHOUT_SERVICE,
	parseSkillAniSet,
	readSkillEffectSourceText
} from "../../build/char/parseSkillEffect.mjs";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { gameRoot } from "../../build/world/paths.mjs";
import { isQinShiTombSkillEffectName, qinshiTombEnabled } from "../../build/shared/qinshiTomb.mjs";
import { blueBerserkVisualsEnabled } from "../../build/shared/levelCap.mjs";
import { readPublishedAssetJson } from "../../lib/publishedAsset.mjs";
import { readEffectCatalogSync, readEffectIndexSync } from "../../lib/effectCatalog.mjs";

const EFFECT_RECORDS_PATH = "/assets/skill/effectRecords.json";

function normalizeEffectPath( value ) {
	return String( value ?? "" ).trim().replaceAll( "\\", "/" ).replace( /^\/+/, "" ).toLowerCase();
}

function collectRecordEffectPaths( records ) {
	const paths = new Set();
	const add = ( value ) => {
		const normalized = normalizeEffectPath( value );
		if ( normalized.endsWith( ".efp" ) ) paths.add( normalized );
	};

	for ( const record of Object.values( records ) ) {
		add( record.damageEffectPath );
		add( record.criticalDamageEffectPath );
		add( record.arrowTrailEffectPath );
		add( record.arrowForceEffectPath );
		for ( const stage of record.authoredStages ?? [] ) {
			add( stage.objectResourcePath );
			add( stage.secondaryObjectPath );
		}
	}
	return [ ...paths ].sort();
}

function catalogResolves( path, catalog ) {
	// A variant build publishes an added effect with a closure gap as unavailable.
	if ( catalog.effects[path] || catalog.closureGaps?.effects?.[path] ) return true;
	const basename = path.split( "/" ).at( -1 ) ?? path;
	return (catalog.effects[basename] !== undefined || catalog.closureGaps?.effects?.[basename] !== undefined) &&
		catalog.ambiguousEffectAliases?.[basename] === undefined;
}

test("every generated skill-effect EFP reaches the generated GPU program catalog", async () => {
	const [records, catalog] = await Promise.all( [
		readPublishedAssetJson( EFFECT_RECORDS_PATH ),
		readEffectCatalogSync()
	] );
	const references = collectRecordEffectPaths( records );
	const unresolved = references.filter( ( path ) => !catalogResolves( path, catalog ) );

	assert.ok( references.length > 600, "the complete textdata/skilleffect EFP closure was not scanned" );
	assert.deepEqual( unresolved, [] );
	// readEffectIndexSync refuses any layout but the published one.
	assert.match( readEffectIndexSync().source, /native reachable CIDecoSkillRecord EFP closure/ );
	assert.ok( catalog.effects["system/system_levelup.efp"], "SYSTEM_LEVELUP has no GPU program" );
});

test("every runtime-reachable EFP is mandatory source, never tolerated debt", async () => {
	const catalog = readEffectCatalogSync();
	assert.deepEqual( catalog.missingEffects, [] );
});

test("published stage models retain every native particle modifier and its EFP dependency", async () => {
	const [records, catalog, manifest] = await Promise.all( [
		readPublishedAssetJson( EFFECT_RECORDS_PATH ),
		readEffectCatalogSync(),
		readPublishedAssetJson( "/assets/skillfx/manifest.json" )
	] );
	const references = collectModelParticleReferences( records );
	assert.ok( references.length > 10 );
	assert.deepEqual( catalog.reachability.modelParticleReferences, references );
	for ( const { modelPath, effectPath } of references ) {
		assert.ok( catalogResolves( effectPath, catalog ), `${modelPath}: ${effectPath} missing from program catalog` );
		assert.ok(
			manifest.models[modelPath]?.particleModifiers.some( modifier =>
				modifier.entries.some( entry => normalizeEffectPath( entry.effectPath ) === effectPath )
			),
			`${modelPath}: particle attachment lost during GLB export`
		);
	}
});

test("direct executable EFP literals are discovered from retail instead of hand-carried", async () => {
	const catalog = readEffectCatalogSync();
	const executableReferences = collectNativeExecutableEffectReferences(
		path.join( gameRoot, "SRO_Client.exe" )
	);
	assert.ok( executableReferences.length > 0 );
	assert.deepEqual(
		catalog.reachability?.nativeExecutableReferences,
		executableReferences
	);
	for ( const effectPath of executableReferences ) {
		assert.ok( catalogResolves( effectPath, catalog ), `${effectPath} executable literal is not compiled` );
	}
});

test("skillaniset2 Service=0 authoring rows never cross into runtime records", async () => {
	const skillEffectPath = `${TEXTDATA_FOLDER}/skilleffect.txt`;
	const disabledNames = new Set();
	let inVersionedAnimationSection = false;
	for ( const line of readSkillEffectSourceText( skillEffectPath ).split( /\r?\n/ ) ) {
		if ( line.startsWith( "#section" ) ) {
			inVersionedAnimationSection = /^#section\s+skillaniset2\b/i.test( line );
			continue;
		}
		if ( !inVersionedAnimationSection || !line || line.startsWith( "//" ) ) continue;
		const columns = line.split( "\t" );
		if ( String( columns[0] ?? "" ).trim() !== "1" && columns[2] ) {
			disabledNames.add( columns[2] );
		}
	}

	assert.ok( disabledNames.size > 0, "fixture has no disabled versioned animation rows" );
	const activeAnimationSets = parseSkillAniSet( skillEffectPath );
	// Port-only carve-out, by design: retail ships the Qin-Shi tomb
	// skillaniset2 rows with Service=0, and parseSkillAniSet admits exactly
	// that family when SRO_QINSHI_TOMB is on (parseSkillEffect.mjs:268-275).
	// The Blue Berserk rows (HWAN_EFFECTS_WITHOUT_SERVICE, port-only, #3869)
	// cross while the shard runs the cap-110 expansion (#4466). Those rows
	// cross on purpose; every other disabled row stays gated.
	const carvedOut = name => HWAN_EFFECTS_WITHOUT_SERVICE.has( name ) || isQinShiTombSkillEffectName( name );
	const admittedFamily = [ ...disabledNames ].filter( ( name ) =>
		HWAN_EFFECTS_WITHOUT_SERVICE.has( name ) && blueBerserkVisualsEnabled() ||
		qinshiTombEnabled() && isQinShiTombSkillEffectName( name )
	).sort();
	for ( const name of disabledNames ) {
		if ( carvedOut( name ) ) continue;
		assert.equal( activeAnimationSets.has( name ), false, `${name} ignored its native Service gate` );
	}
	assert.deepEqual(
		[ ...disabledNames ].filter( ( name ) => activeAnimationSets.has( name ) ).sort(),
		admittedFamily,
		"the admitted Service=0 rows are exactly the Blue Berserk rows and, with the tomb on, the tomb family"
	);

	const records = await readPublishedAssetJson( EFFECT_RECORDS_PATH );
	for ( const record of Object.values( records ) ) {
		if ( carvedOut( record.animBaseName ) ) continue;
		assert.equal(
			disabledNames.has( record.animBaseName ),
			false,
			`${record.animBaseName} crossed from disabled authoring into the runtime table`
		);
	}
});

test("stationary skill objects authored as EFP resources reach the program catalog", async () => {
	const [catalog, manifest] = await Promise.all( [
		readEffectCatalogSync(),
		readPublishedAssetJson( "/assets/skillfx/manifest.json" )
	] );
	const effects = [
		...new Set(
			Object.values( manifest.objects ?? {} )
				.filter( ( resource ) => resource.kind === "effect" )
				.map( ( resource ) => normalizeEffectPath( resource.path ) )
		)
	].sort();
	assert.ok(
		effects.includes( "skill/europe/wizard_fire_trap_creation.efp" ),
		"Fire Trap object resource not scanned"
	);
	for ( const effectPath of effects ) {
		assert.ok( catalogResolves( effectPath, catalog ), `${effectPath} skill object has no GPU program` );
	}
});
