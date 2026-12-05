/*
===========================================================================

animation-shader.ts - the skeletal animation compute passes

Two passes, kept apart because their consumers differ. The skeleton pass
evaluates one unique skeletal sample (a pose of an admitted model) once:
its hierarchy, layers and rotator, into the shared bone arena. The palette
pass turns those bones into one primitive's skin palette. A body, its
equipment, its cloth and its effects that share the pose read the same
evaluation; none walks the hierarchy again.

A workgroup owns one skeleton, an invocation per node. Each invocation
keeps its node's local matrix to itself; only the world matrices, which a
child reads from its parent, live in workgroup storage, so a rig of
GPU_ANIMATION_NODES fits the storage every device guarantees. All
invocations reach every hierarchy barrier. Inputs carry the CPU-resolved clip phase, never an hours-long f32
clock. The skeleton (hierarchy, rest pose, bind data) and the clip set
(keyframe tables, shared by models with the same clips) are separate
buffers (foundation/animation/gpu-animation-plan.ts); a node past the clip
set's animated nodes keeps its rest pose.

Each skeleton reads a header (bone arena base, layer count) and up to
MAX_GPU_LAYERS layer records (CharacterGpuSample: phase, clip, weight,
event lane, then the layer's clock: time rate, weight rate, end and loop
period), event layers first. A clocked layer's time and weight are its
line read at the render clock (seconds since the epoch, skeletal-samples
.ts clock), clamped and wrapped as the producer would; an unclocked one's
rates are 0, so its words are its time and weight as written. Per node path it runs the CPU mixer
(animation-pose.ts sampleLayers): each lane mixes the layers that animate
the path by w / (total + w) (lerp, slerp for rotation), then commits into
the headroom the earlier lane left, min(total, 1 - committed), mixed by
weight / (committed + weight); a path no layer animates keeps its rest.

Rotations interpolate with polynomial arccos and sine (under 1e-7 on
[0, 1] and [0, pi/2]): WGSL lets acos and sin be off by 2^-11, which a
key-to-key slerp hides but a mix of two poses, whose angle is large, does
not (5e-4 against the CPU palette, gpu-animation.test.mjs).

The bone transforms (per node, at the sample's arena base) are the plain
model-space world matrices, the ones animation-pose.ts globals hold and
its sockets read: held items, effects and cloth targets read these. The
skin palette (per joint) is the joint node's bone with the body-volume
radial scale (AB6B20) times the inverse bind: only skinning reads it, and
the palette pass writes it from the bones, one workgroup a palette slot.

===========================================================================
*/
import { MAX_GPU_LAYERS } from "@/engine/foundation/animation/gpu-pose-layers";
import { GPU_ANIMATION_NODES } from "@/engine/foundation/animation/gpu-animation-plan";

// One sample's vec4 records: its three header records and MAX_GPU_LAYERS
// layers of two (skeletal-samples.ts SAMPLE_WORDS).
const HEADER_VEC4S = 3;
const LAYER_VEC4S = 2;
const SAMPLE_VEC4S = HEADER_VEC4S + MAX_GPU_LAYERS * LAYER_VEC4S;
// The skeleton pass's bind group 0 (device/animation.ts binds by these).
export const ANIMATION_BINDING = {
	skeleton: 0,
	clips: 1,
	actors: 2,
	configuration: 3,
	bones: 4,
	clock: 5
} as const;
// The palette pass's bind group 0: one row a palette slot (bone base,
// palette slot, body volume, female).
export const PALETTE_BINDING = {
	skeleton: 0,
	rows: 1,
	palettes: 2,
	configuration: 3,
	bones: 4
} as const;
// Invocations of a palette workgroup: each strides the slot's joints.
const PALETTE_INVOCATIONS = 64;
// The skeleton plan's configuration, shared by both passes.
const CONFIGURATION_STRUCT =
	"struct Configuration {nodes:u32,depths:u32,joints:u32,jointAt:u32,parents:u32,rest:u32,fixed:u32," +
	"matrices:u32,depthAt:u32,clipNodes:u32,inverse:u32,volumes:u32}";

// Skeleton reads both passes share.
const SKELETON_READS = `
fn v4(at:u32)->vec4f{return vec4f(skeleton[at],skeleton[at+1],skeleton[at+2],skeleton[at+3]);}
fn matrix(at:u32)->mat4x4f{return mat4x4f(v4(at),v4(at+4),v4(at+8),v4(at+12));}`;

export const animationShader = `
${CONFIGURATION_STRUCT}
@group(0) @binding(${ANIMATION_BINDING.skeleton}) var<storage,read> skeleton:array<f32>;
@group(0) @binding(${ANIMATION_BINDING.clips}) var<storage,read> clips:array<f32>;
@group(0) @binding(${ANIMATION_BINDING.actors}) var<storage,read> actors:array<vec4f>;
@group(0) @binding(${ANIMATION_BINDING.configuration}) var<uniform> config:Configuration;
@group(0) @binding(${ANIMATION_BINDING.bones}) var<storage,read_write> bones:array<mat4x4f>;
@group(0) @binding(${ANIMATION_BINDING.clock}) var<uniform> clock:vec4f;
var<workgroup> worlds:array<mat4x4f,${GPU_ANIMATION_NODES}>;
${SKELETON_READS}
fn animates(table:u32,node:u32,path:u32)->bool{return node<config.clipNodes&&clips[table+(node*3+path)*4]>0.;}
fn arccos(x:f32)->f32{return sqrt(1.-x)*(1.5707963050+x*(-0.2145988016+x*(0.0889789874+x*(-0.0501743046+x*(0.0308918810+x*(-0.0170881256+x*(0.0066700901+x*-0.0012624911)))))));}
fn sine(x:f32)->f32{let x2=x*x;return x*(1.+x2*(-1./6.+x2*(1./120.+x2*(-1./5040.+x2*(1./362880.+x2*(-1./39916800.))))));}
fn slerp(a:vec4f,b:vec4f,f:f32)->vec4f{
 let d=dot(a,b);let sign=select(1.,-1.,d<0.);let angle=arccos(min(1.,abs(d)));let s=sine(angle);var left=1.-f;var right=f;
 if(s>=0.000001){left=sine((1.-f)*angle)/s;right=sine(f*angle)/s;}return a*left+b*(right*sign);
}
fn sample(table:u32,node:u32,path:u32,time:f32,rest:vec4f)->vec4f{
 if(!animates(table,node,path)){return rest;}
 let at=table+(node*3+path)*4;let count=u32(clips[at]);
 let times=u32(clips[at+1]);let values=u32(clips[at+2]);let width=select(3u,4u,path==1);
 var low=0u;var high=count;loop{if(low>=high){break;}let mid=(low+high)/2;if(clips[times+mid]<=time){low=mid+1;}else{high=mid;}}
 low=select(0u,low-1,low>0);let next=min(low+1,count-1);var f=0.;if(next!=low){f=clamp((time-clips[times+low])/(clips[times+next]-clips[times+low]),0.,1.);}
 var a=vec4f(0.);var b=vec4f(0.);for(var k=0u;k<width;k++){a[k]=clips[values+low*width+k];b[k]=clips[values+next*width+k];}
 if(clips[at+3]==1.||next==low){return a;}if(path!=1){return a*(1.-f)+b*f;}return slerp(a,b,f);
}
fn mixValue(a:vec4f,b:vec4f,f:f32,path:u32)->vec4f{if(path==1){return slerp(a,b,f);}return a+(b-a)*f;}
fn layerTime(layer:vec4f,line:vec4f)->f32{
 let raw=max(0.,layer.x+line.x*clock.x);if(line.w<=0.){return min(raw,line.z);}
 let wrapped=raw-floor(raw/line.w)*line.w;return select(wrapped,0.,wrapped>=line.w);
}
fn layerWeight(layer:vec4f,line:vec4f)->f32{return clamp(layer.z+line.y*clock.x,0.,1.);}
struct Lane{value:vec4f,total:f32}
fn lanePass(base:u32,count:u32,lane:f32,node:u32,path:u32,rest:vec4f)->Lane{
 var mixed=rest;var total=0.;
 for(var k=0u;k<count;k++){
  let at=base+${HEADER_VEC4S}u+k*${LAYER_VEC4S}u;let layer=actors[at];let line=actors[at+1];
  let table=u32(clips[u32(layer.y)*2+1]);let weight=layerWeight(layer,line);
  if(layer.w!=lane||weight<=0.||!animates(table,node,path)){continue;}
  let value=sample(table,node,path,layerTime(layer,line),rest);
  if(total==0.){mixed=value;}else{mixed=mixValue(mixed,value,weight/(total+weight),path);}
  total+=weight;
 }
 return Lane(mixed,total);
}
fn layered(base:u32,count:u32,node:u32,path:u32,rest:vec4f)->vec4f{
 var out=rest;var committed=0.;
 for(var lane=1;lane>=0;lane--){
  let lanes=lanePass(base,count,f32(lane),node,path,rest);
  let weight=min(lanes.total,1.-committed);if(weight<=0.){continue;}
  if(committed==0.){out=lanes.value;}else{out=mixValue(out,lanes.value,weight/(committed+weight),path);}
  committed+=weight;
 }
 return out;
}
fn quatMul(a:vec4f,b:vec4f)->vec4f{return vec4f(a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y,a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w,a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z);}
fn rotated(base:u32,node:u32,rotation:vec4f)->vec4f{
 if(i32(actors[base+1].x)!=i32(node)){return rotation;}
 return quatMul(actors[base+2],rotation);
}
fn compose(t:vec4f,qr:vec4f,s:vec4f)->mat4x4f{
 let q=normalize(qr);let x=q.x;let y=q.y;let z=q.z;let w=q.w;
 return mat4x4f(vec4f((1.-2.*(y*y+z*z))*s.x,2.*(x*y+z*w)*s.x,2.*(x*z-y*w)*s.x,0.),vec4f(2.*(x*y-z*w)*s.y,(1.-2.*(x*x+z*z))*s.y,2.*(y*z+x*w)*s.y,0.),vec4f(2.*(x*z+y*w)*s.z,2.*(y*z-x*w)*s.z,(1.-2.*(x*x+y*y))*s.z,0.),vec4f(t.xyz,1.));
}
@compute @workgroup_size(${GPU_ANIMATION_NODES}) fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) node:u32){
 let base=group.x*${SAMPLE_VEC4S}u;let header=actors[base];let count=u32(header.y);
 var local:mat4x4f;
 if(node<config.nodes){let rest=config.rest+node*12;
  if(skeleton[config.fixed+node]>0.){local=matrix(config.matrices+node*16);}else{local=compose(layered(base,count,node,0,v4(rest)),rotated(base,node,layered(base,count,node,1,v4(rest+4))),layered(base,count,node,2,v4(rest+8)));}
 }
 for(var depth=0u;depth<config.depths;depth++){
  if(node<config.nodes&&u32(skeleton[config.depthAt+node])==depth){let parent=i32(skeleton[config.parents+node]);if(parent<0){worlds[node]=local;}else{worlds[node]=worlds[u32(parent)]*local;}}
  workgroupBarrier();
 }
 if(node<config.nodes){bones[u32(header.x)+node]=worlds[node];}
}`;

export const paletteShader = `
${CONFIGURATION_STRUCT}
@group(0) @binding(${PALETTE_BINDING.skeleton}) var<storage,read> skeleton:array<f32>;
@group(0) @binding(${PALETTE_BINDING.rows}) var<storage,read> rows:array<vec4f>;
@group(0) @binding(${PALETTE_BINDING.palettes}) var<storage,read_write> palettes:array<mat4x4f>;
@group(0) @binding(${PALETTE_BINDING.configuration}) var<uniform> config:Configuration;
@group(0) @binding(${PALETTE_BINDING.bones}) var<storage,read> bones:array<mat4x4f>;
${SKELETON_READS}
fn volumeFactor(node:u32,volume:f32,female:f32)->f32{
 let at=config.volumes+node*4+select(0u,2u,female>.5);let low=skeleton[at];let high=skeleton[at+1];let v=clamp(volume,0.,4.);
 if(v<=2.){return low+(1.-low)*(v*.5);}return 1.+(high-1.)*((v-2.)*.5);
}
fn thickened(world:mat4x4f,factor:f32)->mat4x4f{
 if(factor==1.){return world;}
 return mat4x4f(world[0],vec4f(world[1].xyz*factor,world[1].w),vec4f(world[2].xyz*factor,world[2].w),world[3]);
}
@compute @workgroup_size(${PALETTE_INVOCATIONS}) fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
 let row=rows[group.x];let base=u32(row.x);let slot=u32(row.y);
 for(var joint=lane;joint<config.joints;joint+=${PALETTE_INVOCATIONS}u){
  let node=u32(skeleton[config.jointAt+joint]);
  palettes[slot*config.joints+joint]=thickened(bones[base+node],volumeFactor(node,row.z,row.w))*matrix(config.inverse+joint*16);
 }
}`;
