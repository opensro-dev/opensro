/*
===========================================================================

visual-changes.ts - the costume a lent Spirit skill's buff puts on

Port-only, not native to v1.150 (SRO_NASRUN, #4407). The later clients'
charactervisualchange.txt dresses a character while a skill's buff holds
(ConditionID 3): a Devil's Spirit's lent skill puts its costume on its
caster - the hat, the shoulders and the body. The build publishes each
piece as an avatar record of the equipment catalog under a reserved id
above every RefItemID, and dress.visualChanges names each skill's pieces
(scripts/build/char/visualChanges.mjs). While such a buff is attached to
an actor, the costume replaces its worn avatars; the pieces' masks and
priority hide the equipment they cover, as any avatar's do. The hand
items have no visual mask, so the costume puts them away by its own
rule: weapon and shield hidden while the wearer stands or moves, drawn
again while a skill animates (costumeArmsAway).

===========================================================================
*/

/*
================
visualChangeAvatars

The costume pieces, as avatar rows, of the first visual-change buff
attached to gid, or undefined while none is.
================
*/
export function visualChangeAvatars(
	gid: number,
	effects: readonly { readonly gid: number; readonly skill: number; }[] | undefined,
	visualChanges: Readonly<Record<string, readonly number[]>> | undefined
): { slot: number; refObjId: number; typeFlags: number; plus: number; }[] | undefined {
	if ( !visualChanges || !effects ) return undefined;
	for ( const effect of effects ) {
		if ( effect.gid !== gid ) continue;
		const pieces = visualChanges[String( effect.skill )];
		if ( pieces?.length ) return pieces.map( refObjId => ({ slot: 0, refObjId, typeFlags: 0, plus: 0 }) );
	}
	return undefined;
}

/*
================
spiritCostumeAvatars

The costume rows a worn Spirit's lent skills can put on its wearer, or
undefined while none of them dresses. visualChangeAvatars answers for
an attached buff; this answers before the buff, from the lent skills
alone, so the wearer can warm the pieces while the Spirit is merely
worn and the skin swaps the moment the buff lands instead of a load
later (#5820, the suit rule in suit-socket.ts).
================
*/
export function spiritCostumeAvatars(
	spiritSkills: readonly number[] | undefined,
	visualChanges: Readonly<Record<string, readonly number[]>> | undefined
): { slot: number; refObjId: number; typeFlags: number; plus: number; }[] | undefined {
	if ( !visualChanges || !spiritSkills ) return undefined;
	const rows: { slot: number; refObjId: number; typeFlags: number; plus: number; }[] = [];
	for ( const skill of spiritSkills ) {
		for ( const refObjId of visualChanges[String( skill )] ?? [] ) {
			rows.push( { slot: 0, refObjId, typeFlags: 0, plus: 0 } );
		}
	}
	return rows.length ? rows : undefined;
}

/*
================
costumeArmsAway

Whether a costume puts its wearer's hand items away: while the Spirit's
buff holds, the weapon and the shield are hidden standing and moving,
and drawn only while a skill animates (the owner's account of the later
client, 2026-11-27; the shield half confirmed by BR-261204-1133-3E9C,
whose wearer kept hers on). casting is the body's own criterion
(auxiliary-motion.ts castAnimating): the transformation's self buff
keeps its cast for the buff's whole duration, so membership in the cast
table is not casting.
================
*/
export function costumeArmsAway( costumed: boolean, casting: boolean ): boolean {
	return costumed && !casting;
}
