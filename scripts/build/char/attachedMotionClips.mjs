/*
===========================================================================

attachedMotionClips.mjs - the motions attached skill effects impose on their
host

A skilleffect row with an ActionWait animation installs that motion on its
host while the effect lives (SkillEffectObj_Init 8E06E0 records the row's
animation group and ANI_* id). Every motion install, attached or not, goes
through CRTAniMixer_CreateMotionInstallation (ADE9B0, whose one caller is
CCompChar_FindOrCreateMotionInstallation): it takes the exact (set, state)
binding (0xADEAB5) and only a missing one falls back to ("default", state)
(0xADEADE). So an attached motion's sound list is the shared selector's
for the request's set and state, independent of which set supplied the
clip.

===========================================================================
*/
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import { parseSkillAniSet } from "./parseSkillEffect.mjs";
import { SKILL_EFFECT_ANIMATION_ID_BY_NAME } from "./native/skillEffectAnimationRegistry.ts";
import { qinshiTombCombatEnabled } from "../shared/qinshiTomb.mjs";
import { findAnimationSet, pickAnimationSetSoundEvents, pickAnimationStateTableMetadata } from "./animationUtils.mjs";

// Game path of the native skilleffect source, read in place (#5294).
const SKILL_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/skilleffect.txt`;

const requiredByTomb = new Map();

/*
================
attachedMotionRequests

One request per distinct (animation group, ActionWait id) among the rows.
================
*/
export function attachedMotionRequests( rows ) {
	const result = new Map();
	for ( const row of rows ) {
		const name = row.actionWaitAnims[0];
		if ( !name ) continue;
		const id = SKILL_EFFECT_ANIMATION_ID_BY_NAME.get( name ), set = row.aniGroup.toLowerCase();
		result.set( `${set}:${id}`, { id, set, role: `attached-${set.replaceAll( "_", "-" )}-${id}` } );
	}
	return [ ...result.values() ];
}

/*
================
defaultAttachedMotionRequests

The requests every model build asks for: skilleffect.txt's ActionWait
motions under the shard's tomb posture, read once per posture. A cached
build step takes this list as a parameter (buildRoster.mjs) instead of
reading the table inside the step, so a table or posture change moves
its key.
================
*/
export function defaultAttachedMotionRequests() {
	const tombKey = qinshiTombCombatEnabled();
	let requests = requiredByTomb.get( tombKey );
	if ( !requests ) {
		requests = attachedMotionRequests(
			parseSkillAniSet( SKILL_EFFECT_GAME_PATH ).values()
		);
		requiredByTomb.set( tombKey, requests );
	}
	return requests;
}

/*
================
pickAttachedMotionClips

The clip for each request: the request's own set's state, else the
default set's. Without requests, defaultAttachedMotionRequests.
================
*/
export function pickAttachedMotionClips( bsr, requests ) {
	const effectiveRequests = requests ?? defaultAttachedMotionRequests();
	return effectiveRequests.flatMap( ( request ) => {
		const find = ( set ) =>
			findAnimationSet( bsr, set )?.states.find( ( s ) => s.stateId === request.id && s.animationPath );
		const state = find( request.set ) ?? find( "default" );
		return state ? [ { ...request, state, path: state.animationPath } ] : [];
	} );
}

/*
================
attachedMotionMetadata

An attached motion's published sound list and state-table metadata: the
sound comes from the request's whole binding (exact set, else default),
the table from the state that supplied the clip.
================
*/
export function attachedMotionMetadata( bsr, motion ) {
	return {
		soundEvents: pickAnimationSetSoundEvents( bsr, motion.set, motion.id ),
		...pickAnimationStateTableMetadata( motion.state )
	};
}
