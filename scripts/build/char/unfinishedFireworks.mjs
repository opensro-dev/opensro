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
// The sparks stay on the firework while they play.
const FOLLOW_ACTION = "AT_ONE_FOLLOW";

// effect and bones are authored: each model's "firework_spray" particle set
// (firework_spin.bsr, firework_spray.bsr). Nothing authored says how often
// they fire or when they sound, so the interval, bursts and soundEvery
// are inferred: each burst starts before the last one ends (1.25 s and 2 s), and
// the spray lasts as long as its 10.6 s sound.
const UNFINISHED_FIREWORKS = [
	{
		codename: "ITEM_ETC_FIREWORK_SPIN",
		effect: "system/item_firework_spin.efp",
		bones: [ "Bone03", "Bone04", "Bone05" ],
		sound: "firework/firework_spin.wav",
		bursts: 4,
		soundEvery: 1
	},
	{
		codename: "ITEM_ETC_FIREWORK_SPRAY",
		effect: "system/item_firework_spray.efp",
		bones: [ "Bone02" ],
		sound: "firework/firework_spray.wav",
		bursts: 10,
		soundEvery: 10
	}
];
const BURST_INTERVAL_MS = 1000;

/*
================
fireworkStage

One spark: the template's stage with its own effect, bone and delay. The
first bone's spark carries the sound of every soundEvery-th burst.
================
*/
function fireworkStage( template, firework, burst, bone, soundPublicPath ) {
	const sounds = bone === firework.bones[0] && burst % firework.soundEvery === 0;
	return {
		...template,
		skillEffectId: firework.codename,
		actionType: FOLLOW_ACTION,
		move: { ...template.move, delay: burst * BURST_INTERVAL_MS },
		startBone: bone,
		startKeepRotation: true,
		startAddHeight: false,
		startOffset: [ 0, 0, 0 ],
		objectName: firework.effect.split( "/" )[1],
		objectResourcePath: firework.effect,
		soundBegin: sounds ? firework.sound : null,
		soundBeginPublicPath: sounds ? soundPublicPath : null
	};
}

/*
================
fireworkStages
================
*/
function fireworkStages( template, firework, soundPublicPath ) {
	return Array.from(
		{ length: firework.bursts },
		( _, burst ) => firework.bones.map( bone => fireworkStage( template, firework, burst, bone, soundPublicPath ) )
	).flat();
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
		effectSets.set( firework.codename, fireworkStages( template, firework, sound ) );
	}
}
