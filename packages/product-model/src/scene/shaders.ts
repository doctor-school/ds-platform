/**
 * The light of the scene. The light of a place is baked into the colour of its
 * vertices; the ground, the way and the particles count theirs here, by the
 * same formula, and take the shadows from one map seen from above.
 */

const LIGHT = `
  const vec3 L = vec3(.336, .689, -.643); // where the sun stands
  vec3 enc(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
  vec3 dec(vec3 c){ return pow(c, vec3(2.2)); }
  float grain(){ return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.; }
  vec3 light(vec3 n){ return vec3(.80, .90, 1.) * .66 * (.55 + .45 * n.y) + vec3(1., .96, .90) * .6366 * max(dot(n, vec3(-L.x, L.y, -L.z)), 0.); }
  uniform sampler2D uSh; uniform vec4 uBox;
  vec3 shade(vec3 p){
    vec2 q = (p.xz + vec2(.49, -.93) * p.y - uBox.xy) / uBox.zw;
    vec3 s = texture2D(uSh, vec2(q.x, 1. - q.y)).rgb;
    return s * s;
  }
  uniform vec3 uCam;
  vec3 gloss(vec3 n, vec3 w, float g){
    vec3 v = normalize(uCam - w), r = reflect(-v, n);
    float f = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
    vec3 env = mix(vec3(.03, .15, .62), vec3(.85, .93, 1.), smoothstep(-.15, .75, r.y));
    float h = max(dot(r, vec3(-L.x, L.y, -L.z)), 0.);
    return g > 1.5 ? env * f * 1.15 + vec3(1., .97, .92) * (pow(h, 220.) * 1.3 + pow(h, 26.) * .10)
      : g > .5 ? env * f * .35 : vec3(0.);
  }
`;

export const PART_VERTEX = `
  attribute vec3 tint; attribute float gl;
  varying vec3 vC, vN, vW; varying float vG;
  void main(){
    vC = tint; vG = gl; mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec4 w = m * vec4(position, 1.);
    vW = w.xyz; vN = mat3(m) * normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

/** `uCell` marks the particles: they move, so they take the shadow map. */
export const PART_FRAGMENT = `${LIGHT}
  uniform float uDim, uCell; uniform vec3 uGround;
  varying vec3 vC, vN, vW; varying float vG;
  void main(){
    vec3 n = normalize(vN), c = dec(vC);
    if (uCell > .5) c *= mix(vec3(1.), max(shade(vec3(vW.x, .3, vW.z)), vec3(.52, .58, .68)), .8);
    gl_FragColor = vec4(mix(enc(c + gloss(n, vW, vG)), uGround, uDim) + grain(), 1.);
  }`;

export const GLASS_VERTEX = `
  varying vec3 vN, vW;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.);
    vW = w.xyz; vN = normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

export const GLASS_FRAGMENT = `
  uniform vec3 uCam; uniform float uDim;
  varying vec3 vN, vW;
  void main(){
    float f = pow(1. - abs(dot(normalize(vN), normalize(uCam - vW))), 2.2);
    gl_FragColor = vec4(vec3(.93, .97, 1.), (.07 + .62 * f) * (1. - uDim));
  }`;

export const FLOOR_VERTEX = `
  attribute float ao;
  varying vec3 vW, vN; varying float vA;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.);
    vW = w.xyz; vN = normal; vA = ao;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

export const GROUND_FRAGMENT = `${LIGHT}
  uniform vec3 uA, uB; uniform vec4 uGlow;
  varying vec3 vW;
  void main(){
    float t = max(0., 1. - length((vW.xz - uGlow.xy) / uGlow.zw));
    vec3 a = mix(uA, uB, t * t);
    gl_FragColor = vec4(enc(a * light(vec3(0., 1., 0.)) * (1. + .10 * t) * shade(vec3(vW.x, 0., vW.z))) + grain(), 1.);
  }`;

export const WAY_FRAGMENT = `${LIGHT}
  uniform vec3 uA;
  varying vec3 vW, vN; varying float vA;
  void main(){
    vec3 s = max(shade(vW), vec3(.52, .58, .68));
    gl_FragColor = vec4(enc(uA * light(normalize(vN)) * vA * mix(vec3(1.), s, .85)) + grain(), 1.);
  }`;
