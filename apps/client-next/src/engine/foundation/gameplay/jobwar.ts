/*
===========================================================================

jobwar.ts - which transport is the job war's caravan, whose goods

Port-only, not native (the server's SRO_JOB_WAR). The war's caravan is
shown as a native trade transport, owned by nobody: owner gid 0. Each
run draws its animal (the server's monster.JobWarActors): the
Behemoth, the Dark Lizard, the White Elephant or the Rhinoceros. A
player's own transport always carries its owner, so the war's
presentation rules (its size) key on both and never reach a
player's transport.

The goods it sheds carry the server's marker as their owner string
(jobwar.MarkerPrefix plus the run id); players read the caravan there
instead.

===========================================================================
*/

// JOB_WAR_REF is COS_T_BEHEMOTH, the first caravan animal and the GM
// console's reference.
export const JOB_WAR_REF = 22476;
// JOB_WAR_ANIMAL_REFS are the caravan's animals (the server's
// monster.JobWarActors): COS_T_BEHEMOTH, COS_T_LIZARD,
// COS_T_WHITEELEPHANT_120 and COS_T_RHINOCEROS_120.
export const JOB_WAR_ANIMAL_REFS = [ 22476, 22475, 23249, 23257 ] as const;
// JOB_WAR_SCALE draws every caravan animal twice a trader's size (owner,
// 2026-12-01; the server's body radius follows).
export const JOB_WAR_SCALE = 2;
// JOB_WAR_GOODS_OWNER_PREFIX opens the owner string of the war's goods
// (the server's jobwar.MarkerPrefix). Its colon is outside the job alias
// charset, so no trader's alias begins with it.
export const JOB_WAR_GOODS_OWNER_PREFIX = "jobwar:";
// JOB_WAR_GOODS_OWNER_LABEL is what players read as those goods' owner.
export const JOB_WAR_GOODS_OWNER_LABEL = "Caravan";

/*
================
jobWarGoodsOwner

The owner a goods record shows: the caravan for the war's marker, any other owner string (a trader's alias) as sent.
================
*/
export function jobWarGoodsOwner( owner: string ): string {
	return owner.startsWith( JOB_WAR_GOODS_OWNER_PREFIX ) ? JOB_WAR_GOODS_OWNER_LABEL : owner;
}

/*
================
jobWarCaravan

True for the war's caravan: a COS of one of the caravan animals' references
with no owner.
================
*/
export function jobWarCaravan(
	entity: { readonly kind: string; readonly refObjId?: number; readonly ownerGid?: number; }
): boolean {
	return entity.kind === "cos" && (JOB_WAR_ANIMAL_REFS as readonly number[]).includes( entity.refObjId ?? 0 ) &&
		!entity.ownerGid;
}

/*
================
jobWarScale

The size factor a transport is drawn at: JOB_WAR_SCALE for the war's
caravan, 1 for every other transport.
================
*/
export function jobWarScale(
	entity: { readonly kind: string; readonly refObjId?: number; readonly ownerGid?: number; }
): number {
	return jobWarCaravan( entity ) ? JOB_WAR_SCALE : 1;
}

// JOB_WAR_NATIVE_RUN is each caravan animal's own run speed
// (characterdata column 47), the speed its run cycle is authored for; a
// transport's walk cycle is authored for JOB_WAR_NATIVE_WALK (column 46).
export const JOB_WAR_NATIVE_RUN = {
	22476: 30,
	22475: 40,
	23249: 42,
	23257: 42
} as const;
export const JOB_WAR_NATIVE_WALK = 20;

/*
================
jobWarStrideRate

The rate a caravan's walk or run cycle plays at, so its feet keep to the
ground: the speed it moves at (the route's, sent on its spawn row) over
the speed the cycle is authored for (JOB_WAR_NATIVE_RUN / _WALK), and
over its drawn scale (jobWarScale: a model drawn twice as large covers
twice the ground per stride). 1 for every other actor, and when either
speed is unknown.
================
*/
export function jobWarStrideRate(
	entity: {
		readonly kind: string;
		readonly refObjId?: number;
		readonly ownerGid?: number;
		readonly walkSpeed?: number;
		readonly runSpeed?: number;
	},
	running: boolean
): number {
	if ( !jobWarCaravan( entity ) ) return 1;
	const authored = running ?
		(JOB_WAR_NATIVE_RUN as Readonly<Record<number, number>>)[entity.refObjId ?? 0] :
		JOB_WAR_NATIVE_WALK;
	const speed = running ? entity.runSpeed : entity.walkSpeed;
	const pace = authored && speed && speed > 0 ? speed / authored : 1;
	return pace / jobWarScale( entity );
}

/*
================
jobWarTargetLabel

Use the current map sign, including for players who arrived after a break.
An older server only sends "Caravan". Keep the animal name in that case.
================
*/
export function jobWarTargetLabel(
	target: Parameters<typeof jobWarCaravan>[0] & { readonly gid: number; },
	signs?: readonly { readonly gid: number; readonly name: string; }[]
): string | undefined {
	if ( !jobWarCaravan( target ) ) return undefined;
	const label = signs?.find( row => row.gid === target.gid )?.name;
	return label && label !== "Caravan" ? label : undefined;
}
