/*
===========================================================================

monster-nameplate.ts - party classification beside a monster's world name

The spawn record's auxiliary rarity byte owns this mark. Base rarity controls
the target-panel grade separately; champion and giant party monsters share
the same overhead mark as ordinary party monsters.

Port-only, custom: a reference row's name emblem (EntityNameEmblem, the
Enraged uniques' STR and INT marks) takes the same slot, and while its
image is loaded the board shows the emblem's name in place of the full
one; until then the full name shows alone.

===========================================================================
*/

import type { EntityNameEmblem, EntityState } from "@/engine/contracts/world";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

const PARTY_MONSTER_ICON = "Media/icon/item/etc/europe_partymob.ddj";
const PARTY_AUXILIARY_FLAG = 1;
const ICON_SIZE = 16;
const ICON_NAME_OFFSET = 20;
const NATIVE_BOARD_OFFSET = 1.5;

/*
================
hasMonsterPartyMark

Whether a monster carries the party mark (CICMonster+771 == 1).
================
*/
export function hasMonsterPartyMark( entity: EntityState ): boolean {
	return entity.kind === "monster" && entity.rarityAuxIcon === PARTY_AUXILIARY_FLAG;
}

/*
================
monsterPartyNameplate

862060 kind 4 tests CICMonster+771 == 1 and draws a 16-pixel mark twenty
pixels before the 781940 name-board origin. Selection changes name width,
so placement consumes the measured width rather than a guessed name length.
================
*/
export function monsterPartyNameplate( entity: EntityState, nameSize: readonly [number, number] ) {
	if ( !hasMonsterPartyMark( entity ) || nameSize[1] <= 0 ) return null;
	return { path: nativeImage( PARTY_MONSTER_ICON ), rect: markRect( nameSize ) };
}

/*
================
monsterEmblemPath

Port-only, custom: the image of a monster's name emblem, "" when its row
names none. The caller requests it and tells monsterDrawnEmblem whether
it is loaded.
================
*/
export function monsterEmblemPath( entity: EntityState ): string {
	return entity.kind === "monster" ? entity.nameEmblem?.path ?? "" : "";
}

/*
================
monsterDrawnEmblem

The name emblem a monster draws: its row's, once its image is loaded
(loaded), else none. The overhead board and the target window ask this
one question, so the shorter name never shows without its emblem.
================
*/
export function monsterDrawnEmblem( entity: EntityState, loaded: boolean ): EntityNameEmblem | undefined {
	return loaded && entity.kind === "monster" ? entity.nameEmblem : undefined;
}

/*
================
monsterShownName

The name a monster's overhead board and target window show: the drawn
emblem's name (monsterDrawnEmblem), else its own.
================
*/
export function monsterShownName( entity: EntityState, loaded: boolean ): string | undefined {
	return monsterDrawnEmblem( entity, loaded )?.name ?? entity.name;
}

/*
================
monsterNameplateMark

The mark left of a monster's overhead name: its name emblem (port-only,
custom) in the Party Monster mark's rect, else the party mark. The
emblem's path is returned before it loads so the caller requests it;
the caller draws it only once loaded.
================
*/
export function monsterNameplateMark( entity: EntityState, nameSize: readonly [number, number] ) {
	if ( entity.kind !== "monster" || !entity.nameEmblem ) return monsterPartyNameplate( entity, nameSize );
	if ( nameSize[1] <= 0 ) return null;
	return { path: entity.nameEmblem.path, rect: markRect( nameSize ) };
}

/*
================
markRect

The party mark's rect, as monsterPartyNameplate cites it: a 16-pixel
mark twenty pixels before the name board's origin.
================
*/
function markRect( nameSize: readonly [number, number] ): UiRect {
	return [
		-(nameSize[0] >> 1) - NATIVE_BOARD_OFFSET - ICON_NAME_OFFSET,
		-(nameSize[1] >> 1) - NATIVE_BOARD_OFFSET,
		ICON_SIZE,
		ICON_SIZE
	];
}
