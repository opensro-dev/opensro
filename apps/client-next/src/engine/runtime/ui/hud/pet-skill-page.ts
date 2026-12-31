/*
===========================================================================

pet-skill-page.ts - draws the attack pet's skill page

Port-only (the pet expansion), drawn as the character skill window's rows:
the native mastery bar, icons in its cells, the level badge and the add, up
and max buttons. Two action rows share a cooldown each; of each of the three
passive rows one skill is slotted. Every rule is the server's training
state; ui.ts takes the clicks and drags.

===========================================================================
*/
import type { PetTraining, PetTrainingSkill } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import {
	PET_SKILL_ATLAS,
	petRowHelp,
	petSkillIcon,
	petSkillIconUV,
	petSkillStack,
	petStackQuads
} from "@/engine/foundation/ui/pet-skill-icons";
import {
	petCooldownQuads,
	petRowCooldown,
	petRows,
	petSkillDesign,
	type PetSkillDesign,
	petSkillHelp
} from "@/engine/foundation/ui/pet-training";
import type { AuthoredControlPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

const SKILL_ART = "Media/interface/skill/";
const BAR_ART = nativeImage( SKILL_ART + "skl_mastery_bar.ddj" );
const LEVEL_ART = nativeImage( SKILL_ART + "skl_level_tab.ddj" );
const EMPTY_ART = nativeImage( SKILL_ART + "skl_mastery_nothing.ddj" );
const HIDDEN_ART = nativeImage( SKILL_ART + "skl_mastery_disable.ddj" );
const MAX_ART = nativeImage( SKILL_ART + "skl_level_max.ddj" );
const ADD_ART = nativeImage( SKILL_ART + "skl_button_add.ddj" );
const UP_ART = nativeImage( SKILL_ART + "skl_button_up.ddj" );
const POINTS: UiRect = [ 16, 12, 112, 14 ];
const RESET_HINT: UiRect = [ 130, 12, 114, 14 ];
const RESET = { x: 250, y: 8, width: 66 } as const;
const ROW_LEFT = 1;
const ROW_TOP = 30;
const ROW_PITCH = 55;
const ROW_SIZE = [ 328, 60 ] as const;
const ACTION_ROWS = 2;
const FAMILY: UiRect = [ 7, 8, 20, 20 ];
const CELLS = 8;
const CELL_LEFT = 37;
const CELL_TOP = 3;
const CELL_PITCH = 36;
const CELL_SIZE = 32;
// The level badge and its digits, from the cell's corner.
const BADGE: UiRect = [ 19, 17, 16, 16 ];
const DIGIT_TOP = 24;
const DIGIT_SIZE = 8;
const DIGIT_PITCH = 5;
const ONE_DIGIT_LEFT = 26;
const TWO_DIGITS_LEFT = 24;
// A learned skill that is not in effect, and one that waits to be slotted.
const INACTIVE = 0x80 / 0xff;
const UNSLOTTED = .65;

type PetSkillPaint =
	& Pick<AuthoredControlPaint, "authoredImage" | "authoredButton">
	& Pick<WindowButtonPaint, "button">
	& {
		image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; } ): void;
	};

/*
================
PetSkillView

One frame of the page at the window's page origin ox, oy. levelButton is the
skill window's own level button, and now the quickslots' clock.
================
*/
interface PetSkillView {
	readonly ox: number;
	readonly oy: number;
	readonly training: PetTraining;
	readonly level: number;
	readonly levelButton: AuthoredControl;
	readonly now: number;
	readonly busy: boolean;
}

/*
================
SkillCell
================
*/
interface SkillCell {
	readonly row: number;
	readonly design: PetSkillDesign;
	readonly skill: PetTrainingSkill;
	readonly r: UiRect;
}

/*
================
pushLoaded

Quads whose pictures may still be on their way: each is asked for, and drawn
once it is there.
================
*/
function pushLoaded( frame: UiAuthoredFrame, quads: readonly UiQuad[] ) {
	for ( const quad of quads ) if ( quad.texture ) frame.paths.push( quad.texture );
	frame.quads.push( ...quads.filter( quad => !quad.texture || frame.resources.has( quad.texture ) ) );
}

/*
================
cellAlpha
================
*/
function cellAlpha( { row, skill }: SkillCell, revealed: boolean ) {
	if ( !revealed ) return 1;
	if ( skill.effectiveLevel === 0 ) return INACTIVE;
	return row >= ACTION_ROWS && !skill.slotted ? UNSLOTTED : 1;
}

/*
================
drawIcon

A skill stays hidden until the pet's level unlocks it.
================
*/
function drawIcon( frame: UiAuthoredFrame, draw: PetSkillPaint, view: PetSkillView, cell: SkillCell ) {
	const { design, skill, r } = cell;
	const revealed = skill.live && (skill.level > 0 || view.level >= design.unlockLevel);
	const alpha = cellAlpha( cell, revealed ), color = alpha < 1 ? [ 1, 1, 1, alpha ] as const : frame.white;
	if ( revealed ) draw.image( frame, { r, path: petSkillIcon( design ), color, uv: petSkillIconUV( design ) } );
	else draw.image( frame, { r, path: HIDDEN_ART, color } );
}

/*
================
drawLevelButton
================
*/
function drawLevelButton(
	frame: UiAuthoredFrame,
	draw: PetSkillPaint,
	view: PetSkillView,
	{ design, skill, r: [ox, oy] }: SkillCell
) {
	if ( Math.max( skill.level, skill.effectiveLevel ) >= design.maxLevel ) {
		draw.authoredImage( frame, { node: { ...view.levelButton, texture: MAX_ART }, ox, oy } );
		return;
	}
	if ( !skill.learnable ) return;
	draw.authoredButton( frame, {
		node: { ...view.levelButton, texture: skill.level ? UP_ART : ADD_ART },
		ox,
		oy,
		id: "pet-skill-up:" + design.id,
		label: design.name,
		disabled: view.busy
	} );
}

/*
================
drawLevel
================
*/
function drawLevel( frame: UiAuthoredFrame, draw: PetSkillPaint, { skill, r: [x, y] }: SkillCell ) {
	const level = skill.effectiveLevel, digits = String( level ).split( "" );
	if ( level <= 0 ) return;
	draw.image( frame, { r: [ x + BADGE[0], y + BADGE[1], BADGE[2], BADGE[3] ], path: LEVEL_ART } );
	const left = digits.length < 2 ? ONE_DIGIT_LEFT : TWO_DIGITS_LEFT;
	for ( const [i, digit] of digits.entries() ) {
		draw.image( frame, {
			r: [ x + left + i * DIGIT_PITCH, y + DIGIT_TOP, DIGIT_SIZE, DIGIT_SIZE ],
			path: nativeImage( SKILL_ART + "skl_lv_number_" + digit + ".ddj" )
		} );
	}
}

/*
================
skillControl
================
*/
function skillControl( view: PetSkillView, { row, design, skill, r }: SkillCell ) {
	const { training, now } = view, action = row < ACTION_ROWS, usable = skill.live && skill.effectiveLevel > 0;
	// A book after the first needs the one before it at its last level.
	const before = training.skills.find( entry => entry.id === skill.id - 1 )?.effectiveLevel ?? 0;
	const needed = petSkillDesign( design.id - 1 )?.maxLevel ?? design.maxLevel;
	return {
		id: "pet-skill:" + design.id,
		label: design.name,
		helpText: petSkillHelp( design, skill, view.level, training.points, design.option === 1 || before >= needed ),
		rect: r,
		kind: "button" as const,
		disabled: view.busy || !action || !usable || !!petRowCooldown( training, row, now ),
		selected: skill.slotted,
		draggable: skill.action && usable
	};
}

/*
================
drawCell
================
*/
function drawCell( frame: UiAuthoredFrame, draw: PetSkillPaint, view: PetSkillView, cell: SkillCell ) {
	const { row, design, skill, r } = cell, { training, now } = view, { full } = frame;
	drawIcon( frame, draw, view, cell );
	drawLevelButton( frame, draw, view, cell );
	frame.controls.push( skillControl( view, cell ) );
	if ( skill.effectiveLevel > 0 && (row < ACTION_ROWS || skill.slotted) ) {
		pushLoaded( frame, petCooldownQuads( training, row, now, r, full ) );
	}
	drawLevel( frame, draw, cell );
	pushLoaded( frame, petStackQuads( petSkillStack( training, design, skill ), r, full ) );
}

/*
================
drawPetSkillPage
================
*/
export function drawPetSkillPage( frame: UiAuthoredFrame, draw: PetSkillPaint, view: PetSkillView ) {
	const { ox, oy, training } = view, { full, white } = frame;
	const points: UiRect = [ ox + POINTS[0], oy + POINTS[1], POINTS[2], POINTS[3] ];
	frame.quads.push( ...frame.text.quads( `Skill points ${training.points}`, points, full, white ) );
	const hint: UiRect = [ ox + RESET_HINT[0], oy + RESET_HINT[1], RESET_HINT[2], RESET_HINT[3] ];
	const requirement = view.busy ? "Inventory busy" : "Out of combat only";
	frame.quads.push( ...frame.text.quads( requirement, hint, full, white, { hAlign: 2 } ) );
	draw.button( frame, {
		id: "pet-skill-reset",
		value: "Reset",
		x: ox + RESET.x,
		y: oy + RESET.y,
		width: RESET.width,
		disabled: view.busy
	} );
	for ( const [row, skills] of petRows( training ).entries() ) {
		const x = ox + ROW_LEFT, y = oy + ROW_TOP + row * ROW_PITCH, family = skills[0]?.design;
		const info: UiRect = [ x + FAMILY[0], y + FAMILY[1], FAMILY[2], FAMILY[3] ];
		const place = ( cell: number ): UiRect => [
			x + CELL_LEFT + CELL_PITCH * cell,
			y + CELL_TOP,
			CELL_SIZE,
			CELL_SIZE
		];
		draw.image( frame, { r: [ x, y, ...ROW_SIZE ], path: BAR_ART } );
		if ( family ) draw.image( frame, { r: info, path: PET_SKILL_ATLAS, uv: petSkillIconUV( family ) } );
		frame.controls.push( {
			id: "pet-row-info:" + row,
			label: (family?.family ?? "Pet skills") + " information",
			helpText: petRowHelp( training, row, view.now ),
			rect: info,
			kind: "button"
		} );
		for ( let cell = skills.length; cell < CELLS; cell++ ) {
			draw.image( frame, { r: place( cell ), path: EMPTY_ART } );
		}
		for ( const [cell, { design, skill }] of skills.entries() ) {
			drawCell( frame, draw, view, { row, design, skill, r: place( cell ) } );
		}
	}
}
