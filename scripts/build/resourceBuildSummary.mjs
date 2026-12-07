/*
===========================================================================

resourceBuildSummary.mjs - the lines a full resource build prints

formatResourceBuildSummary turns buildSroResources' results into the CLI's
summary (build_sro_resources.mjs). Split from resourceBuild.mjs on
2026-12-02: how a build's results read is not how the build runs (#5087).

===========================================================================
*/
import { formatOptimizationSummary } from "./jsonAssetCompression.mjs";
import { formatWasteLines } from "./graph/wasteReport.mjs";

/*
================
formatResourceBuildSummary

The lines the CLI prints after a build, from buildSroResources' results.
================
*/
export function formatResourceBuildSummary( results ) {
	const {
		stepTimings,
		fontCatalog,
		cifResult,
		textCatalog,
		zoneNameCatalog,
		regionCodeCatalog,
		titleResources,
		titleManifest,
		launcherManifest,
		titleWorldRegion,
		titleWorldRegions,
		characterSelectWorldRegion,
		characterCreateWorldRegions,
		characterSelectInterfaceModels,
		characterSelectLizard,
		animatedWorldObjects,
		worldEnvironmentCatalog,
		worldRegionCatalog,
		outdoorWorldRegion,
		missionMinimapTiles,
		dungeonResources,
		audioResult,
		cursorAssets,
		copiedLauncherImages,
		uiImagePreload,
		titleRosterAssets,
		crowdVatAssets,
		locomotionAssets,
		itemDropAssets,
		npcModelAssets,
		npcVatAssets,
		skillEffectRecords,
		effectPrograms,
		levelData,
		actionWndData,
		teleportData,
		skillMasteryData,
		skillData,
		questData,
		characterDataCountry,
		cosPresentation,
		fortressMap,
		uniqueNests,
		ginterfaceSections,
		siegeFortressData,
		nameFilter,
		backgroundInstall,
		packGroups,
		jsonOptimization,
		assetPacks,
		sidecarRetirement,
		manifest,
		finalJsonOptimization
	} = results;
	const out = [];
	const copiedFontFiles = Object.keys( fontCatalog.packagedFonts ?? fontCatalog.fontsByIndex ).length;

	out.push(
		`Built ${cifResult.layoutsBuilt} CIF layouts, ${Object.keys( textCatalog.entries ).length} text entries, ` +
			`${Object.keys( zoneNameCatalog.entries ).length} zone-name entries, ` +
			`${Object.keys( regionCodeCatalog.entries ).length} region-code entries, ` +
			`${titleResources.manifests.length} title scene manifest(s), ${titleManifest.camera.length} active title camera keys, ${
				Object.keys( launcherManifest.rectsById ).length
			} launcher rects, ` +
			`${titleWorldRegion.terrainSectorCount} title terrain sectors, ` +
			`${titleWorldRegion.placementCount} title world placements, ` +
			`title region index (seed ${titleWorldRegion.seedRegionId}, ${titleWorldRegion.regionCount} regions), ` +
			`title variants [` +
			titleWorldRegions
				.map( ( region ) => `${region.area}: seed ${region.seedRegionId}, ${region.placementCount} placements` )
				.join( "; " ) +
			`], ` +
			`${characterSelectWorldRegion.placementCount} char-select stage placements (${characterSelectWorldRegion.terrainSectorCount} sectors), ` +
			`char-select region index (seed ${characterSelectWorldRegion.seedRegionId}, ${characterSelectWorldRegion.regionCount} regions), ` +
			`char-create regions [` +
			Object.entries( characterCreateWorldRegions )
				.map( ( [race, result] ) =>
					`${race}: seed ${result.seedRegionId}, ${result.placementCount} placements`
				)
				.join( "; " ) +
			`], ` +
			`${characterSelectInterfaceModels.propCount} char-select interface props (${characterSelectInterfaceModels.meshCount} meshes, ${characterSelectInterfaceModels.textureCount} textures), ` +
			`animated lizard GLB (${characterSelectLizard.bones} bones, clips=[${characterSelectLizard.clips}], ${characterSelectLizard.bytes} B), ` +
			`${animatedWorldObjects.animatedResourceCount} animated world-object GLB(s) (${animatedWorldObjects.glbBytes} B; ` +
			animatedWorldObjects.areas.map( ( area ) => `${area.area}: ${area.animatedResourceCount}` ).join( ", " ) +
			`), ` +
			`${worldEnvironmentCatalog.environmentCount} sky environments (${worldEnvironmentCatalog.regionNodeCount} region nodes, login env ${worldEnvironmentCatalog.loginEnvKey}), ` +
			`cataloged ${worldRegionCatalog.regionCount} world regions (${worldRegionCatalog.entryCount} coverage entries), ` +
			`${
				outdoorWorldRegion ?
					`${outdoorWorldRegion.regionIndexDescriptor.regions.length} outdoor streaming regions, ` :
					""
			}` +
			`copied/indexed ${missionMinimapTiles.length} mission minimap tile(s), ` +
			`published ${dungeonResources.dungeonCount} dungeon info row(s) / ${dungeonResources.resourceCount} dof payload(s), ` +
			`copied ${cifResult.copiedImages.size} images, ` +
			`copied ${copiedFontFiles} packaged fonts, ` +
			`copied ${Object.keys( audioResult.audioCatalog.musicByName ).length} music tracks, ` +
			`extracted ${cursorAssets.count} embedded cursors, ` +
			`copied ${copiedLauncherImages} launcher images, ` +
			`indexed ${uiImagePreload.imageCount} native UI images for preload, ` +
			`built ${titleRosterAssets.built}/${titleRosterAssets.modelCount} title/local-player roster GLB(s), ` +
			`built/reused ${crowdVatAssets.built}/${crowdVatAssets.reused} title-crowd VAT artifact(s) ` +
			`(${crowdVatAssets.failed} failed, ${crowdVatAssets.assetCount} indexed), ` +
			`published ${locomotionAssets.published} raw BAN file(s) / ${locomotionAssets.clipCount} model-clip link(s), ` +
			`built ${itemDropAssets.built}/${itemDropAssets.modelCount} item-drop GLB(s) ` +
			`(${itemDropAssets.absent} absent, ${itemDropAssets.removed} retired), ` +
			`covered ${npcModelAssets.covered}/${npcModelAssets.modelCount} mission NPC/monster entries ` +
			`with ${npcModelAssets.built} unique GLB artifact(s) (${npcModelAssets.reused} shared), ` +
			`built/reused/shared ${npcVatAssets.built}/${npcVatAssets.reused}/${npcVatAssets.shared} ` +
			`mission-NPC VAT artifact(s) ` +
			`(${npcVatAssets.skipped} skipped, ${npcVatAssets.failed} failed, ${npcVatAssets.assetCount} indexed), ` +
			(skillEffectRecords.written ?
				`published ${skillEffectRecords.records} skill effect record(s), ` :
				`skipped skill effect records (no textdata in the game tree), `) +
			(effectPrograms.written ?
				`published ${effectPrograms.effects} EasyFX program(s) / ${effectPrograms.meshes} effect mesh(es), ` :
				`skipped EasyFX programs (no extracted source), `) +
			(levelData.written ?
				`published ${levelData.records} level-data row(s), ` :
				`skipped level data (no textdata in the game tree), `) +
			(actionWndData.written ?
				`published ${actionWndData.records} action-record row(s), ` :
				`skipped action-record rows (no textdata in the game tree), `) +
			(teleportData.written ?
				`published ${teleportData.teleportRows} teleport + ${teleportData.linkRows} teleport-link row(s), ` :
				`skipped teleport data (no textdata in the game tree), `) +
			(skillMasteryData.written ?
				`published ${skillMasteryData.masteryRows} mastery + ${skillMasteryData.groupRows} skill-group row(s), ` :
				`skipped skill-mastery rows (no textdata in the game tree), `) +
			(skillData.written ?
				`published ${skillData.rows} projected skilldata row(s), ` :
				`skipped skilldata rows (no textdata in the game tree), `) +
			(questData.written ?
				`published ${questData.rows} projected questdata row(s), ` :
				`skipped questdata rows (no textdata in the game tree), `) +
			(characterDataCountry.written ?
				`published ${characterDataCountry.rows} chardata country row(s), ` :
				`skipped chardata country rows (no textdata in the game tree), `) +
			(ginterfaceSections.written ?
				`published ${ginterfaceSections.sections} ginterface window section(s), ` :
				`skipped ginterface window sections (no textdata in the game tree), `) +
			(siegeFortressData.written ?
				`published ${siegeFortressData.rows} siege-fortress emblem row(s), ` :
				`skipped siege-fortress emblem rows (no textdata in the game tree), `) +
			(nameFilter.written ?
				`published the ${nameFilter.bytes}-byte name filter, ` :
				`skipped the name filter (no textdata in the game tree), `) +
			`indexed ${packGroups.titleCrowdVat.length} title-crowd VAT files for packs, ` +
			`indexed ${packGroups.gameImages.length} non-UI game images for packs, ` +
			`indexed ${packGroups.compressedJson.length} gzip-primary JSON files + ${packGroups.rawJson.length} raw JSON files for packs, ` +
			`indexed ${
				packGroups.outdoorCompressedJson.length + packGroups.outdoorRawJson.length +
				packGroups.outdoorImages.length
			} on-demand outdoor files for packs, ` +
			`indexed ${packGroups.gameModels.length} GLB models for packs, ` +
			`indexed ${packGroups.gameAudio.length} audio files for packs, ` +
			`listed ${backgroundInstall.combat} combat + ${
				backgroundInstall["world-sounds"]
			} world-sound file(s) for background install, ` +
			`retired ${sidecarRetirement.retired.length} unowned precompressed sidecar(s), ` +
			`and packed ${assetPacks.assetCount} assets into ${assetPacks.packCount} browser asset pack(s) (${assetPacks.aliasCount} more paths served as aliases of identical members).`
	);
	if ( results.families ) {
		out.push(
			`Ran ${results.families.length} focused families (${
				results.families.reduce( ( sum, row ) => sum + row.files, 0 )
			} files) inside the build.`
		);
	}
	if ( results.claimAudit ) {
		const audit = results.claimAudit, mib = bytes => (bytes / 1048576).toFixed( 1 );
		const verdict = audit.archived ?
			"soft-archived to the build state's generated-artifacts-archive and left out of the packs" :
			`kept: no publication record for ${audit.missingOwners.join( ", " )} ` +
			"(run `pnpm assets build full`)";
		out.push(
			`Publication ledger: ${audit.files} file(s), ${mib( audit.bytes )} MiB, claimed by no build owner; ` +
				`${verdict}. Report: .generated/unclaimed-assets.json` +
				audit.folders.slice( 0, 8 ).map( f => `\n  ${f.folder}: ${f.files} file(s), ${mib( f.bytes )} MiB` )
					.join( "" )
		);
	}
	out.push( formatOptimizationSummary( jsonOptimization ) );
	if ( finalJsonOptimization.minifiedFiles > 0 ) {
		out.push( formatOptimizationSummary( finalJsonOptimization ) );
	}
	out.push(
		`Built browser asset manifest with ${manifest.files.length} files (${manifest.manifestHash.slice( 0, 12 )}).`
	);
	out.push(
		`Step timings (slowest first): ${
			stepTimings
				.sort( ( left, right ) => right[1] - left[1] )
				.filter( ( [, seconds] ) => seconds >= 0.05 )
				.map( ( [label, seconds] ) => `${label} ${seconds.toFixed( 1 )}s` )
				.join( ", " )
		}`
	);
	// The waste report: every step or lane that ran again and wrote the
	// bytes the build already had, with the key part that moved and the
	// total of their seconds (graph/wasteReport.mjs, #5568).
	out.push( ...formatWasteLines( results.wasteRows ?? [] ) );
	return out;
}
