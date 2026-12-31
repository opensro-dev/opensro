/*
===========================================================================

treasureChests.mjs - the Treasure Rush chests' own looks

Port-only, custom (SRO_SERVER_MISSIONS, docs/features/SERVER_MISSIONS.md).
The server builds the three chest references at boot (5004001-3,
apps/server/internal/game/world/monster/treasure_chest.go); no
characterdata row names them, so the NPC bake publishes their models
here, as owned rows keyed by those references. Every chest is the
Pandora box's bake (its skeleton and every clip: the stand hovers, the
death throws the lid open), with a body and a material composed from
native parts:

	Bronze  the Qin-Shi tomb box's mesh wearing the Pandora box's material
	Silver  the Pandora box's mesh wearing the Qin-Shi box's material
	Golden  the Qin-Shi tomb box's mesh wearing drop_ch_equip's texture,
	        as the v1.150 file res/npc/treasurebox.bsr pairs them, its
	        cut-out and the box's inside filled from the Qin-Shi box's
	        texture (treasureChestTexture.mjs)

The two box meshes are one model: the same 439 vertices in the same
order with the same UVs, the Qin-Shi box centred on its origin. So the
Qin-Shi mesh takes the Pandora box's skin vertex by vertex (its lid on
the lid bone) once lifted onto the Pandora box's bind frame, and each
box wears the other's texture cleanly. drop_ch_equip's UVs do not
match the mesh (the owner's pick), so the Golden chest keeps the
Qin-Shi box's opaque material and takes only that texture, composed:
drop_ch_equip cuts its item model out with its texture's alpha (flag
0x200), which would cut holes in the box.

Every row stands at the Pandora box's characterdata scale, the size the
chests had when they borrowed its model; the server's modelScale (1.0 /
1.2 / 1.5) still applies on top.

The Pandora box comes with the VSRO stage (winter_event_import.py): a
build without it publishes no chest, and the chests keep the borrowed
model the server names (the client prefers a reference's own row when
the build has one, appearance-lookup.ts).

===========================================================================
*/
import { characterMaterialVariants } from "./materialVariants.mjs";
import { bakeCharacterResource } from "./npcResourceBake.mjs";
import { resourceGlbOutput } from "./resourceGlbOutput.mjs";
import { assembleStaticBsrModel } from "./compileBsrVisual.mjs";
import { composeGoldenTexture } from "./treasureChestTexture.mjs";
import { pngFromRgba } from "../textures/gameImages.mjs";
import { loadMaterialTextures } from "../shared/jmxAssetIO.mjs";
import { loadOptionalDataAsset } from "../shared/optionalDataAsset.mjs";
import {
	GOLDEN_BOX_BSR,
	PANDORA_BSR,
	PANDORA_CODENAME,
	QINSHI_BOX_BSR,
	TREASURE_CHESTS
} from "./treasureChestModels.mjs";

export { PANDORA_CODENAME } from "./treasureChestModels.mjs";

/*
================
defaultMaterial

The material a BSR's default set (slot 0) holds first: a box's one
material, with its texture, flags and colours. Null when the build
lacks the BSR.
================
*/
async function defaultMaterial( bsrPath ) {
	const source = await loadOptionalDataAsset( bsrPath );
	if ( source === null ) return null;
	const setPath = characterMaterialVariants( source, bsrPath ).get( 0 );
	if ( !setPath ) throw Error( `${bsrPath}: no default material set` );
	const materials = await loadMaterialTextures( [ setPath ], {
		onWarning: message => {
			throw Error( message );
		}
	} );
	const first = materials.values().next().value;
	if ( !first?.texturePath ) throw Error( `${bsrPath}: its default material set has no textured material` );
	return first;
}

/*
================
goldenMaterial

The Qin-Shi box's material wearing the composed Golden texture
(treasureChestTexture.mjs) for the chest's body mesh.
================
*/
function goldenMaterial( boxMaterial, itemMaterial, mesh ) {
	const texture = composeGoldenTexture( {
		mesh,
		itemTexturePath: itemMaterial.texturePath,
		boxTexturePath: boxMaterial.texturePath
	} );
	if ( texture.insideFaces === 0 ) throw Error( "the Golden chest's body shows no inside faces" );
	return {
		...boxMaterial,
		textureName: itemMaterial.textureName,
		texturePath: undefined,
		pngBytes: pngFromRgba( texture.width, texture.height, texture.rgba )
	};
}

/*
================
wearing

The avatar's materials replaced by one: every mesh's material name
resolves to it (avatarToGlb looks a mesh's material up by name).
================
*/
export function wearing( avatar, material ) {
	return new Map( avatar.parts.map( part => [ part.mesh.materialName, material ] ) );
}

/*
================
minY
================
*/
function minY( positions ) {
	let low = Infinity;
	for ( let i = 1; i < positions.length; i += 3 ) low = Math.min( low, positions[i] );
	return low;
}

/*
================
reshaped

The rigged avatar's one body replaced by another mesh of the same
vertices: the body's positions, normals, UVs and triangles, lifted so
its lowest vertex stands where the rigged one's does; the rig's skin
(bone indices and weights, vertex by vertex) is kept. A body of another
vertex count is not the same model and is refused.
================
*/
export function reshaped( avatar, body ) {
	if ( avatar.parts.length !== 1 ) throw Error( `a chest rig has ${avatar.parts.length} meshes, want 1` );
	const [part] = avatar.parts;
	if ( body.vertexCount !== part.mesh.vertexCount ) {
		throw Error( `a chest body has ${body.vertexCount} vertices, its rig ${part.mesh.vertexCount}` );
	}
	const lift = minY( part.mesh.positions ) - minY( body.positions );
	const positions = Float32Array.from( body.positions );
	for ( let i = 1; i < positions.length; i += 3 ) positions[i] += lift;
	const mesh = {
		...part.mesh,
		positions,
		normals: body.normals,
		uvs: body.uvs,
		indices: body.indices,
		triangleCount: body.triangleCount
	};
	return { ...avatar, parts: [ { ...part, mesh } ] };
}

/*
================
chestRow

A chest's manifest row: the owned resource key, its own reference and
the Pandora row's scale and sound profile.
================
*/
function chestRow( chest, pandora, baked ) {
	const { retailAnimationCatalog: _catalog, allowedClips: _allowed, materialVariants: _variants, ...fields } = baked;
	return {
		codename: chest.codename,
		refObjId: chest.refObjId,
		eventRain: false,
		kind: "treasure",
		bsr: chest.bsr,
		...(pandora.soundProfileName ? { soundProfileName: pandora.soundProfileName } : {}),
		scalePercent: pandora.scalePercent,
		materialKind: 0,
		...fields
	};
}

/*
================
publishTreasureChests

The chests' rows for the manifest, written into publicAssetsRoot.
pandora is the bake's MOB_EVENT_PANDORA entry (its scale); without one
no chest is published, as the chests would have no rig or size.
================
*/
export async function publishTreasureChests( publicAssetsRoot, pandora ) {
	if ( !pandora || pandora.error ) {
		console.warn(
			`[npc] treasure chests: no ${PANDORA_CODENAME} in this build; the chests keep its borrowed model`
		);
		return [];
	}
	const pandoraMaterial = await defaultMaterial( PANDORA_BSR );
	const qinshiMaterial = await defaultMaterial( QINSHI_BOX_BSR );
	const itemMaterial = await defaultMaterial( GOLDEN_BOX_BSR );
	if ( !pandoraMaterial || !qinshiMaterial || !itemMaterial ) {
		throw Error(
			`[npc] treasure chests: ${PANDORA_BSR}, ${QINSHI_BOX_BSR} and ${GOLDEN_BOX_BSR} must all be in the build`
		);
	}
	const [qinshiBody] = (await assembleStaticBsrModel( QINSHI_BOX_BSR )).parts.map( part => part.mesh );
	const looks = {
		bronze: { body: qinshiBody, material: () => pandoraMaterial },
		silver: { body: null, material: () => qinshiMaterial },
		golden: { body: qinshiBody, material: mesh => goldenMaterial( qinshiMaterial, itemMaterial, mesh ) }
	};
	const rows = [];
	for ( const chest of TREASURE_CHESTS ) {
		const look = looks[chest.rarity];
		const output = resourceGlbOutput( chest.bsr, { namespace: "npc", publicAssetsRoot } );
		const baked = await bakeCharacterResource( PANDORA_BSR, output, true, undefined, undefined, {
			reshape: avatar => {
				const body = look.body ? reshaped( avatar, look.body ) : avatar;
				return { ...body, materials: wearing( body, look.material( body.parts[0].mesh ) ) };
			}
		} );
		rows.push( chestRow( chest, pandora, baked ) );
		console.log( `[npc] OK   ${chest.codename.padEnd( 20 )} -> ${baked.glb} (treasure chest)` );
	}
	return rows;
}
