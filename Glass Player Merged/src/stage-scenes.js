// The stage's pictures: nine WebGL2 scenes, the glow and colour finish on top of them, and the soft
// change from one scene to the next. stage.js feeds it the music and decides which scene to show.
//   const gl = StageGL.create(canvas)   (null when WebGL2 is missing)
//   gl.setScene(id, now), gl.cover(imageOrCanvas), gl.colors([[r,g,b] x3]), gl.resize(w, h), gl.frame(a, dt)
window.StageGL = (function () {
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec2 uR;          // size in pixels
uniform float uT;         // calm clock, seconds
uniform float uTr;        // distance travelled: runs faster when the music is loud
uniform float uBass, uMid, uTre, uLev, uKick, uDrop;
uniform float uMot;       // 1, or less when the person prefers reduced motion
uniform float uHp;        // newest row of the spectrum history
uniform vec3 uA, uB, uC;  // album colours, linear light
uniform sampler2D uCov, uHist;
#define PI 3.14159265
#define TAU 6.2831853
float sat(float x){ return clamp(x, 0., 1.); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float h11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s; }
// The spectrum: x 0 (bass) to 1 (treble), as it was "age" seconds ago (up to 4).
float H(float x, float age){ return textureLod(uHist, vec2((clamp(x, 0., 1.) * 47. + .5) / 48., (uHp + .5 - clamp(age, 0., 4.) * 30.) / 128.), 0.).r; }
vec3 cov(vec2 uv, float lod){ vec3 c = textureLod(uCov, vec2(uv.x, 1. - uv.y), lod).rgb; return c * c; }
vec3 pal(float x){ x = fract(x) * 3.; return x < 1. ? mix(uA, uB, smoothstep(0., 1., x)) : x < 2. ? mix(uB, uC, smoothstep(0., 1., x - 1.)) : mix(uC, uA, smoothstep(0., 1., x - 2.)); }
float lum(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }
`;
  const FRAG = HEAD + `out vec4 O;
vec2 scr(){ return (gl_FragCoord.xy * 2. - uR) / min(uR.x, uR.y); }
`;
  const QUAD = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

  // ---------- the scenes ----------
  const TUNNEL = FRAG + `
vec2 path(float z){ return vec2(sin(z * .11) * 1.2 + sin(z * .043) * 1.7, cos(z * .09) + sin(z * .061) * 1.3) * mix(.4, 1., uMot); }
void main(){
  vec2 p = scr();
  float z0 = uTr * 1.8;
  vec3 ro = vec3(path(z0), z0), f = normalize(vec3(path(z0 + 4.), z0 + 4.) - ro);
  vec3 r = normalize(cross(vec3(0, 1, 0), f)), u = cross(f, r);
  p = rot(sin(uT * .13) * .35 * uMot + uDrop * .5 * uMot) * p;
  vec3 rd = normalize(p.x * r + p.y * u + (1.05 - .22 * uDrop * uMot) * f);
  float t = .2, d = 0.; vec3 q = ro; vec3 glow = vec3(0);
  for (int i = 0; i < 72; i++){
    q = ro + rd * t; vec2 c = q.xy - path(q.z);
    d = 2. + .16 * H(.03, t * .07) - length(c);
    t += max(d * .85, .004);
    if (d < .006 || t > 62.) break;
  }
  vec2 c = q.xy - path(q.z);
  float age = t * .07, a = atan(c.y, c.x) / TAU + .5 + q.z * .006;
  vec2 g = vec2(a * 8., q.z / 1.6), id = floor(g), e = fract(g);
  id.x = mod(id.x, 8.);
  float h = h21(id + 3.1), nv = max(.06, dot(normalize(c), rd.xy));
  float px = t / (min(uR.x, uR.y) * .55) / nv;                       // how much wall one pixel covers
  float m = .035, far = smoothstep(.16, .02, px);
  vec2 b = min(e, 1. - e); float ed = min(b.x, b.y);
  float panel = smoothstep(m, m + .012 + px, ed);
  vec2 cu = (e - m) / (1. - 2. * m); cu.x = 1. - cu.x;
  float beatLight = H(fract(h * 7.) * .75, age);
  float wave = H(.02, age);                                          // each kick runs down the tunnel as light
  vec3 art = cov(vec2(cu.y, cu.x), log2(max(1., 512. * px / 1.6)));
  art = mix(art, art * (uA + uB) * 1.3, .25);
  vec3 tint = pal(h + id.y * .03);
  vec3 col = h < .62 ? art * (.35 + 2.1 * beatLight * beatLight + .5 * wave)
           : tint * (.05 + 1.1 * beatLight * beatLight) * (.5 + .5 * smoothstep(.5, 0., ed));
  col *= panel;
  // glossy panels pick up the light at the far end
  col += (panel * .5) * pow(1. - nv, 5.) * mix(uB, uA, e.y);
  // neon seams
  float line = exp(-ed * 60.) * far + .08 * (1. - far);
  float ring = exp(-b.y * 40.) * far;
  col += pal(id.y * .07) * (line * (.35 + 1.4 * wave) + ring * 2.6 * wave * wave);
  float fog = 1. - exp(-t * t * .0011);
  vec3 core = mix(uA, uB, .5 + .5 * sin(q.z * .05)) * (.55 + .5 * H(.1, .3)) + vec3(.05);
  col = mix(col, core, fog);
  // dust streaks rushing past
  float an = atan(p.y, p.x) * 24.; float si = floor(an);
  float sh = h11(si + 9.), sp = fract(sh * 9. - z0 * (.05 + .05 * sh)), sr = length(p);
  float streak = smoothstep(.5, .1, abs(fract(an) - .5)) * smoothstep(.0, .12, sr - .1 / (sp + .06)) * smoothstep(.35 + uLev * .3, .0, sr - .1 / (sp + .06));
  col += streak * step(.6, sh) * mix(uB, vec3(1), .3) * .28 * (.3 + uTre);
  O = vec4(col, 1);
}`;

  const CHROME = FRAG + `
vec3 env(vec3 d){
  // a dark studio: long soft lights in the album colours, and the cover hanging behind the camera
  float y = d.y;
  vec3 c = mix(uB * .05, uA * .22, smoothstep(-.7, .9, y)) + .012;
  float a = atan(d.x, d.z);
  c += uA * 2.6 * smoothstep(.16, .05, abs(y - .62 - .08 * sin(a * 2. + uT * .3)));
  c += uB * 2.2 * smoothstep(.13, .03, abs(a - 1.25)) * smoothstep(.85, .3, abs(y));
  c += uC * 2.0 * smoothstep(.15, .03, abs(a + 1.35)) * smoothstep(.85, .3, abs(y));
  c += vec3(1.) * 1.6 * smoothstep(.05, .0, abs(y - .9));
  c += mix(uB, uC, .5) * .5 * smoothstep(-.35, -.95, y);
  if (d.z < -.15){ vec2 q = d.xy / -d.z / 1.15 * vec2(-1, 1); vec2 e = abs(q);
    float k = smoothstep(.52, .49, max(e.x, e.y)); if (k > 0.) c = mix(c, cov(q + .5, 1.) * 1.7 + .02, k); }
  return c;
}
float gAmp;
float HS(float x){ x *= 47.; float i = floor(x), f = x - i; return H((i + f * f * (3. - 2. * f)) / 47., 0.); }   // no corners between the bins, so the metal stays smooth
float map(vec3 p){
  float r = length(p); vec3 n = p / max(r, 1e-4);
  float lat = abs(n.y);
  float w = sin(n.x * 2.6 + uT * .9 + n.y * 1.6) * sin(n.y * 2.3 - uT * .7 + 1.) + .5 * sin(n.z * 3.1 + uT * .8 + n.x);
  float s = .2 * (HS(lat * .6) + HS(lat * .6 + .035) + HS(lat * .6 + .07) + HS(lat * .6 + .105) + HS(lat * .6 + .14));
  float ripple = sin(n.y * 17. - uTr * 4. + 1.5 * sin(n.x * 2. + uT)) * .5 + .5;
  float d = r - 1.06 - w * (.05 + .10 * gAmp) - s * s * ripple * .085 * smoothstep(1., .75, lat);
  // drops of metal that leave and rejoin the ball
  for (int i = 0; i < 4; i++){
    float k = float(i), an = uT * (.35 + .11 * k) + k * 1.7;
    vec3 o = vec3(cos(an), sin(an * 1.3 + k) * .6, sin(an)) * (1.38 + .22 * sin(uT * .5 + k * 2.) + .16 * uBass + .35 * uDrop);
    float e = length(p - o) - (.10 + .035 * k);
    float hh = sat(.5 + .5 * (e - d) / .3); d = mix(e, d, hh) - .3 * hh * (1. - hh);
  }
  return d * .72;
}
void main(){
  vec2 p = scr(); gAmp = .35 * uBass + .35 * uKick + .6 * uDrop;
  vec3 ro = vec3(0, 0, -4.6), rd = normalize(vec3(p, 2.5));
  float sw = sin(uT * .17) * .35 * uMot; ro.xz = rot(sw) * ro.xz; rd.xz = rot(sw) * rd.xz;
  // backdrop: soft pool of light with the spectrum as fine rays around the ball
  float R = length(p), an = atan(p.x, p.y) / PI;
  vec3 col = mix(uB * .1, uA * .02, sat(R * .55)) + uA * .2 * exp(-R * R * 1.6) + .004;
  float n = 120., ray = abs(an) * n * .5, bi = (floor(ray) + .5) / (n * .5), v = H(bi, 0.);
  float len = .98 + .62 * v * v + .08 * v, lw = R * PI / n;
  float mk = smoothstep(.36, .2, abs(fract(ray) - .5)) * smoothstep(len, len - .02 - .25 * v, R) * smoothstep(.93, 1.0, R);
  col += mk * mix(uA, uC, bi) * (.25 + 1.5 * v);
  float b = dot(ro, rd), disc = b * b - dot(ro, ro) + 2.1 * 2.1;
  if (disc > 0.){
    float t = -b - sqrt(disc), tm = -b + sqrt(disc), d = 1.; vec3 q; float near = 1e3;
    for (int i = 0; i < 80; i++){ q = ro + rd * t; d = map(q); near = min(near, d); if (d < .0015 || t > tm) break; t += d; }
    if (d < .01){
      vec2 e = vec2(.012, -.012);
      vec3 nn = normalize(e.xyy * map(q + e.xyy) + e.yyx * map(q + e.yyx) + e.yxy * map(q + e.yxy) + e.xxx * map(q + e.xxx));
      float fr = pow(1. - sat(-dot(nn, rd)), 4.), nv = -dot(nn, rd);
      vec3 rf = reflect(rd, nn); rf.xz = rot(-sw) * rf.xz;
      vec3 film = .5 + .5 * cos(TAU * (nv * 1.1 + vec3(0, .33, .67)) + uT * .4);
      vec3 m = env(rf) * mix(vec3(.92), film * 1.5, .18);
      float ao = sat(.45 + .55 * map(q + nn * .35) / .25);
      vec3 s = m * ao + env(normalize(rf + nn * .5)) * .14 + mix(uA, uC, .5 + .5 * nn.y) * fr * 1.1;
      col = s;
    } else col += uA * .10 * exp(-near * 9.);
  }
  O = vec4(col, 1);
}`;

  const CITY = FRAG + `
float gz;
float height(vec2 c){
  float h = h21(c), k = abs(c.x + .5) - 1.5;
  float s = H(fract(k * .085 + h * .12), abs(c.y + .5 - gz) * .055);
  return .35 + h * h * h * 2.6 + min(k, 6.) * .12 + s * s * (3.4 + 1.4 * uDrop) * (.35 + h);
}
bool city(vec3 ro, vec3 rd, int steps, out float t, out vec3 n, out vec2 cell, out float ht){
  vec2 c = floor(ro.xz), s = sign(rd.xz), inv = 1. / (abs(rd.xz) + 1e-5) * mix(vec2(-1), vec2(1), step(0., rd.xz));
  vec2 tm = (c + max(s, 0.) - ro.xz) * inv, td = abs(inv); float tin = 0.;
  float iy = 1. / (abs(rd.y) < 1e-5 ? 1e-5 : rd.y);
  for (int i = 0; i < steps; i++){
    if (abs(c.x + .5) > 1. && mod(c.y, 7.) > .5){
      float y = ro.y + rd.y * tin;
      if (y < 7. || rd.y < 0.){
        float h = height(c), m = .07 + .1 * h21(c + 7.7);
        vec3 lo = (vec3(c.x + m, 0, c.y + m) - ro) * vec3(inv.x, iy, inv.y), hi = (vec3(c.x + 1. - m, h, c.y + 1. - m) - ro) * vec3(inv.x, iy, inv.y);
        vec3 a = min(lo, hi), b = max(lo, hi); float tn = max(a.x, max(a.y, a.z)), tf = min(b.x, min(b.y, b.z));
        if (tn < tf && tn > 0.){ t = tn; n = -sign(rd) * step(vec3(tn), a); cell = c; ht = h; return true; }
      }
    }
    if (tm.x < tm.y){ tin = tm.x; tm.x += td.x; c.x += s.x; } else { tin = tm.y; tm.y += td.y; c.y += s.y; }
    if (rd.y > 0. && ro.y + rd.y * tin > 8.5) break;
  }
  return false;
}
vec3 haze(vec3 rd){ return mix(mix(uA, uB, .35) * .5, uB * .05, smoothstep(0., .5, rd.y)); }
vec3 sky(vec3 rd){
  vec3 c = haze(rd) + uC * .06 * exp(-abs(rd.y) * 6.);
  vec2 q = (rd.xy / max(rd.z, .05) - vec2(0, .5)) / .3; float r = length(q);
  if (rd.z > .05){
    c += mix(uA, uC, .4) * .42 * exp(-max(r - 1., 0.) * 2.6) * (.75 + .25 * uBass);
    float k = smoothstep(1.005, .985, r);
    c = mix(c, cov(q * .5 + .5, .5) * 1.25 + uA * .05, k);
    c += uA * 1.4 * smoothstep(.035, .0, abs(r - 1.03 - .05 * H(abs(atan(q.x, q.y)) / PI, 0.)));
  }
  vec2 g = rd.xy / max(rd.z, .2) * 46.; float st = h21(floor(g)); vec2 o = fract(g) - .5;
  c += step(.965, st) * exp(-dot(o, o) * 60.) * smoothstep(.1, .5, rd.y) * step(1.05, r) * (.5 + .5 * sin(uT * 2. + st * 400.)) * .9;
  return c;
}
vec3 shade(vec3 pos, vec3 n, vec2 cell, float ht, float t){
  float hs = h21(cell + 1.3); vec3 c1 = pal(hs * .9 + cell.x * .02);
  float s = H(hs * .7, abs(pos.z - gz) * .055);
  if (n.y > .5) return c1 * (.03 + .25 * s * s);
  float u = abs(n.x) > .5 ? pos.z : pos.x, px = t / min(uR.x, uR.y) * 1.6;
  float nx = 7. + floor(hs * 4.); vec2 w = vec2(u * nx, pos.y * 8.), wi = floor(w), wf = fract(w);
  float on = h21(wi + cell * 17.), lit = step(.5, on);
  float win = smoothstep(.12, .2, wf.x) * smoothstep(.88, .8, wf.x) * smoothstep(.2, .3, wf.y) * smoothstep(.85, .75, wf.y);
  float lod = smoothstep(.12, .03, px);
  // the lit floors climb with this building's note
  float lvl = pos.y / ht, meter = smoothstep(.1, -.05, lvl - (.25 + s));
  vec3 wc = mix(c1, vec3(1., .82, .6), step(.86, on) * .7);
  vec3 c = wc * mix(.2, win * lit, lod) * (.18 + 1.5 * meter * (.3 + s));
  float eu = min(fract(u), 1. - fract(u)) - .1;
  c += c1 * (exp(-max(ht - pos.y, 0.) * 34.) * (.5 + 2.4 * s) + .55 * exp(-abs(eu) * 40.) * lod * step(.55, hs) * (.3 + s));
  c += c1 * .012 + uB * .02 * abs(n.x);
  c *= .65 + .35 * abs(n.z);
  c += mix(uA, uB, hs) * .25 * exp(-pos.y * 3.5);
  return c;
}
vec3 fogged(vec3 c, float t, vec3 rd){ return mix(haze(vec3(rd.x, max(rd.y, 0.), rd.z)), c, exp(-t * t * .0035)); }
void main(){
  vec2 p = scr(); gz = uTr * 1.5;
  float port = step(uR.x, uR.y);
  vec3 ro = vec3(sin(uT * .21) * .4 * uMot, .78 + .22 * sin(uT * .13) * uMot + uDrop * .5 * uMot, gz);
  vec3 rd = normalize(vec3(p.x, p.y + .12 - .1 * port, 1.25));
  rd.xy = rot(sin(uT * .21 + 1.4) * .06 * uMot) * rd.xy;
  rd.xz = rot(-sin(uT * .11) * .1 * uMot) * rd.xz;
  float t, ht; vec3 n, col; vec2 cell;
  bool hit = city(ro, rd, 60, t, n, cell, ht);
  float tf = rd.y < 0. ? -ro.y / rd.y : 1e5;
  if (hit && t < tf) col = fogged(shade(ro + rd * t, n, cell, ht, t), t, rd);
  else if (tf < 60.){
    vec3 q = ro + rd * tf; vec2 w = q.xz;
    vec2 g = (vec2(vn(w * vec2(9., 3.)), vn(w * vec2(8., 3.) + 40.)) - .5) * .045 * (1. + 2. * uBass) / (1. + tf * .12);
    float pud = smoothstep(.35, .6, vn(w * 1.1));
    vec3 rf = normalize(vec3(rd.x + g.x, -rd.y + abs(g.y), rd.z)), r;
    float t2, h2; vec3 n2; vec2 c2;
    if (city(q + vec3(0, .001, 0), rf, 30, t2, n2, c2, h2)) r = fogged(shade(q + rf * t2, n2, c2, h2, tf + t2), tf + t2, rf); else r = sky(rf);
    float fr = .22 + .78 * pow(1. - rf.y, 5.);
    col = r * fr * mix(.55, 1.05, pud);
    float px = tf / min(uR.x, uR.y) * 1.6;
    if (abs(w.x) < 1.){
      float dash = smoothstep(.02 + px, .012, abs(w.x)) * step(.5, fract(w.y * 1.2)); col += vec3(1, .9, .75) * dash * .22 * exp(-tf * .12);
      for (int i = 0; i < 2; i++){                                 // light trails of the traffic
        float s = i == 0 ? 1. : -1., x = abs(w.x - s * .5) - .09;
        float z = fract(w.y * .11 - s * uT * .16 + float(i) * .37 + .5 * floor(uT * 0.));
        float tr = i == 0 ? smoothstep(.0, .02, z) * smoothstep(.55, .02, z) : smoothstep(.45, .98, z) * smoothstep(1., .98, z);
        col += (i == 0 ? mix(vec3(1, .12, .1), uA, .5) : mix(vec3(1), uC, .4)) * tr * exp(-abs(x) * (40. / (1. + px * 20.))) * 1.5;
      }
    }
    col += uA * .3 * exp(-abs(abs(w.x) - 1.) * 26.) * (.25 + H(.05, abs(w.y - gz) * .055) * 1.6);
    col = fogged(col, tf, rd);
  } else col = sky(rd);
  O = vec4(col, 1);
}`;

  const SPACE = FRAG + `
void main(){
  vec2 p = scr();
  vec2 q = p * .8 + vec2(uT * .01, 0.);
  float n = fbm(q * 1.6 + fbm(q * 2.2 + uT * .02) * 1.6), n2 = fbm(q * 2.4 - 7. + n);
  vec3 col = uB * .16 * n * n + uC * .16 * pow(n2, 3.) + uA * .05 * n * n2;
  for (int i = 0; i < 2; i++){ vec2 g = p * (22. + 24. * float(i)) + uT * .05 * float(i + 1); float h = h21(floor(g) + float(i) * 50.); vec2 o = fract(g) - .5 - (h22(floor(g)) - .5) * .5;
    col += step(.93, h) * exp(-dot(o, o) * 90.) * (.4 + .4 * sin(uT * (1. + h * 3.) + h * 99.)) * mix(vec3(1), pal(h * 7.), .5); }
  O = vec4(col, 1);
}`;
  const GALAXY_V = HEAD + `
out vec3 vC; out float vS;
uint pcg(uint v){ uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
void main(){
  uint k = uint(gl_VertexID); vec4 h; k = pcg(k); h.x = float(k & 0xffffffu) / 16777216.; k = pcg(k); h.y = float(k & 0xffffffu) / 16777216.;
  k = pcg(k); h.z = float(k & 0xffffffu) / 16777216.; k = pcg(k); h.w = float(k & 0xffffffu) / 16777216.;
  float r = .05 + 2.7 * pow(h.x, .75), arm = floor(h.y * 3.) / 3. * TAU;
  float spread = (pow(h.z, 2.2)) * (h.w > .5 ? 1. : -1.) * (.95 - .18 * r);
  float a = arm + log(r + .12) * 2.5 + spread - uT * .22 / (r * .5 + .45) - uTr * .06;
  float age = r * .42, w = H(.03, age), s = H(fract(h.w * 13.) * .9, age * .5);
  float thick = .3 * exp(-r * 1.8) + .045;
  float y = (fract(h.w * 57.) - .5) * 2.; y = y * y * y * thick;
  y += (w - .3) * .3 * smoothstep(.1, .9, r) * (.6 + .4 * sin(a * 2. + uT));        // kicks ripple outwards
  r *= 1. + .10 * w + uDrop * .4 * uMot * h.z;
  vec3 q = vec3(cos(a) * r, y, sin(a) * r);
  float yaw = uT * .05 * uMot, tilt = 1.02 + .2 * sin(uT * .09) * uMot - .12 * uDrop * uMot;
  float port = uR.y > uR.x ? 1. : 0.; tilt -= .28 * port;
  q.xz = rot(yaw) * q.xz; q.yz = rot(tilt - PI * .5) * q.yz;
  q.xy = rot(.35 + .5 * port) * q.xy;
  float z = q.z + 4.3; vec2 m = min(uR.x, uR.y) / uR;
  gl_Position = vec4(q.xy * 2.15 * m, 0., z); 
  float px = min(uR.x, uR.y) / 1080., big = step(.985, h.w);
  float size = (1.7 + 2.4 * h.z * h.z + big * 5. * (.6 + s)) * px * 4.3 / z;
  vS = size; gl_PointSize = max(size, 1.5);
  vec3 c = mix(mix(uA, uB, smoothstep(.5, 1.7, r + .4 * sin(h.w * 30.))), uC, smoothstep(1.5, 2.8, r) * .7);
  c = mix(c, vec3(1., .93, .85), exp(-r * 2.6) * .75 + big * .4);
  float tw = .7 + .3 * sin(uT * (2. + 5. * h.y) + h.z * 90.);
  vC = c * (.10 + .55 * s * s + .22 * w + .35 * exp(-r * 2.)) * tw * (1. + big * 1.5) * min(1., size / 1.5) * .9;
}`;
  const GALAXY_F = `#version 300 es
precision highp float; in vec3 vC; in float vS; out vec4 O;
void main(){ vec2 p = gl_PointCoord * 2. - 1.; float d = dot(p, p); if (d > 1.) discard; float k = exp(-d * 3.5) - .03; O = vec4(vC * max(k, 0.), 1.); }`;

  const GLASS = FRAG + `
vec3 cell(vec2 p, out vec2 id, out vec2 ctr){          // x: distance to the lead, y: to the centre
  vec2 n = floor(p), f = fract(p), mg, mr; float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){ vec2 g = vec2(i, j), o = h22(n + g) * .8 + .1; vec2 r = g + o - f; float d = dot(r, r); if (d < md){ md = d; mr = r; mg = g; } }
  float e = 8.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++){ vec2 g = mg + vec2(i, j), o = h22(n + g) * .8 + .1; vec2 r = g + o - f; if (dot(mr - r, mr - r) > 1e-5) e = min(e, dot(.5 * (mr + r), normalize(r - mr))); }
  id = n + mg; ctr = p + mr; return vec3(e, sqrt(md), 0.);
}
void main(){
  vec2 p = scr(); float r0 = length(p);
  float n = 5., sp = uTr * .035 * uMot + uT * .015;
  p = rot(sp + .25 * uDrop * uMot) * p;
  float r = length(p), a = atan(p.y, p.x), s = PI / n;
  a = mod(a, 2. * s); a = abs(a - s);
  vec2 q = vec2(cos(a), sin(a)) * r;
  float zoom = 1. - .05 * H(.03, r * .25) - .10 * uDrop * uMot;       // the window swells with the kick, from the middle out
  vec2 w = q * zoom + vec2(.16 * sin(uT * .11), .13 * cos(uT * .09)) + vec2(.35, .1);
  float ring = 3.6 + 1.4 * smoothstep(.9, .3, r);
  vec2 id, ctr; vec3 c = cell(w * ring, id, ctr);
  float px = 2. / min(uR.x, uR.y) * ring;
  float hh = h21(id), lead = smoothstep(.03, .03 + px * 1.5 + .008, c.x);
  // each pane takes its colour from the cover, made richer
  vec2 uv = fract(ctr / ring * .62 + .1 * vec2(sin(uT * .05), cos(uT * .04)));
  uv = abs(uv * 2. - 1.) ;
  vec3 g = cov(uv, 4.), fine = cov(fract(abs(mod(w * .62, 2.) - 1.)), 1.5);
  float l = lum(g); g = max(mix(vec3(l), g, 1.5), 0.); g = g / (l + .12) * (.12 + .5 * l);
  g = mix(g, pal(hh + id.x * .13) * .5, .42) * (.8 + .5 * fine / (.2 + lum(fine)) * .5);
  float wob = vn(w * 34. + hh * 50.) * .5 + vn(w * 11.) * .5;
  float v = H(fract(hh * 5.) * .85, r * .22), kick = H(.03, r * .3);
  // sunlight drifting behind the window
  vec2 sun = vec2(sin(uT * .23), cos(uT * .17)) * .55; float light = .5 + 1.3 * exp(-dot(scr() - sun, scr() - sun) * 1.1);
  vec3 col = g * light * (.45 + 1.8 * v * v + .40 * kick) * (.75 + .5 * wob) * (1. + .5 * smoothstep(.35, .0, c.x));
  col += pow(max(0., 1. - abs(c.x - .075 - .03 * wob) * 26.), 2.) * g * .8;            // bevel glint
  // lead with a thin silver highlight
  vec3 metal = vec3(.012) + (uA + .3) * .10 * smoothstep(.022, .0, abs(c.x - .012)) * (.4 + .6 * light);
  col = mix(metal, col, lead);
  // tracery rings
  for (int i = 0; i < 3; i++){ float R = .42 + .52 * float(i); float d = abs(r - R - .02 * cos(a * n * 2.) * float(i + 1)); float k = smoothstep(.02 + px * .3, .016, d);
    col = mix(col, vec3(.01) + mix(uA, uB, .4 * float(i)) * (.12 + 1.5 * H(.05 + .25 * float(i), 0.)) * smoothstep(.008, .0, d), k); }
  // the eye in the middle: the cover itself
  float eye = smoothstep(.285, .28, r0);
  if (eye > 0.) col = mix(col, cov(scr() / .56 + .5, 1.) * (.85 + .25 * uBass), eye);
  col = mix(col, uA * (.7 + 1.2 * uBass), smoothstep(.014, .004, abs(r0 - .29)));
  O = vec4(col, 1);
}`;

  const VINYL = FRAG + `
float gA, gD;
vec3 halo(vec2 q){                      // ring of light on the back wall, shaped by the spectrum
  float r = length(q), a = abs(atan(q.x, q.y)) / PI, v = H(a * .9, 0.), R = 1.32 + .3 * v * v;
  vec3 c = mix(uA, uB, a) * (.028 / (abs(r - R) + .018)) * (.45 + .9 * v);
  float n = 96., k = a * n; float bar = smoothstep(.34, .2, abs(fract(k) - .5)) * smoothstep(1.36, 1.38, r) * smoothstep(R + .12 + .5 * v, R + .05 + .3 * v, r);
  c += bar * mix(uB, uC, a) * .9 * v;
  return c + mix(uB, uA, .5) * .13 * exp(-r * r * .35);
}
vec3 room(vec3 ro, vec3 rd){
  float t = (3.2 - ro.z) / max(rd.z, .02); vec3 q = ro + rd * t; vec3 c = vec3(0);
  if (rd.z > .02) c = halo((q.xy - vec2(0, 1.12)) * .72) * exp(-max(0., t - 9.) * .05) + uB * .012;
  // beams from the lights above, in haze
  for (int i = 0; i < 6; i++){
    float k = float(i) - 2.5, s = sin(uT * .5 + k * 1.3) * .5 * mix(.4, 1., uMot);
    vec2 o = vec2(k * 1.1, 5.4), d = normalize(vec2(s - k * .1, -1.)), v = q.xy - o; float al = dot(v, d), off = abs(v.x * d.y - v.y * d.x);
    float wd = .05 + al * .11, b = exp(-off * off / (wd * wd)) * smoothstep(0., .6, al) * exp(-al * .28);
    c += pal(float(i) / 6.) * b * (.10 + .75 * H(.04 + .13 * float(i), .02)) * step(0., al);
  }
  return c;
}
vec4 thing(vec3 ro, vec3 rd, float blur){              // the cover and its record; w is 1 when hit
  float bob = .07 * sin(uT * .8) * uMot; ro.y -= 1.12 + bob;
  ro.xz = rot(gA) * ro.xz; rd.xz = rot(gA) * rd.xz;
  vec3 inv = 1. / (rd + vec3(1e-5)), b = vec3(1., 1., .035);
  vec3 o = ro + vec3(.33, 0, 0), k = abs(inv) * b, a1 = -inv * o - k, a2 = -inv * o + k;
  float tn = max(a1.x, max(a1.y, a1.z)), tf = min(a2.x, min(a2.y, a2.z));
  float td = (.0 - ro.z) * inv.z; vec3 dq = ro + rd * td - vec3(.33 + .22 * gD, 0, 0); float dr = length(dq.xy);
  vec4 res = vec4(0);
  float px = blur + 5. / min(uR.x, uR.y);
  if (td > 0. && dr < .95 + px && !(tn < tf && tn > 0. && tn < td)){
    float an = atan(dq.y, dq.x), gr = .5 + .5 * sin(dr * 330.) * smoothstep(.02, .004, px);
    vec3 rf = rd;                       // the sheen only needs x, which a flat mirror leaves alone (writing the full reflection crashes the D3D compiler)
    float base = .5 * sin(2. * an + rf.x * 7. + 1.2) + .5; float sh = pow(base, 14.) + .5 * pow(.5 + .5 * sin(2. * an - rf.x * 6. + 2.8), 22.);
    vec3 c = vec3(.012) + (.45 + .55 * gr) * sh * mix(uA, vec3(1), .35) * .75 + uB * .04 * gr;
    float band = H(1. - (dr - .33) / .6, 0.); c += mix(uC, uA, dr) * band * band * .55 * step(.34, dr) * (.4 + .6 * gr);
    float spin = -uTr * 1.6; vec2 l = rot(spin) * dq.xy;
    c = mix(c, cov(l / .64 + .5, 1.5 + blur * 30.) * .9, smoothstep(.31 + px, .31, dr));
    c *= smoothstep(.02, .03, dr); c += uA * .8 * smoothstep(.012, .0, abs(dr - .945));
    res = vec4(c, smoothstep(.95 + px, .95, dr));
  }
  if (tn < tf && tn > 0.){
    vec3 q = o + rd * tn; vec3 n = -sign(rd) * step(a1.yzx, a1) * step(a1.zxy, a1);
    vec3 c;
    if (abs(n.z) > .5){
      vec2 uv = q.xy * .5 + .5; if (n.z > 0.) uv.x = 1. - uv.x;
      c = cov(uv, .6 + blur * 40.) * 1.05;
      float sw = q.x + q.y * .6 + rd.x * 5. + sin(uT * .3) * 2.5; c += (.10 * exp(-sw * sw * 5.)) * vec3(1);           // moving gloss
    } else c = mix(uA, uB, q.y * .5 + .5) * (.9 + 1.1 * uBass);
    vec2 e = 1. - abs(q.xy); if (abs(n.z) > .5) c += uA * .5 * exp(-min(e.x, e.y) * 90.);
    res = vec4(c, 1.);
  }
  return res;
}
void main(){
  vec2 p = scr(); float port = step(uR.x, uR.y);
  gA = sin(uT * .32) * .55 * mix(.4, 1., uMot) + uDrop * uDrop * .5 * uMot; gD = .5 + .5 * sin(uT * .21);
  vec3 ro = vec3(sin(uT * .15) * .3 * uMot, 1.05, -5.4 + .25 * uDrop * uMot), rd = normalize(vec3(p.x, p.y + .02 + port * .0, mix(2.5, 2.35, port)));
  vec3 col;
  vec4 th = thing(ro, rd, 0.);
  float tf = -(ro.y + .12) / min(rd.y, -1e-4);
  if (rd.y < 0. && ro.z + rd.z * tf < 3.2){
    vec3 q = ro + rd * tf; float d = length(q.xz - vec2(0, .1));
    // rings on the water: one leaves for every kick
    float e = .06, w1 = H(.02, d * .5), w2 = H(.02, (d + e) * .5); vec2 dir = normalize(q.xz + 1e-4);
    vec2 g = dir * (w1 - w2) * .28 / (1. + d * .4) + (vec2(vn(q.xz * 5. + uT * .4), vn(q.xz * 5. + 30. - uT * .3)) - .5) * .022;
    vec3 rf = normalize(vec3(rd.x + g.x, -rd.y, rd.z + g.y)); vec3 rq = q; 
    vec3 r = room(rq, rf); vec4 t2 = thing(rq, rf, .012 + .01 * d); r = mix(r, t2.rgb, t2.a);
    float fr = .3 + .7 * pow(1. - rf.y, 4.);
    col = r * fr * .8 + uB * .008 + mix(uA, uC, .3) * abs(w1 - w2) * .7 * exp(-d * .5);
    col *= smoothstep(9., 2., d) * .75 + .25;
  } else col = room(ro, rd);
  col = mix(col, th.rgb, th.a);
  O = vec4(col, 1);
}`;

  const PEAK_SKY = FRAG + `
void main(){
  vec2 p = scr(); float port = step(uR.x, uR.y); vec2 s = p - vec2(0, .36 + .05 * port); float R = .62, r = length(s);
  float y = p.y;
  vec3 col = mix(mix(uA, uB, .45) * .34, uB * .025, smoothstep(-.1, 1.15, y));
  vec2 g = p * 34.; float h = h21(floor(g)); vec2 o = fract(g) - .5;
  col += step(.95, h) * exp(-dot(o, o) * 70.) * smoothstep(.1, .9, y) * (.5 + .5 * sin(uT * 1.7 + h * 300.)) * step(R + .02, r);
  float n = fbm(vec2(p.x * 1.4 + uT * .02, p.y * 3.)); col += uC * .13 * n * n * smoothstep(1.4, .1, abs(y - .4));
  col += mix(uA, uC, .3) * .38 * exp(-max(r - R, 0.) * 3.4) * (.8 + .3 * uBass);
  // the cover as the sun, sliced into bands that slide with the bass
  float k = smoothstep(R + .003, R - .004, r); float v = (s.y + R) / (2. * R);
  float band = fract(v * 11. - uT * .12), gap = mix(.62, -.1, smoothstep(.02, .62, v)); float cut = smoothstep(gap - .03, gap + .03, band);
  vec3 sun = cov(s / (2. * R) + .5, .5) * 1.1 + mix(uB, uA, v) * .28;
  col = mix(col, sun, k * cut);
  O = vec4(col, 1);
}`;
  const PEAK_V = HEAD + `
out vec3 vP; out float vH, vS;
const float NX = 150., NZ = 170.;
float hgt(vec2 q, float z){
  float x = abs(q.x), band = sat((x - .45) / 5.4), s = H(band * .82 + .02, z * .10);
  float rg = 1. - abs(vn(q * .8) * 2. - 1.), n = vn(q * 1.9 + 11.);
  float side = smoothstep(.35, 2.6, x);
  return side * (.35 + .9 * rg * rg + s * s * (3.0 + 1.2 * uDrop) * (.3 + .9 * rg * rg + .35 * n)) * (.75 + .25 * smoothstep(0., 6., z)) + .06 * H(.02, z * .1) * (1. - side);
}
void main(){
  int i = gl_VertexID / 6, v = gl_VertexID % 6; vec2 c = vec2(float(i % int(NX)), floor(float(i) / NX));
  c += vec2(v == 1 || v == 2 || v == 4 ? 1. : 0., v == 2 || v == 4 || v == 5 ? 1. : 0.);
  float cz = .17, tr = uTr * 1.5, z = (NZ - c.y) * cz - fract(tr / cz) * cz;         // far to near keeps the lines steady
  float wz = z + tr; wz = floor(wz / cz + .5) * cz;
  float x = (c.x - NX * .5) * .12;
  float y = hgt(vec2(x, wz), z);
  vP = vec3(x, y, z); vH = y; vS = H(sat((abs(x) - .45) / 5.4) * .82 + .02, z * .10);
  float cam = .95 + .12 * sin(uT * .2) * uMot + .3 * uDrop * uMot;
  vec3 q = vec3(x - sin(uT * .17) * .35 * uMot, y - cam, z);
  q.xy = rot(sin(uT * .17 + 1.2) * .05 * uMot) * q.xy;
  float port = uR.y > uR.x ? 1. : 0.;
  vec2 m = min(uR.x, uR.y) / uR; 
  gl_Position = vec4((q.xy * 1.35 + vec2(0., (-.02 - .02 * port) * z)) * m, (z - 1.) / 30. * z, max(z, .001));
  if (z < .12) gl_Position = vec4(0, 0, 2, 1);
}`;
  const PEAK_F = FRAG + `
in vec3 vP; in float vH, vS;
void main(){
  vec2 g = vec2(vP.x / .24, (vP.z + uTr * 1.5) / .34), w = fwidth(g) * 1.1; vec2 l = abs(fract(g - .5) - .5);
  vec2 k = smoothstep(w * 1.6 + .02, w * .3, l) * clamp(.35 / (w + .001), 0., 1.); float ln = max(k.x, k.y);
  vec3 n = normalize(cross(dFdx(vP), dFdy(vP))); if (n.y < 0.) n = -n;
  float hh = sat(vH / 3.4);
  vec3 c = mix(uB, uA, smoothstep(.0, .45, hh)); c = mix(c, uC, smoothstep(.45, 1., hh)); c = mix(c, vec3(1), .3 * smoothstep(.7, 1.2, hh));
  vec3 col = uB * .015 + c * .05 * (1. + hh * 3.) + c * .22 * pow(sat(dot(n, normalize(vec3(0., .35, 1.)))), 2.);   // light from the sun behind
  col += c * ln * (.32 + 2.2 * vS * vS + .5 * hh);
  float road = smoothstep(.55, .2, abs(vP.x)); 
  col += road * uC * (.05 + .7 * smoothstep(.05, .0, abs(abs(vP.x) - .42)) );
  col += road * mix(uA, vec3(1), .3) * .9 * H(.02, vP.z * .1) * exp(-abs(vP.x) * 16.) * .8;
  float f = exp(-vP.z * vP.z * .0028); col = mix(mix(uA, uB, .45) * .34, col, f);
  O = vec4(col, 1);
}`;

  const HOLE = FRAG + `
vec3 stars(vec3 d){
  vec3 c = vec3(0); vec2 q = vec2(atan(d.x, d.z) * 9., asin(clamp(d.y, -1., 1.)) * 14.);
  for (int i = 0; i < 2; i++){ vec2 g = q * (3. + 3. * float(i)); float h = h21(floor(g) + float(i) * 31.); vec2 o = fract(g) - .5 - (h22(floor(g)) - .5) * .5; c += step(.86, h) * exp(-dot(o, o) * 70.) * mix(vec3(1), pal(h * 9.), .5) * (.3 + h * .6); }
  float n = fbm(d.xy * 2.4 + d.z); return c * .8 + uB * .16 * n * n * n + uC * .1 * pow(fbm(d.yz * 3. + 5.), 3.);
}
void main(){
  vec2 p = scr(); float port = step(uR.x, uR.y);
  float el = .17 + .07 * sin(uT * .13) * uMot + .10 * uDrop * uMot, az = uT * .05 * uMot;
  vec3 ro = vec3(0, sin(el), -cos(el)) * (13.5 - 1.2 * uDrop * uMot), f = normalize(-ro), r = normalize(cross(vec3(0, 1, 0), f)), u = cross(f, r);
  p = rot(-.22 - .6 * port + .08 * sin(uT * .1) * uMot) * p;
  vec3 rd = normalize(p.x * r + p.y * u + 1.75 * f), q = ro, v = rd; vec3 hv = cross(q, v); float h2 = dot(hv, hv);
  vec3 col = vec3(0); float tr = 1., glow = 0.; bool in_ = false;
  float dith = h21(gl_FragCoord.xy); q += v * dith * .15;
  for (int i = 0; i < 110; i++){
    float r2 = dot(q, q), rr = sqrt(r2);
    if (rr < 1.){ in_ = true; break; }
    if (rr > 16. && dot(q, v) > 0.) break;
    float dt = clamp(rr * .11, .05, .9) * (rr < 3. ? .7 : 1.);
    v += -1.5 * h2 * q / (r2 * r2 * rr) * dt; vec3 nq = q + v * dt;
    glow += dt * exp(-abs(rr - 1.5) * 2.2) * .12;
    if (q.y * nq.y < 0.){
      vec3 c = mix(q, nq, q.y / (q.y - nq.y)); float R = length(c.xz);
      if (R > 2.3 && R < 8.2){
        float x = (R - 2.3) / 5.9, an = atan(c.z, c.x), om = 5.5 / pow(R, 1.5), s = H(x * .85, 0.), w = H(.03, x * 1.3);
        // two layers of swirl that fade over each other, so the gas shears forever without winding up
        float T = uTr * .5 + uT * .25, a0 = fract(T * .16), a1 = fract(T * .16 + .5); float d = 0.;
        for (int j = 0; j < 2; j++){ float ph = j == 0 ? a0 : a1, A = an + om * ph * 6.2; vec2 cs = vec2(cos(A), sin(A));
          float n = fbm(vec2(R * 2.6, 0.) + cs * (1.6 + R * .35) + float(j) * 9.); n = mix(n, fbm(vec2(R * 9., float(j) * 7.) + cs * .8), .45); d += n * (1. - abs(ph * 2. - 1.)); }
        d = smoothstep(.28, .78, d) * smoothstep(0., .06, x) * smoothstep(1., .45, x);
        vec3 vel = normalize(vec3(-c.z, 0, c.x)); float dop = 1. + .55 * dot(vel, -normalize(v)); dop = dop * dop * dop;
        vec3 cc = mix(mix(vec3(1., .92, .82), uA, smoothstep(0., .28, x)), mix(uB, uC, smoothstep(.6, 1., x)), smoothstep(.25, .75, x));
        vec3 e = cc * d * dop * (.55 + 2.0 * s * s + .8 * w) * (1.8 - 1.25 * x);
        col += tr * e; tr *= 1. - sat(d * .75);
      }
    }
    q = nq; if (tr < .02) break;
  }
  if (!in_) col += tr * stars(normalize(v));
  col += glow * mix(uA, vec3(1), .25) * .22 * (.7 + .5 * uBass);
  O = vec4(col, 1);
}`;

  const SILK = FRAG + `
float cloth(vec2 p){
  float t = uT * .16 + uTr * .09;
  vec2 q = p + .55 * vec2(sin(p.y * 1.3 + t * 1.1), cos(p.x * 1.1 - t));
  q += .32 * vec2(sin(q.y * 2.3 - t * 1.4 + 1.), cos(q.x * 2.1 + t * 1.2));
  float k = length(p) * .3, b = H(.03, k);
  q += (.10 + .12 * b) * vec2(sin(q.y * 4.6 + t * 2.), cos(q.x * 4.2 - t * 1.7));
  float h = sin(q.x * 2.2 + q.y * 1.4 + t) + .5 * sin(q.x * 3.7 - q.y * 3.1 - t * 1.3) + .28 * sin(q.y * 7.3 + q.x * 2. + t * 2.);
  // fine pleats that sing with the mids and highs
  h += .05 * sin(q.x * 21. + q.y * 9. + 3. * h) * (.35 + 1.6 * H(.3 + .3 * sin(q.x), k)) ;
  return h * (.17 + .05 * b + .05 * uDrop);
}
void main(){
  vec2 p = scr() * 1.05; p = rot(.5 + .06 * sin(uT * .1) * uMot) * p;
  float e = .006, h = cloth(p), hx = cloth(p + vec2(e, 0)), hy = cloth(p + vec2(0, e));
  vec3 n = normalize(vec3((h - hx) / e, (h - hy) / e, .62));
  vec3 L1 = normalize(vec3(sin(uT * .2) * .8, .7, .6)), L2 = normalize(vec3(-.8, cos(uT * .17) * .6, .5));
  float d1 = sat(dot(n, L1)), d2 = sat(dot(n, L2)), f = pow(1. - n.z, 2.);
  float x = h * 1.5 + p.x * .12 + p.y * .1 + uT * .015; vec3 base = pal(x);
  float v = H(fract(abs(h) * 1.6 + .05), length(p) * .3), age = H(.03, length(p) * .35);
  vec3 col = base * base * .05 + base * (.10 + .55 * d1 * d1) + mix(uB, uC, .5) * .35 * d2 * d2 * d2;
  float s1 = pow(sat(dot(n, normalize(L1 + vec3(0, 0, 1)))), 46.), s2 = pow(sat(dot(n, normalize(L2 + vec3(0, 0, 1)))), 24.);
  col += mix(base, vec3(1), .45) * (s1 * (.55 + 1.3 * age) + s2 * .25) + pal(x + .33) * f * (.25 + 1.3 * v * v);
  col *= .4 + .75 * smoothstep(-.3, .28, h);
  // a fine weave, only visible in the light
  col *= 1. + .10 * (vn(p * vec2(260., 40.)) - .5);
  O = vec4(col, 1);
}`;

  // kinds of pass: full-screen picture ("quad"), points and triangles made in the vertex shader
  const add = "add", depth = "depth";
  const SCENES = [
    { id: "tunnel", label: "Light tunnel", passes: [{ f: TUNNEL }] },
    { id: "chrome", label: "Liquid chrome", passes: [{ f: CHROME }] },
    { id: "city", label: "Neon city", passes: [{ f: CITY }] },
    { id: "galaxy", label: "Galaxy", passes: [{ f: SPACE }, { v: GALAXY_V, f: GALAXY_F, points: 150000, blend: add }] },
    { id: "glass", label: "Stained glass", passes: [{ f: GLASS }] },
    { id: "vinyl", label: "Record room", passes: [{ f: VINYL }] },
    { id: "peaks", label: "Sound peaks", passes: [{ f: PEAK_SKY }, { v: PEAK_V, f: PEAK_F, tris: 150 * 170 * 6, blend: depth }] },
    { id: "hole", label: "Black hole", passes: [{ f: HOLE }] },
    { id: "silk", label: "Silk", passes: [{ f: SILK }] },
  ];

  // ---------- finish ----------
  const POST = `#version 300 es
precision highp float; precision highp sampler2D; out vec4 O; uniform vec2 uR; uniform sampler2D uX, uY, uZ; uniform float uK, uT, uDrop, uGain; uniform vec3 uA, uB;
float lum(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }
// Very bright colours lean towards white, the way light does, instead of turning into flat neon.
vec3 tone(vec3 x){ x *= .92; float m = max(x.r, max(x.g, x.b)); x = mix(x, vec3(m), .30 * smoothstep(.35, 3.5, m)); return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
`;
  const DOWN = POST + `void main(){ vec2 h = .5 / vec2(textureSize(uX, 0)), u = gl_FragCoord.xy / uR; h *= 1.0;
  vec3 c = texture(uX, u).rgb * 4.; c += texture(uX, u - h * 2.).rgb + texture(uX, u + h * 2.).rgb + texture(uX, u + vec2(h.x, -h.y) * 2.).rgb + texture(uX, u - vec2(h.x, -h.y) * 2.).rgb;
  O = vec4(min(c / 8., vec3(uK)), 1); }`;
  const UP = POST + `void main(){ vec2 h = 1. / vec2(textureSize(uX, 0)), u = gl_FragCoord.xy / uR;
  vec3 c = texture(uX, u + vec2(-h.x, 0)).rgb + texture(uX, u + vec2(h.x, 0)).rgb + texture(uX, u + vec2(0, h.y)).rgb + texture(uX, u - vec2(0, h.y)).rgb;
  h *= .5; c += 2. * (texture(uX, u + h).rgb + texture(uX, u - h).rgb + texture(uX, u + vec2(h.x, -h.y)).rgb + texture(uX, u - vec2(h.x, -h.y)).rgb);
  O = vec4(mix(texture(uY, u).rgb, c / 12., uK), 1); }`;
  // Mean brightness of an 8 x 8 grid of areas, and its slow average (x). The finish keeps every area near its own average,
  // so no beat can turn into a flash whatever a scene does.
  const EYE = POST + `void main(){ vec2 c = floor(gl_FragCoord.xy); float s = 0.; for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) s += lum(tone(textureLod(uX, (c + (vec2(i, j) + .5) / 4.) / 8., 0.).rgb));
  s /= 16.; float o = texelFetch(uY, ivec2(c), 0).r; O = vec4(uK > .99 ? s : o + (s - o) * uK, s, 0, 1); }`;
  const BLEND = POST + `
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main(){ vec2 u = gl_FragCoord.xy / uR, p = (gl_FragCoord.xy * 2. - uR) / min(uR.x, uR.y);
  float n = vn(p * 2.2 + uT * .2) * .6 + vn(p * 5. - uT * .3) * .4, d = length(p) / length(uR / min(uR.x, uR.y));
  float m = d * .62 + n * .38, e = uK * 1.3 - .15, k = smoothstep(e + .12, e - .12, m), rim = exp(-abs(m - e) * 22.);
  vec2 q = u - .5; vec3 a = texture(uX, .5 + q * (1. - .16 * uK) + rim * q * .06).rgb, b = texture(uY, .5 + q * (1.12 - .12 * uK) - rim * q * .06).rgb;
  O = vec4(mix(a, b, k) + mix(uA, uB, n) * rim * .55 * sin(uK * 3.1416), 1); }`;
  const FINISH = POST + `
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){ vec2 u = gl_FragCoord.xy / uR, q = u - .5; float r = dot(q, q);
  vec2 ca = q * r * (.004 + .012 * uDrop);
  vec3 c = vec3(texture(uX, u + ca).r, texture(uX, u).g, texture(uX, u - ca).b), b = texture(uY, u).rgb;
  c = mix(c, b, .16) + b * .14;
  vec2 e = texture(uZ, u).rg; c *= clamp(e.r / max(e.g, .001), .0, 1.7) > 1. ? clamp((e.r * .88 - .006) / max(e.g, .001), 1., 1.7) : min(1., (e.r * 1.10 + .010) / max(e.g, .001));
  c *= uGain * (1. - r * .75);
  c = tone(c); float l = lum(c); c = mix(vec3(l), c, 1.08 + .14 * uDrop);
  c = pow(max(c, 0.), vec3(1. / 2.2)); c += (h12(gl_FragCoord.xy + fract(uT) * 91.) - .5) * .016;
  O = vec4(c, 1); }`;
  const COPY = POST + `void main(){ vec2 u = gl_FragCoord.xy / uR; O = vec4(mix(texture(uX, u).rgb, texture(uY, u).rgb, uK), 1); }`;

  const NAMES = ["uR", "uT", "uTr", "uBass", "uMid", "uTre", "uLev", "uKick", "uDrop", "uMot", "uHp", "uA", "uB", "uC", "uCov", "uHist", "uX", "uY", "uZ", "uK", "uGain"];
  const LEVELS = 6, TARGET_MS = 4.2;

  function create(canvas) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) return null;
    let G = null; // everything that lives on the graphics card; rebuilt after a context loss
    let W = 2, H = 2, scale = 1, cur = null, old = null, wanted = null, blend = 1, fade = 1, coverSrc = null, time = 0, gain = 0;
    const col = [new Float32Array([0.9, 0.08, 0.36]), new Float32Array([0.2, 0.1, 1]), new Float32Array([1, 0.5, 0.1])], goal = col.map((c) => c.slice());
    const row = new Float32Array(48), scales = {}, stats = { gpu: 0, cpu: 0, scale: 1, errors: [] };
    let head = 0, rowClock = 0;
    let from = { t: 0, d: 0 }, oldFrom = from; // clock and distance when each scene began, so the numbers stay small and exact

    function start(vs, fs) {
      const p = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); }
      gl.linkProgram(p);
      return { p, u: null, bad: false };
    }
    function done(q, wait) {
      if (q.u || q.bad) return !q.bad;
      if (!wait && G.par && !gl.getProgramParameter(q.p, G.par.COMPLETION_STATUS_KHR)) return false;
      if (!gl.getProgramParameter(q.p, gl.LINK_STATUS)) {
        q.bad = true;
        if (!gl.isContextLost()) { const m = gl.getAttachedShaders(q.p).map((s) => gl.getShaderInfoLog(s)).join("\n") + gl.getProgramInfoLog(q.p); stats.errors.push(m); console.warn("Stage picture failed: " + m); }
        return false;
      }
      q.u = {};
      for (const n of NAMES) q.u[n] = gl.getUniformLocation(q.p, n);
      return true;
    }
    function tex(w, h, internal, format, type, filter, wrapT) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT || gl.CLAMP_TO_EDGE);
      return t;
    }
    function target(w, h, withDepth) {
      const t = tex(w, h, G.fmt, 0, 0, gl.LINEAR), f = gl.createFramebuffer(); let z = null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      if (withDepth) { z = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); }
      return { t, f, w, h, z };
    }
    function drop(o) { if (o) { gl.deleteTexture(o.t); gl.deleteFramebuffer(o.f); if (o.z) gl.deleteRenderbuffer(o.z); } }

    function build() {
      G = { par: gl.getExtension("KHR_parallel_shader_compile"), timer: gl.getExtension("EXT_disjoint_timer_query_webgl2"), queries: [], scenes: {}, fmt: gl.RGBA8 };
      if (gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) G.fmt = gl.RGBA16F;
      gl.bindVertexArray((G.vao = gl.createVertexArray()));
      gl.disable(gl.DITHER);
      G.post = {}; for (const [k, f] of Object.entries({ down: DOWN, up: UP, eye: EYE, blend: BLEND, finish: FINISH, copy: COPY })) G.post[k] = start(QUAD, f);
      G.hist = tex(48, 128, gl.R16F, 0, 0, gl.LINEAR, gl.REPEAT);
      G.eyes = [target(8, 8), target(8, 8)]; G.eyeNew = true;
      G.cov = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, G.cov); gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, 512, 512);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      G.covF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, G.covF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G.cov, 0);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindTexture(gl.TEXTURE_2D, G.cov); gl.generateMipmap(gl.TEXTURE_2D);
      G.pics = [tex(512, 512, gl.RGBA8, 0, 0, gl.LINEAR), tex(512, 512, gl.RGBA8, 0, 0, gl.LINEAR)]; G.pic = 0;
      sizeTargets();
      if (coverSrc) upload(coverSrc);
      if (wanted) prepare(wanted);
    }
    function sizeTargets() {
      for (const o of [G.a, G.b, G.m].concat(G.mips || [], G.ups || [])) drop(o);
      const w = Math.max(16, Math.round(W * scale)), h = Math.max(16, Math.round(H * scale));
      G.a = target(w, h, true); G.b = G.m = null; G.mips = []; G.ups = [];
      for (let i = 1; i <= LEVELS; i++) G.mips.push(target(Math.max(2, w >> i), Math.max(2, h >> i)));
      for (let i = 1; i < LEVELS; i++) G.ups.push(target(Math.max(2, w >> i), Math.max(2, h >> i)));
      stats.scale = scale; stats.w = w; stats.h = h;
    }
    function prepare(id) {
      const s = SCENES.find((x) => x.id === id);
      if (s && !G.scenes[id]) G.scenes[id] = s.passes.map((p) => ({ ...start(p.v || QUAD, p.f), pass: p }));
      return G.scenes[id];
    }
    const ready = (id) => !!G && !!G.scenes[id] && G.scenes[id].every((q) => done(q));
    const failed = (id) => !!G && !!G.scenes[id] && G.scenes[id].some((q) => q.bad);
    function upload(src) {
      G.pic ^= 1;
      gl.bindTexture(gl.TEXTURE_2D, G.pics[G.pic]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 512, gl.RGBA, gl.UNSIGNED_BYTE, src);
      fade = 0;
    }

    function bind(unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); }
    function post(q, out, w, h, x, y, k, z) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, out); gl.viewport(0, 0, w, h);
      if (!done(q, true)) return;
      const u = q.u; gl.useProgram(q.p);
      bind(0, x); gl.uniform1i(u.uX, 0);
      if (y) { bind(1, y); gl.uniform1i(u.uY, 1); }
      if (z) { bind(2, z); gl.uniform1i(u.uZ, 2); }
      gl.uniform2f(u.uR, w, h); gl.uniform1f(u.uK, k || 0); gl.uniform1f(u.uT, time);
      gl.uniform1f(u.uDrop, post.drop || 0); gl.uniform1f(u.uGain, gain); gl.uniform3fv(u.uA, col[0]); gl.uniform3fv(u.uB, col[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function scene(id, out, a, start) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.f); gl.viewport(0, 0, out.w, out.h);
      for (const q of G.scenes[id]) {
        const u = q.u, p = q.pass; gl.useProgram(q.p);
        bind(0, G.cov); gl.uniform1i(u.uCov, 0); bind(1, G.hist); gl.uniform1i(u.uHist, 1);
        gl.uniform2f(u.uR, out.w, out.h); gl.uniform1f(u.uT, a.time - start.t); gl.uniform1f(u.uTr, a.travel - start.d);
        gl.uniform1f(u.uBass, a.bass); gl.uniform1f(u.uMid, a.mid); gl.uniform1f(u.uTre, a.treble); gl.uniform1f(u.uLev, a.level);
        gl.uniform1f(u.uKick, a.kick); gl.uniform1f(u.uDrop, a.drop); gl.uniform1f(u.uMot, a.motion); gl.uniform1f(u.uHp, (head - 1 + Math.min(1, rowClock * 30)) % 128);
        gl.uniform3fv(u.uA, col[0]); gl.uniform3fv(u.uB, col[1]); gl.uniform3fv(u.uC, col[2]);
        if (p.points) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.POINTS, 0, p.points); gl.disable(gl.BLEND); }
        else if (p.tris) { gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, p.tris); gl.disable(gl.DEPTH_TEST); }
        else gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    // Graphics-card time, read back a few frames later; the scene's resolution follows it.
    let slow = 0, sinceScale = 0;
    function timing(dt) {
      const T = G.timer;
      while (G.queries.length && gl.getQueryParameter(G.queries[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = G.queries.shift(), ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q);
        if (!gl.getParameter(T.GPU_DISJOINT_EXT) && ms < 200) stats.gpu = stats.gpu ? stats.gpu * 0.93 + ms * 0.07 : ms;
      }
      sinceScale += dt; slow = slow * 0.95 + dt * 0.05;
      if (sinceScale < 1.5 || blend < 1 || api.fixedScale) return;
      const cost = T ? stats.gpu : slow > 0.021 ? 7 : 3.5; let next = scale;
      if (cost > TARGET_MS * 1.15) next = scale * Math.max(0.75, Math.sqrt(TARGET_MS / cost)); else if (cost < TARGET_MS * 0.6 && scale < 1) next = scale * 1.12;
      next = Math.max(0.4, Math.min(1, Math.round(next * 20) / 20));
      if (next !== scale && cur) { scale = scales[cur] = next; sizeTargets(); stats.gpu = 0; }
      sinceScale = 0;
    }

    function frame(a, dt) {
      if (!G || gl.isContextLost()) return false;
      const t0 = performance.now(); time = (time + dt) % 1000;
      // bins into the history, 30 rows a second
      rowClock += dt; let n = 0;
      while (rowClock >= 1 / 30) {
        rowClock -= 1 / 30;
        if (n++ > 3) { rowClock = 0; break; }
        for (let i = 0; i < 48; i++) row[i] = Math.max(0, Math.min(1, a.bins[i]));
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.hist); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, head % 128, 48, 1, gl.RED, gl.FLOAT, row); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        head = (head + 1) % 128;
      }
      const ease = 1 - Math.exp(-dt * 1.6); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) col[i][j] += (goal[i][j] - col[i][j]) * ease;
      // next scene, once its picture is ready
      if (wanted && wanted !== cur && blend >= 1 && ready(wanted)) {
        old = cur; cur = wanted; oldFrom = from; from = { t: a.time, d: a.travel }; blend = old ? 0 : 1; sinceScale = 0; stats.gpu = 0;
        const s = old ? Math.min(scales[cur] || 1, scales[old] || 1) : scales[cur] || 1;
        if (s !== scale) { scale = s; sizeTargets(); }
      }
      if (!cur) return false;
      // After half an hour in one scene, melt into a fresh start of it.
      if (blend >= 1 && a.travel - from.d > api.restartAt) { old = cur; oldFrom = from; from = { t: a.time, d: a.travel }; blend = 0; }
      const T = G.timer, q = T && G.queries.length < 6 ? gl.createQuery() : null; if (q) gl.beginQuery(T.TIME_ELAPSED_EXT, q);
      if (fade < 1) {
        fade = Math.min(1, fade + dt / 1.1);
        post(G.post.copy, G.covF, 512, 512, G.pics[G.pic ^ 1], G.pics[G.pic], fade * fade * (3 - 2 * fade));
        bind(0, G.cov); gl.generateMipmap(gl.TEXTURE_2D);
      }
      gain += (1 - gain) * (1 - Math.exp(-dt * 2.2)); post.drop = a.drop;
      let pic = G.a; scene(cur, G.a, a, from);
      if (blend < 1) {
        if (!G.b) { G.b = target(G.a.w, G.a.h, true); G.m = target(G.a.w, G.a.h); }
        scene(old, G.b, a, oldFrom); blend = Math.min(1, blend + dt / 1.9);
        post(G.post.blend, G.m.f, G.m.w, G.m.h, G.b.t, G.a.t, blend * blend * (3 - 2 * blend)); pic = G.m;
        if (blend >= 1) { old = null; }
      }
      let src = pic.t; for (let i = 0; i < LEVELS; i++) { const m = G.mips[i]; post(G.post.down, m.f, m.w, m.h, src, null, i ? 100 : 9); src = m.t; }
      G.eyes.reverse(); post(G.post.eye, G.eyes[0].f, 8, 8, src, G.eyes[1].t, G.eyeNew ? 1 : 1 - Math.exp(-dt / 0.9)); G.eyeNew = false;
      for (let i = LEVELS - 2; i >= 0; i--) { const m = G.ups[i]; post(G.post.up, m.f, m.w, m.h, src, G.mips[i].t, 0.62); src = m.t; }
      post(G.post.finish, null, W, H, pic.t, src, 0, G.eyes[0].t);
      if (q) { gl.endQuery(T.TIME_ELAPSED_EXT); G.queries.push(q); }
      if (T) timing(dt); else timing(dt);
      stats.cpu = stats.cpu * 0.95 + (performance.now() - t0) * 0.05;
      return true;
    }

    const api = {
      stats, frame, ready, failed, fixedScale: false, restartAt: 3000,
      get scene() { return cur; }, get busy() { return blend < 1; }, get lost() { return !G || gl.isContextLost(); },
      prepare: (id) => { if (G) prepare(id); },
      setScene(id, now) { wanted = id; if (G) prepare(id); if (now) { cur = null; blend = 1; } },
      cover(src) { coverSrc = src; if (G) upload(src); },
      colors(list) { list.slice(0, 3).forEach((c, i) => goal[i].set(c)); },
      resize(w, h) { w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); if (w === W && h === H) return; W = canvas.width = w; H = canvas.height = h; if (G && !gl.isContextLost()) sizeTargets(); },
      setScale(s) { scale = s; api.fixedScale = true; sizeTargets(); stats.gpu = 0; },
      loseForTest: () => gl.getExtension("WEBGL_lose_context"),
      onLost: null, onBack: null,
      destroy() { const e = gl.getExtension("WEBGL_lose_context"); G = null; if (e) e.loseContext(); },
    };
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); G = null; cur = old = null; blend = 1; if (api.onLost) api.onLost(); });
    canvas.addEventListener("webglcontextrestored", () => { gain = 0; build(); if (api.onBack) api.onBack(); });
    build();
    return api;
  }
  return { create, SCENES: SCENES.map(({ id, label }) => ({ id, label })) };
})();
