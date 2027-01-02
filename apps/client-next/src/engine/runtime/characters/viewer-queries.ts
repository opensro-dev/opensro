/*
===========================================================================

viewer-queries.ts - the 3D viewer's read-only window on the presentation

Port-only, not native (docs/guides/VIEWER.md). The viewer drives the character
presentation like the world does, but must also tell a model the catalogue
lacks from one still loading, type a look's worn items, and wait until a
dressed actor wears its parts. These answers read characters.ts's state;
the game never calls them.

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import type { CharacterActor } from "@/engine/contracts/character";
import type { AnimationMetadata } from "@/engine/foundation/animation/animation-metadata";
import type { StillDescription } from "@/engine/foundation/ui/viewer-request";
import type { DeathModel, ItemPresentation, Resource } from "./internal/catalogue-rows";
import { effectProgramModel, isEffectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { modelAmbientParticles } from "@/engine/foundation/animation/model-emission";

// Only a monster links a characterInfo ride (presentation-auxiliary.ts
// LINKED_RIDE_KIND, 861B00); a pet's ride row is its saddle model.
const LINKED_RIDE_KIND = "monster";

/*
================
ViewerQuerySources

What the queries read, all owned by characters.ts.
================
*/
export interface ViewerQuerySources {
	readonly published: {
		readonly manifest: number;
		readonly manifests: readonly string[];
		readonly items: Readonly<Record<string, ItemPresentation>>;
		readonly ridesByRider: ReadonlyMap<string, { readonly codename: string; readonly glb: string; }>;
		readonly animationStates: ReadonlyMap<string, Record<string, AnimationMetadata>>;
		readonly nativeMotionUrls: ReadonlyMap<string, ReadonlyMap<string, string>>;
		readonly deathModels: ReadonlyMap<string, DeathModel>;
		readonly bloodEffects: ReadonlyMap<string, readonly [string | null, string | null]>;
		readonly riderModes: ReadonlyMap<string, number>;
	};
	readonly appearances: ReadonlyMap<
		number,
		{
			readonly parts: readonly unknown[];
			readonly model: string;
			readonly particles: readonly unknown[];
			readonly dependencies: readonly string[];
			readonly auxiliary: readonly { readonly entry: { readonly particleModifiers?: unknown; }; }[];
		}
	>;
	// The frame's published results: read live, since a frame replaces its map.
	readonly output: { readonly displayed: ReadonlyMap<number, CharacterActor>; };
	// Whether a model or an effect program is resident.
	readonly ready: ( path: string ) => boolean;
}

/*
================
carriedEffectCount

How many effect actors one appearance's emission owes the frame: its own
particle list plus the ambient set of each animated worn handle it carries
(presentation-auxiliary.ts emits those onto the handle's actor).
================
*/
function carriedEffectCount(
	appearance: {
		readonly particles: readonly unknown[];
		readonly auxiliary: readonly { readonly entry: { readonly particleModifiers?: unknown; }; }[];
	} | undefined
): number {
	if ( !appearance ) return 0;
	let count = appearance.particles.length;
	for ( const { entry } of appearance.auxiliary ) {
		count += modelAmbientParticles( entry.particleModifiers ).length;
	}
	return count;
}

/*
================
describedParticles

The particle definitions a still of this entity emits: the appearance's
own list when one is assembled, else the resource's ambient set plus its
animation-keyed sets flattened, as the frame's emission reads them.
================
*/
function describedParticles(
	resource: Resource,
	appearance: { readonly particles: readonly unknown[]; } | undefined
): readonly unknown[] {
	if ( appearance ) return appearance.particles;
	const sets = (resource.animationParticles ?? []).flatMap( set => [ ...set.particles ] );
	return [ ...(resource.ambientParticles ?? []), ...sets ];
}

/*
================
effectPrograms

Every effect program the entity's frame may start: the described
particles, the sets its animation fires (also on a dressed actor, whose
appearance does not list them) and its worn handles' ambient sets.
================
*/
function effectPrograms(
	resource: Resource,
	appearance:
		| {
			readonly particles: readonly unknown[];
			readonly auxiliary: readonly { readonly entry: { readonly particleModifiers?: unknown; }; }[];
		}
		| undefined
): ReadonlySet<string> {
	const particles = [
		...describedParticles( resource, appearance ),
		...(resource.animationParticles ?? []).flatMap( set => [ ...set.particles ] ),
		...(appearance?.auxiliary ?? []).flatMap( ( { entry } ) => modelAmbientParticles( entry.particleModifiers ) )
	];
	const programs = new Set<string>();
	for ( const particle of particles ) {
		const path = (particle as { effectPath?: unknown; }).effectPath;
		if ( typeof path === "string" ) programs.add( effectProgramModel( path ) );
	}
	return programs;
}

/*
================
createViewerQueries

resourceFor is characters.ts's appearance lookup (appearance-lookup.ts).
================
*/
export function createViewerQueries(
	sources: ViewerQuerySources,
	resourceFor: ( entity: EntityState ) => Resource | undefined
) {
	const { published, appearances, output, ready } = sources;
	return {
		/*
		================
		knows

		Whether the catalogue has the entity's model; undefined until every
		manifest is admitted.
		================
		*/
		knows( entity: EntityState ): boolean | undefined {
			return published.manifest < published.manifests.length ?
				undefined :
				resourceFor( entity ) !== undefined;
		},
		/*
		================
		itemType

		An item's packed type word, once the catalogue has it.
		================
		*/
		itemType( refObjId: number ): number | undefined {
			return published.items[String( refObjId )]?.typeFlags;
		},
		/*
		================
		dressed

		Every worn part is resident and the actor wears them: until then the
		actor shows its fallback model (actor-appearance.ts).
		================
		*/
		dressed( gid: number ): boolean {
			const appearance = appearances.get( gid );
			return !appearance?.parts.length || output.displayed.get( gid )?.model === appearance.model;
		},
		/*
		================
		glows

		Whether the dressed actor carries effect particles: a rare (SoX) weapon
		or shield's glow (itemrare.txt, native 8EA960), the model's own ambient
		set, and the ambient sets of its animated worn handles (an avatar
		dress's wings carry their smoke on their own bones). The viewer keeps
		animating such a doll.
		================
		*/
		glows( gid: number ): boolean {
			return carriedEffectCount( appearances.get( gid ) ) > 0;
		},
		/*
		================
		glowing

		Every one of the actor's particles is drawn: as many effect actors
		attached to it, or to one of its worn handles, as its appearance
		carries (model-emission.ts emits one for each once its effect program
		is resident).
		================
		*/
		glowing( gid: number ): boolean {
			const wanted = carriedEffectCount( appearances.get( gid ) );
			if ( !wanted ) return true;
			// The composite's gids: the actor and, transitively, every actor
			// attached to one of them (the worn handles and their children).
			const tree = new Set( [ gid ] );
			for ( let grew = true; grew; ) {
				grew = false;
				for ( const actor of output.displayed.values() ) {
					if ( actor.attachment && tree.has( actor.attachment.gid ) && !tree.has( actor.gid ) ) {
						tree.add( actor.gid );
						grew = true;
					}
				}
			}
			let drawn = 0;
			for ( const actor of output.displayed.values() ) {
				if ( actor.attachment && tree.has( actor.attachment.gid ) && isEffectProgramModel( actor.model ) ) {
					drawn++;
				}
			}
			return drawn >= wanted;
		},
		/*
		================
		effects

		Whether the entity starts effect programs, and whether all of them are
		resident. An emitter whose program is still loading is skipped at its
		trigger (animation-emission.ts), so a picture drawn before then shows
		whatever had arrived: two drawings of one treasure box differed by it.
		================
		*/
		effects( entity: EntityState ): "none" | "loading" | "loaded" {
			const resource = resourceFor( entity );
			if ( !resource ) return "none";
			const programs = effectPrograms( resource, appearances.get( entity.gid ) );
			if ( !programs.size ) return "none";
			for ( const path of programs ) if ( !ready( path ) ) return "loading";
			return "loaded";
		},
		/*
		================
		linkedRide

		The drawn actor of the entity's linked ride (the four riding uniques,
		presentation-auxiliary.ts): undefined when it has none (every kind but
		a monster), null while its ride is not drawn yet. The ride is the
		actor that picks as its rider.
		================
		*/
		linkedRide( entity: EntityState ): number | null | undefined {
			const resource = resourceFor( entity );
			if ( entity.kind !== LINKED_RIDE_KIND || !resource || !published.ridesByRider.has( resource.codename ) ) {
				return undefined;
			}
			for ( const actor of output.displayed.values() ) {
				if ( actor.pickOwner === entity.gid && actor.gid !== entity.gid ) return actor.gid;
			}
			return null;
		},
		/*
		================
		describe

		The entity's still description (StillDescription), or undefined
		while the catalogue or the drawn actor is not in yet. Read from
		the same state the draw reads - the displayed actor, its
		assembled appearance and the published tables by the resource's
		codename - never re-derived, so the description cannot drift
		from what the batch draws (#5204 item 3 PR B).
		================
		*/
		describe( entity: EntityState ): StillDescription | undefined {
			const resource = resourceFor( entity );
			const actor = output.displayed.get( entity.gid );
			if ( !resource || !actor ) return undefined;
			const appearance = appearances.get( entity.gid );
			const particles = describedParticles( resource, appearance );
			const auxiliaryParticles = (appearance?.auxiliary ?? []).flatMap( ( { entry } ) =>
				modelAmbientParticles( entry.particleModifiers )
			);
			const rideRow = published.ridesByRider.get( resource.codename );
			const rideActor = rideRow ?
				[ ...output.displayed.values() ].find(
					candidate => candidate.pickOwner === entity.gid && candidate.gid !== entity.gid
				) :
				undefined;
			const models = new Set<string>( [ resource.glb ] );
			for ( const path of appearance?.dependencies ?? [] ) models.add( path );
			if ( rideRow ) models.add( rideRow.glb );
			const effects = new Set<string>();
			for ( const particle of [ ...particles, ...auxiliaryParticles ] ) {
				const path = (particle as { effectPath?: unknown; }).effectPath;
				if ( typeof path === "string" ) effects.add( path );
			}
			return {
				model: actor.model,
				body: resource.glb,
				scale: actor.scale,
				clip: { name: actor.clip, loop: actor.loop },
				layers: (actor.layers ?? []).map( layer => ({
					clip: layer.clip,
					loop: layer.loop,
					weight: layer.weight,
					lane: layer.lane
				}) ),
				shadowSize: actor.shadowSize ?? null,
				height: actor.height ?? null,
				heightFactor: actor.heightFactor ?? null,
				anchor: actor.effectAnchor ?
					{ bone: actor.effectAnchor.bone, offset: [ ...actor.effectAnchor.offset ] } :
					null,
				attachment: actor.attachment ?
					{
						bone: actor.attachment.bone,
						offset: [ ...actor.attachment.offset ],
						rootIfMissing: actor.attachment.rootIfMissing ?? false,
						root: actor.attachment.root ?? false,
						basis: actor.attachment.basis ?? null,
						keepRotation: actor.attachment.keepRotation ?? null,
						modelScale: actor.attachment.modelScale ?? null,
						ground: actor.attachment.ground ?? false
					} :
					null,
				parts: appearance?.parts ?? [],
				particles,
				auxiliaryParticles,
				glows: carriedEffectCount( appearance ) > 0,
				ride: rideRow ?
					{
						model: rideActor?.model ?? rideRow.glb,
						glb: rideRow.glb,
						clip: rideActor?.clip ?? null,
						scale: rideActor?.scale ?? null,
						riderMode: published.riderModes.get( rideRow.codename ) ?? null
					} :
					null,
				animation: resource.animationStates ?? published.animationStates.get( resource.codename ) ?? null,
				motion: published.nativeMotionUrls.has( resource.codename ) ?
					Object.fromEntries( published.nativeMotionUrls.get( resource.codename )! ) :
					null,
				death: published.deathModels.get( resource.codename ) ?? null,
				blood: actor.bloodEffects ?? published.bloodEffects.get( resource.codename ) ?? null,
				reads: {
					models: [ ...models ].filter( model => model.startsWith( "/" ) ).sort(),
					effects: [ ...effects ].sort()
				}
			};
		}
	};
}
