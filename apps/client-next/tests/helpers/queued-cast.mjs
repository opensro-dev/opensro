/*
===========================================================================

queued-cast.mjs - skill rows, wire replies and a local queue for cast tests

===========================================================================
*/
import "./native-source-loader.mjs";
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

/**
 * @param {number} id
 * @param {{
 *   group?: number,
 *   targetRequired?: boolean,
 *   targetSelf?: boolean,
 *   groundTarget?: boolean,
 *   targets?: number,
 *   admit?: object,
 *   cooldownMs?: number,
 *   actionMs?: number,
 *   mp?: number,
 *   range?: number,
 *   holdsCaster?: boolean,
 *   chain?: boolean
 * }} [over]
 */
export function queuedChainSkillRef( id, over = {} ) {
	return {
		id,
		group: over.group ?? id,
		level: 1,
		status: false,
		effectRider: false,
		ui: {
			name: `CHAIN_${id}`,
			trainable: true,
			spCost: 1,
			targetRequired: over.targetRequired ?? true,
			targetSelf: over.targetSelf === true,
			groundTarget: over.groundTarget === true,
			targets: over.targets ?? (1 | 4),
			admit: over.admit ?? { weaponKinds: [ 255, 255 ] },
			cooldownMs: over.cooldownMs ?? 0,
			actionMs: over.actionMs,
			...(over.mp ? { mp: over.mp } : {}),
			range: over.range ?? 200,
			...(over.holdsCaster ? { holdsCaster: true } : {}),
			...(over.chain ? { chain: true } : {}),
			masteries: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ],
			prerequisites: [ { ID: 0, Level: 0 }, { ID: 0, Level: 0 }, { ID: 0, Level: 0 } ]
		}
	};
}

/**
 * @param {number} skillId
 * @param {number} casterGid
 * @param {number} token
 * @param {number} targetGid
 */
export function buildCastOpenPayload( skillId, casterGid, token, targetGid ) {
	const buf = Buffer.alloc( 19 );
	buf[0] = 1;
	buf[1] = 0;
	buf.writeUInt32LE( skillId, 2 );
	buf.writeUInt32LE( casterGid, 6 );
	buf.writeUInt32LE( token, 10 );
	buf.writeUInt32LE( targetGid, 14 );
	buf[18] = 0;
	return new Uint8Array( buf );
}

/** @param {number} token */
export function buildCastClosePayload( token ) {
	const buf = Buffer.alloc( 6 );
	buf[0] = 2;
	buf.writeUInt32LE( token, 2 );
	return new Uint8Array( buf );
}

/**
 * @param {{
 *   spellA?: ReturnType<typeof queuedChainSkillRef>,
 *   spellB?: ReturnType<typeof queuedChainSkillRef>,
 *   extraSkills?: ReturnType<typeof queuedChainSkillRef>[],
 *   actorOverrides?: Partial<import("../../src/engine/contracts/world").EntityState>,
 *   mobOverrides?: Partial<import("../../src/engine/contracts/world").EntityState>,
 *   predictedQueuedCast?: boolean
 * }} [opts]
 */
export function createQueuedChainGame( {
	spellA = queuedChainSkillRef( 9101, { actionMs: 3000 } ),
	spellB = queuedChainSkillRef( 9102, { actionMs: 1000 } ),
	extraSkills = /** @type {ReturnType<typeof queuedChainSkillRef>[]} */ ([]),
	actorOverrides = {},
	mobOverrides = {},
	// The Experimental "Start queued skills early" row (#4740): on for the
	// prediction cases, off for the native default.
	predictedQueuedCast = true
} = {} ) {
	/** @type {import("../../src/engine/contracts/world").EntityState} */
	const actor = {
		gid: 7001,
		refObjId: 1907,
		name: "Wizard",
		kind: "player",
		regionId: 0x62a8,
		x: 100,
		y: 20,
		z: 100,
		heading: 0,
		appearanceState: [ 1, 0, 0 ],
		...actorOverrides
	};
	/** @type {import("../../src/engine/contracts/world").EntityState} */
	const mob = {
		gid: 8001,
		refObjId: 2001,
		name: "Mob",
		kind: "monster",
		regionId: 0x62a8,
		x: 150,
		y: 20,
		z: 100,
		heading: 0,
		appearanceState: [ 1, 0, 0 ],
		...mobOverrides
	};
	/** @type {Map<number, import("../../src/engine/contracts/world").EntityState>} */
	const entities = new Map( [ [ actor.gid, actor ], [ mob.gid, mob ] ] );
	const skills = [ spellA, spellB, ...extraSkills ];
	/** @type {unknown[]} */
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ), () => {}, () => {}, gid => entities.get( gid ) );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: {
			skills: skills.map( s => s.id ),
			hp: 1000,
			maxHp: 1000,
			mp: 1000,
			maxMp: 1000
		},
		refSkillSnapshot: skills
	} );
	game.experimental( experimentalGameplay( experimentalOptions( { predictedQueuedCast } ) ) );
	game.worldReady();
	game.seed( actor );
	game.step( 0, actor );
	return { game, actor, mob, entities, sent, spellA, spellB };
}
