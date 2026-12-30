/*
===========================================================================

inventory-window.ts - draws the inventory and equipment window

CIFInventory and CIFEquipment (resinfo ifinventory.txt, ifequipment.txt) in
the main popup: one page of the bag with its tabs, the doll with the worn
equipment or the avatar pieces around it, and the gold line. The port adds
the Spirit's and the balloon's avatar sockets, and a third page for the job
gear. worn-gear.ts keeps which page is open; the bag's page, the slot and the
clicks are ui.ts's.

===========================================================================
*/
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import {
	avatarSocket,
	BALLOON_SOCKET,
	BALLOON_SOCKET_RECT,
	FIRST_AVATAR_SOCKET,
	isBalloonItem,
	LAST_AVATAR_SOCKET,
	SPIRIT_SOCKET
} from "@/engine/foundation/gameplay/avatar-socket";
import { JOB_GEAR_CONTROL } from "@/engine/foundation/gameplay/job-gear";
import {
	SPIRIT_SKILL_SLOT_X,
	SPIRIT_SKILL_SLOT_Y,
	SPIRIT_SKILL_STRIP_RECT,
	SPIRIT_SOCKET_RECT
} from "@/engine/foundation/gameplay/spirit-skills";
import { type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	bagTabRow,
	INVENTORY_BAG_TABS,
	inventorySlots,
	nextWornPage,
	type WornPage
} from "@/engine/foundation/ui/inventory-layout";
import {
	avatarAttachmentBlocked,
	equipmentSlotMirror,
	itemSlotBlockedOverlay
} from "@/engine/foundation/ui/item-slot-effects";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import { inventoryItemCooldownQuads } from "@/engine/foundation/ui/quickslot-cooldown";
import { RES_LAYOUT_V1696_IMAGE_ROOT } from "@/engine/foundation/ui/res-layout";
import type { AuthoredControlPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { drawImage, placed } from "./alchemy-parts";
import type { HudItemSlotContext, ItemCellPaint, ItemMarkPaint } from "./hud-view";
import { drawLentSkill, drawLentSkillPlate, type LentSkillView } from "./lent-skill-slot";

const EQUIPMENT_SLOTS = 13;
const WEAPON_SLOT = 6;
const SHIELD_SLOT = 7;
const BAG_ART = [ "GDR_INVENTORY_FRAME", "GDR_INVENTORY_LATTICE", "GDR_INVENTORY_LATTICE_OUTLINE" ] as const;

// Control ids of ifequipment.txt: the frame and its tile, then the thirteen
// equipment slots, of which the avatar view keeps the special dress, and the
// four avatar slots, numbered from their sockets.
const DOLL_ART = [ 4, 5 ] as const;
const FIRST_SLOT_ID = 100;
const SPECIAL_DRESS_ID = 108;
const AVATAR_SLOT_ID = 112;
const VIEW_AVATAR_ID = 13;
const VIEW_EQUIPMENT_ID = 14;
// The button that opens each page: v1.150's two, and the later client's art on
// the place they share.
const PAGE_BUTTONS = {
	equipment: { id: VIEW_EQUIPMENT_ID, label: "Equipment" },
	avatar: { id: VIEW_AVATAR_ID, label: "Avatar" },
	job: { id: VIEW_AVATAR_ID, label: "Job equipment" }
} as const;
const JOB_BUTTON_ART = RES_LAYOUT_V1696_IMAGE_ROOT + "interface/equipment/equip_slot_job_button";
const TURN_BUTTONS = [
	[ 10, "doll-left", "Rotate left" ],
	[ 11, "doll-right", "Rotate right" ],
	[ 12, "doll-reset", "Reset rotation" ]
] as const;

const DOLL_RECT = [ 2, 15, 176, 318 ] as const;
const FULL_UV = [ 0, 0, 1, 1 ] as const;
// How far a socket's plate reaches past its slot.
const PLATE_MARGIN = 4;
const HAND_PLATE_MARGIN = 12;

const AVATAR_PLATE = "Media/interface/equipment/equip_slot_";
// By socket. The Spirit's and the balloon's are port-only and share the
// generic plate; the v1.150 art has none of theirs.
const AVATAR_PLATES = [ "", "helm", "cloth", "pandernt", "plag", "extraneous", "extraneous" ] as const;
// The later client's job page (ifequipment.txt GDR_EQUIPMENT_SLOT_161 on) puts
// its eleven slots where the equipment's own stand: hat, chest, shoulders,
// gloves, trousers, shoes, weapon, earring, necklace and two rings.
const JOB_GEAR_PLACES = [ 0, 1, 2, 3, 4, 5, 6, 9, 10, 11, 12 ] as const;
const DRESS_SOCKET = 2;
const ATTACHMENT_SOCKET = 3;

type At = readonly [number, number];
type InventoryPaint = AuthoredControlPaint & Pick<ItemCellPaint, "itemCount"> & ItemMarkPaint & {
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: { family: string; }; }
	): void;
};

/*
================
InventoryView

One frame of the window. popup draws the main popup around it and says where
its parts stand; over draws what lies on top of it.
================
*/
interface InventoryView {
	readonly hud: HudData;
	readonly game: GameplayState | null | undefined;
	readonly owner: string;
	readonly page: number;
	readonly selected: number;
	readonly worn: WornPage;
	readonly dollYaw: number;
	readonly clock: number;
	readonly repairing: boolean;
	readonly itemSlots: HudItemSlotContext;
	readonly lentSkills: LentSkillView;
	popup(): { readonly frame: UiRect; readonly pane: UiRect; };
	over(): void;
}

/*
================
handling

What the pointer may do with the item in a slot.
================
*/
function handling( { itemSlots, repairing }: InventoryView, item: InventoryItem | undefined ) {
	const free = !!item && itemSlots.carryFree();
	return {
		rightActivate: !!item || repairing,
		draggable: free,
		carry: free,
		inspect: !!item && itemSlots.touchInspect()
	};
}

/*
================
drawBlocked
================
*/
function drawBlocked( frame: UiAuthoredFrame, r: UiRect ) {
	const { rect, path, uv } = itemSlotBlockedOverlay( r );
	drawImage( frame, rect, path, uv );
}

/*
================
drawPlate

A socket's art behind its slot.
================
*/
function drawPlate( frame: UiAuthoredFrame, [x, y, w, h]: UiRect, margin: number, path: string ) {
	drawImage( frame, [ x - margin, y - margin, w + 2 * margin, h + 2 * margin ], path );
}

/*
================
drawIcon

An item's picture and what its state puts over it.
================
*/
function drawIcon(
	frame: UiAuthoredFrame,
	draw: InventoryPaint,
	view: InventoryView,
	{ id, item, r }: { id: string; item: InventoryItem; r: UiRect; }
) {
	const path = view.itemSlots.iconPath( item.icon );
	if ( !path ) return;
	draw.image( frame, { r, path } );
	draw.equipmentOverlay( frame, view.itemSlots, { item, r } );
	draw.itemEffects( frame, view.itemSlots, { id, owned: item, r } );
}

/*
================
drawCooldown
================
*/
function drawCooldown( frame: UiAuthoredFrame, { game, clock }: InventoryView, item: InventoryItem, r: UiRect ) {
	const sweep = inventoryItemCooldownQuads( game?.itemCooldowns ?? [], item, clock, r, frame.full );
	frame.paths.push( ...sweep.map( quad => quad.texture ) );
	frame.quads.push( ...sweep.filter( quad => frame.resources.has( quad.texture ) ) );
}

/*
================
drawSlot

One slot of the bag or of the worn equipment.
================
*/
function drawSlot(
	frame: UiAuthoredFrame,
	draw: InventoryPaint,
	view: InventoryView,
	{ slot, rect, hitRect, enabled = true }: { slot: number; rect: UiRect; hitRect?: UiRect; enabled?: boolean; }
) {
	const { game, hud, itemSlots } = view, id = "slot:" + slot;
	const held = ( at: number ) => game?.inventory.find( row => row.slot === at );
	const item = held( slot );
	// 596190: while slot 6's weapon grips two-handed and slot 7 is empty, slot 7
	// mirrors the weapon's icon under int_effect and takes no input. No item
	// binds to it, so no effects or count.
	const mirrored = slot === SHIELD_SLOT ? equipmentSlotMirror( held( WEAPON_SLOT ), item ) : undefined;
	const mirror = itemSlots.iconPath( mirrored?.icon );
	const empty = slot < EQUIPMENT_SLOTS ? "Equipment slot " + slot : "Empty bag slot " + (slot - EQUIPMENT_SLOTS);

	if ( !enabled ) draw.image( frame, { r: rect, path: hud.popupArt.blocked } );
	else if ( item ) drawIcon( frame, draw, view, { id, item, r: rect } );
	if ( mirror ) {
		draw.image( frame, { r: rect, path: mirror } );
		drawBlocked( frame, rect );
	}
	frame.controls.push( {
		id,
		label: item?.name ?? empty,
		rect,
		hitRect,
		kind: "button",
		// 699359: a move while one is pending is dropped (highlights reset);
		// native slots stay enabled, so hover and tooltips keep working.
		// The 596190 mirror is the exception: its control is disabled.
		disabled: !enabled || !!mirrored,
		selected: view.selected === slot,
		...handling( view, item )
	} );
	if ( !item ) return;
	if ( enabled ) drawCooldown( frame, view, item, rect );
	draw.itemCount( frame, itemSlots, { item, r: rect } );
}

/*
================
drawBag

Returns the page shown: the bag may have fewer than the one asked for.
================
*/
function drawBag( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, [x, y]: At ) {
	const { hud, game } = view, layout = hud.windows.ifinventory!;
	const equipment = game?.equipmentSlotCount ?? EQUIPMENT_SLOTS;
	const bag = inventorySlots( x, y, game?.inventorySlotCount ?? 0, equipment, view.page );

	for ( const name of BAG_ART ) draw.authoredChrome( frame, { node: layout[name]!, ox: x, oy: y } );
	for ( const { page, rect } of bagTabRow( x, y, INVENTORY_BAG_TABS, bag.pages, bag.page ) ) {
		// Port-only, not native: a port choice of 2026-10-15, always on. The tabs
		// read their page number ("1", "2", ...); the native UIIT_CTL_BELOINGING
		// and UIIT_STT_INVENTORY_EXTENSION_TEB labels run past the 60-pixel tab.
		draw.nativeTab( frame, {
			id: "inventory-page:" + page,
			caption: String( page + 1 ),
			r: rect,
			selected: page === bag.page,
			style: { family: "com_tab" }
		} );
	}
	// Port-only (BUG-092): a cell also takes its half of the gap to its
	// neighbours, so a drop between two cells lands in the nearer one.
	for ( const cell of bag.slots ) drawSlot( frame, draw, view, cell );
	return bag.page;
}

/*
================
byId
================
*/
function byId( layout: AuthoredLayout, id: number ) {
	return Object.values( layout ).find( node => node.id === id )!;
}

/*
================
drawDoll
================
*/
function drawDoll( frame: UiAuthoredFrame, draw: InventoryPaint, { hud, game, dollYaw }: InventoryView, [x, y]: At ) {
	const rect = placed( DOLL_RECT, x, y ), layout = hud.windows.ifequipment!;
	// 5952F9/59530D explicitly draw hidden equipment children 4 then 5.
	for ( const id of DOLL_ART ) draw.authoredChrome( frame, { node: byId( layout, id ), ox: x, oy: y } );
	if ( game?.localGid ) {
		frame.quads.push( {
			doll: { gid: game.localGid, yaw: dollYaw },
			texture: "__doll",
			rect,
			uv: FULL_UV,
			color: frame.white,
			clip: frame.full
		} );
	}
	// 699359 drops moves while one is pending; the drop zone stays enabled.
	frame.controls.push( { id: "equipment-drop-zone", label: "Equip item", kind: "button", rect, disabled: false } );
}

/*
================
drawEquipment

592C50: the avatar view keeps the special dress's socket and replaces the
other twelve. The job page does too: the gear counts only in the job suit,
which that socket holds.
================
*/
function drawEquipment( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, [x, y]: At ) {
	const { hud } = view, all = view.worn === "equipment";
	for ( const node of Object.values( hud.windows.ifequipment! ) ) {
		const slot = node.id - FIRST_SLOT_ID, rect = authoredRect( node, x, y );
		if ( slot < 0 || slot >= EQUIPMENT_SLOTS || !all && node.id !== SPECIAL_DRESS_ID ) continue;
		const hand = slot === WEAPON_SLOT || slot === SHIELD_SLOT;
		drawPlate( frame, rect, hand ? HAND_PLATE_MARGIN : PLATE_MARGIN, hud.popupArt.sockets[slot]! );
		drawSlot( frame, draw, view, { slot, rect } );
	}
}

/*
================
avatarSockets

The avatar view's sockets and their places.
================
*/
function avatarSockets( { hud, game }: InventoryView, [x, y]: At ) {
	const layout = Object.values( hud.windows.ifequipment! ), sockets: { type: number; rect: UiRect; }[] = [];
	for ( let type = FIRST_AVATAR_SOCKET; type <= LAST_AVATAR_SOCKET; type++ ) {
		const node = layout.find( row => row.id === AVATAR_SLOT_ID + type );
		if ( node ) sockets.push( { type, rect: authoredRect( node, x, y ) } );
	}
	if ( sockets.length < LAST_AVATAR_SOCKET ) return sockets;
	// Port-only, not native (SRO_NASRUN, #3456, #4384): the later clients lay
	// out the fifth socket under the dress (GDR_AVATAR_SLOT_05,
	// spirit-skills.ts) whenever the avatar tab shows, so a shard with the
	// switch on draws it empty or filled (#5933); the bootstrap names the
	// switch (spiritSocket), never the bag. The v1.150 layout has no node for
	// it, so a native shard draws four.
	if ( game?.spiritSocket === true ) {
		sockets.push( { type: SPIRIT_SOCKET, rect: placed( SPIRIT_SOCKET_RECT, x, y ) } );
	}
	// Port-only, not native (#4668): a mall balloon, worn or carried, gets its
	// own socket right of the Spirit's, so a player holding one sees where it
	// goes.
	const owned = [ ...game?.avatarInventory ?? [], ...game?.inventory ?? [] ];
	if ( owned.some( item => isBalloonItem( item.typeFlags, item.codename ) ) ) {
		sockets.push( { type: BALLOON_SOCKET, rect: placed( BALLOON_SOCKET_RECT, x, y ) } );
	}
	return sockets;
}

/*
================
drawSpiritSkills

Port-only (SRO_NASRUN, #4384): the worn Spirit's lent skills in the later
clients' strip under its socket (GDR_AVATAR_SKILL_WND, CIFEquipSkillSlotWnd).
A slot casts its skill on a right-click and drags to the hotbar, as the skill
window's do; the strip is empty while no awake Spirit is worn. Its slot
backgrounds show with the Spirit's socket, empty or filled, as the avatar
sockets do: one per lent skill and at least one (the reference screenshots).
================
*/
function drawSpiritSkills( frame: UiAuthoredFrame, { game, lentSkills }: InventoryView, [x, y]: At, socket: boolean ) {
	const lent = game?.spiritSkills ?? [], top = y + SPIRIT_SKILL_STRIP_RECT[1] + SPIRIT_SKILL_SLOT_Y;
	const lefts = SPIRIT_SKILL_SLOT_X.map( left => x + SPIRIT_SKILL_STRIP_RECT[0] + left );
	const plates = socket ? Math.max( 1, lent.length ) : 0;
	for ( const left of lefts.slice( 0, plates ) ) drawLentSkillPlate( frame, left, top );
	lent.forEach( ( id, i ) => drawLentSkill( frame, lentSkills, id, lefts[i]!, top ) );
}

/*
================
drawAvatar

592C50: the avatar pieces in place of the equipment.
================
*/
function drawAvatar( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, at: At ) {
	const sockets = avatarSockets( view, at );
	const worn = ( type: number ) =>
		view.game?.avatarInventory?.find( item => avatarSocket( item.typeFlags ) === type );

	drawSpiritSkills( frame, view, at, sockets.some( ( { type } ) => type === SPIRIT_SOCKET ) );
	for ( const { type, rect } of sockets ) {
		const item = worn( type ), id = "avatar:" + type;
		// 5965E0: a one-piece dress (data byte +0x51d == 0) disables the empty
		// attachment slot under the int_effect overlay.
		const blocked = type === ATTACHMENT_SOCKET && avatarAttachmentBlocked( worn( DRESS_SOCKET ), item );
		drawPlate( frame, rect, PLATE_MARGIN, nativeImage( AVATAR_PLATE + AVATAR_PLATES[type] + ".ddj" ) );
		if ( item ) drawIcon( frame, draw, view, { id, item, r: rect } );
		if ( blocked ) drawBlocked( frame, rect );
		frame.controls.push( {
			id,
			label: item?.name ?? "Avatar slot " + type,
			rect,
			kind: "button",
			// 699359 drops moves while one is pending; avatar slots stay enabled.
			disabled: blocked,
			...handling( view, item )
		} );
	}
}

/*
================
drawJobGear

Port-only, later-native (v1.696, SRO_JOB_EQUIPMENT, #4575): the job gear in
place of the equipment.
================
*/
function drawJobGear( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, [x, y]: At ) {
	const { hud, game } = view, layout = hud.windows.ifequipment!;
	JOB_GEAR_PLACES.forEach( ( place, slot ) => {
		const rect = authoredRect( byId( layout, FIRST_SLOT_ID + place ), x, y ), id = JOB_GEAR_CONTROL + slot;
		const item = game?.jobGear?.find( row => row.slot === slot );
		drawPlate(
			frame,
			rect,
			place === WEAPON_SLOT ? HAND_PLATE_MARGIN : PLATE_MARGIN,
			hud.popupArt.sockets[place]!
		);
		if ( item ) drawIcon( frame, draw, view, { id, item, r: rect } );
		frame.controls.push( {
			id,
			label: item?.name ?? "Job equipment slot " + slot,
			rect,
			kind: "button",
			disabled: false,
			...handling( view, item )
		} );
	} );
}

/*
================
drawPageButton

592C50 swaps buttons 13 and 14 in place.
================
*/
function drawPageButton( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, [ox, oy]: At ) {
	const opens = nextWornPage( view.worn, !!view.game?.jobGear ), { id: button, label } = PAGE_BUTTONS[opens];
	const node = byId( view.hud.windows.ifequipment!, button ), id = "equipment-view";
	if ( opens !== "job" ) return draw.authoredButton( frame, { node, ox, oy, id, label } );
	const face = frame.hover !== id ? "" : frame.pressed === id ? "_press" : "_focus";
	const texture = nativeImageFile( JOB_BUTTON_ART + face );
	draw.authoredButton( frame, { node: { ...node, texture }, ox, oy, id, label } );
}

/*
================
drawDollButtons
================
*/
function drawDollButtons( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView, [ox, oy]: At ) {
	const layout = view.hud.windows.ifequipment!;
	drawPageButton( frame, draw, view, [ ox, oy ] );
	for ( const [node, action, turn] of TURN_BUTTONS ) {
		draw.authoredButton( frame, { node: byId( layout, node ), ox, oy, id: action, label: turn } );
	}
}

/*
================
drawGold
================
*/
function drawGold( frame: UiAuthoredFrame, draw: InventoryPaint, { hud, game }: InventoryView, [ox, oy]: At ) {
	const layout = hud.windows.ifinventory!, node = layout.GDR_INVENTORY_STA_MONEY!;
	const label = frame.copy( "UIIT_STT_GOLD" ), gold = game?.progression?.gold;
	draw.authoredImage( frame, { node, ox, oy } );
	draw.authoredButton( frame, { node: layout.GDR_INVENTORY_BTN_MONEY!, ox, oy, id: "inventory-gold", label } );
	draw.authoredText( frame, { node: layout.GDR_INVENTORY_STA_GOLD!, ox, oy, value: label } );
	if ( gold === undefined ) return;
	const { text, color } = moneyPresentation( gold );
	draw.authoredText( frame, { node: { ...node, color }, ox, oy, value: text } );
}

/*
================
drawInventoryWindow

Returns the page of the bag shown.
================
*/
export function drawInventoryWindow( frame: UiAuthoredFrame, draw: InventoryPaint, view: InventoryView ) {
	const mark = draw.beginWindow( frame ), popup = view.popup();
	const bag: At = [ popup.pane[0], popup.pane[1] ];
	const place = authoredRect( view.hud.windows.ifmainpopup!.GDR_EQUIPMENT!, popup.frame[0], popup.frame[1] );
	const doll: At = [ place[0], place[1] ];

	const page = drawBag( frame, draw, view, bag );
	drawDoll( frame, draw, view, doll );
	drawEquipment( frame, draw, view, doll );
	if ( view.worn === "avatar" ) drawAvatar( frame, draw, view, doll );
	if ( view.worn === "job" ) drawJobGear( frame, draw, view, doll );
	drawDollButtons( frame, draw, view, doll );
	drawGold( frame, draw, view, bag );
	view.over();
	draw.endWindow( frame, mark, view.owner );
	return page;
}
