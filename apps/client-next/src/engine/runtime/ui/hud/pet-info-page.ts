/*
===========================================================================

pet-info-page.ts - draws the pet window's information page

CIFCOSInfo (resinfo ifcosinfo.txt): the pet's name, health and, by its
class, the rent left or the satiety, experience, level and abilities. Every
number is the server's (#1548); only this pet's own training state may
replace its native reference.

===========================================================================
*/
import type { CosRecord, GameplayState, PetTraining } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import {
	authoredClientRect,
	type AuthoredControl,
	type AuthoredLayout,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import {
	cosAbilities,
	type CosAttackBlock,
	cosAttackText,
	cosClass,
	cosExperienceText,
	cosHpText,
	cosInfoSections,
	type CosReference,
	cosRentText,
	cosSatietyText,
	cosStatusRatios
} from "@/engine/foundation/ui/cos-command";
import { petMayBeNamed } from "@/engine/foundation/gameplay/pet-name";
import { petAbilities, petReference } from "@/engine/foundation/ui/pet-training";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import type { AuthoredWindowPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The page's controls by their authored ids.
const NAME_BUTTON = 26;
const NAME_TEXT = 27;
const HP_GAUGE = 35;
const SATIETY_GAUGE = 36;
const EXPERIENCE_GAUGE = 37;
const HP_TEXT = 41;
const SATIETY_TEXT = 43;
const EXPERIENCE_TEXT = 45;
const RENT_TEXT = 52;
const LEVEL_TEXT = 65;
const HIT_TEXT = 66;
const PHYSICAL_ATTACK_TEXT = 67;
const PHYSICAL_DEFENCE_TEXT = 68;
const PARRY_TEXT = 76;
const MAGICAL_ATTACK_TEXT = 77;
const MAGICAL_DEFENCE_TEXT = 78;
// The blocks CIFCOSInfo_SetCompanion (6A69F0) shows by class.
const HP_BLOCK = [ 30, 40, 41 ];
const RENT_BLOCK = [ 50, 51, 52 ];
const GROWTH_BLOCK = [ 31, 32, 42, 43, 44, 45, 60, 61, 62, 63, 65, 66, 67, 68, 71, 72, 73, 76, 77, 78 ];
// Shown for a pet without the growth block.
const NO_GROWTH_BLOCK = [ 100 ];
const UNNAMED = "UIIT_STT_COSNEWUI_TITLE";
const RENT_UNITS = [ "PARAM_DAY", "PARAM_HOUR", "PARAM_MINUTE" ] as const;
const MS_PER_SECOND = 1000;
// 6A4600 greys the ability values at low satiety (0xFF999999).
const LOW_SATIETY: UiQuad["color"] = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ];

export interface PetInfoPaint
	extends Pick<AuthoredWindowPaint, "nativePage" | "authoredText" | "authoredLabeledButton"> {
	gauge(
		frame: UiAuthoredFrame,
		spec: { slot: string; identity: number; node: AuthoredControl; ox: number; oy: number; fraction: number; }
	): void;
}

/*
================
PetInfoView

One frame of the page at the window's page origin ox, oy. training is this
pet's own state when the server published one, entities the world the pet stands
in, now the simulation's time, nextLevel the experience its level needs and
attack a skill's attack block.
================
*/
export interface PetInfoView {
	readonly page: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
	readonly game: GameplayState | null | undefined;
	readonly record: CosRecord | undefined;
	readonly training: PetTraining | undefined;
	readonly references: ReadonlyMap<number, CosReference>;
	readonly entities: readonly EntityState[];
	readonly now: number;
	readonly nextLevel: string | undefined;
	readonly attack: ( skill: number ) => CosAttackBlock | undefined;
	readonly busy: boolean;
}

/*
================
PetInfoPass

The page's view with its pet present, and what the parts share.
================
*/
interface PetInfoPass {
	readonly frame: UiAuthoredFrame;
	readonly draw: PetInfoPaint;
	readonly view: PetInfoView;
	readonly record: CosRecord;
	readonly reference: CosReference | undefined;
	readonly entity: EntityState | undefined;
	readonly node: ( id: number ) => AuthoredControl | undefined;
}

type InfoText = readonly [id: number, value: string];

/*
================
hiddenControls

What the page leaves to this module: the name button and the gauges, drawn
from the record below, and the blocks the pet's class does not have.
================
*/
function hiddenControls( band: number ) {
	const sections = cosInfoSections( cosClass( band ) ?? -1 );
	return [
		NAME_BUTTON,
		HP_GAUGE,
		SATIETY_GAUGE,
		EXPERIENCE_GAUGE,
		...(sections.hp ? [] : HP_BLOCK),
		...(sections.rentTime ? [] : RENT_BLOCK),
		...(sections.growth ? NO_GROWTH_BLOCK : GROWTH_BLOCK)
	];
}

/*
================
drawGauge
================
*/
function drawGauge( { frame, draw, view, record, node }: PetInfoPass, id: number, slot: string, fraction: number ) {
	const gauge = node( id ), { ox, oy } = view;
	if ( gauge ) draw.gauge( frame, { slot, identity: record.gid, node: gauge, ox, oy, fraction } );
}

/*
================
drawHealth

A shield lies on the gauge behind the health.
================
*/
function drawHealth( pass: PetInfoPass ): InfoText[] {
	const { frame, view, record, reference, entity } = pass, gauge = pass.node( HP_GAUGE );
	const shown = shieldGauge( entity, cosStatusRatios( record, reference ).hp ?? 1, view.now );
	drawGauge( pass, HP_GAUGE, "cos-info-hp", shown.health );
	if ( gauge && shown.shield > 0 ) {
		const [x, y, width, height] = authoredRect( gauge, view.ox, view.oy );
		const fill: UiRect = [ x + width * shown.start, y, width * shown.shield, height ];
		frame.quads.push( ...shieldGaugeFill( fill, frame.full ) );
	}
	return [ [ HP_TEXT, cosHpText( record, reference ) + (shown.amount ? " (+" + shown.amount + ")" : "") ] ];
}

/*
================
rentText

6A4FD0 -> 59DAA0 finds the summoner item by companion GID (CSOItem
auxParam2), falling back to the initial inventorySlot.
================
*/
function rentText( { frame, view, record }: PetInfoPass ): InfoText[] {
	const items = view.game?.inventory;
	const summoner = items?.find( item => item.summon?.gid === record.gid ) ??
		items?.find( item => item.slot === record.inventorySlot );
	const [day, hour, minute] = RENT_UNITS;
	const left = (summoner?.summon?.remainingSeconds ?? 0) * MS_PER_SECOND;
	return [ [ RENT_TEXT, cosRentText( left, frame.copy( day ), frame.copy( hour ), frame.copy( minute ) ) ] ];
}

/*
================
drawExperience
================
*/
function drawExperience( pass: PetInfoPass ): InfoText[] {
	const { record, view } = pass;
	if ( !record.experience || !view.nextLevel ) return [];
	const [low, high] = record.experience;
	const shown = cosExperienceText( BigInt( high ) << 32n | BigInt( low ), BigInt( view.nextLevel ) );
	drawGauge( pass, EXPERIENCE_GAUGE, "cos-info-exp", Math.min( 1, shown.ratio ) );
	return [ [ EXPERIENCE_TEXT, shown.text ] ];
}

/*
================
drawAbilities

A trained pet's two attacks name themselves in a tooltip.
================
*/
function drawAbilities( { frame, draw, view, record, reference, node }: PetInfoPass ) {
	if ( !reference ) return;
	const { ox, oy, training } = view;
	const ability = petAbilities( cosAbilities( record, reference, reference.skills.map( view.attack ) ), training );
	const rows: readonly { id: number; value: string; name?: string; }[] = [
		{ id: HIT_TEXT, value: String( ability.hit ) },
		{ id: PHYSICAL_ATTACK_TEXT, value: cosAttackText( ability.physical ), name: "Physical attack" },
		{ id: PHYSICAL_DEFENCE_TEXT, value: String( ability.physicalDefence ) },
		{ id: PARRY_TEXT, value: String( ability.parry ) },
		{ id: MAGICAL_ATTACK_TEXT, value: cosAttackText( ability.magical ), name: "Magical attack" },
		{ id: MAGICAL_DEFENCE_TEXT, value: String( ability.magicalDefence ) }
	];
	for ( const { id, value, name } of rows ) {
		const at = node( id );
		if ( !at ) continue;
		if ( training && name ) {
			frame.controls.push( {
				id: "pet-stat:" + id,
				kind: "region",
				label: name,
				helpText: name + ": " + value,
				rect: authoredClientRect( at, ox, oy )
			} );
		}
		draw.authoredText( frame, { node: ability.low ? { ...at, color: LOW_SATIETY } : at, ox, oy, value } );
	}
}

/*
================
drawGrowth
================
*/
function drawGrowth( pass: PetInfoPass ): InfoText[] {
	const { record, reference } = pass;
	drawGauge( pass, SATIETY_GAUGE, "cos-info-hgp", cosStatusRatios( record, reference ).hgp ?? 1 );
	const texts: InfoText[] = [ [ SATIETY_TEXT, cosSatietyText( record.satiety ?? 0 ) ], ...drawExperience( pass ) ];
	if ( record.level !== undefined ) texts.push( [ LEVEL_TEXT, String( record.level ) ] );
	drawAbilities( pass );
	return texts;
}

/*
================
drawNameButton

6A5260 greys the button, then offers it to a pet that may be named; 6A5990
takes its click.
================
*/
function drawNameButton( { frame, draw, view, record, node }: PetInfoPass ) {
	const button = node( NAME_BUTTON );
	if ( !button ) return;
	draw.authoredLabeledButton( frame, {
		node: button,
		ox: view.ox,
		oy: view.oy,
		id: "cos-name",
		caption: frame.copy( button.text ),
		disabled: view.busy || !petMayBeNamed( record )
	} );
}

/*
================
drawPetInfoPage
================
*/
export function drawPetInfoPage( frame: UiAuthoredFrame, draw: PetInfoPaint, view: PetInfoView ) {
	const { page, ox, oy, record, training, now } = view, nodes = Object.values( page );
	const sections = cosInfoSections( cosClass( record?.band ?? 0 ) ?? -1 );
	draw.nativePage( frame, { layout: page, px: ox, py: oy, exclude: hiddenControls( record?.band ?? 0 ) } );
	if ( !record ) return;
	const native = view.references.get( record.refObjId );
	const entity = view.entities.find( e => e.gid === record.gid );
	const pass: PetInfoPass = {
		frame,
		draw,
		view,
		record,
		entity,
		reference: petReference( native, training, entity?.petResolve, now, record.level ),
		node: id => nodes.find( n => n.id === id )
	};
	drawNameButton( pass );
	const texts: InfoText[] = [
		// CIFCosInfo_RefreshName (6A5320): an unnamed companion reads "No name".
		[ NAME_TEXT, record.name || frame.copy( UNNAMED ) ],
		...(sections.hp ? drawHealth( pass ) : []),
		...(sections.rentTime ? rentText( pass ) : []),
		...(sections.growth ? drawGrowth( pass ) : [])
	];
	for ( const [id, value] of texts ) {
		const node = pass.node( id );
		if ( node ) draw.authoredText( frame, { node, ox, oy, value } );
	}
}
