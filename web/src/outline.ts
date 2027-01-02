import * as THREE from 'three';

/** how far the line stands off the field behind it; WCAG asks 3 of a graphic */
const CONTRAST = 3.6;

/**
 * One pixel around every solid thing, drawn over the finished frame: a thing is where the frame's alpha is full, so shades, room lines and the glow get none.
 * The line's grey comes from the field behind it. It fades out where the field is bright, there the dark things carry their own contrast.
 * draw() wants the frame just rendered still on the canvas.
 */
export function outliner(low: THREE.WebGLRenderer) {
  const size = new THREE.Vector2();
  let frame = new THREE.FramebufferTexture(1, 1);
  const u = { frame: { value: frame }, size: { value: size }, angle: { value: 0 }, grey: { value: [0, 0, 0, 0] }, shown: { value: 0 }, strength: { value: 1 } };
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
      // the field is #bg's css gradient: sRGB greys at 0, 40, 70 and 100%
      fragmentShader: `
        uniform sampler2D frame; uniform vec2 size; uniform float angle, shown, strength, grey[4];
        bool solid(ivec2 d) {
          ivec2 p = ivec2(gl_FragCoord.xy) + d;
          return p.x >= 0 && p.y >= 0 && p.x < int(size.x) && p.y < int(size.y) && texelFetch(frame, p, 0).a > .997;
        }
        void main() {
          if (solid(ivec2(0)) || !(solid(ivec2(1, 0)) || solid(ivec2(-1, 0)) || solid(ivec2(0, 1)) || solid(ivec2(0, -1)))) discard;
          vec2 dir = vec2(sin(angle), cos(angle));
          float t = dot(gl_FragCoord.xy - size / 2., dir) / dot(size, abs(dir)) + .5;
          float g = mix(mix(mix(grey[0], grey[1], clamp(t / .4, 0., 1.)), grey[2], clamp((t - .4) / .3, 0., 1.)), grey[3], clamp((t - .7) / .3, 0., 1.));
          float field = pow((g + .055) / 1.055, 2.4);
          float l = min(1., ${CONTRAST.toFixed(2)} * (field + .05) - .05);
          gl_FragColor = vec4(vec3(1.055 * pow(l, 1. / 2.4) - .055), shown * strength * (1. - smoothstep(.24, .32, field)));
        }`,
    }),
  );
  quad.frustumCulled = false;
  const scene = new THREE.Scene().add(quad), camera = new THREE.Camera();
  return {
    /** the css field: its angle in degrees, its four stops' lightness 0 to 1, how strong the line is on it */
    field(angle: number, grey: number[], strength: number) {
      u.strength.value = strength;
      u.angle.value = THREE.MathUtils.degToRad(angle);
      u.grey.value = grey;
    },
    draw(shown: number) {
      if (shown < 0.01) return;
      low.getDrawingBufferSize(size);
      if (frame.image.width !== size.x || frame.image.height !== size.y) {
        frame.dispose();
        u.frame.value = frame = new THREE.FramebufferTexture(size.x, size.y);
      }
      u.shown.value = shown;
      low.copyFramebufferToTexture(frame);
      low.autoClear = false;
      low.render(scene, camera);
      low.autoClear = true;
    },
  };
}
