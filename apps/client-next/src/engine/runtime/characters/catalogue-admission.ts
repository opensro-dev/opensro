/*
===========================================================================

catalogue-admission.ts - the presentation's catalogue results, admitted in
published order

The demanded catalogue manifests fetch together on the asset owner's shared
slots but admit in the order the catalogue owner publishes them (#4767): a
result that lands early waits here for its predecessors, and a rejection
holds demand on the rejected manifest until it admits. Skill-object
manifests catalogue at once. characters.ts beginFrame runs one step per
frame; the code is the beginFrame body it replaced.

===========================================================================
*/
import { receivedJson } from "@/engine/foundation/assets/received-file";
import type { EntityState } from "@/engine/contracts/world";

/*
================
CatalogueResult / AdmissionPorts

The resource, catalogue and skill-object owners as admission reads them.
skillObjectManifests names the manifests that catalogue at once.
================
*/
interface CatalogueResult {
	path: string;
	buffer: ArrayBuffer;
}
export interface AdmissionPorts {
	resources: {
		poll(): CatalogueResult | null;
		accepted( path: string ): void;
		rejected( path: string, error: unknown ): void;
		manifest( path: string ): void;
	};
	published: {
		readonly manifests: readonly string[];
		readonly manifest: number;
		admit( result: CatalogueResult ): void;
	};
	skillObjects: {
		catalog( path: string, value: unknown ): void;
		nextManifest( entities: readonly EntityState[] ): string | undefined;
	};
	skillObjectManifests: readonly string[];
}

/*
================
createCatalogueAdmission
================
*/
export function createCatalogueAdmission( ports: AdmissionPorts ) {
	const resources = ports.resources, published = ports.published, skillObjects = ports.skillObjects;
	// Catalogue results fetched ahead of their turn wait here for their
	// predecessors (#4767). held marks a rejection: demand then stays on the
	// rejected manifest alone until it admits.
	const results = new Map<string, CatalogueResult>();
	let held = false;

	/*
	================
	catalogSkillObjects
	================
	*/
	function catalogSkillObjects( result: CatalogueResult ) {
		try {
			skillObjects.catalog(
				result.path,
				receivedJson( result.buffer )
			);
			resources.accepted( result.path );
		} catch ( error ) {
			resources.rejected( result.path, error );
		}
	}

	/*
	================
	drain

	Every source that landed since the last frame is taken now, not one per
	frame: skill manifests catalogue at once, and catalogue results wait for
	their published turn. The drain also keeps a landed result from looking
	unrequested: the resource owner holds no record of a delivered byte
	source, so one left in its queue would be fetched a second time (#4767).
	================
	*/
	function drain() {
		for ( let result = resources.poll(); result; result = resources.poll() ) {
			if ( ports.skillObjectManifests.includes( result.path ) ) catalogSkillObjects( result );
			// While a rejection holds demand, a successor landing now still
			// predates the repair: drop it for a fresh fetch once the
			// rejected manifest admits (see admitInOrder).
			else if ( !held || result.path === published.manifests[published.manifest] ) {
				results.set( result.path, result );
			}
		}
	}

	/*
	================
	admitInOrder

	Admits the waiting results in published order, so the lookups every
	manifest projects keep the order the catalogue owner promises (#4767).
	A rejected manifest keeps the counter where it was: the buffered
	successors were fetched before whatever repair its retry waits for, and
	the one-at-a-time chain never held copies across a rejection, so they go
	back for fresh ones. Demand holds on the rejected manifest until it
	admits, which also keeps a manifest that can never admit from costing a
	successor refetch on every retry.
	================
	*/
	function admitInOrder() {
		while ( published.manifest < published.manifests.length ) {
			const nextPath = published.manifests[published.manifest]!;
			const ready = results.get( nextPath );
			if ( !ready ) return;
			results.delete( nextPath );
			const before = published.manifest;
			published.admit( ready );
			if ( published.manifest === before ) {
				results.clear();
				held = true;
				return;
			}
			held = false;
		}
	}

	/*
	================
	demand

	An empty roster is an active dock: it must admit the catalog before
	dockReady can reveal the button that opens character creation.
	================
	*/
	function demand( entities: readonly EntityState[], docked: boolean ) {
		if ( !entities.length && !docked ) return;
		const demanded = docked ? 1 : published.manifests.length;
		const frontier = held ? Math.min( demanded, published.manifest + 1 ) : demanded;
		for ( let index = published.manifest; index < frontier; index++ ) {
			if ( !results.has( published.manifests[index]! ) ) resources.manifest( published.manifests[index]! );
		}
	}

	return {
		/*
		================
		step

		One frame's admission: drain, admit in order, demand what is
		missing, then the next skill-object manifest once the catalogue is
		complete. docked is the dock or the creation preview.
		================
		*/
		step( entities: readonly EntityState[], docked: boolean ) {
			drain();
			admitInOrder();
			demand( entities, docked );
			if ( published.manifest !== published.manifests.length ) return;
			const path = skillObjects.nextManifest( entities );
			if ( path ) resources.manifest( path );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			results.clear();
			held = false;
		}
	};
}
