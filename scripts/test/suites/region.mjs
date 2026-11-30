export default {
	name: "region",
	description: "World-region streaming, loading, hydration, and preview contracts",
	runner: "node",
	stripTypes: true,
	setupFiles: [],
	files: [
		"scripts/test/world/outdoorInputSetKey.test.mjs",
		"scripts/test/world/outdoorRegionRecords.test.mjs",
		"scripts/test/world/outdoorWorldRegionResources.test.mjs"
	]
};
