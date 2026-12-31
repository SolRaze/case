// the Concrete look: the front page's things lie on one plane, seen from above, over blue cloud. Each is the cap of its own shaft: its outline runs straight
// down as a concrete block that sinks into the cloud. Every model is made of the same concrete; the pick lights up with its shaft. No outline, no glow: bright means lit
import * as THREE from 'three';
import theme from './theme';
export const concrete = theme.name === 'concrete';
/** tune here: brightness of the things, how much brighter the pick is, stage mm a shaft runs, stage mm the cloud lies under the plane */
const K = { thing: 1.15, pick: 1.1, long: 1500, cloud: 900 };
const M = 7, B = 18.6 * 0.0225; // M: scales the cloud. B: the concrete repeats on the things
let sd = 7;
const R = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
/** mottled concrete, 128 px, nearest filtered */
const slab = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 512;
  const x = cv.getContext('2d')!;
  const split = (a: number, b: number, w: number, h: number, n: number): void => {
    if (n && (w > 70 || h > 70 || R() < 0.82) && Math.max(w, h) > 18) {
      const k = 0.3 + 0.4 * R();
      if (w > h * (0.7 + R() * 0.6)) { split(a, b, w * k, h, n - 1); split(a + w * k, b, w * (1 - k), h, n - 1); }
      else { split(a, b, w, h * k, n - 1); split(a, b + h * k, w, h * (1 - k), n - 1); }
      return;
    }
    const v = (212 + R() * 34) | 0;
    x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(a, b, w, h);
    x.strokeStyle = 'rgba(120,120,130,.22)'; x.lineWidth = 1.2; x.strokeRect(a, b, w, h);
  };
  split(0, 0, 512, 512, 11);
  for (let i = 0; i < 9000; i++) { x.fillStyle = R() < 0.5 ? 'rgba(255,255,255,.10)' : 'rgba(90,95,115,.10)'; const q = 2 + R() * 7; x.fillRect(R() * 512, R() * 512, q, q); }
  const lo = document.createElement('canvas'); lo.width = lo.height = 128;
  lo.getContext('2d')!.drawImage(cv, 0, 0, 128, 128);
  const t = new THREE.CanvasTexture(lo); t.magFilter = THREE.NearestFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})();
const COOL = 'vec3(.74,.80,1.)';
const LIGHT = 'normalize(vec3(-.42,.5,.76))';
type Lit = { value: number };
/** a material turned to concrete; its own lightness stays, so lenses, paint and ports still read. lit is 1 on the pick; screen: the face toward local +z is a phone's screen */
export function pour(m: THREE.Material, lit: Lit = { value: 0 }, screen = false) {
  if (!(m instanceof THREE.MeshStandardMaterial) || m.userData.stone) return lit;
  m.userData.stone = true;
  const was = m.onBeforeCompile.bind(m), id = m.onBeforeCompile.toString();
  m.onBeforeCompile = (s, r) => {
    was(s, r);
    Object.assign(s.uniforms, { conc: { value: slab }, lit });
    s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vPs,vNs;\nvoid main() { vPs=position*length(modelMatrix[0].xyz);vNs=normal;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform sampler2D conc;uniform float lit;varying vec3 vPs,vNs;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
      { vec3 w=pow(abs(normalize(vNs)),vec3(6.));w/=w.x+w.y+w.z;vec3 q=vPs*${(1 / B).toFixed(2)};
        float tx=texture2D(conc,q.yz).r*w.x+texture2D(conc,q.xz).r*w.y+texture2D(conc,q.xy).r*w.z;
        float own=dot(diffuseColor.rgb,vec3(.3,.6,.1)),rim=1.,tone=mix(.5,1.1,smoothstep(.03,.2,own+dot(totalEmissiveRadiance,vec3(.33))));
        #ifdef USE_MAP
        tone=mix(.2,1.7,smoothstep(.03,.2,own));
        #endif
        ${screen ? 'if(vNs.z>.95)tone*=.05,rim=.25;' : ''}
        float f=max(dot(normalize(normal),${LIGHT}),0.);
        outgoingLight=${COOL}*tone*tx*(.055+.95*f*f)*${K.thing.toFixed(2)}*(1.+${K.pick.toFixed(2)}*lit)+vec3(.004,.014,.09)*rim*(1.-f); }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'stone' + screen + id;
  m.needsUpdate = true;
  return lit;
}
/** a whole model in concrete, its crease lines off */
export function stone(object: THREE.Object3D) {
  const lit: Lit = { value: 0 }, screen = !!object.children[0]?.userData.phone;
  object.traverse((o) => {
    if ((o as THREE.LineSegments).isLine) { o.visible = false; o.layers.disableAll(); return; }
    const own = (o as THREE.Mesh).material;
    for (const m of own ? [own].flat() : []) pour(m, lit, screen);
  });
  return lit;
}
const NOISE = `float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){return vn(p)*.5+vn(p*2.1)*.27+vn(p*4.3)*.15+vn(p*8.7)*.08;}`;

/** where a thing stands on an inner page, stage mm: middle of its foot, width, depth, how far it is in */
export type Foot = { x: number; y: number; z: number; w: number; d: number; pick: boolean; rise: number };
const POOL = 40;
/** a front thing's shaft: the thing's middle on the stage, its shape and how much of it is in */
export type Tower = { at: THREE.Vector3; pick: boolean; rise: number; shape: THREE.BufferGeometry; scale: number };
const CELL = 6; // mm, the shadow's grid, near one pixel of the 448 line picture
/** a colour's lightness as stone() weighs it, and the tone it gets there */
const toneOf = (c: THREE.Color, map: boolean) => { const k = THREE.MathUtils.smoothstep(c.r * 0.3 + c.g * 0.6 + c.b * 0.1, 0.03, 0.2); return map ? 0.2 + 1.5 * k : 0.5 + 0.6 * k; };
/** a texture's tones, read by uv, so the shaft goes on in the colours the thing ends in */
function toneMap(m: THREE.MeshStandardMaterial) {
  const cv = document.createElement('canvas'), N = (cv.width = cv.height = 256), x = cv.getContext('2d', { willReadFrequently: true })!, c = new THREE.Color();
  x.drawImage(m.map!.image as CanvasImageSource, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data, w = (v: number) => Math.min(N - 1, Math.floor((v - Math.floor(v)) * N));
  return (u: number, v: number) => { const i = (w(m.map!.flipY ? 1 - v : v) * N + w(u)) * 4; return toneOf(c.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace).multiply(m.color), true); };
}
/** a thing drawn on downward: under every bit of it a column starts at its underside. z over 0 is stage mm above its foot, -1 the shaft's end; turn puts the thing on the stage, k: stage mm in a holder unit.
 * userData: foot, its lowest point from the holder's middle, and tone, one for the whole shaft, so it reads as a block and not as streaks */
export function shadow(holder: THREE.Object3D, turn: THREE.Quaternion, k: number) {
  holder.updateMatrixWorld(true);
  const put = new THREE.Matrix4().compose(new THREE.Vector3(), turn, new THREE.Vector3(k, k, k)).multiply(holder.matrixWorld.clone().invert());
  const tris: number[] = [], v = new THREE.Vector3(), m = new THREE.Matrix4(); // x, y in cells, z in mm, tone
  holder.traverse((o) => {
    const mesh = o as THREE.Mesh, p = mesh.isMesh && mesh.geometry.attributes.position; if (!p || mesh.geometry.type === 'TubeGeometry') return; // the hanger's wire draws no shaft
    m.multiplyMatrices(put, mesh.matrixWorld);
    const ix = mesh.geometry.index, n = ix ? ix.count : p.count, uv = mesh.geometry.attributes.uv, mats = [mesh.material].flat() as THREE.MeshStandardMaterial[];
    const tones = mats.map((q) => (q.map?.image && uv ? toneMap(q) : ((t) => () => t)(q.color ? toneOf(q.color, false) : 1)));
    const groups = mats.length > 1 ? mesh.geometry.groups : [];
    for (let i = 0; i < n - (n % 3); i++) {
      const j = ix ? ix.getX(i) : i, tone = tones[groups.find((g) => i >= g.start && i < g.start + g.count)?.materialIndex ?? 0];
      v.fromBufferAttribute(p as THREE.BufferAttribute, j).applyMatrix4(m); tris.push(v.x / CELL, v.y / CELL, v.z, tone(uv ? uv.getX(j) : 0, uv ? uv.getY(j) : 0));
    }
  });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, foot = Infinity;
  for (let i = 0; i < tris.length; i += 4) { x0 = Math.min(x0, tris[i]); x1 = Math.max(x1, tris[i]); y0 = Math.min(y0, tris[i + 1]); y1 = Math.max(y1, tris[i + 1]); foot = Math.min(foot, tris[i + 2]); }
  x0 = Math.floor(x0) - 4; y0 = Math.floor(y0) - 4;
  const w = Math.ceil(x1) - x0 + 4, h = Math.ceil(y1) - y0 + 4, under = new Float32Array(w * h).fill(Infinity), tone = new Float32Array(w * h).fill(1);
  const mark = (x: number, y: number, z: number, t: number) => { const c = y * w + x; if (z < under[c]) { under[c] = z; tone[c] = t; } };
  for (let i = 0; i < tris.length; i += 12) {
    const ax = tris[i] - x0, ay = tris[i + 1] - y0, az = tris[i + 2] - foot, at = tris[i + 3], bx = tris[i + 4] - x0, by = tris[i + 5] - y0, bz = tris[i + 6] - foot, bt = tris[i + 7],
      cx = tris[i + 8] - x0, cy = tris[i + 9] - y0, cz = tris[i + 10] - foot, ct = tris[i + 11];
    mark(Math.floor(ax), Math.floor(ay), az, at); mark(Math.floor(bx), Math.floor(by), bz, bt); mark(Math.floor(cx), Math.floor(cy), cz, ct);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(area) < 1e-6) continue;
    for (let y = Math.floor(Math.min(ay, by, cy)); y <= Math.max(ay, by, cy); y++) for (let x = Math.floor(Math.min(ax, bx, cx)); x <= Math.max(ax, bx, cx); x++) {
      const X = x + 0.5, Y = y + 0.5, c = ((bx - ax) * (Y - ay) - (by - ay) * (X - ax)) / area, a = ((cx - bx) * (Y - by) - (cy - by) * (X - bx)) / area, b = 1 - a - c;
      if (a >= 0 && b >= 0 && c >= 0) mark(x, y, a * az + b * bz + c * cz, a * at + b * bt + c * ct);
    }
  }
  // a cell that only meets the thing's front takes the deepest start beside it, or the shaft would show on the face
  for (let pass = 0; pass < 3; pass++) {
    const was = under.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const c = y * w + x; if (was[c] === Infinity) continue;
      for (const n of [c - 1, c + 1, c - w, c + w]) under[c] = Math.min(under[c], was[n]);
    }
  }
  let sum = 0, cells = 0;
  under.forEach((z, i) => z < Infinity && ((sum += tone[i]), cells++));
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
    const c = y * w + x, z = under[c]; if (z === Infinity) continue;
    const next = [c - 1, c + 1, c - w, c + w], ends = next.map((n) => (under[n] === Infinity ? -1 : under[n]));
    if (!ends.some((e) => e < z - 0.5)) continue;
    let nx = 0, ny = 0; // the way out, over a few cells, so a slanted wall is not lit as steps
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (under[c + j * w + i] === Infinity) { nx += i; ny += j; }
    const l = Math.hypot(nx, ny);
    const at = [[[x, y], [x, y + 1]], [[x + 1, y], [x + 1, y + 1]], [[x, y], [x + 1, y]], [[x, y + 1], [x + 1, y + 1]]], out = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    ends.forEach((e, i) => {
      if (e >= z - 0.5) return;
      const b = pos.length / 3, n = l && e < 0 ? [nx / l, ny / l, 0] : [...out[i], 0], [p, q] = at[i];
      for (const [r, up] of [[p, z], [q, z], [q, e], [p, e]] as const) { pos.push(((r as number[])[0] + x0) * CELL, ((r as number[])[1] + y0) * CELL, up as number); nor.push(...n); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
  }
  const g = new THREE.BufferGeometry(); g.userData = { foot, tone: sum / (cells || 1) };
  return g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)).setIndex(idx);
}
/** the blue cloud every page stands in, the front things' shafts, and the skirt round an inner page's pick */
export function studio(scene: THREE.Scene) {
  const root = new THREE.Group(), t = { value: 0 }, dim = { value: 1 }, grow = { value: 0 };
  scene.add(root);
  const cloud = new THREE.Group(); cloud.position.z = -K.cloud; root.add(cloud); // under the front's plane, level with the lowest foot on the inner pages
  // cloud lies along the floor, up a back wall and up a side wall, thickest where they meet, nothing past the corner
  const FRONT = new THREE.Vector2(-3200, 3200), INNER = new THREE.Vector2(-4700, 4700), corner = { value: FRONT.clone() }; // the side wall's x, the back wall's y; the inner pages' phones stand further back
  for (const [face, off, g0] of [[0, -40, 1], [0, -260, 0.6], [1, 60, 1], [1, 420, 0.7], [2, 0, 1], [2, 260, 0.7]]) {
    const c = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), new THREE.ShaderMaterial({
      uniforms: { t, dim, corner, g: { value: g0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `uniform vec2 corner;varying vec3 w;void main(){vec2 p=position.xy;
        w=${['vec3(p,OFF)', 'vec3(p.x,corner.y+OFF,p.y)', 'vec3(corner.x-OFF,p)'][face].replace('OFF', `(${off.toFixed(1)})`)};
        gl_Position=projectionMatrix*modelViewMatrix*vec4(w,1.);}`,
      fragmentShader: NOISE + `uniform vec2 corner;uniform float t,g,dim;varying vec3 w;void main(){
        vec2 q=${['w.xy', 'w.xz', 'w.yz'][face]}/${(110 * M).toFixed(1)},p=q+g*7.;
        float c=smoothstep(.28,.85,fbm(p+vec2(t*.02,${face ? '-t*.012' : '0.'})+fbm(p*1.7-t*.016)*1.1));
        float X=w.x-corner.x${face === 2 ? `+${off.toFixed(1)}` : ''},Y=corner.y-w.y${face === 1 ? `+${off.toFixed(1)}` : ''},Z=w.z;
        float d=${[
          '(.3+.9*exp(-max(Y,0.)/520.)+.7*exp(-max(X,0.)/420.))*smoothstep(-260.,60.,X)*smoothstep(-260.,60.,Y)*exp(-max(abs(w.x)-1700.,0.)/900.)',
          '(.16+1.1*exp(-max(Z,0.)/430.)+.6*exp(-max(X,0.)/380.))*smoothstep(-260.,60.,X)*smoothstep(-300.,0.,Z)*exp(-max(Z-900.,0.)/900.)*exp(-max(abs(w.x)-1700.,0.)/900.)',
          '(.16+1.1*exp(-max(Z,0.)/430.)+.8*exp(-max(Y,0.)/380.))*smoothstep(-260.,60.,Y)*smoothstep(-300.,0.,Z)*exp(-max(Z-900.,0.)/900.)*exp(-max(Y-900.,0.)/500.)',
        ][face]};
        gl_FragColor=vec4(vec3(.007,.034,.27)*(c*c*1.5+.05)*d*g*dim*1.1,1.);
        #include <colorspace_fragment>
      }` }));
    c.frustumCulled = false; c.renderOrder = 1; cloud.add(c);
  }
  // the skirt: three beads round the pick, laid from the inside out, a light running on them
  const g = new THREE.PlaneGeometry(1, 1), size = new Float32Array(POOL * 2), on = new Float32Array(POOL * 2), glow = new Float32Array(POOL), m4 = new THREE.Matrix4();
  g.setAttribute('s', new THREE.InstancedBufferAttribute(size, 2)); g.setAttribute('o', new THREE.InstancedBufferAttribute(on, 2));
  const feet = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
    uniforms: { t, dim }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec2 s,o;varying vec2 p,h,k;void main(){p=position.xy*s;h=s*.5-110.;k=o;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform float t,dim;varying vec2 p,h,k;void main(){
      const float R=40.;vec2 a=abs(p)-h+R;float d=abs(length(max(a,0.))+min(max(a.x,a.y),0.)-R);
      float o=length(max(a,0.))+min(max(a.x,a.y),0.)-R,q=floor(o/26.+.5),b=abs(o-q*26.),in3=step(-.5,q)*step(q,2.5)*step(q,k.x*3.-.01);
      float r=fract(atan(p.y/h.y,p.x/h.x)/6.2832-t*(.2-.04*q)+q*.31),run=pow(r,5.)*smoothstep(1.,.96,r);
      vec3 f=(vec3(.2,.42,1.)*(1.-.28*q)+vec3(1.1)*run)*smoothstep(8.,4.,b)*in3+vec3(.02,.1,.9)*exp(-d/30.)*.45*k.x*smoothstep(90.,50.,o);
      gl_FragColor=vec4(f*k.y*dim,1.);
      #include <colorspace_fragment>
    }` }), POOL);
  feet.frustumCulled = false; feet.renderOrder = 2; root.add(feet);

  const shafts: { g: THREE.Group; col: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; pre: THREE.Mesh }[] = [];
  const shaftOf = (i: number) => shafts[i] ??= (() => {
    const g = new THREE.Group(), none = new THREE.BufferGeometry();
    // stone()'s light on the shaft: whole down to the thing's foot, gone from there
    const col = new THREE.Mesh(none, new THREE.ShaderMaterial({
      uniforms: { conc: { value: slab }, grow, L: { value: K.long }, k: { value: 1 }, tone: { value: 1 }, lit: { value: 0 }, a0: { value: 1 } }, transparent: true, side: THREE.DoubleSide,
      vertexShader: `uniform float L;varying vec3 n,w;void main(){n=normal;w=vec3(position.xy,position.z<0.?position.z*L:position.z);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(w,1.);}`,
      fragmentShader: `uniform sampler2D conc;uniform float grow,L,k,tone,lit,a0;varying vec3 n,w;void main(){
        float down=max(-w.z,0.)/L;if(down<1.-grow-.01)discard;
        vec3 q=w*k*${(1 / B).toFixed(2)};float tx=abs(n.x)>abs(n.y)?texture2D(conc,q.yz).r:texture2D(conc,q.xz).r;
        float side=.045+.4*pow(.5+.5*dot(normalize(n.xy),vec2(-.86,-.51)),1.5); // the light comes in from the left, so a block's two seen sides differ
        gl_FragColor=vec4(${COOL}*tone*tx*side*exp(-2.6*down)*(1.+${K.pick.toFixed(2)}*lit)*.8*mix(vec3(.82,.92,1.2),vec3(.5,.72,1.6),smoothstep(0.,.5,down))+vec3(.006,.035,.3)*down*(1.-down)*1.3,a0*(1.-smoothstep(.4,1.,down)));
        #include <colorspace_fragment>
      }` }));
    const ink = col.material, pre = new THREE.Mesh(none, new THREE.ShaderMaterial({ uniforms: ink.uniforms, vertexShader: ink.vertexShader, fragmentShader: ink.fragmentShader, transparent: true, side: THREE.DoubleSide, colorWrite: false }));
    g.add(pre, col); root.add(g);
    return { g, col, pre };
  })();
  /** every shaft on its thing, drawn from the back of the room to the front */
  function drop(at: Tower[], show: boolean, dt: number, still: boolean) {
    shafts.forEach((s) => (s.g.visible = false));
    if (show) at.map((_, i) => i).filter((i) => at[i]).sort((a, b) => at[b].at.y - at[a].at.y).forEach((i, rank) => {
      const s = at[i], { g, col, pre } = shaftOf(i), u = col.material.uniforms;
      g.visible = s.rise > 0.01; g.scale.setScalar(s.scale);
      g.position.copy(s.at).z += s.shape.userData.foot * s.scale;
      pre.geometry = col.geometry = s.shape; pre.renderOrder = 2 + rank * 0.02; col.renderOrder = pre.renderOrder + 0.01;
      u.k.value = root.scale.x; u.tone.value = s.shape.userData.tone; u.a0.value = s.rise; u.lit.value += ((s.pick ? 1 : 0) - u.lit.value) * (still ? 1 : 1 - Math.exp(-7 * dt));
    });
  }
  /** open: 0 no shaft yet, 1 all of them */
  function step(at: Foot[], dt: number, still: boolean, now: number, front: boolean, open: number, light: number) {
    dim.value += (light - dim.value) * (1 - Math.exp(-6 * dt)); t.value = still ? 0 : now; grow.value = still ? 1 : open;
    corner.value.lerp(front ? FRONT : INNER, still ? 1 : 1 - Math.exp(-4 * dt));
    let low = 0; for (const s of at) if (s) low = Math.min(low, s.z);
    if (front) low = -K.cloud;
    cloud.position.z += (low - cloud.position.z) * (still ? 1 : 1 - Math.exp(-5 * dt));
    for (let i = 0; i < POOL; i++) {
      const s = at[i];
      if (!s) { on[i * 2 + 1] = 0; glow[i] = 0; feet.setMatrixAt(i, m4.makeScale(0, 0, 0)); continue; }
      glow[i] += ((s.pick ? 1 : 0) - glow[i]) * (still ? 1 : 1 - Math.exp(-7 * dt));
      size[i * 2] = s.w + 290; size[i * 2 + 1] = s.d + 290; on[i * 2] = glow[i]; on[i * 2 + 1] = s.rise;
      feet.setMatrixAt(i, m4.makeScale(s.w + 290, s.d + 290, 1).setPosition(s.x, s.y, s.z + 3));
    }
    feet.instanceMatrix.needsUpdate = g.attributes.s.needsUpdate = g.attributes.o.needsUpdate = true;
  }
  return { root, drop, step };
}
