/*
===========================================================================

world-atmosphere.ts - the frame's environment: sky colours, fog, stars,
weather and lens flares

Owns the eased environment state and its clock, the requested weather and
game clock, the star flicker and the weather owner (weather.ts). Native
weather emission belongs to update; star trials belong to render. Asset
upload completion starts the sky timer: streaming the same sky, rebuilding
GPU resources and hiding the sky must not restart its random state.

===========================================================================
*/
import type { SoundEvent } from "@/engine/contracts/audio";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { WorldCamera, WorldScene } from "@/engine/contracts/scene";
import type { WeatherOptions } from "@/engine/foundation/gameplay/weather";
import { flareUniforms } from "@/engine/foundation/rendering/flares";
import { initialStarFlicker } from "@/engine/foundation/rendering/star-flicker";
import {
	advanceEnvironment,
	DEFAULT_DUNGEON_AMBIENT_COLOR,
	environmentTarget,
	environmentTime,
	worldEnvironment
} from "@/engine/foundation/rendering/world-environment";
import { planeKindOf } from "@/engine/foundation/world/plane";
import type { GeometryCommands, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import { createWeather } from "../weather/weather";
import { DEFAULT_BACKGROUND_DISTANCE, isNight, SKY_STARS } from "./world-groups";
import type { WorldImages } from "./world-images";

// Environment words: the time of day (flares), the star visibility, the
// star flicker bytes and the inverse viewport size.
const ENV_TIME_OF_DAY = 48;
const ENV_STARS_VISIBLE = 51;
const ENV_STAR_BYTES = 60;
const ENV_VIEWPORT_X = 57;
const ENV_VIEWPORT_Y = 58;
// The flare uniforms' visibility word.
const FLARE_VISIBLE = 25;
// Weather mode 1 is clear (no rain or snow).
const WEATHER_CLEAR = 1;
const MS_PER_SECOND = 1000;

type Clock = { timeOfDay: number; lunarDay: number; };

/*
================
AtmosphereFrame

The frame's inputs, written in place by the world renderer.
================
*/
export type AtmosphereFrame = {
	scene: WorldScene | null;
	camera: WorldCamera;
	dungeonBlock: number | undefined;
	aspect: number;
	seconds: number;
	viewportWidth: number;
	viewportHeight: number;
	backgroundDistance: number | undefined;
	// The follow target in the scene's space (weather's reference point).
	target: [number, number, number];
};

/*
================
dungeonScene
================
*/
function dungeonScene( scene: WorldScene | null ): boolean {
	return !!scene && (scene.dungeonVisibility !== undefined || planeKindOf( scene.originRegion ) === "cave");
}

/*
================
dungeonAmbient

A dungeon's ambient colour: the active block's, or its first.
================
*/
function dungeonAmbient( scene: WorldScene | null, block: number | undefined ) {
	if ( !dungeonScene( scene ) ) return undefined;
	return scene!.dungeonAmbient?.[block ?? 0] ?? DEFAULT_DUNGEON_AMBIENT_COLOR;
}

/*
================
AtmospherePorts
================
*/
export type AtmospherePorts = {
	random?: PresentationRandom;
	sound?: ( event: SoundEvent ) => void;
	images: WorldImages;
};

/*
================
createWorldAtmosphere
================
*/
export function createWorldAtmosphere( ports: AtmospherePorts ) {
	const random = ports.random, images = ports.images;
	const weather = createWeather( random, ports.sound );
	let state: Float32Array | null = null, stateSeconds: number | null = null;
	let options: WeatherOptions | null = null, clock: Clock | null = null;
	let stars = initialStarFlicker(), starTimerStarted = false, hasStars = false;
	// Reused: the weather textures drawn this frame.
	const weatherImages = new Map<string, ImageDraw>();

	/*
	================
	frameClock

	A frontend scene keeps its own clock.
	================
	*/
	function frameClock( scene: WorldScene | null ): Clock | null {
		return scene?.residency === "frontend" ? null : clock;
	}

	/*
	================
	time
	================
	*/
	function time( scene: WorldScene, seconds: number ): number {
		return environmentTime( scene.environment, seconds, frameClock( scene ) );
	}

	/*
	================
	ease

	The environment eases toward the frame's target.
	================
	*/
	function ease( frame: AtmosphereFrame ) {
		const environment = frame.scene?.environment;
		const now = environmentTime( environment, frame.seconds, frameClock( frame.scene ) );
		const distance = frame.backgroundDistance ?? DEFAULT_BACKGROUND_DISTANCE;
		const target = environmentTarget( environment, now, options, distance );
		const dt = stateSeconds === null ? 0 : Math.max( 0, frame.seconds - stateSeconds );
		state = advanceEnvironment( environment ? state : null, target, dt );
		stateSeconds = frame.seconds;
	}

	/*
	================
	flaresShown

	Flares draw under clear skies in a scene that has them.
	================
	*/
	function flaresShown( scene: WorldScene | null ): boolean {
		return !options?.eventRain && (!options || options.mode === WEATHER_CLEAR) && !!scene?.flareTextures;
	}

	return {
		weather,
		state: () => state,
		/*
		================
		setWeather
		================
		*/
		setWeather( value: WeatherOptions | null ) {
			options = value;
			weather.set( value );
		},
		setClock( value: Clock | null ) {
			clock = value ? { ...value } : null;
		},
		time,
		night: ( scene: WorldScene, seconds: number ) => isNight( time( scene, seconds ) ),
		/*
		================
		clearScene

		No scene: no environment or weather survives.
		================
		*/
		clearScene() {
			state = null;
			stateSeconds = null;
			options = null;
			weather.set( null );
		},
		/*
		================
		commitScene

		A drawn scene's sky: its star timer starts with its first stars.
		================
		*/
		commitScene( scene: WorldScene, seconds: number ) {
			const next = scene.groups.some( group => group.material.sky === SKY_STARS );
			if ( next && !starTimerStarted ) {
				stars = initialStarFlicker( 0, seconds * MS_PER_SECOND );
				starTimerStarted = true;
			}
			hasStars = next;
		},
		/*
		================
		environment

		The frame's environment uniforms, its stars written in.
		================
		*/
		environment( frame: AtmosphereFrame ): Float32Array {
			ease( frame );
			const ambient = dungeonAmbient( frame.scene, frame.dungeonBlock );
			const environment = worldEnvironment(
				frame.scene?.environment,
				frame.camera,
				frame.aspect,
				frame.seconds,
				frameClock( frame.scene ),
				options,
				state ?? undefined,
				ambient
			);
			if ( !frame.scene?.environment ) {
				state = null;
				stateSeconds = null;
			}
			environment[ENV_VIEWPORT_X] = 1 / Math.max( 1, frame.viewportWidth );
			environment[ENV_VIEWPORT_Y] = 1 / Math.max( 1, frame.viewportHeight );
			return environment;
		},
		/*
		================
		update

		Weather emission, then the star trial.
		================
		*/
		update( frame: AtmosphereFrame, environment: Float32Array ) {
			const scene = frame.scene;
			const outdoor = !!scene && scene.residency !== "frontend" &&
				planeKindOf( scene.originRegion ) === "outdoor";
			weather.update( frame.camera, frame.seconds, scene?.originRegion ?? 0, outdoor, frame.target );
			if ( !hasStars ) return;
			stars = random!.flicker( stars, frame.seconds * MS_PER_SECOND, environment[ENV_STARS_VISIBLE]! > 0 );
			environment.set( stars.bytes, ENV_STAR_BYTES );
		},
		/*
		================
		flares

		The frame's lens flares, or undefined when none show or one of their
		textures has no draw.
		================
		*/
		flares( frame: AtmosphereFrame, environment: Float32Array, dt: number, textures: ImageCommands ) {
			if ( !flaresShown( frame.scene ) ) return undefined;
			const width = frame.viewportWidth, height = frame.viewportHeight;
			const uniforms = flareUniforms( frame.camera, environment[ENV_TIME_OF_DAY]!, width, height, dt );
			if ( uniforms[FLARE_VISIBLE] !== 1 ) return undefined;
			const draws = frame.scene!.flareTextures!.map( path => images.draw( textures, path ) );
			return draws.every( draw => draw !== undefined ) ? { uniforms, textures: draws } : undefined;
		},
		/*
		================
		weatherDraws

		The weather's draws with its resident textures.
		================
		*/
		weatherDraws(
			geometry: GeometryCommands,
			textures: ImageCommands,
			frame: AtmosphereFrame,
			matrix: Float32Array
		) {
			weatherImages.clear();
			for ( const path of weather.paths() ) {
				const draw = images.has( path ) ? images.draw( textures, path ) : undefined;
				if ( draw ) weatherImages.set( path, draw );
			}
			return weather.prepare( geometry, weatherImages, frame.camera, matrix );
		}
	};
}

export type WorldAtmosphere = ReturnType<typeof createWorldAtmosphere>;
