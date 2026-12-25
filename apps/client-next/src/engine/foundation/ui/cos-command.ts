/*
===========================================================================

cos-command.ts - the native COS HUD rules: status icon, command bar, info page

Pure rules ported from the CIFCOSManager family of SRO_Client.exe. The record
class is SCharCosData +0x14, which CCOSDataManager_DeserializeOwnedCOSRecord
(830EC0) derives from the reference's TID4 band: riding mount 0, transport 1,
pickup pet 2, attack pet 3, guild soldier 4. Every branch below keys on that
class, never on the band directly, as the original does.

===========================================================================
*/
import type { CosRecord } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { isTradeGoods } from "@/engine/foundation/gameplay/specialty-deal";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";

export const COS_CLASS_RIDING = 0;
export const COS_CLASS_TRANSPORT = 1;
export const COS_CLASS_PICKUP = 2;
export const COS_CLASS_ATTACK = 3;
export const COS_CLASS_GUILD = 4;

export const COS_COMMAND_INFO = 0;
export const COS_COMMAND_RIDE = 1;
export const COS_COMMAND_ATTACK = 2;
export const COS_COMMAND_FOLLOW = 3;
export const COS_COMMAND_CANCEL = 4;
export const COS_COMMAND_CLEAN = 5;
export const COS_COMMAND_STANCE = 6;

// CIFCOSStatus placement (CIFCOSManager_LayoutStatusIcons 6F1880).
const STATUS_RIGHT_MARGIN = 172;
const STATUS_STEP = 48;
const STATUS_TOP = 2;
// The selected icon's outline image hangs this far above and left of it.
export const COS_STATUS_OUTLINE_MARGIN = 11;
// Port-only report/diagnostic tool strip at the top right beside the minimap
// (loading.css --hud-tools-height); desktop companion icons hang below it so
// the tool strip always stays at the top of the screen (BUG-087).
export const HUD_TOOLS_TOP = 4;
export const HUD_TOOLS_HEIGHT = 18;
export const HUD_TOOLS_GAP = 8;
// CIFCOSCommand row geometry (CIFCOSCommand_LayoutRows 6A34F0), relative to
// the under bar's origin.
const COMMAND_ORIGIN_X = 653;
const COMMAND_BUTTON_STEP = 31;
const COMMAND_FRAME_DY = -34;
const COMMAND_SLOT_DX = 4;
const COMMAND_SLOT_DY = -29;
const COMMAND_SLOT_SIZE = 32;
const COMMAND_BOARD_DY = -23;
const COMMAND_TOGGLE_DX = 5;
const COMMAND_TOGGLE_DY = -18;
// SCharCosData +0x10: satiety in 1/10000 (CIFCosInfo_RefreshSatietyGauge).
const SATIETY_FULL = 10000;
const ICON = "Media/icon/action/";
const ANIMAL = "Media/interface/animal/";
const OUTLINE = "Media/icon/etc/";

/*
================
CosReference

The RefObjChar fields the COS HUD reads: +0x154 icon, +0x1B0 max HP and
+0x1D4, which gates the Ride command (non-zero for transports only; a
riding mount is boarded at summon and leaves through Clean).
================
*/
export interface CosReference {
	readonly icon: string;
	readonly maxHp: number;
	readonly rideable: boolean;
	// +0x1E0/+0x1E4/+0x1F0/+0x1F8 and the +0x210 default skills, read by
	// CCosDataManager_RecalculateSatietyDependentStats (8301A0).
	readonly physicalDefence: number;
	readonly magicalDefence: number;
	readonly parry: number;
	readonly hit: number;
	readonly skills: readonly number[];
	// RefObjCommon +0x104 Speed2, the run speed the trade scale reads (649050).
	// The catalogue always fills it (0 for a row without one); a reference
	// built elsewhere may leave it out.
	readonly speed2?: number;
	// RefObjCommon +0xC4 SellPrice, present only when +0xA5 CanSell is set:
	// what the stable keeper pays (5B6CA0 / 6A9F50).
	readonly sellPrice?: number;
}

/*
================
cosClass

830EC0 initializes the command class to zero at 830F66. Quest companions
(band 6) retain that default and receive the riding-class HUD.
================
*/
export function cosClass( band: number ): number | null {
	switch ( band ) {
		case 1:
		case 6:
			return COS_CLASS_RIDING;
		case 2:
			return COS_CLASS_TRANSPORT;
		case 4:
			return COS_CLASS_PICKUP;
		case 3:
			return COS_CLASS_ATTACK;
		case 5:
			return COS_CLASS_GUILD;
		default:
			return null;
	}
}

/*
================
cosHasInventory

CIFCosInventory_BindCompanion (6A1920 @0x6A19AC..0x6A1A3A) enables the
Inventory tab (+0x7C8) only for record classes 1 (transport) and 2 (pickup
pet); riding mounts (0), attack pets (3) and guild soldiers (4) disable it.
================
*/
export function cosHasInventory( record: Pick<CosRecord, "band" | "inventory"> | undefined ): boolean {
	if ( !record?.inventory ) return false;
	const cls = cosClass( record.band );
	return cls === COS_CLASS_TRANSPORT || cls === COS_CLASS_PICKUP;
}

/*
================
cosSpecialtyMoveRefused

The trade-goods refusal at the COS move sites: 550300 tests the item for
the specialty class (Etc tid 3/8) and 830410 compares the active record's
class (+0x14) against 1, so a trade good may enter only a transport COS's
bag. 567290 and 570120 test both facts outright; 59B1D0 and 6A8740 print
the same line through the COS interaction state. A refused move prints
UIIT_MSG_COS_CANNOT_BUY_SPECIALTY_TO_INVENTORY and sends nothing.
================
*/
export function cosSpecialtyMoveRefused( typeFlags: number, band: number ): boolean {
	return isTradeGoods( typeFlags ) && cosClass( band ) !== COS_CLASS_TRANSPORT;
}

/*
================
cosShopTradeRefused

The merchant refusal for a COS bag at a shop: CIFMerchant_ValidateSlotAction
(5B2630) and CIFMerchant_OnSlotTransfer (5B6CA0) route a COS-inventory slot
(message 0x7A) to UIIT_MSG_COSPETERR_CANT_TRADE_SHOP whenever the special
trade function (interaction lock 0x800) is closed, and 5B6CA0 repeats the
same line under that lock when the active record's class (+0x14) is not 1.
Only a transport COS may trade at a shop; every other class is refused
before anything is sent. In this port a COS shop command is only composed
for the shop's own COS (the special-trade container the server published),
so the class arm is the reachable one here.
================
*/
export function cosShopTradeRefused( band: number ): boolean {
	return cosClass( band ) !== COS_CLASS_TRANSPORT;
}

/*
================
cosCommandButtons

CIFCOSCommand_BindCompanion (6A3DF0): the command of each row in order.
================
*/
export function cosCommandButtons( cls: number ): readonly number[] {
	switch ( cls ) {
		case COS_CLASS_RIDING:
		case COS_CLASS_TRANSPORT:
			return [ COS_COMMAND_INFO, COS_COMMAND_RIDE, COS_COMMAND_CLEAN ];
		case COS_CLASS_PICKUP:
			return [ COS_COMMAND_INFO, COS_COMMAND_RIDE, COS_COMMAND_CANCEL, COS_COMMAND_FOLLOW ];
		case COS_CLASS_ATTACK:
			return [
				COS_COMMAND_INFO,
				COS_COMMAND_RIDE,
				COS_COMMAND_CANCEL,
				COS_COMMAND_FOLLOW,
				COS_COMMAND_ATTACK,
				COS_COMMAND_STANCE
			];
		case COS_CLASS_GUILD:
			return [ COS_COMMAND_CLEAN ];
		default:
			return [];
	}
}

/*
================
CosCommandContext

What CosCommand_ResolveIconPathByKind (6A1BE0) reads: the active record,
its reference, the local player's death state (+0x644 bit 1, action state
1) and whether the player rides a vehicle (+0x298).
================
*/
export interface CosCommandContext {
	readonly record: CosRecord | undefined;
	readonly reference: CosReference | undefined;
	readonly ownerDead: boolean;
	readonly mounted: boolean;
	// The shard runs SRO_FELLOW_RIDING (later-native v1.696, #4796), as
	// world entry published it; absent is the v1.150 baseline.
	readonly fellowRiding?: boolean;
}

/*
================
cosCommandEnabled

The enabled arm of each 6A1BE0 case.
================
*/
export function cosCommandEnabled( command: number, context: CosCommandContext ): boolean {
	const { record, reference, ownerDead } = context;
	if ( !record ) return false;
	const cls = cosClass( record.band );
	if ( command === COS_COMMAND_INFO ) return true;
	if ( ownerDead ) return false;
	switch ( command ) {
		case COS_COMMAND_RIDE:
			// The reference's rideable byte gates every class; an attack
			// pet's Ride row lights only for a Fellow while the shard
			// runs SRO_FELLOW_RIDING (#4796) — a Fellow's rows are the
			// band's only rideable ones, so the byte still gates.
			return !!reference?.rideable && (cls !== COS_CLASS_ATTACK || context.fellowRiding === true);
		case COS_COMMAND_ATTACK:
		case COS_COMMAND_STANCE:
			return cls === COS_CLASS_ATTACK;
		case COS_COMMAND_FOLLOW:
		case COS_COMMAND_CANCEL:
			return cls === COS_CLASS_PICKUP || cls === COS_CLASS_ATTACK;
		case COS_COMMAND_CLEAN:
			return cls !== COS_CLASS_PICKUP && cls !== COS_CLASS_ATTACK;
		default:
			return false;
	}
}

/*
================
cosCommandIcon

6A1BE0: the icon of a command row, its _disable variant when the arm is off.
The stance icon shows the current mode (+0xAB08: 1 aggressive, 0 defensive).
================
*/
export function cosCommandIcon( command: number, context: CosCommandContext ): string {
	const enabled = cosCommandEnabled( command, context );
	const state = ( name: string ) => nativeImageState( ICON + name + ".ddj", enabled ? "" : "_disable" );
	switch ( command ) {
		case COS_COMMAND_INFO:
			return state( "cos_cmd_coswindow" );
		case COS_COMMAND_RIDE:
			return enabled ?
				nativeImage( ICON + (context.mounted ? "cos_cmd_disembark" : "cos_cmd_embark") + ".ddj" ) :
				nativeImage( ICON + "cos_cmd_embark_disable.ddj" );
		case COS_COMMAND_ATTACK:
			return state( "cos_cmd_skill_page" );
		case COS_COMMAND_FOLLOW:
			return state( "cos_cmd_follower" );
		case COS_COMMAND_CANCEL:
			return state( "cos_cmd_unsummon" );
		case COS_COMMAND_CLEAN:
			return state( "cos_cmd_ai_destruction" );
		case COS_COMMAND_STANCE: {
			const mode = context.record?.commandMode;
			if ( !enabled || (mode !== 0 && mode !== 1) ) return nativeImage( ICON + "cos_cmd_aggressive_disable.ddj" );
			return nativeImage( ICON + (mode === 1 ? "cos_cmd_aggressive" : "cos_cmd_defensive") + ".ddj" );
		}
		default:
			return nativeImage( ICON + "cos_cmd_coswindow_disable.ddj" );
	}
}

// Every icon name cosCommandIcon can return, in its command order.
const COS_COMMAND_ICONS = [
	"cos_cmd_coswindow",
	"cos_cmd_embark",
	"cos_cmd_disembark",
	"cos_cmd_skill_page",
	"cos_cmd_follower",
	"cos_cmd_unsummon",
	"cos_cmd_ai_destruction",
	"cos_cmd_aggressive",
	"cos_cmd_defensive"
] as const;

/*
================
cosCommandArt

Every image the COS command bar, status row and info window can draw:
each command icon in both states, the two status frames and outlines
(cosStatusChrome over the classes), and the command row's frame pieces
(cosCommandLayout). The warm set holds them from world entry, so the
first COS window never waits on its chrome (window-warm.ts).
================
*/
export function cosCommandArt(): string[] {
	const paths: string[] = [];
	for ( const name of COS_COMMAND_ICONS ) {
		paths.push(
			nativeImage( ICON + name + ".ddj" ),
			nativeImageState( ICON + name + ".ddj", "_disable" )
		);
	}
	for ( const cls of [ COS_CLASS_RIDING, COS_CLASS_ATTACK ] ) {
		const chrome = cosStatusChrome( cls );
		paths.push( chrome.frame, chrome.outline );
	}
	for ( const piece of [ "front", "middle", "end" ] ) {
		paths.push( nativeImage( ANIMAL + "am_ctrl_window_" + piece + ".ddj" ) );
	}
	return paths;
}

/*
================
cosCommandLabel

CosCommand_GetCommandLabel (6A2910): the help text key of a command row.
================
*/
export function cosCommandLabel( command: number, context: CosCommandContext ): string {
	switch ( command ) {
		case COS_COMMAND_INFO:
			return "UIIT_STT_COSNEWUI_INFO";
		case COS_COMMAND_RIDE:
			return context.mounted ? "UIIT_STT_COS_DISEMBARK" : "UIIT_STT_COS_RIDE";
		case COS_COMMAND_ATTACK:
			return "UIIT_STT_COS_ATTACK";
		case COS_COMMAND_FOLLOW:
			return "UIIT_STT_COSNEWUI_FOLLOW";
		case COS_COMMAND_CANCEL:
			return "UIIT_STT_COSNEWUI_SUMMONCANCEL";
		case COS_COMMAND_CLEAN:
			return "UIIT_STT_COS_CLEAN";
		case COS_COMMAND_STANCE:
			return context.record?.commandMode === 1 ? "UIIT_STT_COS_AGGRESSIVE" : "UIIT_STT_COS_DEFENSIVE";
		default:
			return "";
	}
}

/*
================
cosStanceToggle

CICCos_ExecuteActionCommand (6A2350) case 6 with no explicit mode: any mode
other than aggressive becomes aggressive, aggressive becomes defensive.
================
*/
export function cosStanceToggle( mode: number | undefined ): number {
	return mode !== 1 ? 1 : 0;
}

/*
================
cosStatusChrome

CIFCOSStatus_BindCompanion (6AA290): an attack pet draws the tall
am_cos_window with its HGP gauge and outline 1; every other class the short
am_window and outline 2. A guild soldier also hides its HP gauge.
================
*/
export function cosStatusChrome( cls: number ) {
	const attack = cls === COS_CLASS_ATTACK;
	return {
		frame: nativeImage( ANIMAL + (attack ? "am_cos_window.ddj" : "am_window.ddj") ),
		size: attack ? [ 44, 68 ] as const : [ 44, 56 ] as const,
		outline: nativeImage( OUTLINE + (attack ? "cos_outline_1.ddj" : "cos_outline_2.ddj") ),
		outlineSize: attack ? [ 68, 86 ] as const : [ 65, 75 ] as const,
		showHp: cls !== COS_CLASS_GUILD,
		showHgp: attack
	};
}

/*
================
cosStatusRect

6F1880: the i-th status icon hangs from the top right corner, sized by
its class's frame. Pass top to offset the row below the port-only HUD
tool strip on desktop.
================
*/
export function cosStatusRect( screenWidth: number, index: number, cls: number, top = STATUS_TOP ): UiRect {
	const [width, height] = cosStatusChrome( cls ).size;
	return [ screenWidth - STATUS_RIGHT_MARGIN - STATUS_STEP * index, top, width, height ];
}

/*
================
cosStatusDesktopTop

Desktop Y of the companion status row below the port-only HUD tool strip
(BUG-087): the tool strip stays at the top of the screen (HUD_TOOLS_TOP,
HUD_TOOLS_HEIGHT) and the companion row's selected outline
(COS_STATUS_OUTLINE_MARGIN above the icon) starts HUD_TOOLS_GAP below it.
================
*/
export function cosStatusDesktopTop(): number {
	return HUD_TOOLS_TOP + HUD_TOOLS_HEIGHT + HUD_TOOLS_GAP + COS_STATUS_OUTLINE_MARGIN;
}

/*
================
cosStatusRowBottom

The lowest edge the status row can reach: any class's selection outline,
which hangs COS_STATUS_OUTLINE_MARGIN above and left of its icon.
================
*/
export function cosStatusRowBottom( top = STATUS_TOP ): number {
	const tallest = Math.max(
		...[ COS_CLASS_RIDING, COS_CLASS_TRANSPORT, COS_CLASS_PICKUP, COS_CLASS_ATTACK, COS_CLASS_GUILD ].map( cls =>
			cosStatusChrome( cls ).outlineSize[1]
		)
	);
	return top - COS_STATUS_OUTLINE_MARGIN + tallest;
}

/*
================
cosStatusRatios

CIFCOSStatus_OnUpdate (6A9C50): HP over the reference's max HP and, for an
attack pet, satiety over 10000. A missing max HP leaves the gauge alone.
================
*/
export function cosStatusRatios( record: CosRecord, reference: CosReference | undefined ) {
	const hp = reference && reference.maxHp > 0 ? Math.min( 1, record.hp / reference.maxHp ) : null;
	const hgp = cosClass( record.band ) === COS_CLASS_ATTACK && record.satiety !== undefined ?
		Math.min( 1, record.satiety / SATIETY_FULL ) :
		null;
	return { hp, hgp };
}

/*
================
cosCommandLayout

6A34F0 lays n rows out leftward from the under bar: each row is a frame
piece (front, middle..., end) with its 32x32 slot, then the board and the
open/close toggle.
================
*/
export function cosCommandLayout( underBarX: number, underBarY: number, count: number ) {
	const x0 = underBarX - COMMAND_BUTTON_STEP * count + COMMAND_ORIGIN_X;
	const rows = Array.from( { length: count }, ( _, i ) => {
		const x = x0 + COMMAND_BUTTON_STEP * i;
		const piece = i === 0 ? "front" : i === count - 1 ? "end" : "middle";
		return {
			frame: nativeImage( ANIMAL + "am_ctrl_window_" + piece + ".ddj" ),
			at: [ x, underBarY + COMMAND_FRAME_DY ] as const,
			slot: [ x + COMMAND_SLOT_DX, underBarY + COMMAND_SLOT_DY, COMMAND_SLOT_SIZE, COMMAND_SLOT_SIZE ] as UiRect
		};
	} );
	return {
		rows,
		board: [ x0 + COMMAND_BUTTON_STEP * count, underBarY + COMMAND_BOARD_DY ] as const,
		toggle: [ x0 + COMMAND_BUTTON_STEP * count + COMMAND_TOGGLE_DX, underBarY + COMMAND_TOGGLE_DY ] as const
	};
}

/*
================
cosHpText

CIFCosInfo_RefreshHP (6A4280): "%d/%d (%d%%)", or "100%" without a max HP.
================
*/
export function cosHpText( record: CosRecord, reference: CosReference | undefined ): string {
	if ( !reference || reference.maxHp <= 0 ) return "100%";
	const ratio = record.hp / reference.maxHp;
	return `${record.hp}/${reference.maxHp} (${Math.trunc( Math.fround( ratio ) * 100 )}%)`;
}

/*
================
cosSatietyText

CIFCosInfo_RefreshSatietyGauge (6A43E0): "%d%% (%d)". The percent is
1 - ftol(gauge * -100.0) capped at 100 (@0x6A445C..0x6A447B), one above the
truncated percent, read back from the gauge's float.
================
*/
export function cosSatietyText( satiety: number ): string {
	const ratio = satiety === SATIETY_FULL ? 1 : Math.fround( satiety / SATIETY_FULL );
	const percent = Math.min( 100, 1 - Math.trunc( ratio * -100 ) );
	return `${percent}% (${satiety})`;
}

/*
================
cosInfoSections

CIFCOSInfo_SetCompanion (6A69F0): which info page blocks a class shows. The
HGP/EXP rows and the ability table belong to attack pets; the rent time
replaces the HP row for pickup pets.
================
*/
export function cosInfoSections( cls: number ) {
	return {
		hp: cls !== COS_CLASS_PICKUP,
		rentTime: cls === COS_CLASS_PICKUP,
		growth: cls === COS_CLASS_ATTACK
	};
}

/*
================
decodeCosReferences

/assets/data/cosPresentation.json (buildCosPresentationAsset.mjs):
refObjId -> [icon, maxHp, rideable, physicalDefence, magicalDefence, parry,
hit, skills], a refObjId -> speed2 map beside the rows (0 when a row
has none: no trade scale), and a refObjId -> SellPrice sale map of the rows
that can be sold. Malformed rows reject the catalog.
================
*/
export function decodeCosReferences( raw: unknown ): ReadonlyMap<number, CosReference> {
	const value = raw as { format?: unknown; rows?: unknown; speed2?: unknown; sale?: unknown; };
	if ( value?.format !== "sro-cos-presentation" || !value.rows || typeof value.rows !== "object" ) {
		throw Error( "Invalid COS presentation catalog" );
	}
	const references = new Map<number, CosReference>();
	const speeds = value.speed2 && typeof value.speed2 === "object" ?
		value.speed2 as Record<string, unknown> :
		undefined;
	const prices = value.sale && typeof value.sale === "object" ? value.sale as Record<string, unknown> : undefined;
	for ( const [key, row] of Object.entries( value.rows as Record<string, unknown> ) ) {
		const id = Number( key );
		if (
			!Number.isSafeInteger( id ) || id <= 0 || !Array.isArray( row ) || row.length !== 8 ||
			typeof row[0] !== "string" || !Number.isSafeInteger( row[1] ) || row[1] < 0 ||
			typeof row[2] !== "boolean" || !row.slice( 3, 7 ).every( Number.isSafeInteger ) ||
			!Array.isArray( row[7] ) || !row[7].every( skill => Number.isSafeInteger( skill ) && skill > 0 )
		) throw Error( "Invalid COS presentation row " + key );
		const speed = speeds?.[key];
		if ( speed !== undefined && !(Number.isSafeInteger( speed ) && (speed as number) >= 0) ) {
			throw Error( "Invalid COS presentation speed " + key );
		}
		const price = prices?.[key];
		if ( price !== undefined && !(Number.isSafeInteger( price ) && (price as number) >= 0) ) {
			throw Error( "Invalid COS presentation sale price " + key );
		}
		references.set( id, {
			icon: row[0],
			maxHp: row[1],
			rideable: row[2],
			physicalDefence: row[3],
			magicalDefence: row[4],
			parry: row[5],
			hit: row[6],
			skills: row[7],
			speed2: (speed as number | undefined) ?? 0,
			...(price === undefined ? {} : { sellPrice: price as number })
		} );
	}
	return references;
}

/*
================
cosExperienceText

CIFCosInfo_RefreshExperience (6A44C0): "%I64d/%I64d (%.2f%%)" over the
record's u64 experience (+0x50) and its level's Exp_C (+0x58, from the level
data payload +0x8). The float percent is held at 99.99 or below.
================
*/
export function cosExperienceText( current: bigint, max: bigint ): { text: string; ratio: number; } {
	const ratio = Math.fround( Number( current ) / Number( max ) );
	const percent = Math.min( ratio * 100, Math.fround( 99.99 ) );
	return { text: `${current}/${max} (${Math.fround( percent ).toFixed( 2 )}%)`, ratio };
}

// No rental runs for fifty years; a pet with more left has no end.
const ENDLESS_RENT_DAYS = 18250;

/*
================
cosRentText

CIFCOSInfo rent time (6A4FD0): the summoner item's remaining rent split into
days, hours and minutes, or zeros once it has run out. A pet the server
never expires (port-only, SRO_PICKUP_PETS_PERMANENT) arrives with the longest
time the wire can carry, 68 years, and says so in words.
================
*/
export function cosRentText( remainingMs: number, day: string, hour: string, minute: string ): string {
	const DAY_MS = 86400000, HOUR_MS = 3600000, MINUTE_MS = 60000;
	if ( remainingMs <= 0 ) return `0${day} 0${hour} 0${minute}`;
	if ( remainingMs > ENDLESS_RENT_DAYS * DAY_MS ) return "Never expires";
	const rest = remainingMs % DAY_MS;
	return `${Math.trunc( remainingMs / DAY_MS )}${day} ${Math.trunc( rest / HOUR_MS )}${hour} ` +
		`${Math.trunc( rest % HOUR_MS / MINUTE_MS )}${minute}`;
}

// CCOSEntity_IsSatietyAtOrBelowThirtyPercent (82D300): satiety (+0x10) <= 3000.
const SATIETY_LOW = 3000;
// Flag bits of a skill's `att` block (8301A0).
const ATTACK_PHYSICAL = 4;
const ATTACK_MAGICAL = 8;

/*
================
CosAttackBlock

The `att` parameter block of a skill (values[0] flags, [2] min, [3] max).
================
*/
export interface CosAttackBlock {
	readonly flags: number;
	readonly minimum: number;
	readonly maximum: number;
}

/*
================
cosAbilities

CCosDataManager_RecalculateSatietyDependentStats (8301A0) for an attack pet:
the default skills' attack blocks (attacks[i] for reference.skills[i]) are
walked in order, a physical block (flag 4) setting
the physical range and a magical one (flag 8) the magical range, until both
are set or ten slots pass; a later block of a kind already set overwrites
it. Every value is halved at low satiety: the attack ranges unsigned
(shr 1), the defences, hit and parry signed toward zero, stored as words.
================
*/
export function cosAbilities(
	record: CosRecord,
	reference: CosReference,
	attacks: readonly (CosAttackBlock | undefined)[]
) {
	const low = (record.satiety ?? 0) <= SATIETY_LOW;
	const halfUnsigned = ( value: number ) => low ? (value >>> 0) >>> 1 : value >>> 0;
	const halfSigned = ( value: number ) => ((low ? Math.trunc( value / 2 ) : value) << 16) >> 16;
	let physical: readonly [number, number] = [ 0, 0 ], magical: readonly [number, number] = [ 0, 0 ];
	let hasPhysical = false, hasMagical = false;
	for ( const block of attacks.slice( 0, reference.skills.length ) ) {
		if ( block && block.flags & ATTACK_PHYSICAL ) {
			physical = [ halfUnsigned( block.minimum ), halfUnsigned( block.maximum ) ];
			hasPhysical = true;
		} else if ( block && block.flags & ATTACK_MAGICAL ) {
			magical = [ halfUnsigned( block.minimum ), halfUnsigned( block.maximum ) ];
			hasMagical = true;
		}
		if ( hasPhysical && hasMagical ) break;
	}
	return {
		low,
		physical,
		magical,
		physicalDefence: halfSigned( reference.physicalDefence ),
		magicalDefence: halfSigned( reference.magicalDefence ),
		hit: halfSigned( reference.hit ),
		parry: halfSigned( reference.parry )
	};
}

/*
================
cosAttackText

CIFCosInfo_RefreshSatietyDependentStats (6A4600): "%d ~ %d", or "0" when
the range's maximum is zero.
================
*/
export function cosAttackText( range: readonly [number, number] ): string {
	return range[1] === 0 ? "0" : `${range[0]} ~ ${range[1]}`;
}

/*
================
cosSatietyDroppedLow

The one satiety fall that prints UIIT_MSG_COSPETERR_HGP_30LOW: the COS
manager's per-update drain (8304F0) stores the drained word (+0x10) and,
when the old value was still at or above 3000 while the new one is below
(830585/83058F against 830591/830595), calls the presentation refresh
(830330) with its flag set. The packet paths (77A194, 77A9F8) only ever
pass the flag clear - they refresh the gauge on the rise back above
3000 - so in this client, whose satiety arrives by packet, the fall is
watched where the value lands. 82D300's at-or-below test (<= 3000)
drives the halved stats, never the line.
================
*/
export function cosSatietyDroppedLow( previous: number | undefined, next: number ): boolean {
	return previous !== undefined && previous >= SATIETY_LOW && next < SATIETY_LOW;
}

/*
================
cosCapeWarnsGrowthPet

594980's pet condition for the free-battle warning: the COS manager
holds an attack-class entry (82EF30 sought with class 3) and no
guild-class one (class 4). 82EF30 walks the manager's list comparing
the entry's class byte (record +0x14) and tests nothing else, so a
dead pet of either class counts as out until it leaves the manager.

Of 594980's remaining conditions, the empty target socket and the
0x40 gender leg are judged at the equip command, where the socket
rows and the item's ReqGender live.
================
*/
export function cosCapeWarnsGrowthPet( records: readonly Pick<CosRecord, "band">[] ): boolean {
	let attack = false, guild = false;
	for ( const record of records ) {
		const cls = cosClass( record.band );
		if ( cls === COS_CLASS_ATTACK ) attack = true;
		if ( cls === COS_CLASS_GUILD ) guild = true;
	}
	return attack && !guild;
}

/*
================
cosCapeGenderPasses

The 0x40 leg of 789C60 as 594980 calls it (789E18): the item's
ReqGender (type data +0x1AC) passes when it equals the wearer's sex
selector (the local player model's +0x1AC), and item value 2 is cut
for both sexes and always passes. A lane that cannot supply a value
(the published reference carries no ReqGender for the item, or the
wearer's model is unknown) does not suppress the warning: the
original always holds both, the port's references are best-effort.
================
*/
export function cosCapeGenderPasses( reqGender: number | undefined, sex: number | undefined ): boolean {
	return reqGender === undefined || reqGender === 2 || sex === undefined || reqGender === sex;
}
