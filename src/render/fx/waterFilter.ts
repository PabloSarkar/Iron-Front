/**
 * Animated water shader: scrolling ripple distortion + specular glints.
 * Applied to the sea layer only. Falls back gracefully (no filter) if the
 * GPU program fails to compile.
 *
 * Note: uniforms must not be declared in both stages (precision mismatch
 * between vertex highp and fragment mediump breaks linking on some GPUs).
 */
import { Filter, GlProgram } from 'pixi.js';

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vScreen;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void) {
  return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void) {
  gl_Position = filterVertexPosition();
  vTextureCoord = filterTextureCoord();
  vScreen = aPosition * uOutputFrame.zw + uOutputFrame.xy;
}
`;

const fragment = /* glsl */ `
in vec2 vTextureCoord;
in vec2 vScreen;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uTime;
uniform float uStrength;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main(void) {
  vec2 p = vScreen * 0.035;
  float t = uTime * 0.6;
  vec2 offs = vec2(
    noise(p + vec2(t, t * 0.4)) - 0.5,
    noise(p * 1.3 + vec2(-t * 0.7, t * 0.3) + 4.0) - 0.5
  ) * uStrength * 0.003;
  vec4 c = texture(uTexture, vTextureCoord + offs);
  float glint = pow(max(0.0, noise(p * 1.9 + vec2(t * 1.1, -t * 0.8)) - 0.7) * 3.0, 2.0);
  float band = 0.5 + 0.5 * sin(vScreen.y * 0.08 + t * 3.0 + noise(p) * 4.0);
  c.rgb += vec3(0.75, 0.88, 0.95) * glint * c.a * 0.28;
  c.rgb *= 0.94 + band * 0.08;
  finalColor = c;
}
`;

export function createWaterFilter(): Filter | null {
  try {
    return new Filter({
      glProgram: new GlProgram({ vertex, fragment, name: 'iron-front-water' }),
      resources: {
        waterUniforms: {
          uTime: { value: 0, type: 'f32' },
          uStrength: { value: 1.2, type: 'f32' },
        },
      },
    });
  } catch (e) {
    console.warn('Water shader unavailable', e);
    return null;
  }
}

export function setWaterTime(f: Filter, t: number): void {
  (f.resources.waterUniforms as { uniforms: { uTime: number } }).uniforms.uTime = t;
}
