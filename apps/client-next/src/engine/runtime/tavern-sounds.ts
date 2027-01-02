import { planeKindOf } from "@/engine/foundation/world/plane";
import { harbour } from "./harbour";
// Port-only, custom. Share the game's effects and environment mixer, including mute and capture.
import type { SoundEvent } from "@/engine/contracts/audio";
import type { Pose } from "@/engine/contracts/gameplay";
import { innLocal, onPier, roomAt } from "@/engine/foundation/gameplay/tavern-walk";
import { impact, release, type DartsScene } from "./dart-scene";

export function createTavernSounds() {
	let sequence = 0, nextWater = 0, nextGull = 0, nextTable = 0, nextStep = 0;
	let last: ReturnType<typeof innLocal> | undefined;
	let phrase = -1;
	let left = false, silk = 0;
	let shot: DartsScene["shot"];
	let released = false, landed = false;
	return function step(
		now: number,
		pose: Pose | null | undefined,
		scene: Pick<DartsScene, "shot"> | undefined,
		performanceStart: number,
		play: ( event: SoundEvent ) => void
	) {
		if ( !pose || planeKindOf( pose.regionId ) === "cave" ) {
			last = undefined;
			nextWater = nextTable = nextGull = 0;
			return;
		}
		const point = innLocal( pose );
		const dock = onPier( point.x, point.z ) && pose.y >= 72;
		if ( !dock && !roomAt( pose ) ) {
			last = undefined;
			return;
		}
		function cue( file: string, gain: number, ambient = false ) {
			play( {
				id: (ambient ? "ambient:gull:" : "gull:") + ++sequence,
				path: "/assets/audio/sfx/prim/snd/" + file + ".wav",
				gain,
				spatial: false,
				x: 0,
				y: 0,
				z: 0,
				expires: now / 1000 + .45
			} );
		}
		// Waves break in separate swells. Do not leave a looping voice behind on logout.
		if ( dock && now >= nextWater ) {
			cue( "env/sea_wave1", point.z > 65 ? .35 : .14, true );
			nextWater = now + 9900;
		}
		if ( dock && point.z > 35 && now >= nextGull ) {
			cue( "env/seabird2", .14, true );
			nextGull = now + 43000;
		}
		if ( !performanceStart && roomAt( pose ) === 1 ) {
			const time = harbour.pipa.pipaTime( now );
			if ( time !== undefined ) {
				const current = Math.floor( time / 6 );
				if ( current !== phrase && time % 6 < .25 ) {
					const distance = Math.hypot( point.x - 39, point.z + 19 );
					cue(
						current === 0 ? "skill2/usk_bard_ready_battle_a" : "skill2/usk_bard_ready_dance_a",
						.44 / (1 + distance * .035),
						true
					);
				}
				phrase = current;
			}
		} else phrase = -1;
		if ( !dock && !performanceStart && now >= nextTable ) {
			cue( "ui/itpotion", .16, true );
			nextTable = now + 13700 + sequence % 5 * 1800;
		}
		if ( !last ) last = point;
		const distance = Math.hypot( last.x - point.x, last.z - point.z );
		if ( distance >= 1.65 && now >= nextStep ) {
			if ( distance < 10 ) cue( (left = !left) ? "player/mvwalkhwood_a" : "player/mvwalkhwood_b", .27 );
			last = point;
			nextStep = now + 255;
		}
		if ( performanceStart && performanceStart !== silk && now - performanceStart >= 1850 ) {
			silk = performanceStart;
			cue( "ui/itrobe", .38 );
		}
		if ( scene?.shot !== shot ) {
			shot = scene?.shot;
			released = landed = false;
		}
		if ( !shot ) return;
		if ( !released && shot.elapsed >= release ) {
			released = true;
			if ( shot.elapsed < impact ) cue( "player/batbowswing1", .43 );
		}
		if ( !landed && shot.elapsed >= impact ) {
			landed = true;
			const r = Math.hypot( shot.hit.x, shot.hit.y );
			cue( r > 1 ? "player/batbowhit1n" : "player/batbowhit1b", .68 );
			if ( r <= 6.35 / 170 ) cue( "ui/itgold", .35 );
		}
	};
}
