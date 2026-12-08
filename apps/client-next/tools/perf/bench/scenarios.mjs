/*
===========================================================================

scenarios.mjs - the input each benchmark scenario drives

Each drive takes the page and more(), true while the measured span lasts,
and moves the client the way a player would: the camera drag, walking,
skills on a monster, a region crossing. Each checks that it did what it
says, so a dead character or a refused command cannot pass as fast.

===========================================================================
*/

const CROSS_TIMEOUT_MS = 30000;

/*
================
keepGoing

Drives nothing but waits, in short steps, while more is true.
================
*/
export async function keepGoing( page, more ) {
	while ( more() ) await page.waitForTimeout( 20 );
}

/*
================
drag
================
*/
export async function drag( page, more ) {
	const box = await page.evaluate( () => {
		const r = document.querySelector( "canvas" ).getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	} );
	const y = box.y + box.height * .45, left = box.x + box.width * .15, right = box.x + box.width * .85;
	let x = box.x + box.width / 2, step = 6;
	await page.mouse.move( x, y );
	await page.mouse.down( { button: "right" } );
	try {
		while ( more() ) {
			x += step;
			if ( x > right || x < left ) step = -step;
			await page.mouse.move( x, y );
			await page.waitForTimeout( 8 );
		}
	} finally {
		await page.mouse.up( { button: "right" } );
	}
}

/*
================
walk

Walks between the start and a point 140 units west, turning every second
and a half.
================
*/
export async function walk( page, more ) {
	const start = await page.evaluate( () => globalThis.__benchRuntime.gameplay().pose );
	let travelled = 0, last = start;
	const ends = [ { ...start, x: start.x - 140 }, start ];
	for ( let leg = 0; more(); leg++ ) {
		await page.evaluate(
			destination => {
				const root = globalThis.__benchRuntime, game = root.gameplay();
				if ( globalThis.__benchInputs ) {
					const body = root.characterActors().find( actor => actor.gid === game.localGid );
					globalThis.__benchInputs.push( {
						atMs: performance.now(),
						revision: game.movementRevision,
						from: { ...(body?.pose ?? game.pose) },
						destination
					} );
					if ( globalThis.__benchInputs.length > 128 ) globalThis.__benchInputs.shift();
				}
				root.session( { kind: "gameplay", command: { kind: "move", destination } } );
			},
			ends[leg % 2]
		);
		const legStart = Date.now();
		while ( more() && Date.now() - legStart < 1500 ) {
			await page.waitForTimeout( 100 );
			const pose = await page.evaluate( () => globalThis.__benchRuntime.gameplay().pose );
			travelled += Math.hypot( pose.x - last.x, pose.z - last.z );
			last = pose;
		}
	}
	if ( travelled < 50 ) throw Error( `the move scenario walked only ${travelled.toFixed( 0 )} units` );
}

/*
================
approach

Before the skill scenario is measured: walks to within reach of the
nearest live monster.
================
*/
export async function approach( page ) {
	const distance = () =>
		page.evaluate( () => {
			const root = globalThis.__benchRuntime, pose = root.gameplay().pose;
			const world = e => [ (e.regionId & 255) * 1920 + e.x, (e.regionId >>> 8) * 1920 + e.z ];
			const here = world( pose );
			const nearest = root.entities().filter( e => e.kind === "monster" && e.appearanceState?.[0] !== 2 ).map(
				e => ({ gid: e.gid, d: Math.hypot( world( e )[0] - here[0], world( e )[1] - here[1] ) })
			).sort( ( a, b ) => a.d - b.d )[0];
			return nearest ?? null;
		} );
	// The native attack command pursues its target; it is the approach.
	// Earlier runs may have killed the nearby monsters; they respawn.
	for ( let attempt = 0; attempt < 12; attempt++ ) {
		const nearest = await distance();
		if ( !nearest ) {
			await page.waitForTimeout( 5000 );
			continue;
		}
		if ( nearest.d < 80 ) return;
		await page.evaluate(
			gid => globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "attack", gid } } ),
			nearest.gid
		);
		await page.waitForTimeout( 5000 );
	}
	const nearest = await distance();
	if ( !nearest ) {
		console.log(
			"  entities:",
			JSON.stringify(
				await page.evaluate( () => {
					const kinds = {};
					for ( const e of globalThis.__benchRuntime.entities() ) {
						const k = `${e.kind}:${e.appearanceState?.[0] ?? "-"}`;
						kinds[k] = (kinds[k] ?? 0) + 1;
					}
					return kinds;
				} )
			)
		);
	}
	if ( !nearest || nearest.d > 400 ) throw Error( `could not reach a monster: ${JSON.stringify( nearest )}` );
}

/*
================
fight

Every 700 ms, a learned skill (in turn) and an attack on the nearest live
monster within reach; skills that need no target still cast.
================
*/
export async function fight( page, more ) {
	const tally = { skills: 0, targets: 0, turns: 0 };
	for ( let turn = 0; more(); turn++ ) {
		const done = await page.evaluate( turn => {
			const root = globalThis.__benchRuntime, game = root.gameplay(), pose = game.pose;
			const world = e => [ (e.regionId & 255) * 1920 + e.x, (e.regionId >>> 8) * 1920 + e.z ];
			const here = world( pose );
			const target = root.entities().filter( e => e.kind === "monster" && e.appearanceState?.[0] !== 2 ).map(
				e => ({ gid: e.gid, d: Math.hypot( world( e )[0] - here[0], world( e )[1] - here[1] ) })
			).filter( e => e.d < 400 ).sort( ( a, b ) => a.d - b.d )[0];
			const skills = (game.skills ?? []).map( s => s.id ?? s ).filter( id => Number.isInteger( id ) );
			if ( skills.length ) {
				const skillId = skills[turn % skills.length];
				root.session( {
					kind: "gameplay",
					command: target ? { kind: "skill", skillId, gid: target.gid } : { kind: "skill", skillId }
				} );
			}
			if ( target ) root.session( { kind: "gameplay", command: { kind: "attack", gid: target.gid } } );
			return { skill: skills.length > 0, target: !!target };
		}, turn );
		tally.turns++;
		tally.skills += Number( done.skill );
		tally.targets += Number( done.target );
		const turnStart = Date.now();
		while ( more() && Date.now() - turnStart < 700 ) await page.waitForTimeout( 20 );
	}
	console.log( `  skill turns ${tally.turns}, with a skill ${tally.skills}, with a target ${tally.targets}` );
	if ( !tally.skills || !tally.targets ) throw Error( "the skill scenario had no skill or no target" );
}

/*
================
cross

Walks to the fixture's destination across the east region boundary and
returns the run's statistics from the walk's start to its arrival.
================
*/
export async function cross( page, fixture ) {
	// Leave any fight the skill scenario started before walking.
	await page.evaluate( () => globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "cancel" } } ) );
	await page.waitForTimeout( 500 );
	await page.evaluate(
		target => {
			// A movement destination is a whole pose; the walk keeps the rest of it.
			const destination = { ...globalThis.__benchRuntime.gameplay().pose, ...target };
			globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "move", destination } } );
		},
		fixture.destination
	);
	const started = Date.now();
	return async more => {
		while ( Date.now() - started < CROSS_TIMEOUT_MS ) {
			const arrived = await page.evaluate( destination => {
				const p = globalThis.__benchRuntime.gameplay().pose;
				return p.regionId === destination.regionId &&
					Math.hypot( p.x - destination.x, p.z - destination.z ) < 8;
			}, fixture.destination );
			if ( arrived ) return;
			await page.waitForTimeout( 50 );
			void more;
		}
		const pose = await page.evaluate( () => {
			const game = globalThis.__benchRuntime.gameplay();
			return { pose: game.pose, moving: game.moving, health: game.vitals?.find( v => v.gid === game.localGid ) };
		} );
		throw Error( `region crossing did not arrive: ${JSON.stringify( pose )}` );
	};
}

// Units around the character that hold the loaded combat scene. GM-loaded
// monsters appear on the GM's point (SR_GameServer 520A40) and fight there.
const COMBAT_RADIUS = 150;
const COMBAT_LOAD_TIMEOUT_MS = 15000;
// A window needs this many accepted damaging casts of its own to count as combat.
const MIN_COMBAT_CASTS = 2;
const MAX_COMBAT_OBSERVATIONS = 256;
// The combat character fights as a player would at the hunt field: level
// 40 with the fifth-degree Seal of Sun sword (ITEM_CH_SWORD_05_C_RARE,
// level 32), intellect for MP, the Cold Force imbue (skilldata 90,
// SKILL_CH_COLD_GIGONGTA_A_01: cold mastery 5, 5000 ms cooldown, an
// untargeted self cast) and two damaging sword lines, Smash (3,
// SKILL_CH_SWORD_SMASH_A_01) and Geomgi (30, SKILL_CH_SWORD_GEOMGI_A_01).
// benchmark_fixture.go teaches a skill only when the loadout qualifies for
// it (level, race, masteries raised to its requirement), and equips the
// sword through the game's own equip gate.
export const COMBAT_IMBUE_SKILL = 90;
export const COMBAT_ATTACK_SKILLS = Object.freeze( [ 3, 30 ] );
export const COMBAT_LOADOUT = Object.freeze( {
	level: 40,
	intellect: 200,
	skills: Object.freeze( [ COMBAT_IMBUE_SKILL, ...COMBAT_ATTACK_SKILLS ] ),
	weapon: "ITEM_CH_SWORD_05_C_RARE"
} );
// The imbue is recast this long after the last one (past its 5 s
// cooldown), across windows, so the blade stays imbued and no recast is
// refused for its cooldown.
// How long mobKill waits for the server to confirm a selected target.
const SELECT_TIMEOUT_MS = 2000;
const IMBUE_EVERY_MS = 5600;

/*
================
gmCommand
================
*/
function gmCommand( page, line ) {
	return page.evaluate(
		line => globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "gm-command", line } } ),
		line
	);
}

/*
================
mobKill

Removes the scene's monsters after measurement with the native GM /MOBKILL
(client 50B645..50B77E: subcmd 20, the selected object, mode 1 = no
rewards): select each one, wait until the server confirms the target (the
port holds one target request in flight, and /MOBKILL reads the confirmed
selection), then kill it. Ordinary attacks cannot clean a strong-tiger
scene: 56 rounds over the 180 s budget killed none of the 20 (15,275 HP
each, 2026-12-08), so every run left its scene for the next.
================
*/
export async function mobKill( page, gids ) {
	for ( const gid of gids ) {
		await page.evaluate(
			gid => globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "select", gid } } ),
			gid
		);
		const selected = await page.waitForFunction(
			gid => {
				const decal = globalThis.__benchRuntime.gameplay().selectionDecal;
				return decal?.kind === "target" && decal.gid === gid;
			},
			gid,
			{ timeout: SELECT_TIMEOUT_MS }
		).then( () => true, () => false );
		if ( !selected ) continue;
		await page.evaluate( () =>
			globalThis.__benchRuntime.session( {
				kind: "gameplay",
				command: { kind: "gm-command", line: "/MOBKILL 1" }
			} )
		);
	}
}

/*
================
sceneMonsters

Every live monster within COMBAT_RADIUS of the character: gid, reference,
distance.
================
*/
function sceneMonsters( page, nearby = true ) {
	return page.evaluate( ( { radius, nearby } ) => {
		const root = globalThis.__benchRuntime, pose = root.gameplay().pose;
		const presented = new Set( root.characterActors().map( actor => actor.gid ) );
		const world = e => [ (e.regionId & 255) * 1920 + e.x, (e.regionId >>> 8) * 1920 + e.z ];
		const here = world( pose );
		return root.entities().filter( e => e.kind === "monster" ).map( e => ({
			gid: e.gid,
			refObjId: e.refObjId,
			alive: e.appearanceState?.[0] !== 2,
			presented: presented.has( e.gid ),
			d: Math.hypot( world( e )[0] - here[0], world( e )[1] - here[1] )
		}) ).filter( e => !nearby || e.alive && e.d <= radius );
	}, { radius: COMBAT_RADIUS, nearby } );
}

/*
================
monsterReference

The requested codename's reference id from the client's published monster
manifest, the same rows the renderer resolves models from.
================
*/
function monsterReference( page, codename ) {
	return page.evaluate( async codename => {
		const manifest = await (await fetch( "/assets/npc/manifest.json" )).json();
		const row = Object.values( manifest.models ).find( m => m.codename === codename && m.kind === "monster" );
		return row ? row.refObjId : null;
	}, codename );
}

/*
================
loadCombat

Loads the repeatable combat scene with the native GM commands: /INVINCIBLE
unless the scene is vulnerable, then /LOADMONSTER codename count type at the
character's feet. The scene is exactly count new monsters of the requested
reference; the ambient population within the radius is recorded beside it.
Positions are not repeatable (the monsters run on their AI); codename and
count are. Returns the scene with its gids.
================
*/
export async function loadCombat( page, scene ) {
	const refObjId = await monsterReference( page, scene.codename );
	if ( refObjId === null ) throw Error( `no monster ${scene.codename} in the published manifest` );
	const known = await sceneMonsters( page, false );
	const ambient = known.filter( monster => monster.alive && monster.d <= COMBAT_RADIUS );
	const before = new Set( known.map( monster => monster.gid ) );
	const seen = new Set();
	let gids = [], presented = 0, living = 0;
	try {
		if ( !scene.vulnerable ) await gmCommand( page, "/INVINCIBLE" );
		await gmCommand( page, `/LOADMONSTER ${scene.codename} ${scene.count} ${scene.type}` );
		const started = Date.now();
		while ( Date.now() - started < COMBAT_LOAD_TIMEOUT_MS ) {
			const observed = (await sceneMonsters( page, false )).filter( m =>
				!before.has( m.gid ) && m.refObjId === refObjId
			);
			for ( const monster of observed ) seen.add( monster.gid );
			const loaded = observed.filter( monster => monster.alive && monster.d <= COMBAT_RADIUS );
			gids = [ ...seen ];
			living = loaded.length;
			presented = loaded.filter( m => m.presented ).length;
			if ( gids.length > scene.count || living === scene.count && presented === scene.count ) break;
			await page.waitForTimeout( 250 );
		}
		if ( gids.length !== scene.count || living !== scene.count || presented !== scene.count ) {
			throw Error(
				`/LOADMONSTER ${scene.codename} ${scene.count}: ${gids.length} appeared, ${presented} presented for reference ${refObjId}`
			);
		}
		return { ...scene, refObjId, gids, ambient: ambient.length };
	} catch ( error ) {
		// Transport and page failures must retain the same partial ownership
		// evidence as a timeout; a disappearing monster never leaves seen.
		throw Object.assign( error instanceof Error ? error : Error( String( error ) ), {
			scene: { ...scene, refObjId, gids: [ ...seen ], ambient: ambient.length }
		} );
	}
}

/*
================
castEvidence

Every server cast in the gameplay view (positive tokens; predictions do not
count): its caster and, per target, the damage its results carry so far.
results covers every target of a multi-target skill; later result stages
append to the same token.
================
*/
function castEvidence( page ) {
	return page.evaluate( () => {
		const game = globalThis.__benchRuntime.gameplay();
		const sum = impacts => (impacts ?? []).reduce( ( total, i ) => total + (i.damage ?? 0), 0 );
		return (game.casts ?? []).filter( c => c.token > 0 ).map( c => ({
			token: c.token,
			caster: c.caster,
			skill: c.skill,
			targets: c.results?.length ?
				c.results.map( r => ({ target: r.target, damage: sum( r.impacts ) }) ) :
				[ { target: c.target, damage: sum( c.impacts ) } ]
		}) );
	} );
}

/*
================
damageTo

A cast's damage so far to the targets accepted by keep.
================
*/
function damageTo( cast, keep ) {
	return cast.targets.reduce( ( total, t ) => total + (keep( t.target ) ? t.damage : 0), 0 );
}

/*
================
strike

One combat turn: the imbue (untargeted, IMBUE_EVERY_MS after the
scene's last) or the next sword skill, then a basic attack, on the
turn's living monster of gids.
================
*/
export function strike( page, scene ) {
	const gids = scene.gids, now = Date.now();
	const imbue = now - (scene.imbuedAt ?? -Infinity) >= IMBUE_EVERY_MS;
	if ( imbue ) scene.imbuedAt = now;
	// The scene's own strike count, across windows, picks the target: a
	// window's turn restarts at 0 and would hit the same monsters again.
	const strikes = scene.strikes = (scene.strikes ?? 0) + 1;
	return page.evaluate( ( { turn, gids, imbue, imbueSkill, attacks } ) => {
		const root = globalThis.__benchRuntime, ids = new Set( gids );
		// Each turn strikes the next living monster in gid order, so the
		// whole pack fights and no one monster takes every hit and dies
		// inside the window.
		const living = root.entities().filter( e => ids.has( e.gid ) && e.appearanceState?.[0] !== 2 ).sort(
			( a, b ) => a.gid - b.gid
		);
		const target = living.length ? living[turn % living.length] : undefined;
		if ( imbue ) {
			root.session( { kind: "gameplay", command: { kind: "skill", skillId: imbueSkill } } );
			return;
		}
		if ( !target ) return;
		root.session( {
			kind: "gameplay",
			command: { kind: "skill", skillId: attacks[turn % attacks.length], gid: target.gid }
		} );
		root.session( { kind: "gameplay", command: { kind: "attack", gid: target.gid } } );
	}, { turn: strikes, gids, imbue, imbueSkill: COMBAT_IMBUE_SKILL, attacks: COMBAT_ATTACK_SKILLS } );
}

/*
================
localAlive
================
*/
export function localAlive( page ) {
	return page.evaluate( () => {
		const game = globalThis.__benchRuntime.gameplay();
		return (game.vitals?.find( v => v.gid === game.localGid )?.hp ?? 0) > 0;
	} );
}

/*
================
combat

fight against the loaded scene only. Evidence is measured against the cast
tokens already in view when the window starts, never a clock: casts in the
gameplay view carry simulation time, a different origin from the page's.
The window counts only if the server accepted local casts that dealt
damage, a vulnerable scene also hit the character, and every scene monster
is alive within COMBAT_RADIUS at every observation; otherwise it throws. Returns the
window's evidence, which the bench stores with the result.
================
*/
export async function combat( page, more, scene ) {
	const local = await page.evaluate( () => globalThis.__benchRuntime.gameplay().localGid );
	const scenery = new Set( scene.gids ), latest = new Map();
	const outgoing = cast => damageTo( cast, target => scenery.has( target ) );
	const incoming = cast => damageTo( cast, target => target === local );
	const baseline = new Map( (await castEvidence( page )).map( c => [ c.token, c ] ) );
	scene.observations = [];
	let turns = 0, minimumAlive = scene.count, minimumPresented = scene.count;
	/*
	================
	checkScene

	Reject a shrinking or unloaded fight before accepting its faster frames.
	================
	*/
	async function checkScene() {
		const live = (await sceneMonsters( page )).filter( monster => scenery.has( monster.gid ) );
		minimumAlive = Math.min( minimumAlive, live.length );
		minimumPresented = Math.min( minimumPresented, live.filter( monster => monster.presented ).length );
		scene.observations.push( {
			at: Date.now(),
			alive: live.length,
			presented: live.filter( monster => monster.presented ).length,
			casts: [ ...latest.values() ]
		} );
		if ( scene.observations.length > MAX_COMBAT_OBSERVATIONS ) scene.observations.shift();
		if ( minimumAlive !== scene.count || minimumPresented !== scene.count ) {
			throw Error(
				`the combat scene drifted: ${minimumAlive} alive, ${minimumPresented} presented of ${scene.count}`
			);
		}
	}
	for ( let turn = 0; more(); turn++ ) {
		await checkScene();
		await strike( page, scene );
		turns++;
		const turnStart = Date.now();
		// Sample while waiting: a short cast can leave the view between turns.
		while ( more() && Date.now() - turnStart < 700 ) {
			for ( const cast of await castEvidence( page ) ) latest.set( cast.token, cast );
			// A dead or dying character is not combat load; the window is rejected.
			if ( !await localAlive( page ) ) throw Error( "the character died during the combat window" );
			await page.waitForTimeout( 20 );
		}
	}
	await checkScene();
	for ( const cast of await castEvidence( page ) ) latest.set( cast.token, cast );
	const evidence = {
		turns,
		minimumAlive,
		minimumPresented,
		acceptedCasts: 0,
		damagingCasts: 0,
		imbueCasts: 0,
		damage: 0,
		incomingCasts: 0,
		incomingDamage: 0
	};
	for ( const cast of latest.values() ) {
		// A cast already in view at the start counts only its new result stages.
		const before = baseline.get( cast.token );
		if ( cast.caster === local ) {
			const dealt = outgoing( cast ) - (before ? outgoing( before ) : 0);
			if ( !before ) evidence.acceptedCasts++;
			if ( !before && cast.skill === COMBAT_IMBUE_SKILL ) evidence.imbueCasts++;
			if ( cast.skill === COMBAT_IMBUE_SKILL ) scene.imbueAccepted = true;
			if ( !before && dealt > 0 ) evidence.damagingCasts++;
			evidence.damage += dealt;
		}
		if ( scenery.has( cast.caster ) ) {
			if ( !before ) evidence.incomingCasts++;
			evidence.incomingDamage += incoming( cast ) - (before ? incoming( before ) : 0);
		}
	}
	const alive = new Set( (await sceneMonsters( page )).map( m => m.gid ) );
	evidence.alive = scene.gids.filter( gid => alive.has( gid ) ).length;
	console.log(
		`  combat ${scene.codename} x${scene.count} ${scene.type}${
			scene.vulnerable ? " vulnerable" : " invincible"
		}: ` +
			`turns ${evidence.turns}, accepted casts ${evidence.acceptedCasts} (${evidence.damagingCasts} damaging, ${evidence.imbueCasts} imbue), ` +
			`damage ${evidence.damage}, ` +
			`incoming casts ${evidence.incomingCasts}, incoming damage ${evidence.incomingDamage}, ` +
			`alive ${evidence.alive}/${scene.count}, ambient ${scene.ambient}`
	);
	if ( evidence.damagingCasts < MIN_COMBAT_CASTS ) {
		throw Error(
			`the combat window had ${evidence.damagingCasts} damaging casts (want ${MIN_COMBAT_CASTS})`
		);
	}
	// A short window can fall between two recasts; the blade counts as
	// imbued once the server accepted an imbue this scene.
	if ( !scene.imbueAccepted ) throw Error( "the combat scene cast no accepted imbue" );
	if ( scene.vulnerable && evidence.incomingDamage <= 0 ) {
		throw Error( "the vulnerable combat window took no incoming damage" );
	}
	if ( evidence.alive !== scene.count ) throw Error( "the combat scene drifted: a monster died or left the radius" );
	return evidence;
}
