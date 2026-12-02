/*
===========================================================================

outdoorBuildRun.mjs - one run of the outdoor world build, and its command line

What `pnpm assets build world-outdoor` does between taking the lock and
releasing it: convert the source images the outdoor writers read, open
the outdoor world's publication, build the regions, commit. The entry
(build_outdoor_world_resources.mjs) owns the process: the lock, the
arguments and the exit.

A killed run resumes. This run used to force every region and both shared
stores to rebuild whenever the last one had not finished, because the
publication ledger would not record a kept output after an unfinished
run. Nothing needed rebuilding: a region is kept only while its bundle
and every file it names hash to its own committed record
(outdoorRegionLedger.mjs regionOutputStands, regionReferencesStand), a
shared store only while its outputs do (outdoorSharedStores.mjs), and the
builder's own kill test already showed the finished regions kept
(outdoorEndToEnd.test.mjs). The owner now opens its publication as
vouched (publicationLedger.mjs), and the run passes no force of its own
(#5087).

===========================================================================
*/

// The publication ledger's name for what this build writes.
export const OUTDOOR_LEDGER_OWNER = "outdoor-world";
// The switches that take no value, and the option each sets.
const FLAGS = Object.freeze( {
	"--plan": { planOnly: true },
	"--force": { force: true },
	"--force-shared": { forceShared: true },
	"--no-catalog": { updateCatalog: false },
	"--help": { help: true },
	"-h": { help: true }
} );
const JOBS_PREFIX = "--jobs=";
const REGION_PREFIX = "--region=";
const DECIMAL = 10;

/*
================
parseOutdoorArguments

The command line as build options. An unknown option is refused: it used
to be easy to mistype one and build everything.
================
*/
export function parseOutdoorArguments( args ) {
	const parsed = {
		planOnly: false,
		force: false,
		forceShared: false,
		updateCatalog: true,
		jobs: undefined,
		regionIds: [],
		help: false
	};
	for ( const argument of args ) {
		if ( FLAGS[argument] ) Object.assign( parsed, FLAGS[argument] );
		else if ( argument.startsWith( JOBS_PREFIX ) ) {
			parsed.jobs = Number.parseInt( argument.slice( JOBS_PREFIX.length ), DECIMAL );
		} else if ( argument.startsWith( REGION_PREFIX ) ) parsed.regionIds.push( ...regionList( argument ) );
		else throw new Error( `Unknown outdoor build option ${argument}` );
	}
	return parsed;
}

/*
================
regionList
================
*/
function regionList( argument ) {
	return argument.slice( REGION_PREFIX.length ).split( "," ).map( value => value.trim() ).filter( Boolean );
}

/*
================
runOutdoorBuild

One run. steps: convertImages (the unfiltered image pass), build
(buildOutdoorWorldRegionResources), beginPublication and
commitPublication (the ledger). Returns the builder's result.

A plan reads and reports: it converts nothing and opens no publication.
A --region run claims only its regions and merges into the full record.
The options reach the builder as given: an unfinished earlier run adds
no force (the header).
================
*/
export async function runOutdoorBuild( options, steps ) {
	if ( options.planOnly ) return steps.build( options );
	// `pnpm assets compact` removes the converted DDJ/TGA staging images
	// the outdoor sky, water, terrain and object-resource writers read.
	// This entry stays self-sufficient, as build_sro_resources.mjs is: a
	// compact checkout plus the extracted PK2 inputs rebuilds the whole
	// shippable outdoor plane.
	const sourceImages = await steps.convertImages( [] );
	if ( sourceImages.status !== 0 ) {
		throw new Error( `Source image conversion failed with exit status ${sourceImages.status}.` );
	}
	steps.beginPublication( OUTDOOR_LEDGER_OWNER, { complete: options.regionIds.length === 0, vouched: true } );
	const result = await steps.build( options );
	await steps.commitPublication();
	return result;
}

/*
================
outdoorBuildReport

What a finished run says, as { log, warn } lines.
================
*/
export function outdoorBuildReport( result, indexPublicPath ) {
	if ( result.planOnly ) {
		return {
			log: [ `Outdoor build plan: ${result.sectorCount} valid sectors, ${result.selectedSectorCount} selected.` ],
			warn: []
		};
	}
	const built = `Outdoor regions: ${result.built} built, ${result.reused} reused, ` +
		`${result.sectorCount} globally addressable; shared objects ` +
		`${result.sharedObjectIndex.bsrCount} BSR / ${result.sharedObjectIndex.meshCount} BMS.`;
	if ( result.published ) {
		return { log: [ built, `Published ${indexPublicPath} and global catalog coverage.` ], warn: [] };
	}
	return {
		log: [ built ],
		warn: [
			`Routing was not republished because ${result.missingBundlePaths.length} global bundle(s) remain missing.`
		]
	};
}
