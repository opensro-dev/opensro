/*
===========================================================================

item-tooltip.ts - ordered item identity, properties and requirement rows

Native 564230 and 558FF0 select bold name and seal text. The 56B099 call
appends the seal after the requirement rows; the under-heading place
(referencesox.png) is the Experimental sealUnderHeading row (#2496).

===========================================================================
*/
import { isSpiritItem } from "@/engine/foundation/gameplay/avatar-socket";
import { spiritGaugePercent } from "@/engine/foundation/gameplay/spirit-skills";
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { BLUE_BERSERK_REQUIREMENT, ITEM_REQUIREMENT_SLOTS } from "@/engine/contracts/item-wire-fields";
import { jobGearAllowed, jobGearLevel, jobGearLevelText, jobGearPiece, standInType } from "../gameplay/job-gear";
import type { Progression } from "../gameplay/progression";
import { itemRarityIsSealed, sealTextSymbol } from "../gameplay/item-seal";

// The seal line of a sealed item without a class (port-only, below).
const SEALED_WITHOUT_TIER = "Sealed";
// The requirement line of an Energy of Life scroll (port-only): the shipped
// texts name no such row, and without it the scroll looks usable.
const BLUE_BERSERK_LEVEL = "Blue Berserk Level";
import { isPetGearRef } from "../gameplay/inventory-item";
import { petGear as petGearDefinition } from "./pet-gear";
import { itemTooltipMagic } from "./item-tooltip-magic";
import { tooltipDescription } from "./tooltip-description";
import { itemTooltipStats } from "./item-tooltip-stats";
import { itemTooltipRecipe } from "./item-tooltip-recipe";
import { itemTooltipRecovery } from "./item-tooltip-recovery";
import { itemTooltipPet } from "./item-tooltip-pet";
import { itemTooltipHole, type HoleCooldowns } from "./item-tooltip-hole";
import { itemTooltipFortress, type FortressItemViewer } from "./item-tooltip-fortress";
import { itemTooltipSockets } from "./item-tooltip-sockets";
import { itemTooltipEffect } from "./item-tooltip-effect";
import { itemTooltipSpirit } from "./item-tooltip-spirit";
import { itemTooltipStone } from "./item-tooltip-stone";
import { itemTooltipSetName } from "./item-tooltip-set";
import type { EquipmentSet } from "../gameplay/equipment-sets";
import type { TooltipSkillCatalog } from "./skill-tooltip-data";
import { tooltipFormat, type TooltipRow } from "./tooltip-rows";
/*
================
weaponTypeSymbol

The text symbol naming a weapon kind (its fourth TypeID), or undefined.
The tooltip's weapon type row and the weapon switch box share it.
================
*/
export function weaponTypeSymbol( kind: number ): string | undefined {
	return ({
		2: "PARAM_WEAPON_SWORD",
		3: "PARAM_WEAPON_BLADE",
		4: "PARAM_WEAPON_SPEAR",
		5: "PARAM_WEAPON_TBLADE",
		6: "PARAM_WEAPON_BOW",
		7: "UIO_NEWCHAR_STT_EU_ONEHANDSWORD",
		8: "UIO_NEWCHAR_STT_EU_TWOHANDSWORD",
		9: "UIO_NEWCHAR_STT_EU_DUELAXE",
		10: "UIO_NEWCHAR_STT_EU_DARKSTAFF",
		11: "UIO_NEWCHAR_STT_EU_TWOHANDSTAFF",
		12: "UIO_NEWCHAR_STT_EU_CROSSBOW",
		13: "UIO_NEWCHAR_STT_EU_DAGGER",
		14: "UIO_NEWCHAR_STT_EU_HARP",
		15: "UIO_NEWCHAR_STT_EU_ONEHANDSTAFF",
		16: "UIIT_STT_FORT_ETC_SIEGEWEAPON"
	} as Record<number, string>)[kind];
}

// 56CDA0/56CB80 family dispatch, 564230 name, 558CB0 degree and
// 568500 requirements. This takes an item instance, never just a ref id.
/*
================
itemTooltip
================
*/
export function itemTooltip(
	item: InventoryItem,
	progression: Progression,
	text: ( symbol: string ) => string,
	viewer?: {
		readonly country?: number;
		readonly sex?: number;
		readonly sealUnderHeading?: boolean;
		// The shard publishes the cap-110 expansion: sealed set pieces and Seal of Nova apply (item-seal.ts).
		readonly expansion?: boolean;
		// Port-only (Experimental "Set bonus on item tooltips"): the shard's published sets and the
		// character's equipment, which together decide the set block.
		readonly sets?: { readonly groups: readonly EquipmentSet[]; readonly equipment: readonly InventoryItem[]; };
		// The session's live item-cooldown rows on their simulation clock:
		// the Hole block's reuse line reads its remaining time from them.
		readonly cooldowns?: HoleCooldowns;
		// Port-only SRO_SHIPWRECK_FROM_90: the shard admits level 90 to
		// the 91-100 Shipwreck Holes, whose band prints from 90.
		readonly shipwreckFrom90?: boolean;
		// Port-only SRO_ATTACK_PET_EXPANSION: a summon scroll names its pet's skills.
		readonly attackPets?: boolean;
		// The hovered item is in the viewer's own equipment.
		readonly worn?: boolean;
		// The character's Blue Berserk level (hwan-level.ts); absent at 0.
		readonly hwanLevel?: number;
		// The character's job, for the job gear's requirement row.
		readonly job?: { readonly type: number; readonly grade: number; };
		// What the fortress items' use restriction rows are coloured against.
		readonly fortress?: FortressItemViewer;
		// The skill catalogue, for an item whose description leaves its effect's numbers out.
		readonly skills?: TooltipSkillCatalog;
	}
): readonly TooltipRow[] {
	if ( item.name === undefined ) return [];
	const f = item.tooltip?.fields,
		jobGear = jobGearPiece( item.typeFlags ),
		type = standInType( item.typeFlags ),
		t = (type >>> 7) & 15,
		k = (type >>> 11) & 31,
		equipment = (item.typeFlags & 0x7e) === 0x2c;
	const repaired = item.magicReferences?.some( r => r.optionName === "MATTR_REPAIR" ),
		rare = itemRarityIsSealed( f?.rarity, viewer?.expansion );
	const nameColor = rare ? (repaired ? 0xff6ce675 : 0xffffd953) : item.magic.length ? 0xff72bfff : 0xffffffff;
	const petGear = item.refObjId !== undefined && isPetGearRef( item.refObjId );
	const petDefinition = petGear ? petGearDefinition( item.refObjId ) : undefined;
	const petDegree = petDefinition?.degree;
	const petItem = petDefinition?.item;
	const rows: TooltipRow[] = item.name ?
		[ {
			value: (petItem?.name ?? item.name) +
				(item.plus && !((item.typeFlags & 0x7e) === 0x6c && t === 11 && (k === 1 || k === 2)) ?
					` (+${item.plus})` :
					""),
			color: nameColor,
			heading: true,
			strong: true,
			ornament: "item"
		} ] :
		[];
	/*
	================
	add
	================
	*/
	const add = ( value: string, color = 0xffefdaa4 ) => {
		if ( value ) rows.push( { value, color } );
	};
	/*
	================
	space
	================
	*/
	const space = () => rows.push( { value: " ", color: 0 } );
	if ( item.prizeClaim ) {
		add( "Magic POP · Private transfer", 0xff89e4cb );
		add( "Withdraw to claim on this character.", 0xffffcf73 );
		add( "Claiming uses its only market sale.", 0xffffaa77 );
	} else if ( item.binding ) {
		const owner = item.binding === "resale" ? "One transfer remaining" : item.binding === "account" ?
			"Account-bound" :
			item.binding === "foreign" ?
			"Locked to another character" :
			"Character-bound";
		rows.push( { value: owner, color: item.binding === "foreign" ? 0xffff8888 : 0xffffcf73 } );
		rows.push( {
			value: item.binding === "resale" ?
				"Market sale or eligible seal transfer." :
				item.binding === "foreign" ?
				"Only its owner can move this item." :
				"No trading, dropping or sale for gold.",
			color: 0xffe6e1d5
		} );
		if ( item.binding === "resale" ) {
			add( "The recipient cannot resell it.", 0xff89e4cb );
		}
		if ( item.binding === "account" ) rows.push( { value: "Share through personal storage.", color: 0xff89e4cb } );
		if ( item.summon && item.binding === "character" ) {
			rows.push( { value: "Store when dismissed. Only you can withdraw.", color: 0xff89e4cb } );
		}
	}
	if ( !f ) return rows;
	space();
	// 558FF0 picks the seal text by (class - 1) % 3 (789350) and colours it
	// like the name. Native appends it after the requirements; the
	// under-heading place is the Experimental sealUnderHeading row (#2496).
	// Port-only, not native: no native sealed item lacks a class; the winter
	// event's Alchemy Lucky Potion (scripts/content/winter_event_import.py) is sealed
	// without one, and says "Sealed" (no client text names it) in place of
	// a Star/Moon/Sun tier.
	const sealValue = !rare ?
		undefined :
		f.itemClass ?
		text( sealTextSymbol( f.rarity, f.itemClass, viewer?.expansion )! ) :
		SEALED_WITHOUT_TIER;
	const seal = sealValue === undefined ? undefined : { value: sealValue, color: nameColor, strong: true };
	if ( seal && viewer?.sealUnderHeading ) rows.push( seal );
	// Port-only (Experimental set tooltip): the set's name sits under the title, as in the later client;
	// its pieces and tiers are a second box (item-tooltip-set.ts, drawn by the UI).
	const setNameRow = viewer?.sets && equipment ? itemTooltipSetName( item, viewer.sets.groups, text ) : undefined;
	if ( setNameRow ) rows.push( setNameRow );

	if ( petItem && petDegree ) {
		add( `${text( "UIIT_STT_ARMOR_POSITION" ) || "Mounting part"}: ${petItem.slot}` );
		add( `Degree: ${petDegree.degree} degrees` );
		space();
		for (
			const [key, value] of [
				[ "PARAM_PA", petItem.baseStats.physicalAttack ],
				[ "PARAM_MA", petItem.baseStats.magicalAttack ],
				[ "PARAM_PD", petItem.baseStats.physicalDefense ],
				[ "PARAM_MD", petItem.baseStats.magicalDefense ],
				[ "PARAM_HR", petItem.baseStats.hitRatio ],
				[ "PARAM_ER", petItem.baseStats.parryRatio ]
			] as const
		) {
			if ( value ) add( `${text( key )} ${Number( value.toFixed( 1 ) )}`, 0xffffffff );
		}
		if ( petItem.baseStats.maxHPPercent ) {
			add( `Maximum HP +${Number( petItem.baseStats.maxHPPercent.toFixed( 1 ) )}%`, 0xffffffff );
		}
	}
	const descriptionText = text( item.tooltip?.descriptionSymbol ?? "" );
	// Pet equipment has structured stats and requirements, not the old carry-item help.
	const description = petGear ? [] : tooltipDescription( descriptionText );
	if ( description.length && (!equipment || t === 7 || t === 13) ) {
		rows.push( ...description );
		space();
	}
	// Port-only, not native: where a Spirit's stone and jewel are used.
	const spirit = itemTooltipSpirit( item );
	if ( spirit.length ) {
		for ( const key of spirit ) rows.push( { value: text( key ), color: 0xffffffff } );
		space();
	}
	const effect = itemTooltipEffect( item, viewer?.skills, text );
	if ( effect.length ) {
		for ( const value of effect ) rows.push( { value, color: 0xffffffff } );
		space();
	}
	const pet = viewer?.attackPets ? itemTooltipPet( item ) : [];
	if ( pet.length ) {
		rows.push( ...pet );
		space();
	}
	// 56B2E0 runs the stone block after the description and closes it with a blank line.
	const stone = itemTooltipStone( item, text );
	if ( stone.length ) {
		rows.push( ...stone );
		space();
	}
	// The tablet, material and element block takes the same place (56B530).
	const recipe = itemTooltipRecipe( item, text );
	if ( recipe.length ) {
		rows.push( ...recipe );
		space();
	}
	if ( equipment ) {
		const armor: Record<number, string> = {
			1: "CLOTHES",
			2: "LIGHT_ARMOR",
			3: "HEAVY_ARMOR",
			9: "EU_ROBE",
			10: "EU_LIGHT_ARMOR",
			11: "EU_HEAVY_ARMOR"
		};
		if ( armor[t] ) {
			if ( !jobGear ) add( `${text( "UIIT_STT_ARMOR_TYPE" )}: ${text( "UIO_NEWCHAR_STT_" + armor[t] )}` );
			const position = [ "HEAD", "SHOULDER", "BREAST", "LEG", "HAND", "FOOT" ][k - 1];
			if ( position ) {
				add( `${text( "UIIT_STT_ARMOR_POSITION" )}: ${text( "UIIT_STT_ARMOR_POSITION_" + position )}` );
			}
		} else if ( t === 6 ) {
			const symbol = weaponTypeSymbol( k );
			if ( symbol ) add( `${text( "UIIT_STT_WEAPON_TYPE" )}: ${text( symbol )}` );
		} else if ( t === 4 ) add( text( "UIIT_STT_SHIELD" ) );
		else if ( t === 5 || t === 12 ) {
			const symbol = [ "EARRING", "NECKLACE", "RING" ][k - 1];
			if ( symbol ) add( `${text( "UIIT_STT_ACCESSARY_TYPE" )}: ${text( "UIIT_STT_ACCESSARY_" + symbol )}` );
		} else if ( t === 13 ) {
			const symbol =
				[ "UIIT_STT_SILKMALL_HAT", "UIIT_CTL_DRESS", "UIIT_CTL_WK_AVATAR_ATTACH", "UIIT_CTL_WK_ETC" ][k - 1];
			if ( symbol ) add( `${text( "UIIT_STT_ITEM_TYPE" )}: ${text( symbol )}` );
		}
		if ( t === 13 ) {
			// 56A1E0: only the dress has an attachment-compatibility row.
			if ( k === 2 && f.avatarAttachment51d !== undefined ) {
				add(
					`${text( "UIIT_STT_SILKMALL_ATTACH" )}: ${
						text( f.avatarAttachment51d ? "UIIT_STT_AVATAR_WEAR" : "UIIT_STT_AVATAR_NOT_WEAR" )
					}`
				);
			}
		} else if ( t !== 7 && f.itemClass && !jobGear ) {
			add( tooltipFormat( text( "UIIT_TOOLTIP_EQUIPMENT_CLASS" ), Math.floor( (f.itemClass - 1) / 3 ) + 1 ) );
		}
		// 5570E0 is shared by all six native equipment formatters, not only avatars.
		if ( f.maxMagicOptions51c !== undefined ) {
			add(
				`${text( "UIIT_STT_AVATAR_MAGICOPTION_MAXCOUNT" )}: ${f.maxMagicOptions51c}${text( "UIIT_STT_UNIT" )}`
			);
		}
		space();
		// Armor, accessories, weapons and shields append description after identity
		// and capacity; job suits and avatars append it before their detail rows.
		if ( description.length && t !== 7 && t !== 13 ) {
			rows.push( ...description );
			space();
		}
		rows.push( ...itemTooltipStats( item, text ) );
	}
	rows.push( ...itemTooltipRecovery( item, text ) );
	rows.push( ...itemTooltipHole( item, text, viewer?.cooldowns, viewer?.shipwreckFrom90 ) );
	const requirements: TooltipRow[] = [];
	/*
	================
	requirement
	================
	*/
	const requirement = ( value: string, met: boolean ) =>
		requirements.push( { value, color: met ? 0xffffffff : 0xffff4a4a } );
	const masterySymbols: Record<number, string> = {
		257: "UIIT_STT_MASTERY_VI",
		258: "UIIT_STT_MASTERY_HEUK",
		259: "UIIT_STT_MASTERY_PA",
		273: "UIIT_STT_MASTERY_HAN",
		274: "UIIT_STT_MASTERY_PUNG",
		275: "UIIT_STT_MASTERY_HWA",
		276: "UIIT_STT_MASTERY_GI",
		513: "UIIT_STT_WARRIOR",
		514: "UIIT_STT_WIZARD",
		515: "UIIT_STT_ROG",
		516: "UIIT_STT_WARLOCK",
		517: "UIIT_STT_BARD",
		518: "UIIT_STT_CLERIC"
	};
	for ( const [typeKey, levelKey] of ITEM_REQUIREMENT_SLOTS ) {
		const type = f[typeKey], level = f[levelKey] ?? 0;
		if ( type === 1 ) requirement( `${text( "PARAM_REQ_LV" )} ${level}`, (progression.level ?? 0) >= level );
		else if ( type === BLUE_BERSERK_REQUIREMENT ) {
			requirement( `${BLUE_BERSERK_LEVEL} ${level}`, (viewer?.hwanLevel ?? 0) >= level );
		} else if ( type && masterySymbols[type] ) {
			requirement(
				`${text( "PARAM_MASTERY" )}: ${text( masterySymbols[type]! )} ${
					text( "PARAM_MASTERY_LEVEL" )
				} ${level}`,
				(progression.masteries.find( m => m.id === type )?.level ?? 0) >= level
			);
		}
	}
	if ( jobGear ) {
		requirement(
			`${text( jobGearLevelText( jobGear ) )} ${jobGearLevel( item )}`,
			jobGearAllowed( item, viewer?.job )
		);
	}
	if ( f.reqStr ) requirement( `${text( "PARAM_STR" )} ${f.reqStr}`, (progression.stats?.strength ?? 0) >= f.reqStr );
	// 569791 reads the STR field for the INT row's printed value.
	if ( f.reqInt ) {
		requirement( `${text( "PARAM_INT" )} ${f.reqStr ?? 0}`, (progression.stats?.intellect ?? 0) >= f.reqInt );
	}
	if ( f.reqGender === 0 || f.reqGender === 1 ) {
		requirement(
			text( f.reqGender === 0 ? "UIO_NEWCHAR_CTL_FEMALE" : "UIO_NEWCHAR_CTL_MALE" ),
			viewer?.sex === f.reqGender
		);
	}
	if ( f.country === 0 || f.country === 1 || f.country === 2 ) {
		requirement(
			text( [ "UIO_NEWCHAR_CTL_CHINESE", "UIO_NEWCHAR_CTL_EUROPEAN", "UIO_NEWCHAR_CTL_ARABIAN" ][f.country]! ),
			viewer?.country === f.country
		);
	}
	if ( requirements.length ) {
		space();
		rows.push( ...requirements );
	}
	// 569945: the fortress block closes the requirements (item-tooltip-fortress.ts).
	rows.push( ...itemTooltipFortress( item, text, viewer?.fortress ?? { inFortress: false } ) );
	// 56B099: the seal follows the requirements, ahead of the magic rows;
	// 558FF0 opens with its own blank line.
	if ( seal && !viewer?.sealUnderHeading ) {
		space();
		rows.push( seal );
	}
	const magic = itemTooltipMagic( item, text );
	if ( magic.length ) {
		space();
		rows.push( ...magic );
	}
	const sockets = itemTooltipSockets( item, text, viewer?.worn );
	if ( sockets.length ) {
		space();
		rows.push( ...sockets );
	}
	// 55A7B0: the published inventory/shop/COS item slots show stack capacity
	// and the actual instance quantity. Timed COS extension uses quantity as
	// minutes and is deliberately excluded from the ordinary amount row.
	if ( !petGear && (item.typeFlags & 0x7e) === 0x6c ) {
		if ( f.maxStack !== undefined && f.maxStack !== -1 && f.maxStack !== 0xffffffff ) {
			add( `${text( "PARAM_MAX_CONTAIN" )} ${f.maxStack}`, 0xffffffff );
		}
		if ( !(t === 13 && k === 15 && ((f.itemParam6_2b0 ?? 0) & 2)) ) {
			add( `${text( "UIIT_STT_AMOUNT" )} ${item.quantity}`, 0xffffffff );
		}
	}
	// The rental clock native keeps on the instance (#4240): the later
	// client renders the remainder from the 64-bit milliseconds it holds
	// (ItemTooltip_BuildLines kind 0x15, 9AFB10), whole hours and minutes
	// with the UIIT_STT_RENT_... rows. The deadline rides the item body
	// only for a rental kind the session's references taught it.
	if ( item.rentExpiresUnixMs !== undefined ) {
		const remainingMs = item.rentExpiresUnixMs - Date.now();
		if ( remainingMs <= 0 ) {
			add( text( "UIIT_STT_RENT_USED_TIME_OVER" ), 0xffffffff );
		} else {
			add(
				tooltipFormat(
					text( "UIIT_STT_RENT_REMNANTS_TIME" ),
					Math.trunc( remainingMs / 3600000 ),
					text( "PARAM_HOUR" ),
					Math.trunc( remainingMs % 3600000 / 60000 ),
					text( "PARAM_MINUTE" )
				),
				0xffffffff
			);
		}
	}
	// Port-only (SRO_NASRUN, #4384): a Devil's Spirit's awakening clock (its
	// data word, unix seconds in the durability field; #4381). Dormant,
	// awake with the time left, or lapsed, in the later client's
	// UIIT_STT_NASRUN_* words. Inference (the later client's tooltip is not
	// traced): the time left reads in days, hours and minutes, as a
	// 28-day period would not fit the rental rows' hours.
	if ( isSpiritItem( item.typeFlags ) ) {
		const clock = item.durability ?? 0, remainingMs = clock * 1000 - Date.now();
		// The basic option the worn Spirit grants: its HP and MP percent
		// (spirit-skills.ts spiritGaugePercent), in the magic option words.
		const gauge = spiritGaugePercent( item.codename, item.plus );
		if ( gauge !== undefined ) {
			space();
			add( text( "UIIT_STT_NASRUN_BASIC_OPTION" ), 0xffffffff );
			for ( const param of [ "PARAM_HP", "PARAM_MP" ] ) {
				add( `${text( param )} ${gauge}% ${text( "PARAM_INCREASE" )}`, 0xff00eaff );
			}
		}
		space();
		if ( clock === 0 ) add( text( "UIIT_STT_NASRUN_NOT_AWAKE" ), 0xffffffff );
		else if ( remainingMs <= 0 ) add( text( "UIIT_STT_NASRUN_AWAKE_TIMEOVER" ), 0xffffffff );
		else {
			const minutes = Math.trunc( remainingMs / 60000 );
			add( text( "UIIT_STT_NASRUN_AWAKE_TIME" ), 0xffffffff );
			add(
				`${Math.trunc( minutes / 1440 )} ${text( "PARAM_DAY" )} ${Math.trunc( minutes % 1440 / 60 )} ${
					text( "PARAM_HOUR" )
				} ${minutes % 60} ${text( "PARAM_MINUTE" )}`,
				0xffffffff
			);
		}
	}
	if ( petDegree ) {
		space();
		add( `Level: Pet level ${petDegree.minPetLevel} required`, 0xffffffff );
		add( "Pet", 0xffffffff );
	}
	return rows;
}
