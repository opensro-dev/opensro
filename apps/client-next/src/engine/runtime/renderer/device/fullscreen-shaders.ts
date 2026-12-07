/*
===========================================================================

fullscreen-shaders.ts - the fullscreen image and sky shaders

The WGSL of the two fullscreen draws the presented frame is built from:
the image copy (which also generates mip levels) and the gradient sky.
The text lives here so pipelines.ts owns pipeline state, not shader
source. The sky shader rides the Environment struct its caller shares
with the geometry shader, so that struct arrives whole, as a prefix.

===========================================================================
*/

/*
================
fullscreenImageShader

The plain textured fullscreen triangle: the presented image, and one
mip level downsampled into the next.
================
*/
export const fullscreenImageShader = `
@group(0) @binding(0) var imageSampler:sampler;
@group(0) @binding(1) var imageTexture:texture_2d<f32>;
struct Out {@builtin(position) position:vec4f,@location(0) uv:vec2f}
@vertex fn vs(@builtin(vertex_index) i:u32)->Out {
 let positions=array<vec2f,6>(vec2f(-1,1),vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1));
 var out:Out;let p=positions[i];out.position=vec4f(p,0,1);out.uv=vec2f((p.x+1)*0.5,(1-p.y)*0.5);return out;
}
@fragment fn fs(input:Out)->@location(0) vec4f {return textureSample(imageTexture,imageSampler,input.uv);}`;

/*
================
skyShaderCode

The gradient sky over the shared Environment block (the prefix): the
native zenith/horizon gradient, and the port-only detail (drifting
procedural clouds, the sun's atmospheric glow) while env.stages.w
asks for it.
================
*/
export function skyShaderCode( environmentStruct: string ): string {
	return environmentStruct + `
@group(0) @binding(0) var<uniform> env:Environment;
struct SkyOut {@builtin(position) position:vec4f,@location(0) ray:vec3f}
@vertex fn vs(@builtin(vertex_index) i:u32)->SkyOut {
 let p=array<vec2f,6>(vec2f(-1,1),vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i];
 var o:SkyOut;o.position=vec4f(p,1,1);o.ray=env.forward.xyz+p.x*env.right.xyz+p.y*env.up.xyz;return o;
}
fn skyHash(p:vec2f)->f32{
 let q=fract(p*vec2f(123.34,456.21));
 return fract(q.x*q.y*(q.x+q.y)*7857.13);
}
fn skyNoise(p:vec2f)->f32{
 let i=floor(p);
 let f=fract(p);
 let u=f*f*(3.0-2.0*f);
 return mix(mix(skyHash(i),skyHash(i+vec2f(1,0)),u.x),mix(skyHash(i+vec2f(0,1)),skyHash(i+vec2f(1,1)),u.x),u.y);
}
@fragment fn fs(o:SkyOut)->@location(0) vec4f{
 let ray=normalize(o.ray);
 var colour=mix(env.horizon.rgb,env.zenith.rgb,clamp(ray.y*env.zenith.w,0,1));
 // Port-only sky detail (stages.w): drifting procedural clouds and the
 // sun's atmospheric glow, off the native gradient and the authored disc.
 if(env.stages.w>0.5){
  if(ray.y>0.01){
   let at=ray.xz/ray.y*3.0+vec2f(env.skyTime.y*0.02,0.0);
   let cloud=skyNoise(at)*0.5+skyNoise(at*2.3)*0.3+skyNoise(at*5.1)*0.2;
   let cover=smoothstep(0.55,0.75,cloud)*smoothstep(0.42,0.12,ray.y);
   colour=mix(colour,mix(colour*0.9+vec3f(0.1),clamp(env.sun.rgb,vec3f(0),vec3f(1))*0.4+vec3f(0.6),0.5),cover*0.75);
  }
  let sunAmount=pow(max(0.0,dot(ray,normalize(env.sunDirection.xyz))),64.0);
  colour+=clamp(env.sun.rgb,vec3f(0),vec3f(1))*sunAmount*0.35;
 }
 return vec4f(colour,1);
}`;
}
