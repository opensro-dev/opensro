/*
===========================================================================

experimental-render.ts - renderer and texture preferences shared by the game and viewer

The viewer draws the hunting portraits. Keep its runtime imports independent
of gameplay preferences so changing a Macro option cannot redraw the guide.

===========================================================================
*/
import { renderScaleOf } from "./experimental-display";
import type { ExperimentalVideo } from "./experimental-slices";

/*
================
videoPreferences
================
*/
export function videoPreferences( record: Record<string, unknown> = {} ): ExperimentalVideo {
	const enabled = ( key: keyof ExperimentalVideo ) => record[key] === true;
	return {
		renderScale: renderScaleOf( record.renderScale ),
		phoneRenderCap: record.phoneRenderCap !== false,
		postProcessing: enabled( "postProcessing" ),
		anisotropicFiltering: enabled( "anisotropicFiltering" ),
		heightFog: enabled( "heightFog" ),
		dynamicSun: enabled( "dynamicSun" ),
		floatBloom: enabled( "floatBloom" ),
		hdrToneMap: enabled( "hdrToneMap" ),
		sunShadow: enabled( "sunShadow" ),
		perPixelLighting: enabled( "perPixelLighting" ),
		ambientOcclusion: enabled( "ambientOcclusion" ),
		skyDetail: enabled( "skyDetail" ),
		hideWeather: enabled( "hideWeather" ),
		msaa: enabled( "msaa" ),
		sceneFxaa: enabled( "sceneFxaa" ),
		lowerInputDelay: enabled( "lowerInputDelay" ),
		smoothCamera: record.smoothCamera !== false,
		enchantSparks: record.enchantSparks !== false,
		vHidesCompanions: enabled( "vHidesCompanions" )
	};
}

/*
================
texturePreferences
================
*/
export function texturePreferences( value: unknown ) {
	const record = typeof value === "object" && value !== null && !Array.isArray( value ) ?
		value as Record<string, unknown> :
		{};
	const enabled = ( key: string ) => record[key] === true;
	return {
		compressedTextures: record.compressedTextures !== false,
		bc7Textures: enabled( "bc7Textures" ),
		hdTextures: enabled( "hdTextures" ),
		wholeGameInstall: enabled( "wholeGameInstall" )
	};
}
