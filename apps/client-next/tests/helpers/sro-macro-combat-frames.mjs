/*
===========================================================================

sro-macro-combat-frames.mjs - replay the GameWorld cast and effect wire

===========================================================================
*/

/*
================
monsterHit

A complete GameWorld cast result: one stage, one victim, packed damage.
================
*/
export function monsterHit( caster, victim, token, damage ) {
	const payload = new Uint8Array( 34 ), v = new DataView( payload.buffer );
	payload[0] = 1;
	v.setUint32( 2, 7, true );
	v.setUint32( 6, caster, true );
	v.setUint32( 10, token, true );
	v.setUint32( 14, victim, true );
	payload.set( [ 1, 1, 1 ], 18 );
	v.setUint32( 21, victim, true );
	v.setUint32( 26, damage << 8, true );
	return { opcode: 0xb245, payload };
}

/*
================
castAt
================
*/
export function castAt( caster, target, token, skill ) {
	const payload = monsterHit( caster, target, token, 0 ).payload.slice( 0, 19 );
	new DataView( payload.buffer ).setUint32( 2, skill, true );
	payload[18] = 0;
	return { opcode: 0xb245, payload };
}

/*
================
releaseHit
================
*/
export function releaseHit( caster, target, token ) {
	const payload = new Uint8Array( 25 );
	payload[0] = 1;
	new DataView( payload.buffer ).setUint32( 1, token, true );
	payload.set( monsterHit( caster, target, token, 5 ).payload.subarray( 14 ), 5 );
	return { opcode: 0xb505, payload };
}

/*
================
attachCoating

The instant effect's release and close name the cast token. Its B419
attachment has a separate token, as in acceptInstantSelfEffect.
================
*/
export function attachCoating( g, gid, skill, castToken, now ) {
	finishCoatingCast( g, gid, castToken, now );
	publishCoatingEffect( g, gid, skill, castToken, now );
}

/*
================
finishCoatingCast
================
*/
export function finishCoatingCast( g, gid, castToken, now ) {
	const release = new Uint8Array( 10 ), close = new Uint8Array( 6 );
	const phase = new DataView( release.buffer );
	release[0] = 1;
	phase.setUint32( 1, castToken, true );
	phase.setUint32( 5, gid, true );
	close[0] = 2;
	new DataView( close.buffer ).setUint32( 2, castToken, true );
	g.receive( { opcode: 0xb505, payload: release }, now );
	g.receive( { opcode: 0xb505, payload: close }, now );
}

/*
================
publishCoatingEffect
================
*/
export function publishCoatingEffect( g, gid, skill, castToken, now ) {
	const effectToken = castToken + 1;
	const attach = new Uint8Array( 12 ), effect = new DataView( attach.buffer );
	effect.setUint32( 0, gid, true );
	effect.setUint32( 4, skill, true );
	effect.setUint32( 8, effectToken, true );
	g.receive( { opcode: 0xb419, payload: attach }, now );
}

/*
================
endCoating

The server retires the effect attachCoating opened for castToken.
================
*/
export function endCoating( castToken ) {
	const payload = new Uint8Array( 5 );
	payload[0] = 1;
	new DataView( payload.buffer ).setUint32( 1, castToken + 1, true );
	return { opcode: 0xb6a0, payload };
}
