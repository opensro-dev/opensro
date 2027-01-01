/*
===========================================================================
recipes-fortress.ts - the fortress war's boxes and windows with real rows

The longest words the war shows: both sides' death box, a damaged Heart's
panel in the structure window, and an application that can be cancelled.
===========================================================================
*/
import type { ExtendedRecipe, RecipeContext } from "./extended";
import { OPENERS } from "./entry-recipes.mjs";
import { fixtureGuild, press } from "./recipe-input";

const JANGAN = "FORTRESS_JANGAN";
const FORTRESS_ID = 1, WORLD_ID = 7;
// The war flag of a fortress (fortressActive).
const AT_WAR = 1;
// Past the death's wait for its box (rebirth-hud.ts).
const DEATH_BOX_MS = 3100;
const DEAD = [ 2, 0, 0 ];
// Jangan's Heart on the structure map, and hit points it does not have whole.
const HEART_ZONE = 84, HEART_REF = 19553, HEART_HP = 452100;

// Year, month, weekday, day, hour and minute of the last and the next war.
const WAR_DATES = [ [ 2026, 12, 3, 23, 18, 0 ], [ 2026, 12, 3, 30, 18, 0 ] ];

/*
================
warDeath

The player falls in the war, defending when their guild holds the fortress.
================
*/
async function warDeath( context: RecipeContext, defending: boolean ) {
	const game = context.state.gameplay, guild = fixtureGuild( context );
	game.fortress = {
		worldId: WORLD_ID,
		worlds: [ { id: WORLD_ID, code: JANGAN } ],
		fortresses: [ { id: FORTRESS_ID, code: JANGAN, nameStrId: "SN_FORTRESS_JANGAN" } ],
		wars: [ { id: FORTRESS_ID, name: defending ? guild.name : "Other Guild", flags: AT_WAR } ],
		registered: defending ? [ guild.id ] : [],
		listId: 0
	};
	game.vitals = [ { gid: 1, hp: 0, mp: 0, deathState: true } ];
	context.state.entities = context.state.entities.map( row =>
		row.gid === 1 ? { ...row, appearanceState: DEAD } : row
	);
	await context.step();
	context.advance( DEATH_BOX_MS );
}

/*
================
fortressRecipes
================
*/
export const fortressRecipes: readonly ExtendedRecipe[] = [
	...[ false, true ].map( defending => ({
		id: "dialog:death-fortress-" + (defending ? "defender" : "attacker"),
		title: "Death in a fortress war - " + (defending ? "defender" : "attacker"),
		family: "Dialogs" as const,
		source: "runtime/ui/hud/rebirth-box.ts; foundation/ui/fortress-revive.ts",
		control: "rebirth-point",
		open: ( context: RecipeContext ) => warDeath( context, defending )
	}) ),
	{
		id: "inspect:fortress-structure",
		title: "Structure management - a damaged Heart",
		family: "Panels",
		source: "runtime/ui/hud/fortress-map-window.ts drawPanel",
		control: "fortress-map-repair",
		async open( context ) {
			await OPENERS["Fortress map"]!( context, context.step );
			const game = context.state.gameplay;
			if ( !game.fortress ) throw Error( "Structure recipe requires its fortress publication" );
			game.fortress = {
				...game.fortress,
				zones: [ { zone: HEART_ZONE, ref: HEART_REF, hp: HEART_HP, state: 0, guild: "", minutes: 0 } ]
			};
			await context.step();
			await press( context, "fortress-map-zone:" + HEART_ZONE );
		}
	},
	{
		id: "inspect:fortress-applied",
		title: "Fortress war application - applied",
		family: "Panels",
		source: "runtime/ui/hud/fortress-war-window.ts; foundation/ui/fortress-war-apply.ts",
		control: "fortress-war-slot:" + FORTRESS_ID,
		async open( context ) {
			await OPENERS["Fortress war application"]!( context, context.step );
			context.state.gameplay.fortressApplication = {
				warStart: { year: 2026, month: 12, weekday: 0, day: 27, hour: 18, minute: 0 },
				applied: { fortress: FORTRESS_ID, kind: 1 },
				sequence: 2
			};
			await context.step();
		}
	},
	{
		id: "inspect:fortress-dates",
		title: "Fortress war schedule - both wars",
		family: "Panels",
		source: "runtime/ui/hud/fortress-schedule-window.ts",
		control: "fortress-schedule-list",
		async open( context ) {
			await OPENERS["Fortress war schedule"]!( context, context.step );
			const fortress = context.state.gameplay.fortress;
			if ( !fortress ) throw Error( "Schedule recipe requires its fortress publication" );
			context.state.gameplay.fortress = {
				...fortress,
				serviceSequence: 1,
				service: {
					action: 5,
					result: 1,
					schedules: WAR_DATES,
					applicants: [ { name: "Heavenlydragon", level: 5, side: 0 }, { name: "Moon", level: 3, side: 1 } ]
				}
			};
			await context.step();
		}
	}
];
