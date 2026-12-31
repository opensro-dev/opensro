/*
===========================================================================

berserkLooks.mjs - the suits of the Magic POP Berserk looks

Port-only, not native to v1.150 (SRO_BERSERK_LOOKS). A look scroll's model
cell names four whole-body resources, one per race and sex, on the bodies'
own skeletons (berserk_look_import.py lays them). Each look is published as
one avatar record of the equipment catalog under a reserved id, as the
Spirit costumes are (visualChanges.mjs): its mask hides the equipment
under it and leaves the weapon and the shield, and wholeBody hides the
character's own body (the resources are bodies, not items: they list no
cover keys). dress.berserkLooks names the
record by look number (berserk-suit.ts). A tree without the scrolls or
without their bodies publishes none, and the client then shows the plain
Berserk.

===========================================================================
*/
import { VISUAL_CHANGE_ID_BASE } from "./visualChanges.mjs";

// The looks by their number on the wire, the server's berserkLooks.
const LOOKS = [
	{ look: 1, code: "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA" },
	{ look: 2, code: "ITEM_ETC_WHAN_LOOK_CHANGE_C_PENGUIN" },
	{ look: 3, code: "ITEM_ETC_WHAN_LOOK_CHANGE_C_WHITEAUSTRALIA" }
];
// The costume pieces' ids are the base plus four times a skill id; the looks
// stand far above any of them.
const LOOK_ID_BASE = VISUAL_CHANGE_ID_BASE + 100_000_000;
const MODEL_FOLDER = "res/";
const LOOK_BODIES = [ "CH_M", "CH_W", "EU_M", "EU_W" ];
// Every visual slot but the weapon (6) and the shield (7).
const SUIT_MASK = 0xf3f;
// Above every costume (Spirit hat 60) and the job suit (50); the later
// table gives its own Berserk body rows 30.
const SUIT_PRIORITY = 30;
const AVATAR_SLOT_DRESS = 1;

/*
================
lookModels

A scroll's bodies by race and sex, from its model cell: comma-separated,
each file named by its body (ch_m_panda.bsr). Only the first path has the
folder the item table adds.
================
*/
function lookModels( model ) {
	const models = {};
	for ( const raw of model.split( "," ) ) {
		const cell = raw.trim(), file = cell.startsWith( MODEL_FOLDER ) ? cell : MODEL_FOLDER + cell;
		models[file.split( "/" ).pop().slice( 0, 4 ).toUpperCase()] = file;
	}
	return models;
}

/*
================
loadBerserkLooks

The tree's looks: [{ id, look, record, models }], record the avatar catalog
fields but its bodies. rows are the item records (loadEquipmentRecords);
exists answers whether the tree holds a Data file.
================
*/
export function loadBerserkLooks( rows, exists ) {
	const byCode = new Map( [ ...rows.values() ].map( row => [ row.code, row ] ) ), looks = [];
	for ( const { look, code } of LOOKS ) {
		const model = byCode.get( code )?.model;
		if ( !model ) continue;
		const models = lookModels( model );
		if ( !LOOK_BODIES.every( body => models[body] && exists( models[body] ) ) ) continue;
		looks.push( {
			id: LOOK_ID_BASE + look,
			look,
			record: {
				code: `BERSERK_LOOK_${look}`,
				slot: null,
				armorClass: 0,
				thiefSuit: false,
				visualMask: SUIT_MASK,
				visualPriority: SUIT_PRIORITY,
				source: null,
				avatarSlot: AVATAR_SLOT_DRESS,
				wholeBody: true
			},
			models
		} );
	}
	return looks;
}
