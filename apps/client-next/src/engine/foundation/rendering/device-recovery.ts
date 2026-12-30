/*
===========================================================================

device-recovery.ts - when the renderer may try for a new GPU device

A device the browser takes away is replaced, not the session ended. Right
after a GPU-process or driver reset, requestDevice itself can reject for a
while (#2337: "ID3D12Device::Create..."), so one immediate attempt is not
enough. Behind the paced hardware attempts sits one software-adapter
attempt (#4882): it touches no hardware device, so it is the last resort
before the failure is final. This module owns the pacing and the judgement
of which refusals a new device can cure; renderer.ts owns the device. Frame
time drives it, with no timer of its own.

===========================================================================
*/

// The wait before each attempt, counted from the failure that led to it. The
// whole budget is under two minutes: a reset outlives the first attempts, and
// a machine that never recovers still reaches the visible failure.
const DEVICE_RECOVERY_DELAYS_MS = [ 0, 1000, 2000, 5000, 10000, 30000, 30000, 30000 ] as const;
// How many requests in a row the browser may answer with no hardware adapter
// before one early software attempt. Right after a reset that answer can
// pass, so the first rungs (8 s) come first; a browser that has turned the
// chip off after a crash keeps saying it, and a freshly loaded page takes the
// software adapter at once (device.ts). Before, the world stayed black for the
// whole ladder, 108 s. The early attempt is an extra one: it can be refused
// too (2026-12-30), and the ladder then goes on from the rung it stood on. A
// session that got the software adapter keeps it until the next loss or a
// reload.
const NO_ADAPTER_ANSWERS = 4;
// The device-loss wordings (isDeviceLostRejection): the plain sentence,
// Dawn's bracketed object label, and the instance gone with its GPU
// process. A pattern source, not a RegExp: shared module state must be a
// scalar, and a RegExp carries lastIndex.
const DEVICE_LOST_SOURCE =
	"device (was|is|has been) lost|\\[device[^\\]]*\\] is lost|valid external instance reference no longer exists";
// What the device owner says when the browser offers no WebGPU
// (isWebGpuMissing).
export const WEBGPU_UNAVAILABLE = "WebGPU is unavailable. Try a current browser with WebGPU support.";
export const NO_WEBGPU_ADAPTER = "No WebGPU adapter. Check browser graphics acceleration and restart the browser.";
// Firefox's wording for a pipeline it could not build a layout for
// (isPipelineLayoutRefusal).
const LAYOUT_REFUSAL_SOURCE = "unable to derive an implicit layout";
// A device that stays up this long has recovered: a loss hours later in the
// same session starts a fresh budget instead of spending the old one.
const DEVICE_STABLE_MS = 60000;

/*
================
isOutOfMemoryRefusal

Whether an error is the browser refusing a GPU allocation. Dawn reports
that refusal in more than one shape: an uncaptured out-of-memory error,
or a rejected promise carrying a DOMException ("OperationError: Not
enough memory left.", #2866) whose class says nothing about memory. The
stringified value is therefore what is matched (the class name survives
stringification), the same rule the worker's heap refusal follows
(network.ts isOutOfMemoryFailure); the one instanceof check stays with
the device owner, which may name GPU types. A new device starts empty,
so every shape takes the recovery path; a validation or compile error
would only repeat on the new device and stays permanent.
================
*/
export function isOutOfMemoryRefusal( error: unknown ): boolean {
	return /not enough memory|out ?of ?memory/i.test( String( error ) );
}

/*
================
isDeviceLostRejection

Whether an error is a GPU call rejected because its device was lost: a
readback's mapAsync whose device went away under it ("AbortError: Failed
to execute 'mapAsync' on 'GPUBuffer': Device was lost before MapAsync
completed.", owner 2026-12-06 after a long hidden tab). The device's own
lost promise reports the same loss, but a readback in flight can reject
first, and the first failure is the one kept: matched here, the loss
takes the recovery path whichever report arrives first. Stringified like
isOutOfMemoryRefusal. Dawn words the same loss two more ways (#5894): a
call on the lost device names it in brackets ("[Device \"label\"] is
lost."), and a mapAsync whose GPU process went away rejects with "A
valid external Instance reference no longer exists."; both are the loss.
================
*/
export function isDeviceLostRejection( error: unknown ): boolean {
	return new RegExp( DEVICE_LOST_SOURCE, "i" ).test( String( error ) );
}

/*
================
isPipelineLayoutRefusal

Whether an error is Firefox failing to derive a pipeline's bind group
layout ("GPUPipelineError: Unable to derive an implicit layout"). The same
page builds the same pipelines moments earlier and later: its GPU process
was out of descriptors or going away, and the error does not say so. Both
players it hit (12-22 and 12-25) were back after a reload, so a new device
is tried first; a pipeline that truly cannot be built still ends the
renderer once the recovery budget is spent.
================
*/
export function isPipelineLayoutRefusal( error: unknown ): boolean {
	return new RegExp( LAYOUT_REFUSAL_SOURCE, "i" ).test( String( error ) );
}

/*
================
newDeviceCures

Whether a failure is one a new device can cure: an allocation refusal, a
loss of the device itself or Firefox's layout refusal. Every other failure
would repeat.
================
*/
export function newDeviceCures( error: unknown ): boolean {
	return isOutOfMemoryRefusal( error ) || isDeviceLostRejection( error ) || isPipelineLayoutRefusal( error );
}

/*
================
isWebGpuMissing

Whether an error says this browser offers no WebGPU at all: no interface,
or no adapter, hardware or software.
================
*/
export function isWebGpuMissing( error: unknown ): boolean {
	const text = String( error );
	return text.includes( WEBGPU_UNAVAILABLE ) || text.includes( NO_WEBGPU_ADAPTER );
}

/*
================
isDeviceCreationRefusal

Whether an error is the browser refusing to create a device at all (the
requestDevice rejection family). The browser's GPU process keeps one
device per adapter; once it is removed, device creation keeps failing
until the browser fully restarts, and a tab reload keeps that GPU
process (#4882). So this family is the one the failure text answers
with "fully close and reopen the browser". Stringified like
isOutOfMemoryRefusal: the class name survives stringification.
================
*/
export function isDeviceCreationRefusal( error: unknown ): boolean {
	return /requestDevice|ID3D12Device|CreateDevice/i.test( String( error ) );
}

/*
================
createDeviceRecovery
================
*/
export function createDeviceRecovery() {
	let attempts = 0,
		missingInARow = 0,
		earlyFallbackUsed = false,
		fallbackUsed = false,
		failedAt: number | null = null,
		runningSince: number | null = null;
	const ladderSpent = () => attempts >= DEVICE_RECOVERY_DELAYS_MS.length;
	const earlyFallback = () => !ladderSpent() && !earlyFallbackUsed && missingInARow >= NO_ADAPTER_ANSWERS;
	return {
		/*
		================
		pending

		Another attempt remains, so a failed device isn't the end yet:
		the hardware ladder first, then the one software attempt.
		================
		*/
		pending: () => !ladderSpent() || !fallbackUsed,
		/*
		================
		fallback

		The next attempt is a software-adapter one: the early one, or
		the last one once the hardware ladder is spent (#4882).
		================
		*/
		fallback: () => earlyFallback() || ladderSpent() && !fallbackUsed,
		/*
		================
		due

		Called on frames where the device has failed recoverably, with its
		error. The software attempts touch no hardware device, so they
		are due at once.
		================
		*/
		due( nowMs: number, error: string | null = null ) {
			runningSince = null;
			if ( failedAt === null ) {
				failedAt = nowMs;
				missingInARow = isWebGpuMissing( error ) ? missingInARow + 1 : 0;
			}
			if ( ladderSpent() ) return !fallbackUsed;
			if ( earlyFallback() ) return true;
			return nowMs - failedAt >= DEVICE_RECOVERY_DELAYS_MS[attempts]!;
		},
		/*
		================
		began
		================
		*/
		began() {
			if ( earlyFallback() ) earlyFallbackUsed = true;
			else if ( !ladderSpent() ) attempts++;
			else fallbackUsed = true;
			failedAt = null;
		},
		/*
		================
		running

		Called on frames where the device is running.
		================
		*/
		running( nowMs: number ) {
			runningSince ??= nowMs;
			if ( attempts > 0 && nowMs - runningSince >= DEVICE_STABLE_MS ) {
				attempts = missingInARow = 0;
				earlyFallbackUsed = false;
				fallbackUsed = false;
			}
		}
	};
}
