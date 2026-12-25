/*
===========================================================================

ui.ts - renderer admission of the published UI command product

Validates and copies each published UiScene into renderer-owned commands
and projects portraits, equipment dolls and character anchors out of it.
An immutable command (deeply frozen, ui-equality.ts frozenUiQuad) is
copied once per published object and its copy kept while the producer
republishes that object: the UI owner freezes what it publishes and hands
back last publication's object for every unchanged command
(retainUiQuads), so admission meets it by identity and the device's packed
record skips it. Any other command is compared by value with the previous
product's at its index, as before. Text runs are validated once per run
object and kept by reference.

===========================================================================
*/

import type { UiScene, UiQuad, UiRect, UiTextRun } from "@/engine/contracts/ui";
import { frozenUiQuad, sameUiQuad } from "./ui-equality";
import { uiRecordCount, validTextRun, UI_RECORD_LIMIT } from "@/engine/foundation/rendering/text-run";

// The local player, seven party members and a trade partner outside the party.
export const PORTRAIT_CAPACITY = 9;

// The second doll target: a scene draws the player and the pet window's wolf.
export const DOLL2_TEXTURE = "__doll2";
/*
================
copyUi

Renderer admission copies the immutable command product; caller mutation cannot
alter retained commands. Invalid replacements leave the previous product intact.
================
*/
export function copyUi( scene: UiScene ): UiScene {
	return copyUiProduct( scene, { previous: undefined, owned: new WeakMap(), validated: new WeakSet() } );
}
/*
================
Admission

A preparation's retained state: the previous product (by-value
retention for mutable commands), each immutable command's copy by its
published object, and the text runs already validated.
================
*/
type Admission = {
	previous: UiScene | undefined;
	owned: WeakMap<UiQuad, UiQuad>;
	validated: WeakSet<UiTextRun>;
};

/*
================
vector

A finite four-number vector, copied.
================
*/
function vector( value: readonly number[] ): UiRect {
	if ( value.length !== 4 || !value.every( Number.isFinite ) ) throw new Error( "Invalid UI vector" );
	return [ value[0]!, value[1]!, value[2]!, value[3]! ];
}
/*
================
copyUiProduct

Text runs are deeply frozen and validated once per run object (the owner's
set), then retained by reference: a run cannot change after admission.
================
*/
function copyUiProduct( scene: UiScene, admission: Admission ): UiScene {
	if (
		!Number.isSafeInteger( scene.revision ) || !Number.isFinite( scene.width ) ||
		!Number.isFinite( scene.height ) || scene.width <= 0 || scene.height <= 0 || scene.width > 32768 ||
		scene.height > 32768 || scene.quads.length > UI_RECORD_LIMIT ||
		uiRecordCount( scene.quads ) > UI_RECORD_LIMIT
	) throw new Error( "Invalid UI scene" );
	const quads: UiQuad[] = scene.quads.map( ( quad, index ) => admittedQuad( quad, index, admission ) );
	return {
		revision: scene.revision,
		width: scene.width,
		height: scene.height,
		quads,
		...(scene.damageText ? { damageText: true } : {})
	};
}

/*
================
admittedQuad

The renderer's command for published quad at index: an immutable
command's copy by the object, else the previous product's command at
index when equal by value, else a new copy. An immutable quad's command
is kept by the object either way, so it is compared at most once.
================
*/
function admittedQuad( quad: UiQuad, index: number, admission: Admission ): UiQuad {
	const kept = admission.owned.get( quad );
	if ( kept ) return kept;
	const retained = admission.previous?.quads[index];
	const command = retained && sameUiQuad( retained, quad ) ? retained : admitQuad( quad, index, admission.validated );
	if ( frozenUiQuad( quad ) ) admission.owned.set( quad, command );
	return command;
}

/*
================
validSheet
================
*/
function validSheet( { columns, rows, frames, seconds }: NonNullable<UiQuad["sheet"]> ): boolean {
	return [ columns, rows, frames ].every( count => Number.isInteger( count ) && count > 0 ) &&
		frames <= columns * rows && Number.isFinite( seconds ) && seconds > 0;
}

/*
================
admitQuad

One published command validated and copied into a renderer-owned one.
================
*/
function admitQuad( quad: UiQuad, index: number, validated: WeakSet<UiTextRun> ): UiQuad {
	if ( typeof quad.texture !== "string" || quad.texture.length > 1024 ) {
		throw new Error( "Invalid UI texture reference" );
	}
	const rect = vector( quad.rect ),
		clip = vector( quad.clip ),
		color = vector( quad.color ),
		rightColor = quad.rightColor === undefined ? undefined : vector( quad.rightColor ),
		uv = vector( quad.uv );
	if (
		rect[2] < 0 || rect[3] < 0 || clip[2] < 0 || clip[3] < 0 || color.some( v => v < 0 || v > 1 ) ||
		rightColor?.some( v => v < 0 || v > 1 )
	) {
		throw new Error(
			"Invalid UI extent or color at quad " + index + " (" + quad.texture + "): rect=" +
				JSON.stringify( rect ) + ", clip=" + JSON.stringify( clip ) + ", color=" + JSON.stringify( color ) +
				", rightColor=" + JSON.stringify( rightColor )
		);
	}
	if ( quad.layer !== undefined && quad.layer !== "background" ) throw Error( "Invalid UI layer" );
	if ( quad.portraitGid !== undefined && (!Number.isSafeInteger( quad.portraitGid ) || quad.portraitGid <= 0) ) {
		throw Error( "Invalid portrait identity" );
	}
	if (
		quad.doll &&
		(!Number.isSafeInteger( quad.doll.gid ) || quad.doll.gid <= 0 || !Number.isFinite( quad.doll.yaw ))
	) throw Error( "Invalid equipment doll" );
	if ( quad.occlusion !== undefined && quad.occlusion !== "scene" && quad.occlusion !== "none" ) {
		throw Error( "Invalid UI occlusion" );
	}
	if ( quad.depth !== undefined && (!Number.isFinite( quad.depth ) || quad.depth < 0 || quad.depth > 1) ) {
		throw Error( "Invalid projected UI depth" );
	}
	if ( quad.rotation !== undefined && !Number.isFinite( quad.rotation ) ) throw Error( "Invalid UI rotation" );
	if (
		quad.characterAnchor !== undefined &&
		(!Number.isSafeInteger( quad.characterAnchor ) || quad.characterAnchor <= 0)
	) throw Error( "Invalid character anchor" );
	if ( quad.sampling !== undefined && quad.sampling !== "linear" && quad.sampling !== "nearest" ) {
		throw Error( "Invalid UI sampling" );
	}
	if (
		quad.uvTurn !== undefined && ![ 0, 1, 2, 3 ].includes( quad.uvTurn ) ||
		quad.tiled !== undefined && typeof quad.tiled !== "boolean" ||
		quad.additive !== undefined && typeof quad.additive !== "boolean" ||
		quad.fx !== undefined && quad.fx !== "staff-aura" && quad.fx !== "staff-spark" ||
		quad.sheet !== undefined && !validSheet( quad.sheet ) ||
		quad.alphaCutoff !== undefined &&
			(!Number.isFinite( quad.alphaCutoff ) || quad.alphaCutoff < 0 || quad.alphaCutoff > 1)
	) throw Error( "Invalid UI sampling" );
	let worldAnchor: UiQuad["worldAnchor"];
	if ( quad.worldAnchor ) {
		const a = quad.worldAnchor;
		if (
			!Number.isInteger( a.regionId ) || a.regionId < 0 || a.regionId > 65535 ||
			![ a.x, a.y, a.z ].every( Number.isFinite )
		) throw Error( "Invalid world anchor" );
		worldAnchor = { regionId: a.regionId, x: a.x, y: a.y, z: a.z };
	}
	let run: UiTextRun | undefined;
	if ( quad.run ) {
		if ( !validated.has( quad.run ) ) {
			if ( !validTextRun( quad.run ) ) throw Error( "Invalid UI text run" );
			validated.add( quad.run );
		}
		run = quad.run;
	}
	let mask: UiQuad["mask"];
	if ( quad.mask ) {
		const bounds = vector( quad.mask.rect );
		if (
			bounds[2] <= 0 || bounds[3] <= 0 || typeof quad.mask.texture !== "string" || !quad.mask.texture ||
			quad.mask.texture.length > 1024
		) throw Error( "Invalid UI mask" );
		mask = { rect: bounds, texture: quad.mask.texture };
	}
	return {
		...(quad.occlusion !== undefined ? { occlusion: quad.occlusion } : {}),
		rect,
		clip,
		color,
		...(rightColor ? { rightColor } : {}),
		uv,
		texture: quad.texture,
		...(quad.sampling !== undefined ? { sampling: quad.sampling } : {}),
		...(quad.depth !== undefined ? { depth: quad.depth } : {}),
		...(quad.doll ?
			{
				doll: {
					gid: quad.doll.gid,
					yaw: quad.doll.yaw,
					...(quad.doll.camera ? { camera: quad.doll.camera } : {}),
					...(quad.doll.mount ? { mount: true } : {}),
					...(quad.doll.fit ? { fit: true } : {})
				}
			} :
			{}),
		...(worldAnchor ? { worldAnchor } : {}),
		...(quad.portraitGid !== undefined ? { portraitGid: quad.portraitGid } : {}),
		...(quad.rotation !== undefined ? { rotation: quad.rotation } : {}),
		...(quad.uvTurn !== undefined ? { uvTurn: quad.uvTurn } : {}),
		...(quad.tiled ? { tiled: true } : {}),
		// The blend travels with the quad: dropping it drew every additive
		// effect sheet (Magic POP's deco, the alchemy result) blended, its
		// black square and all (#3446).
		...(quad.additive ? { additive: true } : {}),
		// The staff nameplate's layer travels with the quad too.
		...(quad.fx ? { fx: quad.fx } : {}),
		...(quad.sheet ? { sheet: quad.sheet } : {}),
		...(quad.alphaCutoff !== undefined ? { alphaCutoff: quad.alphaCutoff } : {}),
		...(quad.characterAnchor !== undefined ? { characterAnchor: quad.characterAnchor } : {}),
		...(quad.layer ? { layer: quad.layer } : {}),
		...(mask ? { mask } : {}),
		...(run ? { run } : {})
	};
}

/*
================
prepareUi

These memberships change only when a new UI product is admitted. Projection
still samples current character poses and camera matrices on every frame.
================
*/
export function prepareUi( scene: UiScene ) {
	return prepareCopiedUi( copyUi( scene ) );
}
/*
================
prepareCopiedUi
================
*/
function prepareCopiedUi( copied: UiScene ) {
	const anchors = new Set<number>(), portraits: number[] = [];
	let worldAnchors = false, portraitGid: number | undefined, doll: UiQuad["doll"], doll2: UiQuad["doll"];
	for ( const quad of copied.quads ) {
		if ( quad.characterAnchor !== undefined ) anchors.add( quad.characterAnchor );
		if ( quad.worldAnchor ) worldAnchors = true;
		// The second doll ("__doll2", the pet window's wolf) has its own target.
		if ( quad.doll && quad.texture === DOLL2_TEXTURE ) doll2 ??= quad.doll;
		else if ( !doll && quad.doll ) doll = quad.doll;
		if ( quad.portraitGid !== undefined && !portraits.includes( quad.portraitGid ) ) {
			portraits.push( quad.portraitGid );
		}
		if ( portraitGid === undefined && quad.portraitGid !== undefined ) portraitGid = quad.portraitGid;
	}
	if ( portraits.length > PORTRAIT_CAPACITY ) throw Error( "Portrait capacity exceeded" );
	const projected = {
		...copied,
		quads: copied.quads.map( q =>
			q.portraitGid === undefined ?
				q :
				{
					...q,
					texture: portraits.indexOf( q.portraitGid ) === 0 ?
						"__portrait" :
						"__portrait" + portraits.indexOf( q.portraitGid )
				}
		)
	};
	return {
		scene: projected,
		portraits,
		anchors: anchors as ReadonlySet<number>,
		worldAnchors,
		portraitGid,
		doll,
		doll2
	};
}

/*
================
createUiPreparation

One renderer owns its admitted commands: each published command object is
validated and copied once, and its copy is the command again while the
producer republishes that object. Equality by value is the producer's
(ui-equality.ts retainUiQuads), which hands back the last object of every
unchanged command, so it is compared once per publication, not again here.
A failed admission publishes nothing, and every copy it keeps passed
validation. Resize, a null scene and reset start over. Texture completion
changes command values or texture resources, not validated command ownership;
device recovery keeps CPU commands and recreates GPU resources independently.
================
*/
export function createUiPreparation() {
	const admission: Admission = { previous: undefined, owned: new WeakMap(), validated: new WeakSet() };
	/*
	================
	restart

	A resize, a null scene or a reset: nothing is retained.
	================
	*/
	function restart() {
		admission.previous = undefined;
		admission.owned = new WeakMap();
	}
	return {
		/*
		================
		prepare
		================
		*/
		prepare( scene: UiScene | null ) {
			if ( !scene ) {
				restart();
				return null;
			}
			const previous = admission.previous;
			if ( previous && (previous.width !== scene.width || previous.height !== scene.height) ) restart();
			const copied = copyUiProduct( scene, admission );
			admission.previous = copied;
			return prepareCopiedUi( copied );
		},
		reset: restart
	};
}
