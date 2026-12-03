export default {
	name: "region",
	description: "World-region streaming, loading, hydration, and preview contracts",
	runner: "node",
	stripTypes: true,
	setupFiles: [],
	files: [
		"scripts/test/world/outdoorEndToEnd.test.mjs",
		"scripts/test/world/outdoorFileDigests.test.mjs",
		"scripts/test/world/outdoorGeneratedRegionClaims.test.mjs",
		"scripts/test/world/outdoorInputSetKey.test.mjs",
		"scripts/test/world/outdoorRegionRecords.test.mjs",
		"scripts/test/world/outdoorBuildRun.test.mjs",
		"scripts/test/world/outdoorRegionWorkers.test.mjs",
		"scripts/test/world/outdoorByteCodeDrift.test.mjs",
		"scripts/test/world/outdoorRegenerationProof.test.mjs",
		"scripts/test/world/outdoorRouting.test.mjs",
		"scripts/test/world/outdoorSharedStores.test.mjs",
		"scripts/test/world/outdoorWorldRegionResources.test.mjs"
	]
};
