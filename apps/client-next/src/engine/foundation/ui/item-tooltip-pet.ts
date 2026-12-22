/*
===========================================================================

item-tooltip-pet.ts - the skills an attack pet's summon scroll leads to

Port-only, custom (#6613): v1.150 pets have no skill tree. While the shard
publishes SRO_ATTACK_PET_EXPANSION, an attack or Fellow summon scroll
names its pet's active and passive skill families, from the same design
data the training window reads. Pure.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { PET_DESIGN } from "./pet-design-data";
import type { TooltipRow } from "./tooltip-rows";

// TID 3/2/1/1, the attack-pet summon scroll; the port's Fellow scrolls
// share it. A pickup pet's scroll is 3/2/1/2 and its pet has no skills.
const TYPE_MASK = 0xfffe;
const ATTACK_PET_SCROLL = 0x8cc;
// The server's PetKind (companion/design.go): these pets have a tree of
// their own, and every other one, the Fox and the Fellows too, trains the
// Wolf's. A scroll's codename carries its pet's prefix.
const OWN_TREES: readonly string[] = [ "Bear", "Penguin", "Crow" ];
const SHARED_TREE = "Wolf";
const HEADING_COLOR = 0xffffd953;
const SKILL_COLOR = 0xffefdaa4;
// Each tree's rows, built once: the design data never changes, and a held
// hover on a mall card asks every frame.
const TREE_ROWS = new Map<string, readonly TooltipRow[]>();

/*
================
petTree

The name of the skill tree a summon scroll's pet trains.
================
*/
function petTree( codename: string ): string {
	const own = PET_DESIGN.pets.find( pet =>
		OWN_TREES.includes( pet.name ) && codename.includes( pet.codenamePrefix )
	);
	return own?.name ?? SHARED_TREE;
}

/*
================
families

A tree's skill families in the training window's row order, each once.
================
*/
function families( tree: string, active: boolean ): string {
	const skills = PET_DESIGN.treeSkills.filter( skill => skill.pet === tree && skill.active === active );
	const rows = [ ...skills ].sort( ( a, b ) => a.row - b.row );
	return [ ...new Set( rows.map( skill => skill.family ) ) ].join( ", " );
}

/*
================
treeRows
================
*/
function treeRows( tree: string ): readonly TooltipRow[] {
	return [
		{ value: "Pet skills", color: HEADING_COLOR },
		{ value: "Active: " + families( tree, true ), color: SKILL_COLOR },
		{ value: "Passive: " + families( tree, false ), color: SKILL_COLOR }
	];
}

/*
================
itemTooltipPet
================
*/
export function itemTooltipPet( item: InventoryItem ): readonly TooltipRow[] {
	return (item.typeFlags & TYPE_MASK) === ATTACK_PET_SCROLL ? petScrollRows( item.codename ) : [];
}

/*
================
petScrollRows

The block for an attack-pet scroll's codename. The Item Mall's offers name
theirs directly (MallOffer.petScroll). Without a codename the pet is
unknown, so no skills are named rather than wrong ones.
================
*/
export function petScrollRows( codename: string | undefined ): readonly TooltipRow[] {
	if ( !codename ) return [];
	const tree = petTree( codename );
	let rows = TREE_ROWS.get( tree );
	if ( !rows ) TREE_ROWS.set( tree, rows = treeRows( tree ) );
	return rows;
}
