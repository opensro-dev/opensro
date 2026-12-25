/*
===========================================================================

berserk-suit.ts - the suit a Berserk look wears

Port-only, not native (SRO_BERSERK_LOOKS). The later client's look scrolls
turn a Berserk character into a panda, a penguin or a white tiger: a whole
suit on the character's own skeleton. The build publishes each suit as an
avatar record of the equipment catalog and names it by look number in
dress.berserkLooks (scripts/build/char/berserkLooks.mjs). While a character
with a running look is Berserk, the suit replaces its worn avatars and its
mask hides the equipment under it; weapon and shield stay. A build without
the suits shows the plain Berserk.

===========================================================================
*/

// The looks in wire order from 1 (the server's berserkLooks), each with the
// effect records it wears: the later tables' first and second Berserk.
const BERSERK_LOOKS = [
	{ first: "HWANLOOKS_PANDA_01", second: "HWANLOOKS_PANDA_02" },
	{ first: "HWANLOOKS_PENGUIN_01", second: "HWANLOOKS_PENGUIN_02" },
	{ first: "HWANLOOKS_WHITEAUSTRALIA_01", second: "HWANLOOKS_WHITEAUSTRALIA_02" }
] as const;
// The appearance state's body visual, and its Berserk value.
const BODY_VISUAL = 2;
const BERSERK_BODY = 1;

export type BerserkLooks = Readonly<Record<number, number>>;
export type BerserkSuits = Readonly<Record<string, number>>;
type AvatarRow = { slot: number; refObjId: number; typeFlags: number; plus: number; };

/*
================
knownBerserkLook

Whether a look number from the wire is one of the looks, or 0 for none.
================
*/
export function knownBerserkLook( look: number ): boolean {
	return look >= 0 && look <= BERSERK_LOOKS.length;
}

/*
================
suitRow

The avatar row of a look's suit, or undefined when the build has none.
================
*/
export function suitRow( look: number | undefined, suits: BerserkSuits | undefined ): AvatarRow[] | undefined {
	const refObjId = look ? suits?.[String( look )] : undefined;
	return refObjId === undefined ? undefined : [ { slot: 0, refObjId, typeFlags: 0, plus: 0 } ];
}

/*
================
berserkSuit

What a Berserk character with a running look wears instead of its avatars,
or undefined.
================
*/
export function berserkSuit(
	entity: { readonly gid: number; readonly appearanceState?: ArrayLike<number> | undefined; },
	looks: BerserkLooks | undefined,
	suits: BerserkSuits | undefined
): AvatarRow[] | undefined {
	if ( entity.appearanceState?.[BODY_VISUAL] !== BERSERK_BODY ) return undefined;
	return suitRow( looks?.[entity.gid], suits );
}

/*
================
berserkLookRecord

The effect record a look's Berserk wears instead of the plain one, or
undefined when the catalog has none.
================
*/
export function berserkLookRecord(
	look: number | undefined,
	blue: boolean,
	records: Readonly<Record<string, unknown>> | null | undefined
): string | undefined {
	const names = look ? BERSERK_LOOKS[look - 1] : undefined;
	const name = blue ? names?.second : names?.first;
	return name !== undefined && records?.[name] ? name : undefined;
}
