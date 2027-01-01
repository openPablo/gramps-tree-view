export const CARD_VS = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aRect;
layout(location = 2) in vec4 aAnim;
layout(location = 3) in vec4 aUV;
layout(location = 4) in float aLayer;
uniform vec2 uView;
uniform vec3 uCam;
out vec2 vLocal;
out vec2 vHalf;
out vec2 vUV;
out float vLayer;
out vec2 vState;
const float MARGIN = 34.0;
void main() {
  vec2 hs = aRect.zw * 0.5;
  vec2 local = aCorner * (hs + MARGIN);
  vLocal = local;
  vHalf = hs;
  vUV = mix(aUV.xy, aUV.zw, local / aRect.zw + 0.5);
  vLayer = aLayer;
  vState = aAnim.yw;
  float c = cos(aAnim.z);
  float s = sin(aAnim.z);
  vec2 p = mat2(c, s, -s, c) * local * aAnim.x + aRect.xy;
  vec2 screen = uCam.xy + p * uCam.z;
  vec2 clip = screen / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`

export const CARD_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uAtlas;
in vec2 vLocal;
in vec2 vHalf;
in vec2 vUV;
in float vLayer;
in vec2 vState;
out vec4 outColor;
float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float opacity = vState.x;
  float state = vState.y;
  bool focus = state > 0.5 && state < 1.5;
  bool hover = state > 1.5;
  float aa = length(fwidth(vLocal)) * 0.7;
  float d = box(vLocal, vHalf, 3.0);

  float blur = focus ? 26.0 : hover ? 14.0 : 7.0;
  float drop = focus ? 12.0 : hover ? 6.0 : 2.0;
  float strength = focus ? 0.28 : hover ? 0.24 : 0.2;
  float sd = box(vLocal - vec2(0.0, drop), vHalf, 3.0);
  float shadow = (1.0 - smoothstep(-blur * 0.35, blur, sd)) * strength;
  vec4 shade = vec4(0.235, 0.157, 0.078, 1.0) * shadow;

  float inside = 1.0 - smoothstep(-aa, aa, d);
  vec3 bg = focus ? vec3(1.0, 0.992, 0.973) : vec3(0.984, 0.969, 0.933);
  float bw = focus ? 2.0 : 1.0;
  vec3 bc = focus ? vec3(0.184, 0.365, 0.314) : hover ? vec3(0.545, 0.451, 0.333) : vec3(0.847, 0.796, 0.69);
  float edge = smoothstep(-bw - aa, -bw + aa, d);
  vec3 base = mix(bg, bc, edge);
  vec4 tex;
  if (vLayer < 0.0) {
    vec2 q = vLocal + vHalf;
    float portrait = step(13.0, q.x) * step(q.x, 61.0) * step(abs(vLocal.y), 24.0);
    float bar1 = step(76.0, q.x) * step(q.x, 180.0) * step(abs(vLocal.y + 8.0), 6.0);
    float bar2 = step(76.0, q.x) * step(q.x, 140.0) * step(abs(vLocal.y - 10.0), 4.0);
    tex = vec4(0.804, 0.725, 0.573, 1.0) * portrait + vec4(0.5, 0.43, 0.34, 1.0) * 0.55 * max(bar1, bar2) * (1.0 - portrait);
  } else {
    tex = texture(uAtlas, vec3(vUV, vLayer));
  }
  vec4 card = vec4(base * (1.0 - tex.a) + tex.rgb, 1.0) * inside;
  outColor = (card + shade * (1.0 - card.a)) * opacity;
}`

export const LINE_VS = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aSeg;
layout(location = 2) in vec2 aStyle;
uniform vec2 uView;
uniform vec3 uCam;
out vec2 vP;
out vec4 vSeg;
out vec2 vStyle;
out float vHalfWidth;
void main() {
  vec2 a = uCam.xy + aSeg.xy * uCam.z;
  vec2 b = uCam.xy + aSeg.zw * uCam.z;
  float hw = max((aStyle.y > 1.5 ? 2.8 : 1.6) * uCam.z, aStyle.y > 1.5 ? 1.6 : 1.0) * 0.5;
  vec2 dir = b - a;
  float len = length(dir);
  vec2 t = len > 0.0001 ? dir / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float m = hw + 1.5;
  vec2 p = mix(a, b, aCorner.x * 0.5 + 0.5) + t * aCorner.x * m + n * aCorner.y * m;
  vP = p;
  vSeg = vec4(a, b);
  vStyle = aStyle;
  vHalfWidth = hw;
  vec2 clip = p / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`

export const LINE_FS = `#version 300 es
precision highp float;
uniform float uDpr;
uniform float uZoom;
in vec2 vP;
in vec4 vSeg;
in vec2 vStyle;
in float vHalfWidth;
out vec4 outColor;
void main() {
  vec2 pa = vP - vSeg.xy;
  vec2 ba = vSeg.zw - vSeg.xy;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
  float d = length(pa - ba * h);
  float alpha = clamp((vHalfWidth - d) * uDpr + 0.5, 0.0, 1.0);
  bool lit = vStyle.y > 1.5;
  bool dashed = mod(vStyle.y, 2.0) > 0.5;
  if (dashed && mod(h * length(ba) / uZoom, 10.0) > 5.0) alpha = 0.0;
  vec3 color = lit ? vec3(0.184, 0.365, 0.314) : vec3(0.545, 0.451, 0.333);
  outColor = vec4(color, 1.0) * alpha * vStyle.x;
}`
