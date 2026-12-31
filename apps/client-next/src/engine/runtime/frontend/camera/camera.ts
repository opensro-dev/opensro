import { sampleFrontendCamera, frontendCameraView } from "@/engine/foundation/rendering/frontend-camera";
import type { FrontendCameraTrack, FrontendCameraFrame, FrontendCameraKey } from "@/engine/contracts/frontend";
export function createFrontendCamera() {
	// The completed login camera remains in the frontend snapshot throughout
	// world play. Never resample its entire spline for an unchanged time.
	let cached: FrontendCameraFrame | null = null;
	let track: FrontendCameraTrack | null = null, time = 0;
	return {
		install( value: FrontendCameraTrack ) {
			sampleFrontendCamera( value.keys, 0 );
			if ( !Number.isFinite( value.target ) || value.target < 0 ) throw new Error( "Invalid camera target" );
			track = structuredClone( value );
			time = 0;
			cached = null;
		},
		returnTo( destination: FrontendCameraKey, duration = 2 ) {
			if ( !Number.isFinite( duration ) || duration <= 0 ) throw new Error( "Invalid camera duration" );
			if ( !track ) throw new Error( "Camera return requires a live pose" );
			const source = sampleFrontendCamera( track.keys, time );
			const keys = [ { ...source, timeSeconds: 0 }, { ...destination, timeSeconds: duration } ];
			sampleFrontendCamera( keys, 0 );
			track = structuredClone( { keys, target: duration, mode: "transition" } );
			time = 0;
			cached = null;
		},
		step( delta: number ): FrontendCameraFrame | null {
			if ( !track ) return null;
			if ( !Number.isFinite( delta ) || delta < 0 ) throw new Error( "Invalid camera delta" );
			const dt = Math.min( delta, 3 );
			time = Math.min(
				track.target,
				time + (track.mode === "intro" ? (time < track.target - 1 ? dt * .25 : dt / 6) : dt)
			);
			if ( cached?.time === time ) return cached;
			cached = {
				camera: frontendCameraView( sampleFrontendCamera( track.keys, time ) ),
				time,
				complete: time >= track.target
			};
			return cached;
		},
		completeTransition() {
			if ( track ) time = track.target;
		},
		dispose() {
			track = null;
			time = 0;
			cached = null;
		}
	};
}
