/*
===========================================================================

unfinishedFireworks.mjs - effect records for the spin and spray fireworks

Port-only, custom. The original client draws a used firework from the effect
record named after its item (854410 repeats the record 917340 finds). Eight
of the ten fireworks have one. ITEM_ETC_FIREWORK_SPIN and _SPRAY have none in
the v1.150 or the v1.696 skilleffect table, although their models, sparks and
sounds ship, so using one showed nothing and still spent the item. This file
writes the two missing records from those shipped parts.

===========================================================================
*/

// A finished firework: its animation row and first stage are the template.
const TEMPLATE_FIREWORK = "ITEM_ETC_FIREWORK_STAR_SHOWER";
const FULL_TURN = 2 * Math.PI;

// The sparks are 1.25 s (spin) and 2 s (spray) long at 20 frames a second.
// The spin sends them round a ring, twice, so they overlap into a wheel; the
// spray repeats on the spot for as long as its 10.6 s sound plays.
// Distances are world units (10 = 1 m); intervals are milliseconds.
const UNFINISHED_FIREWORKS = [
	{
		codename: "ITEM_ETC_FIREWORK_SPIN",
		effect: "system/item_firework_spin.efp",
		sound: "firework/firework_spin.wav",
		sparks: 16,
		intervalMs: 250,
		soundEvery: 4,
		sparksPerTurn: 8,
		radius: 6
	},
	{
		codename: "ITEM_ETC_FIREWORK_SPRAY",
		effect: "system/item_firework_spray.efp",
		sound: "firework/firework_spray.wav",
		sparks: 10,
		intervalMs: 1000,
		soundEvery: 10,
		sparksPerTurn: 1,
		radius: 0
	}
];

/*
================
fireworkStage

One spark of a firework: the template's stage with its own effect, delay,
place on the ring and, on every soundEvery-th spark, the sound.
================
*/
function fireworkStage( template, firework, index, soundPublicPath ) {
	const angle = FULL_TURN * index / firework.sparksPerTurn;
	const sounds = index % firework.soundEvery === 0;
	return {
		...template,
		skillEffectId: firework.codename,
		move: { ...template.move, delay: index * firework.intervalMs },
		startOffset: [ firework.radius * Math.cos( angle ), 0, firework.radius * Math.sin( angle ) ],
		objectName: firework.effect.split( "/" )[1],
		objectResourcePath: firework.effect,
		soundBegin: sounds ? firework.sound : null,
		soundBeginPublicPath: sounds ? soundPublicPath : null
	};
}

/*
================
addUnfinishedFireworks

Add the missing records to the parsed tables. A firework the game data names
in either table keeps what it has. publicSound resolves a sound to its published path.
================
*/
export function addUnfinishedFireworks( aniSets, effectSets, publicSound ) {
	const ani = aniSets.get( TEMPLATE_FIREWORK );
	const template = effectSets.get( TEMPLATE_FIREWORK )?.[0];
	if ( !ani || !template ) return;
	for ( const firework of UNFINISHED_FIREWORKS ) {
		if ( aniSets.has( firework.codename ) || effectSets.has( firework.codename ) ) continue;
		const sound = publicSound( firework.sound );
		aniSets.set( firework.codename, { ...ani, baseName: firework.codename } );
		effectSets.set(
			firework.codename,
			Array.from( { length: firework.sparks }, ( _, index ) => fireworkStage( template, firework, index, sound ) )
		);
	}
}
