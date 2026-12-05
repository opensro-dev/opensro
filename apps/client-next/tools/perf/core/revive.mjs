/*
===========================================================================

revive.mjs - the scratch character alive before a benchmark measures

The scratch character may have died in an earlier run; a benchmark of a
corpse measures nothing. revive rebirths it in place and waits for health;
when it cannot, readReviveAdmission names why without serializing
anything private.

===========================================================================
*/

// Rebirth attempts, one every REVIVE_RETRY_MS, before the run gives up.
const REVIVE_ATTEMPTS = 20;
const REVIVE_RETRY_MS = 1000;
// The rebirth choice that revives in place.
const REBIRTH_IN_PLACE = 2;

/*
================
readReviveAdmission

Failure-only allowlist. Missing vitals are admission evidence, not proof of
death. Do not serialize session objects, character names, errors or tokens.
This function is self-contained for page.evaluate.
================
*/
/** @param {any} [target] */
export function readReviveAdmission( target = globalThis ) {
	const root = target.__benchRuntime;
	const game = root?.gameplay();
	const gid = Number.isFinite( game?.localGid ) ? game.localGid : null;
	const vital = gid ? game?.vitals?.find( row => row.gid === gid ) : undefined;
	const entity = gid ? root?.entities()?.find( row => row.gid === gid ) : undefined;
	const hp = Number.isFinite( vital?.hp ) ? vital.hp : null;
	let state = "nonpositive-hp";
	if ( !root ) state = "missing-runtime";
	else if ( !game ) state = "missing-gameplay";
	else if ( !gid ) state = "missing-local-identity";
	else if ( !vital ) state = "missing-local-vital";
	else if ( hp === null ) state = "missing-hp";
	else if ( hp > 0 ) state = "positive-hp";
	return {
		state,
		localGid: gid,
		localEntityPresent: !!entity,
		localVitalPresent: !!vital,
		hp,
		maxHp: Number.isFinite( vital?.maxHp ) ? vital.maxHp : null,
		deathState: typeof vital?.deathState === "boolean" ? vital.deathState : null,
		lifeState: Number.isFinite( entity?.appearanceState?.[0] ) ? entity.appearanceState[0] : null,
		level: Number.isFinite( game?.progression?.level ) ? game.progression.level : null
	};
}

/*
================
alive

Whether the local character has positive health.
================
*/
function alive( page ) {
	return page.evaluate( () => {
		const game = globalThis.__benchRuntime.gameplay();
		return (game.vitals?.find( vital => vital.gid === game.localGid )?.hp ?? 0) > 0;
	} );
}

/*
================
rebirth
================
*/
function rebirth( page ) {
	return page.evaluate(
		choice => globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "rebirth", choice } } ),
		REBIRTH_IN_PLACE
	);
}

/*
================
revive

Revives the scratch character in place and waits for health; throws with
the admission evidence when it stays down.
================
*/
export async function revive( page ) {
	if ( await alive( page ) ) return;
	console.log( "  waiting for positive local HP; attempting eligible scratch-character rebirth" );
	for ( let attempt = 0; attempt < REVIVE_ATTEMPTS && !await alive( page ); attempt++ ) {
		await rebirth( page );
		await page.waitForTimeout( REVIVE_RETRY_MS );
	}
	if ( await alive( page ) ) return;
	const admission = await page.evaluate( readReviveAdmission ).catch( () => ({ state: "unavailable" }) );
	throw Error( `the scratch character could not be revived; admission: ${JSON.stringify( admission )}` );
}
