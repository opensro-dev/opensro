/*
===========================================================================

entity-name-emblem.ts - a reference row's name emblem, read from the
world catalog

Port-only, custom: the server may name, on a reference row, an archive
icon its entities wear left of their overhead name and beside their
target window's grade, with the name shown beside it and a short label
in its colour (contracts/world.ts EntityNameEmblem; the Enraged uniques'
STR and INT marks). Nothing native carries one; a row without it is
native.

===========================================================================
*/
import type { EntityNameEmblem } from "@/engine/contracts/world";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

const MAX_TEXTURE_LENGTH = 128;
// The longest name and label a row may carry (a reference name and a
// build tag).
const MAX_NAME_LENGTH = 64;
const MAX_LABEL_LENGTH = 8;
// Red, green and blue.
const COLOUR_CHANNELS = 3;

/*
================
referenceNameEmblem

A catalog row's nameEmblem field: undefined when absent, else the
validated emblem with its published image path. Throws on any other
shape; the catalog is the server's, and a bad row is a contract fault,
not a cosmetic one.
================
*/
export function referenceNameEmblem( value: unknown ): EntityNameEmblem | undefined {
	if ( value === undefined ) return undefined;
	const row = value as { texture?: unknown; name?: unknown; label?: unknown; labelColor?: unknown; } | null;
	if (
		!row || typeof row !== "object" || typeof row.texture !== "string" ||
		row.texture.length > MAX_TEXTURE_LENGTH || !archiveImagePath( row.texture ) ||
		!text( row.name, MAX_NAME_LENGTH ) || !text( row.label, MAX_LABEL_LENGTH ) || !unitColour( row.labelColor )
	) {
		throw Error( "Invalid entity reference name emblem" );
	}
	return {
		path: nativeImage( row.texture ),
		name: row.name,
		label: row.label,
		labelColor: [ row.labelColor[0]!, row.labelColor[1]!, row.labelColor[2]! ]
	};
}

/*
================
archiveImagePath

Whether texture is "Media/", lower-case letter, digit, '_' or '-'
segments, then ".ddj" (the server's monster.EmblemTextureValid rule).
================
*/
function archiveImagePath( texture: string ): boolean {
	return /^Media(?:\/[a-z0-9_-]+)+\.ddj$/.test( texture );
}

/*
================
text

Whether value is a non-blank string of at most max characters.
================
*/
function text( value: unknown, max: number ): value is string {
	return typeof value === "string" && value.trim() !== "" && value.length <= max;
}

/*
================
unitColour

Whether value is an RGB triple with every channel in [0, 1].
================
*/
function unitColour( value: unknown ): value is readonly number[] {
	if ( !Array.isArray( value ) || value.length !== COLOUR_CHANNELS ) return false;
	return value.every( v => typeof v === "number" && Number.isFinite( v ) && v >= 0 && v <= 1 );
}
