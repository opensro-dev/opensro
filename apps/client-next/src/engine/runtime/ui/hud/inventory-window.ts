/*
===========================================================================

inventory-window.ts - draws the inventory and equipment popup

CIFInventory and the equipment doll window: the bag lattice and its page
tabs, the 30-slot grid, the equipment doll and sockets (including the
port-only avatar, spirit and balloon sockets), the gold line and the socket
skill strip. The selected slot, page, doll yaw and avatar flag stay in ui.ts.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import {
	avatarSocket,
	BALLOON_SOCKET,
	BALLOON_SOCKET_RECT,
	isBalloonItem,
	SPIRIT_SOCKET
} from "@/engine/foundation/gameplay/avatar-socket";
import {
	SPIRIT_SKILL_SLOT_X,
	SPIRIT_SKILL_SLOT_Y,
	SPIRIT_SKILL_STRIP_RECT,
	SPIRIT_SOCKET_RECT
} from "@/engine/foundation/gameplay/spirit-skills";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import {
	bagTabRow,
	INVENTORY_BAG_TABS,
	inventoryLattice,
	inventorySlots
} from "@/engine/foundation/ui/inventory-layout";
import {
	avatarAttachmentBlocked,
	equipmentSlotMirror,
	itemSlotBlockedOverlay
} from "@/engine/foundation/ui/item-slot-effects";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { inventoryItemCooldownQuads } from "@/engine/foundation/ui/quickslot-cooldown";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { drawLentSkill, drawLentSkillPlate, type LentSkillView } from "./lent-skill-slot";

type Color = UiQuad["color"];
type PopupGeometry = { readonly frame: UiRect; readonly pane: UiRect; };
type InventoryTabStyle = { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; };
type SlotItem = { readonly icon?: string; readonly name?: string; readonly quantity?: number; } | undefined;

const ROOT = "Media/";
const PARTS = frameParts();
const DOLL_RECT: readonly [number, number, number, number] = [ 2, 15, 176, 318 ];
const EQUIPMENT_DROP_LABEL = "Equip item";
const EQUIPMENT_SLOT_LIMIT = 13;
const SLOT_FIRST = 100;
const SLOT_LAST = 112;
const AVATAR_SPECIAL_ID = 108;
const SOCKET_FIRST = 113;
const SOCKET_LAST = 116;
const SOCKET_BASE = 112;
const ATTACHMENT_SOCKET = 3;
const DRESS_SOCKET = 2;
const LARGE_SOCKET = 6;
const LARGE_SOCKET_2 = 7;
const LARGE_SOCKET_DELTA = 12;
const SMALL_SOCKET_DELTA = 4;
const LARGE_SOCKET_SIZE = 56;
const SMALL_SOCKET_SIZE = 40;
const AVATAR_PLATE_SIZE = 40;
const AVATAR_PLATE_DELTA = 4;
const EQUIPMENT_PLATE_NAMES = [ "helm", "cloth", "pandernt", "plag", "extraneous", "extraneous" ] as const;
/*
================
InventoryWindowPaint

The step's bound drawing helpers, lent by ui.ts.
================
*/
export interface InventoryWindowPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number], owner?: string ): void;
	popupGeometry( name: string ): PopupGeometry;
	mainPopup( name: string, popup: PopupGeometry ): void;
	nativeTab( id: string, caption: string, r: UiRect, selected: boolean, style: InventoryTabStyle ): void;
	image( r: UiRect, path: string, color?: Color, uv?: UiRect, clip?: UiRect ): void;
	rect( r: UiRect, color: Color, textureId?: string, uv?: UiRect, clip?: UiRect ): void;
	equipmentOverlay( item: { readonly icon?: string; } | undefined, r: UiRect ): void;
	itemEffects( id: string, owned: NonNullable<GameplayState["inventory"]>[number], r: UiRect ): void;
	itemCount( item: { readonly quantity: number; } | undefined, r: UiRect ): void;
	authoredButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	authoredImage( node: AuthoredControl, ox: number, oy: number, path?: string ): void;
	authoredText( node: AuthoredControl, ox: number, oy: number, value: string, clip?: boolean | "clip" ): void;
}

/*
================
InventoryWindowView

One frame of the inventory popup.
================
*/
export interface InventoryWindowView {
	readonly game: GameplayState | null | undefined;
	readonly hudData: HudData;
	readonly panel: string;
	readonly page: number;
	readonly selectedSlot: number;
	readonly dollYaw: number;
	readonly avatarView: boolean;
	readonly quickslotTime: number;
	readonly touchInspect: boolean;
	readonly repairArmed: boolean;
	readonly cosCursorEmpty: boolean;
	readonly iconPath: ( icon: string | undefined ) => string | null;
	readonly trainingSkill: LentSkillView["skill"];
	readonly localize: ( symbol: string | undefined, fallback: string ) => string;
	readonly copy: ( key: string ) => string;
	readonly drawSocketSkills: (
		frame: UiAuthoredFrame,
		inventory: readonly NonNullable<GameplayState["inventory"]>[number][],
		lentSkills: LentSkillView
	) => void;
}

/*
================
InventoryWindowResult

The page the slot layout clamped; the caller writes it back.
================
*/
export interface InventoryWindowResult {
	readonly page: number;
}

/*
================
drawInventoryWindow
================
*/
export function drawInventoryWindow(
	frame: UiAuthoredFrame,
	draw: InventoryWindowPaint,
	view: InventoryWindowView
): InventoryWindowResult {
	const { game, hudData, copy } = view;
	const admission = draw.beginWindow();
	const popup = draw.popupGeometry( "Inventory" ),
		[px, py] = popup.frame,
		main = hudData.windows.ifmainpopup!,
		bag = hudData.windows.ifinventory!,
		equipment = hudData.windows.ifequipment!,
		[bx, by] = popup.pane,
		[ex, ey] = authoredRect( main.GDR_EQUIPMENT!, px, py );
	draw.mainPopup( "Inventory", popup );
	const frameNode = bag.GDR_INVENTORY_FRAME!;
	frame.paths.push( ...PARTS.map( p => nativeImageFile( frameNode.texture + p ) ) );
	frame.quads.push(
		...frameRing(
			authoredRect( frameNode, bx, by ),
			frameParts().map( p => nativeImageFile( frameNode.texture + p ) ),
			PARTS.map( p => frame.resources.size( nativeImageFile( frameNode.texture + p ) ) ),
			frame.full
		)
	);
	const lattice = bag.GDR_INVENTORY_LATTICE!;
	for ( const cell of inventoryLattice( bx + lattice.rect[0], by + lattice.rect[1] ) ) {
		const path = nativeImageFile( lattice.texture + cell.part );
		frame.paths.push( path );
		if ( frame.resources.has( path ) ) draw.rect( cell.rect, frame.white, path );
	}
	const outline = bag.GDR_INVENTORY_LATTICE_OUTLINE!,
		ring = stretchRing(
			authoredRect( outline, bx, by ),
			stretchRingParts().map( part => nativeImageFile( outline.texture + part ) ),
			frame.resources.size,
			frame.full
		);
	frame.paths.push( ...ring.paths );
	frame.quads.push( ...ring.quads );
	const slots = inventorySlots(
		bx,
		by,
		game?.inventorySlotCount ?? 0,
		game?.equipmentSlotCount ?? EQUIPMENT_SLOT_LIMIT,
		view.page
	);
	let page = slots.page;
	for ( const tab of bagTabRow( bx, by, INVENTORY_BAG_TABS, slots.pages, page ) ) {
		draw.nativeTab(
			"inventory-page:" + tab.page,
			String( tab.page + 1 ),
			tab.rect,
			tab.page === page,
			{ family: "com_tab" }
		);
	}
	const itemSlot = ( slot: number, r: UiRect, enabled: boolean, empty?: string, hitRect?: UiRect ) => {
		const item = game?.inventory.find( i => i.slot === slot );
		const mirrored = slot === LARGE_SOCKET_2 ?
			equipmentSlotMirror( game?.inventory.find( i => i.slot === LARGE_SOCKET ), item ) :
			undefined;
		const path = enabled ?
			(item ? view.iconPath( item.icon ) : mirrored ? view.iconPath( mirrored.icon ) : empty) :
			hudData.popupArt.blocked;
		if ( path ) {
			draw.image( r, path );
			draw.equipmentOverlay( item, r );
			if ( enabled && item ) draw.itemEffects( "slot:" + slot, item, r );
			if ( mirrored ) {
				const overlay = itemSlotBlockedOverlay( r );
				draw.image( overlay.rect, overlay.path, frame.white, overlay.uv );
			}
		}
		frame.controls.push( {
			id: "slot:" + slot,
			label: item?.name ??
				(slot < EQUIPMENT_SLOT_LIMIT ?
					"Equipment slot " + slot :
					"Empty bag slot " + (slot - EQUIPMENT_SLOT_LIMIT)),
			rect: r,
			hitRect,
			kind: "button",
			disabled: !enabled || !!mirrored,
			selected: view.selectedSlot === slot,
			rightActivate: !!item || view.repairArmed,
			draggable: !!item && !view.repairArmed && view.cosCursorEmpty,
			carry: !view.repairArmed && view.cosCursorEmpty && !!item,
			inspect: !!item && view.touchInspect
		} );
		if ( enabled && item ) {
			for (
				const q of inventoryItemCooldownQuads(
					game?.itemCooldowns ?? [],
					item,
					view.quickslotTime,
					r,
					frame.full
				)
			) {
				frame.paths.push( q.texture );
				if ( frame.resources.has( q.texture ) ) frame.quads.push( q );
			}
		}
		draw.itemCount( item, r );
	};
	for ( const s of slots.slots ) itemSlot( s.slot, s.rect, s.enabled, undefined, s.hitRect );
	const ef = Object.values( equipment ).find( n => n.id === 4 )!,
		eb = Object.values( equipment ).find( n => n.id === 5 )!;
	frame.paths.push( eb.texture, ...PARTS.map( p => nativeImageFile( ef.texture + p ) ) );
	frame.quads.push(
		...frameRing(
			authoredRect( ef, ex, ey ),
			frameParts().map( p => nativeImageFile( ef.texture + p ) ),
			PARTS.map( p => frame.resources.size( nativeImageFile( ef.texture + p ) ) ),
			frame.full
		)
	);
	frame.quads.push(
		...normalTile(
			authoredRect( eb, ex, ey ),
			eb.texture,
			frame.resources.size( eb.texture ),
			frame.full
		)
	);
	if ( game?.localGid ) {
		frame.quads.push( {
			doll: { gid: game.localGid, yaw: view.dollYaw },
			texture: "__doll",
			rect: [ ex + DOLL_RECT[0], ey + DOLL_RECT[1], DOLL_RECT[2], DOLL_RECT[3] ],
			uv: [ 0, 0, 1, 1 ],
			color: frame.white,
			clip: frame.full
		} );
	}
	frame.controls.push( {
		id: "equipment-drop-zone",
		label: EQUIPMENT_DROP_LABEL,
		kind: "button",
		rect: [ ex + DOLL_RECT[0], ey + DOLL_RECT[1], DOLL_RECT[2], DOLL_RECT[3] ],
		disabled: false
	} );
	for (
		const node of Object.values( equipment ).filter( n =>
			n.id >= SLOT_FIRST && n.id <= SLOT_LAST && (!view.avatarView || n.id === AVATAR_SPECIAL_ID)
		)
	) {
		const slot = node.id - SLOT_FIRST,
			r = authoredRect( node, ex, ey ),
			large = slot === LARGE_SOCKET || slot === LARGE_SOCKET_2,
			path = hudData.popupArt.sockets[slot]!;
		frame.paths.push( path );
		if ( frame.resources.has( path ) ) {
			draw.rect(
				[
					r[0] - (large ? LARGE_SOCKET_DELTA : SMALL_SOCKET_DELTA),
					r[1] - (large ? LARGE_SOCKET_DELTA : SMALL_SOCKET_DELTA),
					large ? LARGE_SOCKET_SIZE : SMALL_SOCKET_SIZE,
					large ? LARGE_SOCKET_SIZE : SMALL_SOCKET_SIZE
				],
				frame.white,
				path
			);
		}
		itemSlot( slot, r, true );
	}
	const lentSkills: LentSkillView = {
		cooldowns: game?.skillCooldowns,
		nowMs: view.quickslotTime,
		inspect: view.touchInspect,
		skill: view.trainingSkill,
		used: id => (hudData.tooltipSkills.get( id )?.basicActivity ?? 0) !== 0,
		name: skill => view.localize( skill.nameSymbol, skill.name ),
		iconPath: view.iconPath
	};
	if ( view.avatarView ) {
		const sockets = Object.values( equipment ).filter( n => n.id >= SOCKET_FIRST && n.id <= SOCKET_LAST )
			.sort( ( a, b ) => a.id - b.id )
			.map( node => ({ type: node.id - SOCKET_BASE, r: authoredRect( node, ex, ey ) }) );
		const spiritShown = sockets.length === 4 && game?.spiritSocket === true;
		if ( spiritShown ) {
			sockets.push( {
				type: SPIRIT_SOCKET,
				r: [
					ex + SPIRIT_SOCKET_RECT[0],
					ey + SPIRIT_SOCKET_RECT[1],
					SPIRIT_SOCKET_RECT[2],
					SPIRIT_SOCKET_RECT[3]
				]
			} );
		}
		const balloonShown = sockets.length >= 4 && (
			game?.avatarInventory?.some( i => isBalloonItem( i.typeFlags, i.codename ) ) ||
			game?.inventory.some( i => isBalloonItem( i.typeFlags, i.codename ) )
		);
		if ( balloonShown ) {
			sockets.push( {
				type: BALLOON_SOCKET,
				r: [
					ex + BALLOON_SOCKET_RECT[0],
					ey + BALLOON_SOCKET_RECT[1],
					BALLOON_SOCKET_RECT[2],
					BALLOON_SOCKET_RECT[3]
				]
			} );
		}
		const lent = game?.spiritSkills ?? [],
			stripY = ey + SPIRIT_SKILL_STRIP_RECT[1] + SPIRIT_SKILL_SLOT_Y;
		const stripX = SPIRIT_SKILL_SLOT_X.map( x => ex + SPIRIT_SKILL_STRIP_RECT[0] + x );
		for ( const x of spiritShown ? stripX.slice( 0, Math.max( 1, lent.length ) ) : [] ) {
			drawLentSkillPlate( frame, x, stripY );
		}
		lent.forEach( ( id, i ) => drawLentSkill( frame, lentSkills, id, stripX[i]!, stripY ) );
		for ( const { type, r } of sockets ) {
			const item = game?.avatarInventory?.find( i => avatarSocket( i.typeFlags ) === type ),
				path = nativeImage(
					ROOT + "interface/equipment/equip_slot_" + EQUIPMENT_PLATE_NAMES[type - 1] + ".ddj"
				);
			frame.paths.push( path );
			if ( frame.resources.has( path ) ) {
				draw.rect(
					[ r[0] - AVATAR_PLATE_DELTA, r[1] - AVATAR_PLATE_DELTA, AVATAR_PLATE_SIZE, AVATAR_PLATE_SIZE ],
					frame.white,
					path
				);
			}
			const icon = item && view.iconPath( item.icon );
			if ( icon ) {
				frame.paths.push( icon );
				if ( frame.resources.has( icon ) ) draw.rect( r, frame.white, icon );
				draw.equipmentOverlay( item, r );
				if ( item ) draw.itemEffects( "avatar:" + type, item, r );
			}
			const attachmentBlocked = type === ATTACHMENT_SOCKET && avatarAttachmentBlocked(
				game?.avatarInventory?.find( i => avatarSocket( i.typeFlags ) === DRESS_SOCKET ),
				item
			);
			if ( attachmentBlocked ) {
				const overlay = itemSlotBlockedOverlay( r );
				draw.image( overlay.rect, overlay.path, frame.white, overlay.uv );
			}
			frame.controls.push( {
				id: "avatar:" + type,
				label: item?.name ?? "Avatar slot " + type,
				rect: r,
				kind: "button",
				disabled: attachmentBlocked,
				rightActivate: !!item || view.repairArmed,
				draggable: !!item && !view.repairArmed && view.cosCursorEmpty,
				carry: !view.repairArmed && view.cosCursorEmpty && !!item,
				inspect: !!item && view.touchInspect
			} );
		}
	}
	draw.authoredButton(
		Object.values( equipment ).find( n => n.id === (view.avatarView ? 14 : 13) )!,
		ex,
		ey,
		"equipment-view",
		view.avatarView ? "Equipment" : "Avatar"
	);
	for (
		const [id, action] of [ [ 10, "doll-left" ], [ 11, "doll-right" ], [
			12,
			"doll-reset"
		] ] as const
	) {
		const node = Object.values( equipment ).find( n => n.id === id )!;
		draw.authoredButton(
			node,
			ex,
			ey,
			action,
			action === "doll-left" ? "Rotate left" : action === "doll-right" ? "Rotate right" : "Reset rotation"
		);
	}
	draw.authoredImage( bag.GDR_INVENTORY_STA_MONEY!, bx, by );
	draw.authoredButton( bag.GDR_INVENTORY_BTN_MONEY!, bx, by, "inventory-gold", copy( "UIIT_STT_GOLD" ) );
	draw.authoredText( bag.GDR_INVENTORY_STA_GOLD!, bx, by, copy( "UIIT_STT_GOLD" ) );
	if ( game?.progression?.gold !== undefined ) {
		const money = moneyPresentation( game.progression.gold );
		draw.authoredText( { ...bag.GDR_INVENTORY_STA_MONEY!, color: money.color }, bx, by, money.text );
	}
	view.drawSocketSkills( frame, game?.inventory ?? [], lentSkills );
	draw.endWindow( admission, view.panel === "Inventory" ? "primary" : "companion:Inventory" );
	return { page };
}
