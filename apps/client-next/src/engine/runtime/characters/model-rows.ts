/*
===========================================================================

model-rows.ts - one published model row as character presentation reads it

The NPC manifest stores each baked model once and a small row per
reference. Here a row is joined with its model, and the model's clips,
particles, bindings and selectors are validated and projected; a model
many rows name is read once (sharedBySource). presentation-catalog.ts owns
the lookups the rows go into.

===========================================================================
*/

import { modelAnimationParticles } from "@/engine/foundation/animation/animation-emission";
import { animationMetadata } from "@/engine/foundation/animation/animation-metadata";
import { modelAnimationBindings, modelModifierSets } from "@/engine/foundation/animation/model-animation";
import { modelAmbientParticles } from "@/engine/foundation/animation/model-emission";
import { effectProgramModel } from "@/engine/foundation/assets/effect-programs";
import type { ClipFacts, DeathModel, Resource, SecondaryModel } from "./internal/catalogue-rows";

/*
================
clipFacts

A body's clip facts (ClipFacts), from its validated clip list. Each
choice is the one actor-motion.ts made by scanning the list every frame.
================
*/
export function clipFacts( clips: readonly string[] ): ClipFacts {
	const names: ReadonlySet<string> = new Set( clips );
	return {
		names,
		fallback: names.has( "stand" ) ? "stand" : names.has( "walk" ) ? "" : clips[0] ?? "",
		quickDeath: names.has( "deathquick" ) ? "deathquick" : names.has( "downdie" ) ? "downdie" : "death",
		deathLoop: names.has( "deathLoop" ) ? "deathLoop" : names.has( "deathloop" ) ? "deathloop" : "death",
		loopsDeath: names.has( "deathLoop" ) || names.has( "deathloop" ),
		sitting: names.has( "sit" ) ? "sit" : "charselect-state14",
		sitDown: names.has( "sitdown" ) ? "sitdown" : "charselect-state13",
		standUp: names.has( "standup" ) ? "standup" : "charselect-state15",
		hit: names.has( "hit1" ) ? "hit1" : names.has( "hit" ) ? "hit" : ""
	};
}

/*
================
admitDeathModel

One "death" manifest row: the characterInfo death BSR every requiredBy
codename loads on death (CICharactor_Action_KnockdownDie 8E64F0). Its mesh
projections are the same ones a body row receives.
================
*/
export function admitDeathModel( row: Resource & { requiredBy?: unknown; }, deaths: Map<string, DeathModel> ) {
	if ( !Array.isArray( row.requiredBy ) || row.requiredBy.some( owner => typeof owner !== "string" ) ) {
		throw new Error( "Invalid death model owners" );
	}
	const model = admitSecondaryModel( row );
	for ( const owner of row.requiredBy as string[] ) deaths.set( owner, model );
}

/*
================
particlePlanes

A model's particles, from its modifier sets: the ones it always shows, the
ones its animations fire, and the programs those name.
================
*/
export function particlePlanes( modifiers: unknown ) {
	const animationParticles = modelAnimationParticles( modifiers );
	return {
		ambientParticles: modelAmbientParticles( modifiers ),
		animationParticles,
		animationParticlePaths: [
			...new Set(
				animationParticles.flatMap( set => set.particles.map( p => effectProgramModel( p.effectPath ) ) )
			)
		]
	};
}

/*
================
sharedBySource

derive, run once for each source object: rows joined from one resource
carry its very objects, and share what is read from them. The results are
never written.
================
*/
export function sharedBySource<S, T>( derive: ( source: S ) => T ): ( source: S ) => T {
	const made = new Map<S, T>();
	return source => {
		if ( !made.has( source ) ) made.set( source, derive( source ) );
		return made.get( source )!;
	};
}

/*
================
admitSecondaryModel

Booths and death resources carry the same BSR animation and modifier planes.
================
*/
export function admitSecondaryModel( row: Partial<Resource> ): SecondaryModel {
	if (
		!row ||
		typeof row.glb !== "string" || !row.glb.startsWith( "/assets/npc/" ) || row.glb.includes( ".." ) ||
		!row.glb.endsWith( ".glb" ) ||
		!Array.isArray( row.clips ) || row.clips.some( clip => typeof clip !== "string" )
	) throw new Error( "Invalid secondary model" );
	const model: SecondaryModel = {
		glb: row.glb,
		clips: row.clips,
		clipFacts: clipFacts( row.clips ),
		animationStates: row.animationStates ? animationMetadata( row.animationStates ) : undefined,
		...particlePlanes( row.particleModifiers ),
		modifierBindings: modelAnimationBindings( row.animationBindings ),
		modifierSelectors: modelModifierSets( row.modifierSets )
	};
	return model;
}

/*
================
joinModelResources

The NPC manifest stores each baked model once under its BSR and keeps one
slim row per reference (npcManifest.mjs, v9); a row is its resource with
the reference's own fields over it. A row naming a BSR the file does not
hold is a broken publication.
================
*/
export function joinModelResources(
	models: Resource[] | Record<string, Resource> | undefined,
	resources: Record<string, Partial<Resource>>
): Record<string, Resource> {
	const joined: Record<string, Resource> = {};
	for ( const [codename, row] of Object.entries( models ?? {} ) ) {
		const bsr = (row as { bsr?: unknown; }).bsr;
		if ( typeof bsr !== "string" ) {
			joined[codename] = row;
			continue;
		}
		const resource = resources[bsr];
		if ( !resource || typeof resource !== "object" ) throw Error( "Missing model resource " + bsr );
		joined[codename] = { ...resource, ...row } as Resource;
	}
	return joined;
}
