/*
===========================================================================

fireworks-shader.ts - the WGSL of the firework passes

Port-only, custom (SRO_FIREWORKS). Nothing is simulated and nothing is kept
between frames: a star's place is a function of its age, so the vertex
stage answers where it is now, where it was a moment ago (the glowing
trail) and where it dropped each of its sparks.

A star flies under gravity g in air that takes the share k of its speed a
second. With f(t) = (1 - exp(-k t)) / k that gives

	place(t) = start + speed * f(t) - g * (t - f(t)) / k

and a star that breaks again starts over from its place and speed at the
break.

===========================================================================
*/

// The shell in an instance index: its high bits; the star or spark below.
export const INSTANCE_BITS = 16;
// Quads along a trail.
export const TRAIL_STEPS = 10;
export const SMOKE_PUFFS = 12;
export const MAX_LIGHTS = 12;

const RECORDS = `
struct View {
	matrix: mat4x4f,
	inverse: mat4x4f,
	eye: vec3f, pixel: f32,
	right: vec3f, unit: f32,
	up: vec3f, depthScale: f32,
	size: vec2f, lights: f32, time: f32,
	night: f32, spare0: f32, spare1: f32, spare2: f32,
	light: array<Light, ${MAX_LIGHTS}>,
};
struct Light { place: vec3f, nearness: f32, colour: vec3f, spare: f32 };
struct Star { speed: vec3f, delay: f32, second: vec3f, split: f32, offset: vec3f, life: f32, size: f32, mix: f32, random: f32, spare: f32 };
struct Shell {
	place: vec3f, age: f32,
	speed: vec3f, force: f32,
	first: vec3f, glow: f32,
	next: vec3f, change: f32,
	third: vec3f, head: f32,
	drag: f32, gravity: f32, life: f32, trail: f32,
	width: f32, sparkLife: f32, sparkSpread: f32, strobe: f32,
	crackle: f32, sparks: f32, stars: f32, smoke: f32,
	facing: vec2f, floor: f32, seed: f32,
};
@group(0) @binding(0) var<uniform> view: View;
`;

export const PARTICLE_WGSL = `
${RECORDS}
@group(0) @binding(1) var<storage, read> shells: array<Shell>;
@group(0) @binding(2) var<storage, read> stars: array<Star>;
@group(0) @binding(3) var sceneDepth: texture_depth_2d;

struct Moment { place: vec3f, speed: vec3f };
struct Point {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
	@location(1) @interpolate(flat) colour: vec3f,
	@location(2) @interpolate(flat) extra: vec2f,
	@location(3) distance: f32,
};

fn hash(n: f32) -> f32 { return fract(sin(n * 12.9898) * 43758.5453); }
fn hash3(n: f32) -> vec3f { return vec3f(hash(n), hash(n + 17.31), hash(n + 41.77)) * 2.0 - 1.0; }
fn slow(k: f32, t: f32) -> f32 { return (1.0 - exp(-k * t)) / k; }

// A flat figure's x/y plane turned to face the middle of the show.
fn turned(v: vec3f, facing: vec2f) -> vec3f {
	return vec3f(v.x * facing.y + v.z * facing.x, v.y, -v.x * facing.x + v.z * facing.y);
}

fn flight(shell: Shell, star: Star, t: f32) -> Moment {
	let k = shell.drag;
	let g = vec3f(0, shell.gravity, 0);
	var start = shell.place + turned(star.offset, shell.facing) * view.unit;
	var speed = shell.speed + turned(star.speed, shell.facing) * shell.force;
	var age = t;
	if (t > star.split) {
		let kept = exp(-k * star.split);
		let f = (1.0 - kept) / k;
		start += speed * f - g * (star.split - f) / k;
		speed = (speed * kept - g * f) * 0.6 + turned(star.second, shell.facing) * shell.force;
		age = t - star.split;
	}
	let kept = exp(-k * age);
	let f = (1.0 - kept) / k;
	var place = start + speed * f - g * (age - f) / k;
	place.y = max(place.y, shell.floor);
	return Moment(place, speed * kept - g * f);
}

fn hidden() -> Point { return Point(vec4f(0, 0, 2, 1), vec2f(0), vec3f(0), vec2f(0), 0.0); }

fn shown(place: vec3f) -> vec4f {
	var at = view.matrix * vec4f(place, 1);
	at.z = min(at.z, at.w * 0.99999);
	return at;
}

fn sprite(corner: u32, place: vec3f, radius: f32, colour: vec3f, extra: vec2f) -> Point {
	let uv = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
	let away = distance(place, view.eye);
	// Never thinner than a pixel: a smaller one is drawn wider and dimmer.
	let least = away * view.pixel * 1.3;
	let size = max(radius, least);
	let dim = min(1.0, radius / least);
	return Point(shown(place + (view.right * uv.x + view.up * uv.y) * size), uv, colour * dim * dim, extra, away);
}

fn hue(h: f32) -> vec3f { return pow(0.5 + 0.5 * cos(6.2832 * (h + vec3f(0.0, 0.67, 0.33))), vec3f(1.5)) * 1.15 + 0.03; }

// The colour of a star at the share a of its life: white hot when it is
// lit, then its own colour, then the second one.
fn starColour(shell: Shell, star: Star, a: f32, t: f32) -> vec3f {
	if (shell.change < 0.0) { return mix(vec3f(1.6), hue(star.mix + t * 0.05), smoothstep(0.0, 0.16, t)); }
	let own = mix(shell.first, shell.third, star.mix);
	let later = smoothstep(shell.change - 0.06, shell.change + 0.06, a);
	let colour = mix(own, mix(shell.next, shell.third, star.mix * 0.5), later);
	return mix(vec3f(1, 0.93, 0.8) * 1.6, colour, smoothstep(0.0, 0.16, t));
}

fn starGlow(shell: Shell, star: Star, a: f32, t: f32) -> f32 {
	var glow = shell.glow * (1.0 - smoothstep(0.5 + 0.2 * star.random, 1.0, a));
	if (shell.strobe > 0.0) {
		let lit = step(fract(view.time * shell.strobe * (0.8 + 0.4 * star.random) + star.random * 7.0), 0.3);
		glow *= mix(1.0, 0.06 + 2.6 * lit, smoothstep(0.08, 0.2, a));
	}
	return glow;
}

struct Lit { shell: Shell, star: Star, t: f32, life: f32, on: bool };

fn lit(shellIndex: u32, starIndex: u32) -> Lit {
	let shell = shells[shellIndex];
	let star = stars[u32(shell.stars) + starIndex];
	let life = shell.life * star.life;
	let t = shell.age - star.delay;
	return Lit(shell, star, t, life, t > 0.0 && t < life);
}

//------------------------------------------------------------------------
// Heads: the burning star itself, and its last crackle.
@vertex fn head(@builtin(vertex_index) corner: u32, @builtin(instance_index) instance: u32) -> Point {
	let at = lit(instance >> ${INSTANCE_BITS}u, instance & 0xFFFFu);
	if (!at.on) { return hidden(); }
	let a = at.t / at.life;
	var glow = starGlow(at.shell, at.star, a, at.t);
	var radius = at.shell.head * at.star.size;
	var colour = starColour(at.shell, at.star, a, at.t);
	if (fract(at.star.random * 91.7) < at.shell.crackle) {
		let since = a - (0.6 + 0.38 * fract(at.star.random * 37.1));
		let snap = step(0.0, since) * exp(-since * at.life * 16.0);
		glow += snap * 5.0;
		radius *= 1.0 + 1.8 * snap;
		colour = mix(colour, vec3f(1, 0.9, 0.7), snap);
	}
	return sprite(corner, flight(at.shell, at.star, at.t).place, radius, colour * glow * 2.6, vec2f(0));
}

@fragment fn headLight(in: Point) -> @location(0) vec4f {
	let r = dot(in.uv, in.uv);
	if (r > 1.0) { discard; }
	let edge = (1.0 - r) * (1.0 - r);
	let core = exp(-r * 26.0);
	let own = in.colour * (core * 1.5 + 0.16 * exp(-r * 5.0)) * edge;
	// Two fine rays through a star, as a camera sees a point of light.
	let far = abs(in.uv);
	let rays = exp(-far.y * 34.0 - far.x * 4.5) + exp(-far.x * 34.0 - far.y * 4.5);
	let hot = vec3f(dot(in.colour, vec3f(0.34))) * core * 0.9;
	return vec4f((own + hot + in.colour * rays * 0.42 * edge) * seen(in), 0);
}

//------------------------------------------------------------------------
// Trails: a ribbon through the star's last places.
@vertex fn trail(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Point {
	let at = lit(instance >> ${INSTANCE_BITS}u, instance & 0xFFFFu);
	if (!at.on) { return hidden(); }
	let along = f32(vertex >> 1u) / ${TRAIL_STEPS}.0;
	let side = f32(vertex & 1u) * 2.0 - 1.0;
	let back = max(0.0, at.t - along * at.shell.trail);
	let here = flight(at.shell, at.star, back);
	let toEye = view.eye - here.place;
	let away = length(toEye);
	let across = cross(here.speed + vec3f(0, 0.001, 0), toEye);
	let least = away * view.pixel * 0.9;
	let width = max(at.shell.width * at.star.size * (1.0 - 0.75 * along), least);
	let dim = min(1.0, at.shell.width * at.star.size / least);
	let a = at.t / at.life;
	let colour = starColour(at.shell, at.star, a, at.t) * starGlow(at.shell, at.star, a, at.t) * dim;
	return Point(shown(here.place + normalize(across) * side * width), vec2f(side, along), colour, vec2f(0), away);
}

@fragment fn trailLight(in: Point) -> @location(0) vec4f {
	let across = exp(-in.uv.x * in.uv.x * 3.2);
	let fade = pow(1.0 - in.uv.y, 1.7);
	let hot = vec3f(dot(in.colour, vec3f(0.34))) * exp(-in.uv.y * 9.0) * 0.8;
	return vec4f((in.colour * 1.15 + hot) * across * fade * seen(in), 0);
}

//------------------------------------------------------------------------
// Sparks: each star drops one every sparkLife / sparks seconds; the newest
// ones glow, fall and flicker out.
@vertex fn spark(@builtin(vertex_index) corner: u32, @builtin(instance_index) instance: u32) -> Point {
	let shell = shells[instance >> ${INSTANCE_BITS}u];
	let each = u32(shell.sparks);
	let index = instance & 0xFFFFu;
	let star = stars[u32(shell.stars) + index / each];
	let life = shell.life * star.life;
	let period = shell.sparkLife / shell.sparks;
	let now = shell.age - star.delay;
	let serial = floor(now / period - star.random) - f32(index % each);
	let born = (serial + star.random) * period;
	let age = now - born;
	if (born <= 0.02 || born >= life || age < 0.0) { return hidden(); }
	let mark = serial * 7.13 + star.random * 311.7 + shell.seed;
	let lasts = shell.sparkLife * (0.35 + 0.65 * hash(mark + 3.0));
	if (age > lasts) { return hidden(); }
	let origin = flight(shell, star, born);
	let old = age / lasts;
	var place = origin.place + (hash3(mark) * shell.sparkSpread * view.unit + origin.speed * 0.12) * slow(1.6, age);
	place.y = max(place.y - 0.5 * shell.gravity * 0.55 * age * age, shell.floor);
	let colour = starColour(shell, star, born / life, 1.0);
	let ember = mix(mix(colour, vec3f(1, 0.85, 0.55), 0.35), colour * vec3f(1, 0.42, 0.2), old);
	let flicker = 0.35 + 1.5 * step(0.55, hash(mark + floor(view.time * 26.0)));
	let glow = shell.glow * (1.0 - old) * (1.0 - old) * flicker * (1.0 - 0.6 * born / life);
	return sprite(corner, place, (0.045 + 0.05 * hash(mark + 9.0)) * view.unit, ember * glow * 2.3, vec2f(0));
}

@fragment fn sparkLight(in: Point) -> @location(0) vec4f {
	let r = dot(in.uv, in.uv);
	if (r > 1.0) { discard; }
	return vec4f(in.colour * exp(-r * 4.0) * (1.0 - r) * seen(in), 0);
}

//------------------------------------------------------------------------
// Smoke: soft puffs that drift off, lit by the shell they came from. One
// draw holds every shell's.
@vertex fn smoke(@builtin(vertex_index) corner: u32, @builtin(instance_index) instance: u32) -> Point {
	let shell = shells[instance / ${SMOKE_PUFFS}u];
	let puff = f32(instance % ${SMOKE_PUFFS}u);
	let mark = puff * 13.7 + shell.seed;
	let age = shell.age - 0.05;
	let lasts = 5.5 + 2.0 * hash(mark);
	if (shell.smoke <= 0.0 || age <= 0.0 || age > lasts) { return hidden(); }
	let push = hash3(mark + 5.0) * shell.force * 0.62 * slow(shell.drag + 0.7, age);
	let place = shell.place + push + vec3f(0.55, 0.12, 0.3) * view.unit * age;
	let burn = max(0.0, 1.0 - shell.age / shell.life);
	let light = mix(shell.first, shell.next, step(abs(shell.change), shell.age / shell.life)) * burn * burn * 0.6;
	let thick = 0.13 * smoothstep(0.0, 0.7, age) * (1.0 - smoothstep(1.2, lasts, age)) * shell.smoke;
	return sprite(corner, place, (1.6 + 1.5 * sqrt(age)) * view.unit, vec3f(0.035, 0.04, 0.055) + light, vec2f(thick, mark));
}

fn noise(p: vec2f) -> f32 {
	let i = floor(p);
	let f = fract(p);
	let u = f * f * (3.0 - 2.0 * f);
	let n = i.x + i.y * 57.0;
	return mix(mix(hash(n), hash(n + 1.0), u.x), mix(hash(n + 57.0), hash(n + 58.0), u.x), u.y);
}

@fragment fn smokeCover(in: Point) -> @location(0) vec4f {
	let r = dot(in.uv, in.uv);
	if (r > 1.0) { discard; }
	let p = in.uv * 2.1 + vec2f(in.extra.y, in.extra.y * 0.37) + view.time * 0.05;
	let cloud = noise(p) * 0.6 + noise(p * 2.3) * 0.4;
	let cover = in.extra.x * (1.0 - r) * (1.0 - r) * smoothstep(0.1, 0.85, cloud) * 2.0 * seen(in);
	return vec4f(in.colour * cover, cover);
}

//------------------------------------------------------------------------
// The burst's flash: one wide glow for a blink, an instance to a shell.
@vertex fn flash(@builtin(vertex_index) corner: u32, @builtin(instance_index) instance: u32) -> Point {
	let shell = shells[instance];
	if (shell.smoke <= 0.0 || shell.age <= 0.0 || shell.age > 0.7) { return hidden(); }
	let glow = exp(-shell.age * 9.0);
	return sprite(corner, shell.place, 9.0 * view.unit * (0.7 + shell.age), mix(shell.first, vec3f(1, 0.9, 0.75), 0.5) * glow, vec2f(0));
}

@fragment fn flashLight(in: Point) -> @location(0) vec4f {
	let r = dot(in.uv, in.uv);
	if (r > 1.0) { discard; }
	let fall = (1.0 - r) * (1.0 - r);
	return vec4f(in.colour * (exp(-r * 60.0) * 5.0 + exp(-r * 6.0) * 0.4) * fall * seen(in), 0);
}

//------------------------------------------------------------------------
// The night's stars: one in some of the cells of a grid laid on the sky,
// each twinkling at its own pace, over a violet haze along the horizon.
struct Heaven { @builtin(position) position: vec4f, @location(0) uv: vec2f };
@vertex fn heaven(@builtin(vertex_index) i: u32) -> Heaven {
	let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
	return Heaven(vec4f(p, 0, 1), p);
}

fn starField(sky: vec2f, cells: f32, share: f32) -> f32 {
	let grid = sky * cells;
	let cell = floor(grid);
	let n = cell.x * 1.37 + cell.y * 91.7;
	let place = vec2f(hash(n), hash(n + 7.7)) * 0.7 + 0.15;
	let away = length(fract(grid) - place) / cells / (view.pixel * 1.1);
	let twinkle = 0.65 + 0.35 * sin(view.time * (1.0 + 3.0 * hash(n + 3.0)) + n);
	return step(1.0 - share, hash(n + 21.0)) * exp(-away * away) * twinkle * (0.25 + 0.75 * pow(hash(n + 5.0), 4.0));
}

@fragment fn heavenLight(in: Heaven) -> @location(0) vec4f {
	let depth = textureLoad(sceneDepth, vec2i(in.position.xy * view.depthScale), 0);
	if (depth < 0.99999) { discard; }
	let far = view.inverse * vec4f(in.uv, 1, 1);
	let way = normalize(far.xyz / far.w - view.eye);
	let sky = vec2f(atan2(way.x, way.z), asin(clamp(way.y, -1.0, 1.0)));
	let lit = starField(sky, 30.0, 0.2) + starField(sky + 0.7, 64.0, 0.16) * 0.55;
	let haze = exp(-max(sky.y, 0.0) * 6.5);
	let colour = mix(vec3f(0.75, 0.85, 1.0), vec3f(1.0, 0.86, 0.7), hash(floor(sky.x * 34.0)));
	let glow = vec3f(0.034, 0.018, 0.068) * haze + vec3f(0.004, 0.006, 0.016);
	return vec4f((colour * lit * (1.0 - haze * 0.8) * 1.1 + glow) * view.night, 0);
}

// Soft against the scene: 1 in front of it, 0 behind it.
fn seen(in: Point) -> f32 {
	let depth = textureLoad(sceneDepth, vec2i(in.position.xy * view.depthScale), 0);
	if (depth >= 0.99999) { return 1.0; }
	let clip = vec4f(in.position.x / view.size.x * 2.0 - 1.0, 1.0 - in.position.y / view.size.y * 2.0, depth, 1);
	let world = view.inverse * clip;
	return smoothstep(-0.02, 0.4, (distance(world.xyz / world.w, view.eye) - in.distance) / view.unit);
}
`;

const FULLSCREEN = `
struct Screen { @builtin(position) position: vec4f, @location(0) uv: vec2f };
@vertex fn screen(@builtin(vertex_index) i: u32) -> Screen {
	let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3))[i];
	return Screen(vec4f(p, 0, 1), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}
`;

export const LIGHT_WGSL = `
${RECORDS}
@group(0) @binding(1) var sceneDepth: texture_depth_2d;
${FULLSCREEN}
const NIGHT_GROUND = vec3f(0.36, 0.40, 0.57);
const NIGHT_SKY = vec3f(0.018, 0.024, 0.06);
// The show makes its own night: the scene is multiplied by a moonlit blue,
// the sky by a darker one towards the top.
@fragment fn dusk(in: Screen) -> @location(0) vec4f {
	let sky = textureLoad(sceneDepth, vec2i(in.position.xy), 0) >= 0.99999;
	let dark = select(NIGHT_GROUND, NIGHT_SKY * (0.7 + 0.9 * in.uv.y), sky);
	return vec4f(mix(vec3f(1), dark, view.night), 1);
}
// The shells light the ground and the houses: what is there is multiplied
// by the light that reaches it (the pass blends destination * source +
// destination), so a red burst reddens a wall and leaves its texture. An
// 8-bit target holds a factor of two at the most, so there the light is laid
// twice; a float target takes both layers in one.
override AT_ONCE = false;
@fragment fn worldLight(in: Screen) -> @location(0) vec4f {
	let depth = textureLoad(sceneDepth, vec2i(in.position.xy), 0);
	let clip = vec4f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, depth, 1);
	let world = view.inverse * clip;
	let place = world.xyz / world.w;
	let slope = cross(dpdx(place), dpdy(place));
	if (depth >= 0.99999) { return vec4f(0); }
	let normal = normalize(slope + vec3f(0, 0.00001, 0));
	let facing = normal * sign(dot(normal, view.eye - place));
	var sum = vec3f(0);
	for (var i = 0; i < i32(view.lights); i++) {
		let light = view.light[i];
		let to = light.place - place;
		let square = dot(to, to);
		let fall = 1.0 / (1.0 + square * light.nearness);
		sum += light.colour * fall * (0.3 + 0.7 * max(0.0, dot(facing, to) * inverseSqrt(square)));
	}
	// Many lights at once level off, so a finale never bleaches the ground.
	let level = 1.1 * (1.0 - exp(-sum * 0.75));
	return vec4f(select(level, level * (2.0 + level), AT_ONCE), 0);
}
`;

export const GLOW_WGSL = `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var glow: texture_2d<f32>;
${FULLSCREEN}
fn at(uv: vec2f, dx: f32, dy: f32) -> vec3f {
	let texel = 1.0 / vec2f(textureDimensions(source));
	return textureSampleLevel(source, smooth_, uv + vec2f(dx, dy) * texel, 0).rgb;
}
@fragment fn shrink(in: Screen) -> @location(0) vec4f {
	let uv = in.uv;
	let sum = at(uv, 0, 0) * 4.0 + at(uv, -1, -1) + at(uv, 1, -1) + at(uv, -1, 1) + at(uv, 1, 1);
	return vec4f(sum / 8.0, 1);
}
@fragment fn widen(in: Screen) -> @location(0) vec4f {
	let uv = in.uv;
	let cross_ = at(uv, -1, 0) + at(uv, 1, 0) + at(uv, 0, -1) + at(uv, 0, 1);
	let corners = at(uv, -1, -1) + at(uv, 1, -1) + at(uv, -1, 1) + at(uv, 1, 1);
	return vec4f((at(uv, 0, 0) * 4.0 + cross_ * 2.0 + corners) / 16.0, 1);
}
// Brightness past white rolls off instead of clipping, so a bright red
// star stays red with a white heart.
@fragment fn compose(in: Screen) -> @location(0) vec4f {
	let sharp = textureSampleLevel(source, smooth_, in.uv, 0);
	let soft = textureSampleLevel(glow, smooth_, in.uv, 0).rgb;
	let light = sharp.rgb + soft * 0.34;
	let shown = 1.0 - exp(-light * 1.25);
	return vec4f(shown, max(sharp.a, max(shown.r, max(shown.g, shown.b)) * 0.85));
}
`;
