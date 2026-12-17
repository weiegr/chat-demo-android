/**
 * 共享 WebGL2 液态玻璃控件运行时与物理/绘制工具：
 * 移植自 bilalgursen/liquid-glass（MIT，Copyright (c) 2026 Bilal Abdullah Gürşen）的
 * controls/glass/runtime.ts、physics.ts、draw.ts、tokens.ts 及 engine.ts 中的 LIGHT/HANDED_ON。
 * 完整许可文本见仓库根目录 THIRD_PARTY_NOTICES.md。
 */

import { blockGlass, useGlassGuard } from '../../app/glassGuard.js'

export type Spring = {
  x: number
  v: number
}

export type SpringConfig = {
  omega: number
  zeta: number
}

/** 阻尼弹簧步进（omega 为角频率 rad/s，zeta 为阻尼比；1 为临界阻尼），仍在运动时返回 true。 */
export function stepSpring(
  s: Spring,
  target: number,
  omega: number,
  zeta: number,
  dt: number
): boolean {
  const d = s.x - target
  if (zeta > 0.9995) {
    const b = s.v + omega * d
    const e = Math.exp(-omega * dt)
    s.x = target + (d + b * dt) * e
    s.v = (s.v - omega * b * dt) * e
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta)
    const b = (s.v + zeta * omega * d) / wd
    const e = Math.exp(-zeta * omega * dt)
    const cos = Math.cos(wd * dt)
    const sin = Math.sin(wd * dt)
    const x = (d * cos + b * sin) * e
    s.x = target + x
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x
  }
  const settled =
    Math.abs(s.x - target) < 5e-4 * Math.max(1, Math.abs(target)) && Math.abs(s.v) < 0.005
  if (settled) {
    s.x = target
    s.v = 0
  }
  return !settled
}

export function stepSpringConfig(
  s: Spring,
  target: number,
  cfg: SpringConfig,
  dt: number
): boolean {
  return stepSpring(s, target, cfg.omega, cfg.zeta, dt)
}

/** 控件按压弹簧参数（pressSpeed 16, pressBounce 0.4）。 */
export const PRESS: SpringConfig = { omega: 16, zeta: 0.6 }

/** 水滴从主体分离与融回的弹簧参数（来自 bilalgursen/liquid-glass）。 */
export const DROPLET_OUT: SpringConfig = { omega: 5, zeta: 0.72 }
export const DROPLET_IN: SpringConfig = { omega: 13, zeta: 0.7 }

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export const saturate = (v: number): number => Math.max(0, Math.min(1, v))

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = saturate((x - a) / Math.max(b - a, 1e-6))
  return t * t * (3 - 2 * t)
}

export type LensState = {
  x: number
  y: number
  hx: number
  hy: number
  radius: number
  bevel: number
  refract: number
  mag: number
  disp: number
  blurCenter: number
  blurEdge: number
  frost: number
  rim: number
  caustic: number
  inner: number
  topRefl: number
  shadowOpacity: number
  shadowSoftness: number
  shadowOffset: number
  stretchX: number
  stretchY: number
  shiftX: number
  bodyX?: number
  droplet?: { x: number; r: number; k: number }
  outlineColor?: string
  outlineAlpha?: number
  outlineWidth?: number
  shadowFlush?: number
  saturation?: number
  frostBlurSigma?: number
  hideOutsideBase?: boolean
  frostCenter?: string
  frostEdge?: string
  visible?: boolean
}

export type GlassOptics = {
  refraction: number
  restRefraction: number
  bevelWidth: number
  cornerRadius: number
  magnification: number
  dispersion: number
  blurCenter: number
  blurEdge: number
  frostBlur: number
  rimIntensity: number
  topReflection: number
  innerShading: number
  causticStrength: number
  shadowOpacity: number
  shadowSoftness: number
  shadowOffset: number
}

export const sliderOptics: GlassOptics = {
  refraction: 37,
  restRefraction: 6,
  bevelWidth: 62,
  cornerRadius: 126,
  magnification: 0,
  dispersion: 0.12,
  blurCenter: 0.35,
  blurEdge: 2.2,
  frostBlur: 4,
  rimIntensity: 0.55,
  topReflection: 0.3,
  innerShading: 0.1,
  causticStrength: 0.08,
  shadowOpacity: 0.12,
  shadowSoftness: 34,
  shadowOffset: 22,
}

export function scaleOptics<
  T extends {
    refraction: number
    restRefraction: number
    bevelWidth: number
    shadowSoftness: number
    shadowOffset: number
  },
>(o: T, k: number): T {
  return {
    ...o,
    refraction: o.refraction * k,
    restRefraction: o.restRefraction * k,
    bevelWidth: o.bevelWidth * k,
    shadowSoftness: o.shadowSoftness * k,
    shadowOffset: o.shadowOffset * k,
  }
}

/** 静止态与按压态透镜形变插值。 */
export function pressedLens(
  press: number,
  rest: { w: number; h: number },
  lens: { w: number; h: number },
  frostAtRest: number,
  o: GlassOptics = sliderOptics
): Omit<LensState, 'x' | 'y' | 'stretchX' | 'stretchY' | 'shiftX'> {
  const p = Math.max(-0.12, Math.min(1.15, press))
  const pc = saturate(press)
  const hx = lerp(rest.w / 2, lens.w / 2, p)
  const hy = lerp(rest.h / 2, lens.h / 2, p)
  const frost = frostAtRest * (1 - pc)
  const clear = 1 - frost
  return {
    hx,
    hy,
    radius: Math.min(lerp(rest.h / 2, o.cornerRadius, pc), Math.min(hx, hy) - 1),
    bevel: Math.max(lerp(rest.h * 0.42, o.bevelWidth, pc), 2),
    refract: lerp(o.restRefraction, o.refraction, pc) * lerp(0.06, 1, clear),
    mag: o.magnification * pc,
    disp: o.dispersion * clear,
    blurCenter: lerp(o.blurCenter, o.frostBlur, frost),
    blurEdge: lerp(o.blurEdge, o.frostBlur, frost),
    frost,
    rim: o.rimIntensity * lerp(0.04, 1, clear),
    caustic: o.causticStrength * clear,
    inner: o.innerShading * clear,
    topRefl: o.topReflection * clear,
    shadowOpacity: o.shadowOpacity * lerp(0.55, 1, pc) * clear,
    shadowSoftness: o.shadowSoftness * lerp(0.6, 1, pc),
    shadowOffset: o.shadowOffset * lerp(0.5, 1, pc),
  }
}

export type GlassThemeName = 'light' | 'dark'

export type GlassTokens = {
  surface: string
  track: string
  accent: string
  accentDeep: string
  frostCenter: string
  frostEdge: string
  text: string
  textMuted: string
  well: string
}

export const glassTokens: Record<GlassThemeName, GlassTokens> = {
  light: {
    surface: '#f9fafb',
    track: '#c6c5c9',
    accent: '#3964fe',
    accentDeep: '#02458f',
    frostCenter: '#f9fafc',
    frostEdge: '#e2e4e9',
    text: '#1d1d1f',
    textMuted: '#6e6e75',
    well: 'rgba(15, 23, 42, 0.08)',
  },
  dark: {
    surface: '#151517',
    track: '#34353b',
    accent: '#5686fe',
    accentDeep: '#02458f',
    frostCenter: '#2a2c31',
    frostEdge: '#1c1d21',
    text: '#f5f5f7',
    textMuted: '#8d8d95',
    well: 'rgba(255, 255, 255, 0.09)',
  },
}

/** 解析 #rgb / #rrggbb / rgb(...) / rgba(...) 为归一化 RGB，失败返回 null。 */
export function parseCssColorToRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.startsWith('#')) {
    const h = trimmed.slice(1)
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16)
      const g = parseInt(h[1] + h[1], 16)
      const b = parseInt(h[2] + h[2], 16)
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r / 255, g / 255, b / 255]
      }
      return null
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16)
      const g = parseInt(h.slice(2, 4), 16)
      const b = parseInt(h.slice(4, 6), 16)
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r / 255, g / 255, b / 255]
      }
    }
    return null
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i.exec(trimmed)
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Number(rgbMatch[1])))
    const g = Math.max(0, Math.min(255, Number(rgbMatch[2])))
    const b = Math.max(0, Math.min(255, Number(rgbMatch[3])))
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r / 255, g / 255, b / 255]
    }
  }
  return null
}

/** 兼容 Chromium 66+ WebView 的圆角矩形绘制（优先原生 roundRect，缺失时降级 arcTo）。 */
export function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const safeW = Math.max(w, 0)
  const safeH = Math.max(h, 0)
  const rr = Math.max(0, Math.min(r, safeW / 2, safeH / 2))
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, safeW, safeH, rr)
    return
  }
  if (rr <= 0) {
    ctx.rect(x, y, safeW, safeH)
    return
  }
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + safeW, y, x + safeW, y + safeH, rr)
  ctx.arcTo(x + safeW, y + safeH, x, y + safeH, rr)
  ctx.arcTo(x, y + safeH, x, y, rr)
  ctx.arcTo(x, y, x + safeW, y, rr)
  ctx.closePath()
}

export const LIGHT = {
  on: true,
  strength: 0.3,
  strengthDark: 0.16,
  press: 1,
  size: 0.9,
  sizeMin: 36,
  sizeMax: 180,
  rise: 0.24,
  riseBounce: 0.2,
  fade: 0.42,
} as const

export const HANDED_ON = new WeakSet<Event>()

export type GlassViewSpec = {
  width: number
  height: number
  unit: number
  step?: (dt: number, reducedMotion: boolean, pressed: boolean) => boolean
  // 默认只在主动失效时重采样。滑块的填充轨道需要随弹簧位置重绘。
  repaintOnMotion?: boolean
  paintBackdrop: (bg: CanvasRenderingContext2D, tokens: GlassTokens, theme: GlassThemeName) => void
  lens: (theme: GlassThemeName) => LensState
  cursorLight?: boolean
  /** 若提供，则将该元素作为整行按压点光的命中宿主（如整行 label）。 */
  pressHost?: HTMLElement | null
}

export type GlassViewHandle = {
  invalidate: () => void
  dispose: () => void
}

const SHADER_DPR_REF = 2.27

type Vec2 = [number, number]
type Vec3 = [number, number, number]
type Vec4 = [number, number, number, number]

const UNIFORMS = [
  'uSize',
  'uUnit',
  'uCenter',
  'uStretch',
  'uHalf',
  'uRadius',
  'uBevel',
  'uRefract',
  'uShift',
  'uMag',
  'uDisp',
  'uBlurC',
  'uBlurE',
  'uBlurShift',
  'uSurface',
  'uTopRefl',
  'uFrostCenter',
  'uFrostEdge',
  'uFrost',
  'uInner',
  'uLightDir',
  'uLightMix',
  'uDevicePx',
  'uRim',
  'uCaustic',
  'uLight',
  'uLensOn',
  'uShSoft',
  'uShOff',
  'uShOp',
  'uBodyX',
  'uDrop',
  'uOutline',
  'uOutlineWidth',
  'uShadowFlush',
  'uSaturation',
  'uFrostBlur',
  'uHideOutsideBase',
] as const

type UniformName = (typeof UNIFORMS)[number]

type UniformState = {
  size: Vec2
  unit: number
  devicePx: number
  blurShift: number
  center: Vec2
  half: Vec2
  radius: number
  bevel: number
  refract: number
  mag: number
  disp: number
  blurC: number
  blurE: number
  frost: number
  rim: number
  caustic: number
  inner: number
  topRefl: number
  shOp: number
  shSoft: number
  shOff: number
  bodyX: number
  drop: Vec3
  outline: Vec4
  outlineWidth: number
  shadowFlush: number
  saturation: number
  frostBlur: number
  hideOutsideBase: number
  stretch: Vec2
  shift: Vec2
  frostCenter: Vec3
  frostEdge: Vec3
  surface: Vec3
  lensOn: number
  lightDir: Vec2
  lightMix: number
  light: Vec4
}

type View = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  spec: () => GlassViewSpec
  bgCanvas: HTMLCanvasElement
  bgTex: WebGLTexture | null
  u: UniformState
  devW: number
  devH: number
  texW: number
  texH: number
  texAllocatedW: number
  texAllocatedH: number
  dpr: number
  dirty: boolean
  visible: boolean
  surface: string
  lensX: number
  lensY: number
  aim: number
  lensHx: number
  lensHy: number
  light: { glow: Spring; x: number; y: number; press: boolean; key: boolean }
}

function createUniforms(): UniformState {
  return {
    size: [1, 1],
    unit: 1,
    devicePx: 1,
    blurShift: 0,
    center: [0, 0],
    half: [1, 1],
    radius: 1,
    bevel: 1,
    refract: 0,
    mag: 0,
    disp: 0,
    blurC: 0.35,
    blurE: 2.2,
    frost: 0,
    rim: 0.55,
    caustic: 0.08,
    inner: 0.1,
    topRefl: 0.3,
    shOp: 0.12,
    shSoft: 34,
    shOff: 22,
    bodyX: 0,
    drop: [0, 0, 0],
    outline: [0, 0, 0, 0],
    outlineWidth: 0,
    shadowFlush: 0,
    saturation: 1,
    frostBlur: 0,
    hideOutsideBase: 0,
    stretch: [1, 1],
    shift: [0, 0],
    frostCenter: [0.98, 0.98, 0.99],
    frostEdge: [0.89, 0.89, 0.91],
    surface: [0.87, 0.87, 0.89],
    lensOn: 1,
    lightDir: [0, -1],
    lightMix: 0,
    light: [0, 0, 1, 0],
  }
}

const QUAD = new Float32Array([
  -1, 1, 0, 1, -1, -1, 0, 0, 1, 1, 1, 1, -1, -1, 0, 0, 1, -1, 1, 0, 1, 1, 1, 1,
])

const VERTEX = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout( std140 ) uniform Lens {
  vec2 uSize;
  float uUnit;
  vec2 uCenter;
  vec2 uStretch;
  vec2 uHalf;
  float uRadius;
  float uBevel;
  float uRefract;
  vec2 uShift;
  float uMag;
  float uDisp;
  float uBlurC;
  float uBlurE;
  float uBlurShift;
  vec3 uSurface;
  float uTopRefl;
  vec3 uFrostCenter;
  vec3 uFrostEdge;
  float uFrost;
  float uInner;
  vec2 uLightDir;
  float uLightMix;
  float uDevicePx;
  float uRim;
  float uCaustic;
  vec4 uLight;
  float uLensOn;
  float uShSoft;
  float uShOff;
  float uShOp;
  float uBodyX;
  vec3 uDrop;
  vec4 uOutline;
  float uOutlineWidth;
  float uShadowFlush;
  float uSaturation;
  float uFrostBlur;
  float uHideOutsideBase;
};
uniform sampler2D uBack;

in vec2 vUv;
out vec4 outColor;

vec2 px;
vec2 p;
vec2 st;
vec2 stBack;
vec4 baseTexel;
vec4 base;
vec2 local;
float dist;
float h;
vec3 normal;
float depth;
float edge;
vec2 sdfDir;
vec2 refr;
vec2 origin;
vec2 magnified;
vec2 atG;
vec2 uvG;
float disp;
vec2 atR;
vec2 uvR;
vec2 stR;
float lod;
vec4 texelR;
vec2 uvGreen;
vec2 stG;
vec4 texelG;
vec2 atB;
vec2 uvB;
vec2 stB;
vec4 texelB;
vec3 glass;
float nx;
float up;
float left;
float right;
float down;
float lightCos;
float facing;
vec3 rimCol;
float away;
float lean;
float rimW;
float aa;
float mask;
float shNear;
float shFar;
float keep;
vec4 col;

float shape(vec2 lp) {
  vec2 q = abs(lp - vec2(uBodyX, 0.0)) - uHalf + vec2(uRadius);
  float body = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  if (uDrop.y > 0.0) {
    float d = length(lp - vec2(uDrop.x, 0.0)) - uDrop.y;
    float k = max(uDrop.z, 1e-3);
    float m = clamp(0.5 + 0.5 * (d - body) / k, 0.0, 1.0);
    body = mix(d, body, m) - k * m * (1.0 - m);
  }
  return body;
}

float safePow(float x, float y) {
  return x > 1e-6 ? pow(x, y) : 0.0;
}

vec3 safePow3(vec3 v, float y) {
  return vec3(safePow(v.x, y), safePow(v.y, y), safePow(v.z, y));
}

float heightAt(vec2 lp) {
  float t = safePow(clamp(-shape(lp) / uBevel, 0.0, 1.0), 0.7142857142857143);
  return sqrt(max(1.0 - (1.0 - t) * (1.0 - t), 0.0));
}

vec3 sampleBack(vec2 uv, float lodLevel) {
  vec4 tex = textureLod(uBack, uv, lodLevel);
  return tex.xyz + vec3(1.0 - tex.w) * uSurface;
}

vec2 toBackUv(vec2 designPos) {
  vec2 screenPos = designPos * uUnit;
  return clamp(vec2(screenPos.x / uSize.x, 1.0 - screenPos.y / uSize.y), vec2(0.0005), vec2(0.9995));
}

void main() {
  px = ( vec2( vUv.x, ( 1.0 - vUv.y ) ) * uSize );
  p = ( px / vec2( uUnit ) );
  st = vec2( vUv.x, vUv.y );
  stBack = st;
  baseTexel = texture( uBack, stBack );
  base = baseTexel;

  local = ( ( p - uCenter ) / uStretch );
  dist = shape( local );

  h = heightAt( local );
  normal = normalize( vec3( - vec2( heightAt( local + vec2( 1.25, 0.0 ) ) - h, heightAt( local + vec2( 0.0, 1.25 ) ) - h ) / 1.25 * 42.0, 1.0 ) );
  depth = clamp( ( 1.0 - h ), 0.0, 1.0 );
  edge = smoothstep( ( uBevel * 0.35 ), 0.0, ( - dist ) );
  vec2 sdfSlope = vec2( shape( local + vec2( 1.25, 0.0 ) ) - dist, shape( local + vec2( 0.0, 1.25 ) ) - dist );
  sdfDir = dot( sdfSlope, sdfSlope ) > 1e-12 ? normalize( sdfSlope ) : vec2( 0.0 );

  refr = ( - ( ( sdfDir * vec2( uRefract ) ) * vec2( safePow( edge, 1.6 ) ) ) );
  origin = ( uCenter + uShift );
  magnified = ( local * vec2( ( 1.0 / ( ( uMag * h ) + 1.0 ) ) ) );
  disp = ( uDisp * 0.35 );
  if ( uFrostBlur > 0.05 ) {
    vec2 baseDesign = ( origin + magnified ) + refr;
    float frostLod = max( log2( max( uFrostBlur * 0.8 * uUnit, 1.0 ) ) - 0.5, 0.0 );
    vec3 frostSum = vec3( 0.0 );
    float frostTotal = 0.0;
    for ( int i = 0; i < 16; i++ ) {
      float f = float( i ) + 0.5;
      float r = sqrt( f / 16.0 ) * 2.4 * uFrostBlur;
      float a = f * 2.39996323;
      float w = exp( - 0.5 * r * r / ( uFrostBlur * uFrostBlur ) );
      frostSum += sampleBack( toBackUv( baseDesign + r * vec2( cos( a ), sin( a ) ) ), frostLod ) * w;
      frostTotal += w;
    }
    glass = frostSum / max( frostTotal, 1e-4 );
  } else {
    atG = ( ( ( origin + magnified ) + refr ) * vec2( uUnit ) );
    uvG = clamp( vec2( ( atG.x / uSize.x ), ( 1.0 - ( atG.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
    atR = ( ( ( origin + magnified ) + ( refr * vec2( ( disp + 1.0 ) ) ) ) * vec2( uUnit ) );
    uvR = clamp( vec2( ( atR.x / uSize.x ), ( 1.0 - ( atR.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
    stR = uvR;
    lod = max( ( mix( uBlurC, uBlurE, safePow( edge, 1.3 ) ) + uBlurShift ), 0.0 );
    texelR = textureLod( uBack, stR, lod );
    uvGreen = uvG;
    stG = uvGreen;
    texelG = textureLod( uBack, stG, lod );
    atB = ( ( ( origin + magnified ) + ( refr * vec2( ( 1.0 - disp ) ) ) ) * vec2( uUnit ) );
    uvB = clamp( vec2( ( atB.x / uSize.x ), ( 1.0 - ( atB.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
    stB = uvB;
    texelB = textureLod( uBack, stB, lod );
    glass = vec3( ( texelR.xyz + ( vec3( ( 1.0 - texelR.w ) ) * uSurface ) ).x, ( texelG.xyz + ( vec3( ( 1.0 - texelG.w ) ) * uSurface ) ).y, ( texelB.xyz + ( vec3( ( 1.0 - texelB.w ) ) * uSurface ) ).z );
  }
  if ( abs( uSaturation - 1.0 ) > 0.01 ) {
    float lum = dot( glass, vec3( 0.2126, 0.7152, 0.0722 ) );
    glass = max( mix( vec3( lum ), glass, uSaturation ), 0.0 );
  }

  nx = ( ( local.x - uBodyX ) / uHalf.x );
  glass = ( glass * safePow3( clamp( ( vec3( 1.0 ) - ( vec3( 1.0, 1.0, 0.72 ) * vec3( ( ( ( ( smoothstep( 0.75, -0.05, ( local.y / uHalf.y ) ) * ( ( nx * -0.12 ) + 1.0 ) ) * uTopRefl ) * 0.6 ) + 0.02 ) ) ) ), vec3( 0.0 ), vec3( 1.0 ) ), 0.45454545454545453 ) );

  glass = mix( glass, mix( uFrostCenter, uFrostEdge, safePow( depth, 1.6 ) ), uFrost );

  up = clamp( ( - sdfDir.y ), 0.0, 1.0 );
  left = clamp( ( - sdfDir.x ), 0.0, 1.0 );
  right = clamp( sdfDir.x, 0.0, 1.0 );
  down = clamp( sdfDir.y, 0.0, 1.0 );
  glass = ( glass * vec3( safePow( clamp( ( 1.0 - ( ( ( smoothstep( ( uBevel * -0.19 ), ( uBevel * -0.024 ), dist ) * ( ( ( up + ( left * 0.6 ) ) + ( right * 0.3 ) ) + ( down * 0.15 ) ) ) * uInner ) * 2.2 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );
  glass = ( glass * vec3( safePow( clamp( ( 1.0 - ( ( ( smoothstep( ( uBevel * -0.73 ), ( uBevel * -0.13 ), dist ) * left ) * uInner ) * 2.0 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );
  float innerBand = ( dist + ( uBevel * 0.45 ) ) / ( uBevel * 0.26 );
  glass = ( glass * vec3( safePow( clamp( ( 1.0 - ( ( ( exp( -( innerBand * innerBand ) ) * ( ( ( ( right * 0.9 ) + ( up * 0.5 ) ) + ( left * 0.4 ) ) + ( down * 0.3 ) ) ) * uInner ) * 1.5 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );

  lightCos = dot( sdfDir, uLightDir );
  facing = clamp( lightCos, 0.0, 1.0 );
  rimCol = mix( vec3( 1.0, 1.0, 1.0 ), mix( vec3( 0.82, 0.9, 1.08 ), vec3( 1.2, 0.95, 0.78 ), smoothstep( 0.1, -0.5, nx ) ), ( down * 0.6 ) );
  away = clamp( ( - lightCos ), 0.0, 1.0 );
  lean = ( uLightMix * 0.4 );
  rimCol = mix( rimCol, vec3( 0.12, 0.6, 1.2 ), ( mix( left, away, lean ) * 0.85 ) );
  rimW = max( ( uDevicePx * 1.1 ), 1.0 );
  float rimY = local.y / 30.0;
  float nz = clamp( ( 1.0 - normal.z ), 0.0, 1.0 );
  float nz2 = nz * nz;
  glass = ( glass + ( rimCol * vec3( ( ( ( smoothstep( ( rimW * 1.6 ), 0.0, abs( ( dist + ( rimW * 1.8 ) ) ) ) * mix( ( ( ( ( ( right * right ) * exp( -( rimY * rimY ) ) ) * 0.9 ) + ( ( down * down ) * 0.2 ) ) + ( ( left * left ) * 0.55 ) ), ( ( ( facing * facing ) * 0.9 ) + ( ( away * away ) * 0.55 ) ), lean ) ) * uRim ) + ( ( ( nz2 * nz2 * nz2 ) * mix( right, facing, lean ) ) * 0.02 ) ) ) ) );

  glass = ( glass + ( vec3( 1.0, 0.92, 0.86 ) * vec3( ( ( smoothstep( 0.72, 0.98, depth ) * down ) * uCaustic ) ) ) );

  glass = mix( glass, vec3( 1.0, 1.0, 1.0 ), ( uLight.w * max( ( 1.0 - ( length( ( ( p - uCenter ) - uLight.xy ) ) / max( uLight.z, 0.001 ) ) ), 0.0 ) ) );

  aa = max( fwidth( dist ), 0.0001 );
  if ( uOutline.w > 0.001 && uOutlineWidth > 0.001 ) {
    float ow = max( uOutlineWidth, uDevicePx );
    float outLine = ( 1.0 - smoothstep( 0.0, max( aa, ow * 0.5 ), abs( dist + ow * 0.5 ) ) ) * uOutline.w;
    glass = mix( glass, uOutline.rgb, clamp( outLine, 0.0, 1.0 ) );
  }

  mask = ( smoothstep( aa, ( - aa ), dist ) * uLensOn );

  shNear = shape( local - vec2( 0.0, uShOff ) );
  shFar = shape( local - vec2( 0.0, uShOff * 1.6 ) );
  keep = safePow( clamp( ( 1.0 - ( ( clamp( ( ( ( ( ( 1.0 - smoothstep( -6.0, uShSoft, shNear ) ) * uShOp ) + ( ( 1.0 - smoothstep( -10.0, ( uShSoft * 1.5 ), shFar ) ) * uShOp ) ) * ( ( smoothstep( -0.1, 0.9, ( local.y / uHalf.y ) ) * 0.92 ) + 0.08 ) ) * mix( smoothstep( -4.0, 14.0, dist ), 1.0, uShadowFlush ) ), 0.0, 0.85 ) * smoothstep( 0.0, 14.0, min( min( px.x, px.y ), min( ( uSize.x - px.x ), ( uSize.y - px.y ) ) ) ) ) * uLensOn ) ), 0.0, 1.0 ), 0.45454545454545453 );

  vec4 outsideCol = uHideOutsideBase > 0.5
    ? vec4( 0.0, 0.0, 0.0, 1.0 - keep )
    : vec4( ( base.xyz * vec3( keep ) ), ( base.w + ( ( 1.0 - base.w ) * ( 1.0 - keep ) ) ) );
  col = mix( outsideCol, vec4( clamp( glass, vec3( 0.0 ), vec3( 1.0 ) ), 1.0 ), mask );
  outColor = max( vec4( col.xyz, col.w ), 0.0 );
}
`

function makeLayer(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 2
  return canvas
}

function themeOf(el: HTMLElement): GlassThemeName {
  const scoped = el.closest('[data-theme]')?.getAttribute('data-theme')
  if (scoped) {
    return scoped === 'dark' ? 'dark' : 'light'
  }
  if (
    document.body.hasAttribute('data-ds-dark-theme') ||
    document.body.classList.contains('dark') ||
    document.documentElement.classList.contains('dark')
  ) {
    return 'dark'
  }
  return 'light'
}

function setVec3FromColor(u: Vec3, color: string, fallback: string): void {
  const parsed = parseCssColorToRgb(color) ?? parseCssColorToRgb(fallback)
  if (!parsed) {
    return
  }
  u[0] = parsed[0]
  u[1] = parsed[1]
  u[2] = parsed[2]
}

export type GlassControlRuntime = {
  createView: (canvas: HTMLCanvasElement, spec: () => GlassViewSpec) => Promise<GlassViewHandle>
}

function toPow2Size(size: number, maxDim: number): number {
  const clamped = Math.max(32, Math.min(Math.ceil(size), maxDim))
  let p = 32
  while (p < clamped && p < maxDim) {
    p <<= 1
  }
  return Math.min(p, maxDim)
}

function createRuntime(signal: AbortSignal): GlassControlRuntime {
  const glCanvas = document.createElement('canvas')
  const glContext = glCanvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  })
  if (!glContext) {
    throw new Error('WebGL2 is not available')
  }
  const gl: WebGL2RenderingContext = glContext
  signal.addEventListener('abort', () => {
    // 释放上下文也会触发 contextlost。主动关闭或切后台不能被当成设备故障。
    try {
      if (!gl.isContextLost()) {
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
    } catch {
      // 部分驱动已经丢失上下文，仍要继续清理 DOM 监听和画布。
    }
    glCanvas.width = glCanvas.height = 0
  })
  const hwMaxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 1024
  const hwMaxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 2048
  const maxTexDim = Math.max(64, Math.min(hwMaxTex, 1024))
  const maxRenderDim = Math.max(64, Math.min(hwMaxTex, hwMaxRb, 2048))

  let glW = 0
  let glH = 0
  let at: Record<UniformName, number> = Object.fromEntries(
    UNIFORMS.map((name) => [name, 0])
  ) as Record<UniformName, number>
  let block = new Float32Array(0)
  let alive = false

  function setUp(): boolean {
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type)
      if (!sh) {
        return null
      }
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      return sh
    }
    const vs = compile(gl.VERTEX_SHADER, VERTEX)
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT)
    const program = gl.createProgram()
    if (!vs || !fs || !program) {
      if (vs) {
        gl.deleteShader(vs)
      }
      if (fs) {
        gl.deleteShader(fs)
      }
      if (program) {
        gl.deleteProgram(program)
      }
      return false
    }
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.bindAttribLocation(program, 0, 'aPos')
    gl.bindAttribLocation(program, 1, 'aUv')
    gl.linkProgram(program)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      if (gl.isContextLost()) {
        return false
      }
      throw new Error('The glass shader did not link')
    }
    gl.useProgram(program)
    const vbo = gl.createBuffer()
    if (!vbo) {
      return false
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)
    const lens = gl.getUniformBlockIndex(program, 'Lens')
    gl.uniformBlockBinding(program, lens, 0)
    const indices = gl.getUniformIndices(program, [...UNIFORMS])
    if (!indices) {
      return false
    }
    const offsets = gl.getActiveUniforms(program, indices, gl.UNIFORM_OFFSET) as number[] | null
    if (!offsets) {
      return false
    }
    const nextAt = {} as Record<UniformName, number>
    for (let i = 0; i < UNIFORMS.length; i++) {
      const name = UNIFORMS[i]
      const offset = offsets[i]
      if (typeof offset !== 'number') {
        return false
      }
      nextAt[name] = offset / 4
    }
    at = nextAt
    const blockBytes = gl.getActiveUniformBlockParameter(
      program,
      lens,
      gl.UNIFORM_BLOCK_DATA_SIZE
    ) as number
    block = new Float32Array(Math.max(1, Math.ceil(blockBytes / 4)))
    const ubo = gl.createBuffer()
    if (!ubo) {
      return false
    }
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo)
    gl.bufferData(gl.UNIFORM_BUFFER, block.byteLength, gl.DYNAMIC_DRAW)
    gl.uniform1i(gl.getUniformLocation(program, 'uBack'), 0)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    return true
  }

  alive = setUp()
  if (!alive) {
    throw new Error('Failed to initialize liquid glass WebGL2 runtime')
  }

  function upload(v: View): WebGLTexture | null {
    if (!alive || gl.isContextLost() || v.texW <= 0 || v.texH <= 0) {
      return v.bgTex
    }
    gl.activeTexture(gl.TEXTURE0)
    let target = v.bgTex
    let needAllocate = !target || v.texAllocatedW !== v.texW || v.texAllocatedH !== v.texH
    if (!target) {
      target = gl.createTexture()
      if (!target) {
        throw new Error('Glass texture allocation failed')
      }
      gl.bindTexture(gl.TEXTURE_2D, target)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      needAllocate = true
    } else {
      gl.bindTexture(gl.TEXTURE_2D, target)
    }
    // 统一使用 2 的幂纹理尺寸，尺寸未变时用 texSubImage2D 原地覆盖，规避部分移动 GPU 驱动的 NPOT mipmap 与显存碎片问题。
    if (needAllocate) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, v.bgCanvas)
      v.texAllocatedW = v.texW
      v.texAllocatedH = v.texH
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, v.bgCanvas)
    }
    gl.generateMipmap(gl.TEXTURE_2D)
    // WebGL 分配失败通常只设置错误码。只在分配时检查，避免每帧同步 GPU。
    if (needAllocate && gl.getError() !== gl.NO_ERROR) {
      throw new Error('Glass texture upload failed')
    }
    return target
  }

  const views = new Set<View>()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  let raf = 0
  const wake = () => {
    if (views.size && !raf && alive && !signal.aborted) {
      raf = requestAnimationFrame(tick)
    }
  }

  glCanvas.addEventListener(
    'webglcontextlost',
    () => {
      if (!signal.aborted) {
        blockGlass('context')
      }
    },
    { signal }
  )

  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      for (const v of views) {
        if (v.canvas === entry.target) {
          v.visible = entry.isIntersecting
        }
      }
    }
    wake()
  })

  const themeChanged = () => {
    for (const v of views) {
      v.surface = ''
      v.dirty = true
    }
    wake()
  }
  const themes = new MutationObserver(themeChanged)
  themes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class'],
  })
  themes.observe(document.body, {
    attributes: true,
    attributeFilter: ['data-ds-dark-theme', 'data-ds-dark-tone', 'class'],
  })

  function disposeView(view: View) {
    if (!views.delete(view)) {
      return
    }
    io.unobserve(view.canvas)
    if (view.bgTex && !signal.aborted && !gl.isContextLost()) {
      gl.deleteTexture(view.bgTex)
    }
    view.bgTex = null
    view.bgCanvas.width = view.bgCanvas.height = 0
    view.canvas.width = view.canvas.height = 0
    if (!views.size && raf) {
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
    }
  }

  signal.addEventListener('abort', () => {
    alive = false
    io.disconnect()
    themes.disconnect()
    for (const view of views) {
      disposeView(view)
    }
  })

  function resizeLayers(v: View, spec: GlassViewSpec): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const safeW = Number.isFinite(spec.width) && spec.width > 0 ? spec.width : 1
    const safeH = Number.isFinite(spec.height) && spec.height > 0 ? spec.height : 1
    const devW = Math.max(2, Math.min(Math.round(safeW * dpr), maxRenderDim))
    const devH = Math.max(2, Math.min(Math.round(safeH * dpr), maxRenderDim))
    const texW = toPow2Size(devW, maxTexDim)
    const texH = toPow2Size(devH, maxTexDim)
    if (devW === v.devW && devH === v.devH && texW === v.texW && texH === v.texH && dpr === v.dpr) {
      return
    }
    v.devW = devW
    v.devH = devH
    v.texW = texW
    v.texH = texH
    v.dpr = dpr
    v.canvas.width = devW
    v.canvas.height = devH
    v.bgCanvas.width = texW
    v.bgCanvas.height = texH
  }

  const pointer = { x: 0, y: 0, active: false, moved: false, mix: 0 }
  window.addEventListener(
    'pointermove',
    (e) => {
      // 触屏已有按压点光。滑动页面时不为屏幕上的每个玻璃控件重算鼠标方向。
      if (e.pointerType === 'touch') {
        return
      }
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.active = true
      pointer.moved = true
      wake()
    },
    { signal, passive: true }
  )
  window.addEventListener(
    'scroll',
    () => {
      if (!pointer.active) {
        return
      }
      pointer.moved = true
      wake()
    },
    { signal, passive: true, capture: true }
  )
  document.documentElement.addEventListener(
    'pointerleave',
    () => {
      if (!pointer.active) {
        return
      }
      pointer.active = false
      pointer.moved = true
      wake()
    },
    { signal }
  )
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, wake, { signal, passive: true, capture: true })
  }

  const beam = { x: 0, y: 0, over: null as EventTarget | null, id: -1 }
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!LIGHT.on || e.pointerId !== beam.id) {
        return
      }
      beam.x = e.clientX
      beam.y = e.clientY
      beam.over = e.target
    },
    { signal, passive: true, capture: true }
  )
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!LIGHT.on || e.button !== 0 || HANDED_ON.has(e)) {
        return
      }
      beam.x = e.clientX
      beam.y = e.clientY
      beam.over = e.target
      beam.id = e.pointerId
    },
    { signal, passive: true, capture: true }
  )
  const lift = (e: PointerEvent) => {
    if (e.pointerId !== beam.id) {
      return
    }
    beam.id = -1
    for (const v of views) {
      v.light.press = false
    }
  }
  window.addEventListener('pointerup', lift, { signal, passive: true, capture: true })
  window.addEventListener('pointercancel', lift, { signal, passive: true, capture: true })

  const handleKey = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') {
      return
    }
    const down = e.type === 'keydown'
    if (down && (!LIGHT.on || e.repeat)) {
      return
    }
    const focused = document.activeElement
    if (
      (focused instanceof HTMLInputElement && focused.type !== 'checkbox') ||
      focused instanceof HTMLTextAreaElement ||
      (focused instanceof HTMLElement && focused.isContentEditable)
    ) {
      return
    }
    for (const v of views) {
      const host = v.spec().pressHost ?? v.canvas.parentElement
      const held =
        down &&
        Boolean(focused) &&
        Boolean(host) &&
        host !== null &&
        (host.contains(focused) || focused?.contains(host) === true)
      if (held && !v.light.key && !v.light.press) {
        v.light.x = 0
        v.light.y = 0
      }
      v.light.key = held
    }
    wake()
  }
  window.addEventListener('keydown', handleKey, { signal, capture: true })
  window.addEventListener('keyup', handleKey, { signal, capture: true })
  window.addEventListener(
    'focusout',
    () => {
      for (const v of views) {
        v.light.key = false
      }
      wake()
    },
    { signal, capture: true }
  )

  function pointerLight(
    v: View,
    spec: GlassViewSpec,
    dt: number,
    still: boolean
  ): { changed: boolean; moving: boolean } {
    const l = v.light
    const u = v.u.light
    if ((!LIGHT.on || (beam.id === -1 && !l.key)) && l.glow.x === 0 && u[3] === 0) {
      return { changed: false, moving: false }
    }
    if (LIGHT.on && v.lensHx > 0 && beam.id !== -1 && !l.press) {
      const host = spec.pressHost ?? v.canvas.parentElement
      if (
        host &&
        beam.over instanceof Node &&
        host.contains(beam.over) &&
        !host.matches(':disabled, [data-disabled], [aria-disabled="true"]')
      ) {
        const rect = v.canvas.getBoundingClientRect()
        const cx = rect.left + v.lensX * spec.unit
        const cy = rect.top + v.lensY * spec.unit
        const inLens =
          Math.abs(beam.x - cx) <= v.lensHx * spec.unit &&
          Math.abs(beam.y - cy) <= v.lensHy * spec.unit
        l.press = true
        if (inLens) {
          l.x = beam.x - cx
          l.y = beam.y - cy
        } else {
          l.x = 0
          l.y = 0
        }
      }
    }
    const held = l.press || l.key
    const target = LIGHT.on && held ? LIGHT.press : 0
    let moving = false
    if (still) {
      l.glow.x = target
      l.glow.v = 0
    } else {
      moving = stepSpringConfig(
        l.glow,
        target,
        held
          ? {
              omega: (2 * Math.PI) / Math.max(LIGHT.rise, 0.01),
              zeta: Math.min(1, Math.max(0.05, 1 - LIGHT.riseBounce)),
            }
          : {
              omega: (2 * Math.PI) / Math.max(LIGHT.fade, 0.01),
              zeta: 1,
            },
        dt
      )
    }
    const shine = Math.min(1, Math.max(0, l.glow.x))
    const strength = themeOf(v.canvas) === 'dark' ? LIGHT.strengthDark : LIGHT.strength
    const span = Math.min(
      Math.max(LIGHT.sizeMin, LIGHT.sizeMax),
      Math.max(LIGHT.sizeMin, LIGHT.size * 2 * Math.max(v.lensHx, v.lensHy) * spec.unit)
    )
    const next: Vec4 =
      shine > 0
        ? [
            l.x / spec.unit,
            l.y / spec.unit,
            span / spec.unit,
            shine * Math.min(1, Math.max(0, strength)),
          ]
        : [0, 0, 1, 0]
    const changed = next[0] !== u[0] || next[1] !== u[1] || next[2] !== u[2] || next[3] !== u[3]
    if (changed) {
      u[0] = next[0]
      u[1] = next[1]
      u[2] = next[2]
      u[3] = next[3]
    }
    return { changed, moving }
  }

  function aimLight(v: View, spec: GlassViewSpec): boolean {
    const rect = v.canvas.getBoundingClientRect()
    const dx = pointer.x - (rect.left + v.lensX * spec.unit)
    const dy = pointer.y - (rect.top + v.lensY * spec.unit)
    const d = Math.hypot(dx, dy)
    const aim = d > 0.5 ? Math.round(Math.atan2(dy, dx) * (360 / Math.PI)) : v.aim
    const mix = spec.cursorLight ? pointer.mix : 0
    const same = mix === v.u.lightMix && (mix === 0 || aim === v.aim)
    if (aim !== v.aim) {
      v.aim = aim
      v.u.lightDir[0] = Math.cos((aim * Math.PI) / 360)
      v.u.lightDir[1] = Math.sin((aim * Math.PI) / 360)
    }
    v.u.lightMix = mix
    return !same
  }

  function present(v: View): void {
    if (!alive || !v.bgTex || gl.isContextLost() || v.devW <= 0 || v.devH <= 0) {
      return
    }
    const targetW = Math.min(Math.max(glW, v.devW), maxRenderDim)
    const targetH = Math.min(Math.max(glH, v.devH), maxRenderDim)
    if (glW < targetW || glH < targetH) {
      glW = glCanvas.width = targetW
      glH = glCanvas.height = targetH
    }
    gl.viewport(0, glH - v.devH, v.devW, v.devH)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, v.bgTex)
    const u = v.u
    block.set(u.size, at.uSize)
    block[at.uUnit] = u.unit
    block[at.uDevicePx] = u.devicePx
    block[at.uBlurShift] = u.blurShift
    block.set(u.center, at.uCenter)
    block.set(u.half, at.uHalf)
    block[at.uRadius] = u.radius
    block[at.uBevel] = u.bevel
    block[at.uRefract] = u.refract
    block[at.uMag] = u.mag
    block[at.uDisp] = u.disp
    block[at.uBlurC] = u.blurC
    block[at.uBlurE] = u.blurE
    block[at.uFrost] = u.frost
    block[at.uRim] = u.rim
    block[at.uCaustic] = u.caustic
    block[at.uInner] = u.inner
    block[at.uTopRefl] = u.topRefl
    block[at.uShOp] = u.shOp
    block[at.uShSoft] = u.shSoft
    block[at.uShOff] = u.shOff
    block[at.uBodyX] = u.bodyX
    block.set(u.drop, at.uDrop)
    block.set(u.outline, at.uOutline)
    block[at.uOutlineWidth] = u.outlineWidth
    block[at.uShadowFlush] = u.shadowFlush
    block[at.uSaturation] = u.saturation
    block[at.uFrostBlur] = u.frostBlur
    block[at.uHideOutsideBase] = u.hideOutsideBase
    block.set(u.stretch, at.uStretch)
    block.set(u.shift, at.uShift)
    block.set(u.frostCenter, at.uFrostCenter)
    block.set(u.frostEdge, at.uFrostEdge)
    block.set(u.surface, at.uSurface)
    block[at.uLensOn] = u.lensOn
    block.set(u.lightDir, at.uLightDir)
    block[at.uLightMix] = u.lightMix
    block.set(u.light, at.uLight)
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, block)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    v.ctx.clearRect(0, 0, v.devW, v.devH)
    v.ctx.drawImage(glCanvas, 0, 0, v.devW, v.devH, 0, 0, v.devW, v.devH)
  }

  function render(v: View, refresh: boolean, refreshSurface: boolean): void {
    const spec = v.spec()
    resizeLayers(v, spec)
    const theme = themeOf(v.canvas)
    const tokens = glassTokens[theme]
    const safeSpecW = Number.isFinite(spec.width) && spec.width > 0 ? spec.width : 1
    const safeSpecH = Number.isFinite(spec.height) && spec.height > 0 ? spec.height : 1

    if (alive && !gl.isContextLost() && (refresh || !v.bgTex)) {
      const bg = v.bgCanvas.getContext('2d')
      if (!bg) {
        throw new Error('Glass backdrop unavailable')
      }
      bg.setTransform(1, 0, 0, 1, 0, 0)
      bg.clearRect(0, 0, v.texW, v.texH)
      bg.setTransform(v.texW / safeSpecW, 0, 0, v.texH / safeSpecH, 0, 0)
      spec.paintBackdrop(bg, tokens, theme)
      v.bgTex = upload(v)
    }

    const lens = spec.lens(theme)
    const u = v.u
    const texScale = Math.sqrt((v.texW * v.texH) / Math.max(v.devW * v.devH, 1))
    u.size[0] = v.devW
    u.size[1] = v.devH
    u.unit = spec.unit * v.dpr
    u.devicePx = 1 / Math.max(spec.unit * v.dpr, 1e-4)
    u.blurShift = Math.log2(Math.max((spec.unit * v.dpr * texScale) / SHADER_DPR_REF, 1e-3))
    u.center[0] = lens.x
    u.center[1] = lens.y
    u.half[0] = Math.max(lens.hx, 0.5)
    u.half[1] = Math.max(lens.hy, 0.5)
    u.radius = Math.max(0, Math.min(lens.radius, Math.min(lens.hx, lens.hy) - 0.5))
    u.bevel = Math.max(lens.bevel, 1)
    u.refract = lens.refract
    u.mag = lens.mag
    u.disp = lens.disp
    u.blurC = lens.blurCenter
    u.blurE = lens.blurEdge
    u.frost = lens.frost
    u.rim = lens.rim
    u.caustic = lens.caustic
    u.inner = lens.inner
    u.topRefl = lens.topRefl
    u.shOp = lens.shadowOpacity
    u.shSoft = lens.shadowSoftness
    u.shOff = lens.shadowOffset
    u.bodyX = lens.bodyX ?? 0
    u.drop[0] = lens.droplet?.x ?? 0
    u.drop[1] = lens.droplet?.r ?? 0
    u.drop[2] = lens.droplet?.k ?? 0
    const outlineRgb = lens.outlineColor
      ? (parseCssColorToRgb(lens.outlineColor) ?? [0, 0, 0])
      : [0, 0, 0]
    u.outline[0] = outlineRgb[0]
    u.outline[1] = outlineRgb[1]
    u.outline[2] = outlineRgb[2]
    u.outline[3] = lens.outlineAlpha ?? 0
    u.outlineWidth = lens.outlineWidth ?? 0
    u.shadowFlush = lens.shadowFlush ?? 0
    u.saturation = lens.saturation ?? 1
    u.frostBlur = lens.frostBlurSigma ?? 0
    u.hideOutsideBase = lens.hideOutsideBase ? 1 : 0
    u.stretch[0] = lens.stretchX
    u.stretch[1] = lens.stretchY
    u.shift[0] = lens.shiftX
    u.shift[1] = 0
    setVec3FromColor(u.frostCenter, lens.frostCenter ?? tokens.frostCenter, tokens.frostCenter)
    setVec3FromColor(u.frostEdge, lens.frostEdge ?? tokens.frostEdge, tokens.frostEdge)
    if (refreshSurface || !v.surface) {
      v.surface =
        getComputedStyle(v.canvas).getPropertyValue('--glass-surface').trim() || tokens.surface
    }
    setVec3FromColor(u.surface, v.surface, tokens.surface)
    u.lensOn = lens.visible === false ? 0 : 1
    v.lensX = lens.x
    v.lensY = lens.y
    v.lensHx = lens.visible === false ? 0 : lens.hx * lens.stretchX
    v.lensHy = lens.visible === false ? 0 : lens.hy * lens.stretchY
    aimLight(v, spec)
    present(v)
  }

  let last = 0
  function tick(now: number): void {
    raf = 0
    if (!alive || signal.aborted) {
      return
    }
    try {
      if (gl.isContextLost()) {
        return blockGlass('context')
      }
      drawFrame(now)
    } catch {
      blockGlass('draw')
    }
  }

  function drawFrame(now: number): void {
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60
    last = now
    const mixTarget = pointer.active ? 1 : 0
    const mixBefore = pointer.mix
    pointer.mix = reducedMotion.matches
      ? mixTarget
      : pointer.mix + (mixTarget - pointer.mix) * Math.min(1, dt * 6)
    if (Math.abs(pointer.mix - mixTarget) < 0.002) {
      pointer.mix = mixTarget
    }
    const relight = pointer.moved || pointer.mix !== mixBefore
    pointer.moved = false
    let running = pointer.mix !== mixTarget
    for (const v of views) {
      if (!v.visible) {
        continue
      }
      const spec = v.spec()
      const lit = pointerLight(v, spec, dt, reducedMotion.matches)
      const moving = spec.step?.(dt, reducedMotion.matches, v.light.press || v.light.key) ?? false
      if (moving || lit.moving) {
        running = true
      }
      if (moving || v.dirty) {
        const wasDirty = v.dirty
        const refresh = wasDirty || Boolean(spec.repaintOnMotion)
        v.dirty = false
        render(v, refresh, wasDirty)
      } else if (relight && v.devW > 0) {
        if ((spec.cursorLight && aimLight(v, spec)) || lit.changed) {
          present(v)
        }
      } else if (lit.changed && v.devW > 0) {
        present(v)
      }
    }
    if (running) {
      raf = requestAnimationFrame(tick)
    } else {
      last = 0
    }
  }
  wake()

  return {
    async createView(
      canvas: HTMLCanvasElement,
      spec: () => GlassViewSpec
    ): Promise<GlassViewHandle> {
      if (signal.aborted) {
        throw new Error('Glass inactive')
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: false })
      if (!ctx) {
        blockGlass('init')
        throw new Error('2D canvas context unavailable')
      }
      const view: View = {
        canvas,
        ctx,
        spec,
        bgCanvas: makeLayer(),
        bgTex: null,
        u: createUniforms(),
        devW: 0,
        devH: 0,
        texW: 0,
        texH: 0,
        texAllocatedW: 0,
        texAllocatedH: 0,
        dpr: 0,
        dirty: true,
        visible: true,
        surface: '',
        lensX: 0,
        lensY: 0,
        aim: 9999,
        lensHx: 0,
        lensHy: 0,
        light: { glow: { x: 0, v: 0 }, x: 0, y: 0, press: false, key: false },
      }
      views.add(view)
      io.observe(canvas)
      wake()
      return {
        invalidate: () => {
          view.dirty = true
          wake()
        },
        dispose: () => disposeView(view),
      }
    },
  }
}

let runtime: GlassControlRuntime | null = null
let lifetime: AbortController | null = null

useGlassGuard.subscribe(({ active }) => {
  if (active) {
    return
  }
  lifetime?.abort()
  lifetime = null
  runtime = null
})

export async function getGlassControlRuntime(): Promise<GlassControlRuntime> {
  if (!useGlassGuard.getState().active) {
    throw new Error('Glass inactive')
  }
  if (!runtime) {
    try {
      lifetime = new AbortController()
      runtime = createRuntime(lifetime.signal)
    } catch (error) {
      blockGlass('init')
      throw error
    }
  }
  return runtime
}
