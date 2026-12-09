/*
===========================================================================

sro-macro-dot.test.mjs - local Auto Hunt DoT options and authority

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/native-source-loader.mjs";

const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);

test("Auto Hunt options are independent opt-ins and reach gameplay", () => {
	const defaults = experimentalGameplay( experimentalOptions( {} ) );
	assert.equal( defaults.macroStayInCenter, false );
	assert.equal( defaults.macroDotLimit, false );
	const center = experimentalGameplay( experimentalOptions( { macroStayInCenter: true } ) );
	assert.equal( center.macroStayInCenter, true );
	assert.equal( center.macroDotLimit, false );
	const dots = experimentalGameplay( experimentalOptions( { macroDotLimit: true } ) );
	assert.equal( dots.macroStayInCenter, false );
	assert.equal( dots.macroDotLimit, true );
});

const burn = { id: 9105, name: "SKILL_EU_WARLOCK_DOTA_BURN_A_01" };
const burnArea = { id: 9134, name: "SKILL_EU_WARLOCK_DOTA_BURN_B_01" };
const poison = { id: 9152, name: "SKILL_EU_WARLOCK_DOTA_POISON_A_01" };
const poisonArea = { id: 9180, name: "SKILL_EU_WARLOCK_DOTA_POISON_B_01" };
const bleeding = { id: 9196, name: "SKILL_EU_WARLOCK_DOTA_BLOODING_A_01" };
const disease = { id: 9255, name: "SKILL_EU_WARLOCK_DOTA_DISEASE_B_01" };
const sleep = { id: 1, name: "SKILL_EU_WARLOCK_SOULA_STUNLINK_A_07" };
const catalog = [ burn, burnArea, poison, poisonArea, bleeding, disease, sleep ];

/*
================
effect

A linked recipient instance owned by one victim.
================
*/
function effect( gid, skill ) {
	return { gid, skill: skill.id, token: 100 + skill.id };
}

test("Auto Hunt counts distinct DoT families, not bits and tokens separately", async () => {
	const { macroDotAtLimit, macroDotFamilyCount, macroDotFamilies } = await import(
		"../../src/engine/foundation/gameplay/sro-macro-dot.ts"
	);
	// A single Burn DoT: the abnormal bit and its own linked token are one family.
	assert.equal( macroDotFamilyCount( 2, 0x8, [ effect( 2, burn ) ], catalog ), 1 );
	assert.equal( macroDotAtLimit( 2, 0x8, [ effect( 2, burn ) ], catalog ), false );
	assert.deepEqual( [ ...macroDotFamilies( 2, 0x8, [ effect( 2, burn ) ], catalog ) ], [ "burn" ] );

	// Two area instances of the same family still count once.
	assert.equal(
		macroDotFamilyCount( 2, 0, [ effect( 2, burn ), effect( 2, burnArea ) ], catalog ),
		1
	);

	// Two different families fill the victim; the mask-only bits add families too.
	assert.equal(
		macroDotAtLimit( 2, 0, [ effect( 2, burn ), effect( 2, poison ) ], catalog ),
		true
	);
	assert.equal( macroDotAtLimit( 2, 0x8 | 0x10, [], catalog ), true );
	assert.equal( macroDotAtLimit( 2, 0x8 | 0x10 | 0x800 | 0x1000, [], catalog ), true );

	// One mask bit plus the same family's token is one distinct family.
	assert.equal( macroDotAtLimit( 2, 0x800, [ effect( 2, bleeding ) ], catalog ), false );

	// Disease has no periodic mask bit: its damage rides the linked token.
	assert.equal( macroDotAtLimit( 2, 0x8000, [], catalog ), false );
	assert.equal( macroDotFamilyCount( 2, 0x8000, [ effect( 2, disease ) ], catalog ), 1 );

	// Neither a foreign victim's token nor a non-DoT skill counts.
	assert.equal( macroDotAtLimit( 2, 0, [ effect( 3, burn ) ], catalog ), false );
	assert.equal( macroDotAtLimit( 2, 0, [ effect( 2, sleep ) ], catalog ), false );
	assert.equal( macroDotAtLimit( 2, 0x100 | 0x8000 | 0x1000000 | 0x4, [], catalog ), false );
});

test("Auto Hunt names families from codenames and area geometry from the B rows", async () => {
	const { isWarlockMacroDot, macroDotAreaRadius, macroDotFamily, macroDotFamilyCount } = await import(
		"../../src/engine/foundation/gameplay/sro-macro-dot.ts"
	);
	assert.equal( macroDotFamily( "SKILL_EU_WARLOCK_DOTA_BURN_A_01" ), "burn" );
	assert.equal( macroDotFamily( "SKILL_EU_WARLOCK_DOTA_POISON_B_01" ), "poison" );
	assert.equal( macroDotFamily( "SKILL_EU_WARLOCK_DOTA_BLOODING_A_01" ), "bleeding" );
	assert.equal( macroDotFamily( "SKILL_EU_WARLOCK_DOTA_DISEASE_B_01" ), "disease" );
	assert.equal( macroDotFamily( sleep.name ), undefined );
	assert.equal( isWarlockMacroDot( burn ), true );
	assert.equal( isWarlockMacroDot( sleep ), false );
	assert.equal( macroDotAreaRadius( burn ), 0 );
	assert.equal( macroDotAreaRadius( disease ), 70 );

	// Every family counts once, in any pairing.
	for ( const first of [ burn, poison, bleeding, disease ] ) {
		for ( const second of [ burn, poison, bleeding, disease ] ) {
			const expected = first.name === second.name ? 1 : 2;
			assert.equal(
				macroDotFamilyCount( 2, 0, [ effect( 2, first ), effect( 2, second ) ], catalog ),
				expected,
				`${first.name} + ${second.name}`
			);
		}
	}
});
