/*
===========================================================================

target-menu-hud.ts - the optional later-client player context menu

The menu owns its pending selection and follows subsequent player targets.
The UI lends its command and layout owners; the window requests its layout
only when a player opens it.

===========================================================================
*/
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import {
	resLayoutFramePrefix,
	resLayoutImagePath,
	resLayoutUvRect,
	type ResLayout,
	type ResLayoutControl,
	type ResLayoutImages,
	type ResLayoutSet
} from "@/engine/foundation/ui/res-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView, HudActivation } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";

// CNIFTargetMenu button ids and the existing action used for a party invite.
const PARTY_INVITE_ACTION = 1007;
// A refused selection must not revive this menu on a later click.
const PENDING_SELECTION_TIMEOUT_MS = 1500;
const BUTTONS = [
	[ "14", "target-menu:whisper", "Whisper" ],
	[ "15", "target-menu:exchange", "Exchange" ],
	[ "17", "target-menu:friend", "Add friend" ],
	[ "16", "target-menu:party", "Party invite" ],
	[ "18", "target-menu:trace", "Trace" ]
] as const;
const COLOR_BYTE_MASK = 255, COLOR_BYTE_SCALE = 255;
const COLOR_ALPHA_SHIFT = 24, COLOR_RED_SHIFT = 16, COLOR_GREEN_SHIFT = 8;

/*
================
TargetMenuDeps
================
*/
export interface TargetMenuDeps {
	draw: ReturnType<typeof createHudDraw>;
	skin: { v1696(): boolean; text( key: string, fallback: string ): string; };
	layouts: {
		request( set: ResLayoutSet, name: string, setImages?: ResLayoutImages ): void;
		take( set: ResLayoutSet, name: string ): ResLayout | null;
	};
	// The v1.696 images with the index's shared stems; null until it decodes.
	images(): ResLayoutImages | null;
	route( id: string ): void;
	runAction( id: number ): void;
	sendGameplay( command: GameplayCommand ): void;
	exchangeAction: number;
	traceAction: number;
}

/*
================
MenuState
================
*/
interface MenuState {
	gid: number;
	previousTarget: number;
	pending: boolean;
	openedAt: number;
	x: number;
	y: number;
	name: string;
}

/*
================
menuNode

The .2dt coordinates are in the designer canvas, not relative to the root.
================
*/
function menuNode( control: ResLayoutControl, type: string, images: ResLayoutImages | null ): AuthoredControl {
	const color = control.color, uv = resLayoutUvRect( control.uv );
	return {
		name: control.key,
		id: control.id,
		type,
		rect: control.rect,
		client: [ 0, 0, 0, 0 ],
		uv: uv ? [ uv[0], uv[1], uv[2] - uv[0], uv[3] - uv[1] ] : [ 0, 0, 1, 1 ],
		texture: type === "CIFFrame" ?
			resLayoutFramePrefix( control.frame, images ) :
			resLayoutImagePath( control.texture, images ),
		size: [ control.rect[2], control.rect[3] ],
		text: "",
		color: [
			((color >>> COLOR_RED_SHIFT) & COLOR_BYTE_MASK) / COLOR_BYTE_SCALE,
			((color >>> COLOR_GREEN_SHIFT) & COLOR_BYTE_MASK) / COLOR_BYTE_SCALE,
			(color & COLOR_BYTE_MASK) / COLOR_BYTE_SCALE,
			(color >>> COLOR_ALPHA_SHIFT) / COLOR_BYTE_SCALE
		],
		fontIndex: 0,
		hAlign: 1,
		vAlign: 1
	};
}

/*
================
createTargetMenuHud
================
*/
export function createTargetMenuHud( deps: TargetMenuDeps ) {
	let state: MenuState | null = null;
	const { authoredChrome, authoredImage, authoredText, rect } = deps.draw;

	/*
	================
	open
	================
	*/
	function open( gid: number, x: number, y: number, previousTarget: number, now: number ) {
		state = { gid, x, y, previousTarget, pending: true, openedAt: now, name: "" };
	}

	/*
	================
	followTarget

	Wait for the selection sent on open before treating an unchanged prior
	target as a retarget or release. Once acknowledged, follow player changes.
	================
	*/
	function followTarget( view: HudView ): boolean {
		if ( !state || !view.game || !view.next ) return false;
		const selected = view.game.target ?? 0;
		if (
			state.pending && (view.now - state.openedAt >= PENDING_SELECTION_TIMEOUT_MS ||
				(selected !== state.previousTarget && selected !== state.gid))
		) {
			state = null;
			return false;
		}
		if ( state.pending && selected === state.gid ) state.pending = false;
		else if ( !state.pending || selected !== state.previousTarget ) {
			const target = view.next.entities.find( entity => entity.gid === selected );
			if ( !target || target.kind !== "player" || selected === view.game.localGid ) {
				state = null;
				return false;
			}
			state.gid = target.gid;
			state.pending = false;
		}
		const target = view.next.entities.find( entity => entity.gid === state!.gid );
		if ( !target || target.kind !== "player" || target.gid === view.game.localGid ) {
			state = null;
			return false;
		}
		state.name = target.name;
		return true;
	}

	/*
	================
	drawButton

	The native button-family index does not include the later art set.
	================
	*/
	function drawButton(
		frame: UiAuthoredFrame,
		control: ResLayoutControl,
		images: ResLayoutImages | null,
		ox: number,
		oy: number,
		id: string,
		fallback: string
	) {
		const node = menuNode( control, "CIFButton", images );
		const r: UiRect = [ ox + control.rect[0], oy + control.rect[1], control.rect[2], control.rect[3] ];
		const normal = node.texture,
			focus = imageFace( normal, "_focus" ),
			press = imageFace( normal, "_press" );
		frame.paths.push( normal, focus, press );
		const label = deps.skin.text( control.textKey, fallback );
		frame.controls.push( { id, label, rect: r, kind: "button" } );
		frame.blocks.push( r );
		const face = frame.pressed === id && frame.hover === id ?
			press :
			frame.pressed === null && (frame.hover === id || frame.focus === id) ?
			focus :
			normal;
		const shown = frame.resources.has( face ) ? face : normal;
		if ( frame.resources.has( shown ) ) rect( frame, r, frame.white, shown );
		authoredText( frame, node, ox, oy, label );
	}

	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ) {
		if ( !state ) return;
		// Port-only, not native (v1.696 interface, #5118): this menu does not exist in v1.150.
		if ( !deps.skin.v1696() || view.compact || !view.worldVisible ) {
			state = null;
			return;
		}
		if ( !followTarget( view ) || !state ) return;
		const images = deps.images();
		if ( !images ) return;
		deps.layouts.request( "res-ui-v1696", "targetmenu", images );
		// Do not expose actions until the selected target has caught up with the click.
		if ( state.pending ) return;
		const layout = deps.layouts.take( "res-ui-v1696", "targetmenu" );
		if ( !layout ) return;
		const root = layout.root,
			x = Math.max( 0, Math.min( state.x, frame.w - root.rect[2] ) ),
			y = Math.max( 0, Math.min( state.y, frame.h - root.rect[3] ) );
		const ox = x - root.rect[0], oy = y - root.rect[1];
		frame.blocks.push( [ x, y, root.rect[2], root.rect[3] ] );
		authoredChrome( frame, menuNode( layout.controls["3"]!, "CIFNormalTile", layout.images ), ox, oy );
		authoredChrome( frame, menuNode( root, "CIFFrame", layout.images ), ox, oy );
		const name = menuNode( layout.controls["8"]!, "CIFStatic", layout.images );
		authoredImage( frame, name, ox, oy );
		authoredText( frame, name, ox, oy, state.name, true );
		for ( const [key, id, fallback] of BUTTONS ) {
			drawButton( frame, layout.controls[key]!, layout.images, ox, oy, id, fallback );
		}
	}

	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( !state || state.pending || !deps.skin.v1696() ) return ACTIVATION_NONE;
		const name = state.name;
		if ( id === "target-menu:whisper" ) deps.route( "whisper-name:" + name );
		else if ( id === "target-menu:exchange" ) deps.runAction( deps.exchangeAction );
		else if ( id === "target-menu:party" ) deps.runAction( PARTY_INVITE_ACTION );
		else if ( id === "target-menu:friend" ) deps.sendGameplay( { kind: "friend-request", name } );
		else if ( id === "target-menu:trace" ) deps.runAction( deps.traceAction );
		else return ACTIVATION_NONE;
		state = null;
		return ACTIVATION_DIRTY;
	}
	return { open, draw, activate };
}
