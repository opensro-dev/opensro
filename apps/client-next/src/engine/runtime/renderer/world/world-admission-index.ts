/*
===========================================================================

world-admission-index.ts - which pending groups wait for which textures

The pending scene's admission index: the textures it still misses, the
groups each missing texture holds back, how many each group still waits
for, the groups ready to upload and how many groups are not yet uploaded.
It describes only the owned pending scene and never walks geometry; the
admission (world-admission.ts) rebuilds it whole on replacement,
cancellation and GPU loss.

===========================================================================
*/
import type { WorldGroup } from "@/engine/contracts/scene";

/*
================
createAdmissionIndex
================
*/
export function createAdmissionIndex() {
	const missingTextures = new Set<string>(), readyGroups = new Set<WorldGroup>();
	const textureWaiters = new Map<string, Set<WorldGroup>>(), groupWaits = new Map<WorldGroup, number>();
	let pendingGroupCount = 0;

	/*
	================
	clear
	================
	*/
	function clear() {
		missingTextures.clear();
		readyGroups.clear();
		textureWaiters.clear();
		groupWaits.clear();
		pendingGroupCount = 0;
	}

	/*
	================
	miss

	The scene misses path, whether or not a group waits for it (a flare).
	================
	*/
	function miss( path: string ) {
		missingTextures.add( path );
	}

	/*
	================
	waitFor

	group waits for path.
	================
	*/
	function waitFor( group: WorldGroup, path: string ) {
		missingTextures.add( path );
		let waiters = textureWaiters.get( path );
		if ( !waiters ) textureWaiters.set( path, waiters = new Set() );
		waiters.add( group );
	}

	/*
	================
	track

	One pending group, missing the textures in paths: ready when it misses
	none.
	================
	*/
	function track( group: WorldGroup, paths: ReadonlySet<string> ) {
		pendingGroupCount++;
		if ( !paths.size ) {
			readyGroups.add( group );
			return;
		}
		groupWaits.set( group, paths.size );
		for ( const path of paths ) waitFor( group, path );
	}

	/*
	================
	release

	group no longer waits for one texture; ready when it was its last.
	================
	*/
	function release( group: WorldGroup ) {
		const count = groupWaits.get( group )! - 1;
		if ( count ) {
			groupWaits.set( group, count );
			return;
		}
		groupWaits.delete( group );
		readyGroups.add( group );
	}

	/*
	================
	arrived

	path is resident: the groups waiting for it are released.
	================
	*/
	function arrived( path: string ) {
		missingTextures.delete( path );
		for ( const group of textureWaiters.get( path ) ?? [] ) release( group );
		textureWaiters.delete( path );
	}

	/*
	================
	rewait

	A ready group misses paths after all: it waits for them again.
	================
	*/
	function rewait( group: WorldGroup, paths: ReadonlySet<string> ) {
		readyGroups.delete( group );
		groupWaits.set( group, paths.size );
		for ( const path of paths ) waitFor( group, path );
	}

	/*
	================
	uploaded

	A ready group's draw exists: it leaves the index.
	================
	*/
	function uploaded( group: WorldGroup ) {
		readyGroups.delete( group );
		pendingGroupCount--;
	}

	return {
		clear,
		miss,
		track,
		arrived,
		rewait,
		uploaded,
		ready: (): ReadonlySet<WorldGroup> => readyGroups,
		missing: (): ReadonlySet<string> => missingTextures,
		pendingGroups: () => pendingGroupCount
	};
}

export type AdmissionIndex = ReturnType<typeof createAdmissionIndex>;
