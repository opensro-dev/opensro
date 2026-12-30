/*
===========================================================================

device-recovery.test.mjs - the paced device recovery budget

Pins device-recovery.ts on its own: eight paced attempts, one
software-adapter attempt after them (#4882), then the budget renewed
after a stable minute of running. Split from lifecycle.test.mjs,
which drives the same owner through the renderer.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

/*
================
load
================
*/
async function load( file ) {
	return import( sourceFileUrl( path.join( root, file ) ).href );
}
const {
	createDeviceRecovery,
	isDeviceCreationRefusal,
	isWebGpuMissing,
	newDeviceCures,
	NO_WEBGPU_ADAPTER,
	WEBGPU_UNAVAILABLE
} = await load(
	"src/engine/foundation/rendering/device-recovery.ts"
);
test("device recovery paces eight attempts and renews after a stable minute", () => {
	const recovery = createDeviceRecovery();
	// The first attempt is due at once; each later one waits out its
	// rung of the ladder, counted from the frame that saw the failure.
	assert.equal( recovery.due( 1000 ), true );
	recovery.began();
	assert.equal( recovery.due( 2000 ), false, "the second attempt waits 1 s" );
	assert.equal( recovery.due( 2999 ), false );
	assert.equal( recovery.due( 3000 ), true );
	recovery.began();
	for ( const wait of [ 2000, 5000, 10000, 30000, 30000, 30000 ] ) {
		const failedAt = 100000;
		assert.equal( recovery.due( failedAt ), false );
		assert.equal( recovery.due( failedAt + wait - 1 ), false );
		assert.equal( recovery.due( failedAt + wait ), true );
		recovery.began();
	}
	// The ladder is spent, but one software-adapter attempt remains
	// (#4882): due at once, and only once.
	assert.equal( recovery.fallback(), true, "the software attempt is next" );
	assert.equal( recovery.pending(), true, "the software attempt remains" );
	assert.equal( recovery.due( 999999 ), true, "the software attempt is due at once" );
	recovery.began();
	assert.equal( recovery.fallback(), false );
	assert.equal( recovery.pending(), false, "eight attempts and the software one bound the budget" );
	assert.equal( recovery.due( 999999 ), false );

	const renewed = createDeviceRecovery();
	assert.equal( renewed.due( 0 ), true );
	renewed.began();
	renewed.running( 10000 );
	renewed.running( 69999 );
	assert.equal( renewed.due( 70000 ), false, "59.999 s stable has not renewed the budget yet" );
	renewed.running( 70001 );
	renewed.running( 130001 );
	assert.equal( renewed.due( 140000 ), true, "a stable minute restores the immediate attempt" );

	// Renewal restores the software attempt too, behind the ladder.
	const spent = createDeviceRecovery();
	for ( let attempt = 0; attempt < 9; attempt++ ) spent.began();
	assert.equal( spent.pending(), false, "ladder and software attempt spent" );
	spent.running( 10000 );
	spent.running( 70001 );
	assert.equal( spent.pending(), true, "a stable minute restores the budget" );
	assert.equal( spent.fallback(), false, "hardware attempts come first again" );
});

test("a browser that keeps offering no adapter gets the software attempt after eight seconds", () => {
	const missing = String( new Error( NO_WEBGPU_ADAPTER ) ), lost = "Device lost (unknown): DXGI_ERROR_DEVICE_HUNG";
	/** Runs the budget on one clock: each attempt fails at once with its answer. */
	const walk = () => {
		const recovery = createDeviceRecovery();
		let now = 0, error = lost, tries = 0;
		for ( ;; ) {
			while ( !recovery.due( now, error ) ) now += 100;
			if ( recovery.fallback() ) return { tries, now };
			recovery.began();
			error = missing;
			tries++;
		}
	};
	assert.deepEqual( walk(), { tries: 4, now: 8000 } );

	// Both adapters refused until the chip is back after 20 s: the early
	// attempt costs no hardware attempt, so the next ones come as before.
	const refused = createDeviceRecovery(), hardwareAt = [], softwareAt = [];
	for ( let now = 0, error = lost; refused.pending(); now += 100 ) {
		if ( !refused.due( now, error ) ) continue;
		(refused.fallback() ? softwareAt : hardwareAt).push( now );
		refused.began();
		error = missing;
		now -= 100;
	}
	assert.deepEqual( hardwareAt, [ 0, 1000, 3000, 8000, 18000, 48000, 78000, 108000 ] );
	assert.ok( hardwareAt.find( at => at > 20000 ) === 48000, "a chip back after 20 s is taken" );
	assert.deepEqual( softwareAt, [ 8000, 108000 ] );

	// Any other answer starts the count again: the chip is there.
	const recovery = createDeviceRecovery();
	for ( const error of [ lost, missing, missing, missing, lost, missing ] ) {
		recovery.due( 0, error );
		recovery.began();
	}
	assert.equal( recovery.fallback(), false );
});

test("the device-creation refusals are the ones only a browser restart cures", () => {
	assert.equal(
		isDeviceCreationRefusal(
			"OperationError: Failed to execute 'requestDevice' on 'GPUAdapter': ID3D12Device::CreateCommandQueue failed"
		),
		true
	);
	assert.equal( isDeviceCreationRefusal( "OperationError: D3D12CreateDevice failed (0x887A0005)" ), true );
	assert.equal( isDeviceCreationRefusal( new Error( "ID3D12Device::CreateTexture2D failed" ) ), true );
	assert.equal( isDeviceCreationRefusal( "Device lost (destroyed): Device was destroyed." ), false );
	assert.equal( isDeviceCreationRefusal( "OperationError: Not enough memory left." ), false );
	assert.equal( isDeviceCreationRefusal( null ), false );
});

test("a readback rejected by a lost device is cured by a new device, like a memory refusal", () => {
	// Owner, 2026-12-06: after a long hidden tab the renderer ended on this
	// mapAsync rejection, which beat the device's lost promise to the
	// first-failure slot. Both reports of the loss must take recovery.
	assert.equal(
		newDeviceCures(
			"AbortError: Failed to execute 'mapAsync' on 'GPUBuffer': Device was lost before MapAsync completed."
		),
		true
	);
	assert.equal( newDeviceCures( new DOMException( "Device is lost.", "AbortError" ) ), true );
	assert.equal( newDeviceCures( "OperationError: Not enough memory left." ), true );
	assert.equal( newDeviceCures( "GPUValidationError: Invalid BindGroup" ), false );
	assert.equal( newDeviceCures( "AbortError: The operation was aborted." ), false );
	// Dawn's other wordings of the same loss (#5894).
	assert.equal( newDeviceCures( 'GPUValidationError: [Device "world"] is lost.' ), true );
	assert.equal( newDeviceCures( "[Device] is lost." ), true );
	assert.equal(
		newDeviceCures( new DOMException( "A valid external Instance reference no longer exists.", "AbortError" ) ),
		true
	);
	assert.equal( newDeviceCures( '[Texture "shadow"] is destroyed.' ), false );
	// Firefox's words for a pipeline its failing GPU process could not build.
	assert.equal( newDeviceCures( "GPUPipelineError: Unable to derive an implicit layout" ), true );
});

test("only a browser that offers no WebGPU counts as missing it", () => {
	assert.equal( isWebGpuMissing( WEBGPU_UNAVAILABLE ), true );
	assert.equal( isWebGpuMissing( new Error( NO_WEBGPU_ADAPTER ) ), true );
	assert.equal( isWebGpuMissing( "D3D12 device removed (DXGI_ERROR_DEVICE_HUNG)" ), false );
	assert.equal( isWebGpuMissing( "OperationError: requestDevice failed" ), false );
	assert.equal( isWebGpuMissing( undefined ), false );
});
