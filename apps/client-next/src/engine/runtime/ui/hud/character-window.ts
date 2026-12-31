/*
===========================================================================

character-window.ts - draws the Character page of the main popup

CIFPlayerInfo (resinfo ifplayerinfo_trijob2.txt, filled by 59FFA0): level,
experience, stat points, HP and MP, the combat values, academy honor and the
job block. ui.ts opens the popup around it and takes the stat buttons'
clicks.

===========================================================================
*/
import type { GameplayState, VitalState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { noJob } from "@/engine/foundation/gameplay/job-guild";
import { playerInfoJob, type PlayerInfoJob } from "@/engine/foundation/gameplay/player-info-job";
import { playerAbilityValues } from "@/engine/foundation/gameplay/player-stats";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	createRelaidLayout
} from "@/engine/foundation/ui/authored-layout";
import { NARROW_FONT_INDEX } from "@/engine/foundation/rendering/ui-glyphs";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

// Control ids of ifplayerinfo_trijob2.txt.
const SUBFRAME = 1;
const ADD_STRENGTH = 14;
const HP_GAUGE = 20;
const HONOR = 51;
const JOB_ICON = 71;
const JOB_GAUGE = 74;
// The name's line in the subframe's title strip.
const NAME_LINE = [ 10, 7, 344, 12 ] as const;
// Port-only: the honor value has the room to the frame's right edge. Its own
// 28 pixels showed "Not..." for "Not Registered".
const relaid = createRelaidLayout(
	new Map( [ [ HONOR, { rect: [ 277, 85, 74, 12 ], hAlign: 0, fontIndex: NARROW_FONT_INDEX } ] ] )
);
const WHOLE_IMAGE = [ 0, 0, 1, 1 ] as const;
const JOB_ICON_FOLDER = "Media/interface/ifcommon/";
const ABILITIES = [ "PHYATT", "PHYDEF", "PHYBAL", "HIT", "MAGATT", "MAGDEF", "MAGBAL", "PARRY" ] as const;

/*
================
CharacterView

pane is the popup's content area, vitals the player's own row, level the
roster's until the progression names one, and nextExperience the level's
experience total.
================
*/
export interface CharacterView {
	readonly page: AuthoredLayout;
	readonly pane: UiRect;
	readonly name: string;
	readonly game: GameplayState | null | undefined;
	readonly vitals: VitalState | undefined;
	readonly level: number | undefined;
	readonly nextExperience: string;
	readonly country: number | undefined;
}

/*
================
gaugeText
================
*/
function gaugeText( current: number | undefined, max: number | undefined ): string {
	return max === undefined || current === undefined ? "" : Math.min( current, max ) + " / " + max;
}

/*
================
gaugeFraction
================
*/
function gaugeFraction( current: number | undefined, max: number | undefined ): number {
	return max && current !== undefined ? Math.max( 0, Math.min( 1, current / max ) ) : 0;
}

/*
================
honorText

59FFA0: the native empty academy branch publishes its own line.
================
*/
function honorText( game: CharacterView["game"], copy: UiAuthoredFrame["copy"] ): string {
	const academy = game?.academy;
	if ( !academy?.member ) return copy( "UIIT_STT_TC_CAMP_NOT_JOIN" );
	const self = academy.members?.find( member => member.id === academy.localMemberId );
	return self ? String( self.honor ) : "";
}

/*
================
characterValues

The live texts by control name.
================
*/
function characterValues(
	{ game, vitals, level, nextExperience }: CharacterView,
	job: PlayerInfoJob,
	copy: UiAuthoredFrame["copy"]
): Readonly<Record<string, string>> {
	const progression = game?.progression, stats = progression?.stats;
	const abilities = stats && level !== undefined ? playerAbilityValues( stats, level ) : null;
	const values: Record<string, string> = {
		GDR_PI_TEXT_LEVEL: level === undefined ? "" : copy( "UIIT_STT_LV_LEVEL" ).replace( "%d", String( level ) ),
		GDR_PI_TEXT_CURXP2: progression?.experience ?? "",
		GDR_PI_TEXT_NEXTXP2: nextExperience,
		GDR_PI_TEXT_STAT2: String( progression?.statPoints ?? "" ),
		GDR_PI_TEXT_STRENGTH_DAT: String( stats?.strength ?? "" ),
		GDR_PI_TEXT_INTELLECT_DAT: String( stats?.intellect ?? "" ),
		GDR_PI_TEXT_HP_DAT: gaugeText( vitals?.hp, stats?.maxHp ),
		GDR_PI_TEXT_MP_DAT: gaugeText( vitals?.mp, stats?.maxMp ),
		GDR_PI_HONOR_DATA: honorText( game, copy ),
		GDR_PI_JOB_ALIAS: job.alias,
		GDR_PI_JOB_TITLE: job.title,
		GDR_PI_JOB_GRADE: job.grade,
		GDR_PI_JOB_EXP: job.exp
	};
	if ( !abilities ) return values;
	for ( const key of ABILITIES ) values[`GDR_PI_TEXT_${key}_DAT`] = abilities[key + "DAT"] ?? "";
	return values;
}

/*
================
drawGauge
================
*/
function drawGauge(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, view, job }: { node: AuthoredControl; view: CharacterView; job: PlayerInfoJob; }
) {
	const [ox, oy] = view.pane, stats = view.game?.progression?.stats, vitals = view.vitals;
	let fraction = gaugeFraction( vitals?.mp, stats?.maxMp );
	if ( node.id === HP_GAUGE ) fraction = gaugeFraction( vitals?.hp, stats?.maxHp );
	if ( node.id === JOB_GAUGE ) fraction = job.fraction;
	draw.authoredImage( frame, { node, ox, oy, fraction } );
}

/*
================
drawStatButton
================
*/
function drawStatButton(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, view }: { node: AuthoredControl; view: CharacterView; }
) {
	const [ox, oy] = view.pane, strength = node.id === ADD_STRENGTH;
	draw.authoredButton( frame, {
		node,
		ox,
		oy,
		id: strength ? "stat-str" : "stat-int",
		label: frame.copy( strength ? "PARAM_STR" : "PARAM_INT" ),
		disabled: !view.game?.progression?.statPoints
	} );
}

/*
================
drawCharacterPage

Each control's art, then its live value over it, in native paint order.
================
*/
export function drawCharacterPage( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: CharacterView ) {
	const [ox, oy] = view.pane;
	// 59FFA0's job block: alias, icon, grade title, grade and experience.
	const job = playerInfoJob(
		view.game?.job ?? noJob(),
		view.country,
		frame.hud?.jobExpThresholds ?? {},
		frame.copy
	);
	const values = characterValues( view, job, frame.copy );

	for ( const node of authoredPaintOrder( relaid( view.page ) ) ) {
		const value = values[node.name];
		draw.authoredChrome( frame, { node, ox, oy } );
		if ( node.id === SUBFRAME ) {
			const [x, y, width, height] = NAME_LINE, at: UiRect = [ ox + x, oy + y, width, height ];
			frame.quads.push( ...frame.text.quads( view.name, at, frame.full, frame.white, { hAlign: 1, vAlign: 0 } ) );
		}
		if ( value !== undefined ) draw.authoredText( frame, { node, ox, oy, value } );
		if ( node.id === JOB_ICON && job.icon ) {
			const path = nativeImage( JOB_ICON_FOLDER + job.icon + ".ddj" );
			draw.authoredImage( frame, { node: { ...node, uv: WHOLE_IMAGE }, ox, oy, path } );
		}
		if ( node.type === "CIFGauge" ) drawGauge( frame, draw, { node, view, job } );
		if ( node.type === "CIFButton" ) drawStatButton( frame, draw, { node, view } );
	}
}
