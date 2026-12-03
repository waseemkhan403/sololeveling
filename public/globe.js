/* The world map: a rotatable 3D fantasy planet (Three.js) with one teleporter destination per subject.
   Transitions (fly-to, warp dive into a world, pull-out back to the globe, teleport arcs) use GSAP.
   app.js talks to this file only through window.Globe, and this file calls back through window.QuestApp:
     Globe.update(worlds)        latest names / progress for the labels and beacons
     Globe.setVisible(bool)      shown only on the map view (the render loop sleeps otherwise)
     Globe.enter(id)             fly to a world and dive into it, then QuestApp.openWorld(id)
     Globe.exit(id)              leave a world page back to the globe (QuestApp.goMap())
     Globe.teleport(from, to)    beam from one world to another across the globe, then dive in
   The planet is baked once on the GPU from noise, so nothing is downloaded and it looks the same everywhere. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const gsap = window.gsap;
const stage = document.getElementById("globe-stage");
const fx = document.getElementById("fx");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const D = (s) => (reduce ? Math.min(s, 0.25) : s); // shorter animations when the device asks for less motion

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
} catch (e) {
  window.Globe = { failed: true };
  window.dispatchEvent(new Event("globe-ready"));
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setClearColor(0x000000, 0);
const canvas = renderer.domElement;
canvas.className = "gl-canvas";
stage.appendChild(canvas);
const labelLayer = document.createElement("div");
labelLayer.className = "gl-labels";
stage.appendChild(labelLayer);
const card = document.createElement("div");
card.className = "gl-card";
card.hidden = true;
stage.appendChild(card);
const hint = document.createElement("div");
hint.className = "gl-hint";
hint.innerHTML = `<span>Drag to turn the world · pinch or scroll to zoom · tap a destination</span>
  <span class="gl-legend"><i style="--c:#e3b04b"></i>Prelims <i style="--c:#74a9ff"></i>Mains <i style="--c:#b48cff"></i>Optional</span>`;
stage.appendChild(hint);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 400);
camera.position.set(0.9, 0.9, 3.1).setLength(3.0);
scene.add(camera);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, {
  enableDamping: true, dampingFactor: 0.07, enablePan: false, rotateSpeed: 0.45, zoomSpeed: 0.8,
  minDistance: 1.5, maxDistance: 5, autoRotate: !reduce, autoRotateSpeed: 0.35,
});
let idleTimer = 0;
controls.addEventListener("start", () => { controls.autoRotate = false; clearTimeout(idleTimer); deselectSoon(); });
controls.addEventListener("end", () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!selected && !reduce) controls.autoRotate = true; }, 9000); });

// light rides with the camera, so the side she looks at is always lit (moon from the upper left)
scene.add(new THREE.HemisphereLight(0xbcd0ff, 0x1a1030, 1.1));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
sun.position.set(-2, 1.6, 2.2);
camera.add(sun);

/* ---------- planet: baked on the GPU from 3D noise ---------- */
const N_MAX = 32;
const poiDirs = []; // filled in update(); one direction per world, in map order
function fibDirs(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const y = (1 - ((i + 0.5) / n) * 2) * 0.72, r = Math.sqrt(1 - y * y), th = i * 2.399963 + 0.9;
    out.push(new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r).normalize());
  }
  return out;
}

const NOISE = /* glsl */ `
  vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;} vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
  vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);} vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
  float snoise(vec3 v){
    const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
    vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
    vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
    vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy; i=mod289(i);
    vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
    float n_=.142857142857; vec3 ns=n_*D.wyz-D.xzx; vec4 j=p-49.*floor(p*ns.z*ns.z);
    vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_); vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
    vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw); vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
    vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
    vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
    vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3))); p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
    vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m=m*m;
    return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
  }
  float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<6;i++){ s+=a*snoise(p); p=p*2.03+vec3(1.7,9.2,3.3); a*=.5; } return s; }
`;
const bakeMat = new THREE.ShaderMaterial({
  uniforms: { mode: { value: 0 }, pois: { value: Array.from({ length: N_MAX }, () => new THREE.Vector3()) }, count: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
  fragmentShader: /* glsl */ `
    precision highp float; varying vec2 vUv; uniform int mode; uniform vec3 pois[${N_MAX}]; uniform int count;
    ${NOISE}
    const float PI=3.14159265;
    float heightAt(vec3 p){
      float h = fbm(p*1.35+vec3(4.1,1.3,7.7))*0.9 + fbm(p*5.0+vec3(2.,8.,1.))*0.12;
      for(int i=0;i<${N_MAX};i++){ if(i>=count) break; float d=distance(p,pois[i]); h+=0.42*exp(-d*d/0.028); }
      return h-0.1;
    }
    void main(){
      float phi=vUv.x*2.*PI, th=(1.-vUv.y)*PI;
      vec3 p=vec3(-cos(phi)*sin(th), cos(th), sin(phi)*sin(th)); // same mapping as THREE.SphereGeometry
      float h=heightAt(p);
      float lat=asin(clamp(p.y,-1.,1.)), lon=atan(p.z,p.x);
      float ice=smoothstep(.93,.97,abs(p.y)+fbm(p*6.)*.05);
      if(mode==1){ // r: height for bump, g: roughness (sea shiny, land matte)
        float hh = h<0. ? 0.42 : 0.45+h*1.4;
        gl_FragColor=vec4(clamp(hh,0.,1.), h<0. ? mix(.5,.85,ice) : .92, 0., 1.); return;
      }
      if(mode==2){ // clouds
        float c=fbm(p*2.6+vec3(11.,3.,5.))+fbm(p*9.+vec3(1.,2.,3.))*.25;
        float a=smoothstep(.12,.55,c)*.85;
        gl_FragColor=vec4(1.,1.,1.,a); return;
      }
      vec3 col;
      if(h<0.){
        float t=clamp(-h*2.6,0.,1.);
        col=mix(vec3(.12,.47,.60), vec3(.035,.10,.25), pow(t,.7));
        col+=vec3(.25,.45,.5)*smoothstep(-.035,0.,h)*.5; // bright shallows at the coast
        // faint golden chart lines over the sea, every 15 degrees
        float gl=max(1.-abs(fract(lat/(PI/12.)+.5)-.5)*90., 1.-abs(fract(lon/(PI/12.)+.5)-.5)*90.);
        col=mix(col, vec3(.95,.75,.35), clamp(gl,0.,1.)*.16*(1.-t*.4));
      } else {
        float m=fbm(p*3.1+vec3(5.,5.,5.)); // moisture: deserts vs forests
        vec3 sand=vec3(.80,.71,.48), grass=vec3(.33,.58,.28), forest=vec3(.15,.38,.20), dry=vec3(.66,.55,.33),
             hill=vec3(.45,.39,.27), rock=vec3(.50,.48,.47), snow=vec3(.95,.96,1.);
        vec3 low=mix(mix(grass,forest,smoothstep(-.1,.35,m)), dry, smoothstep(.15,-.35,m));
        col=mix(sand, low, smoothstep(.0,.035,h));
        col=mix(col, hill, smoothstep(.22,.38,h));
        col=mix(col, rock, smoothstep(.36,.5,h));
        col=mix(col, snow, smoothstep(.5,.6,h));
        col*=.9+fbm(p*24.)*.22; // texture
        // gentle contour lines, like an old map
        float cl=abs(fract(h*14.)-.5); col*=1.-smoothstep(.06,.0,cl)*.12;
      }
      col=mix(col, vec3(.88,.93,1.), ice);
      gl_FragColor=vec4(col,1.);
    }`,
  depthTest: false, depthWrite: false,
});
const bakeScene = new THREE.Scene();
bakeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat));
const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const maxAniso = renderer.capabilities.getMaxAnisotropy();
const mkTarget = (w, h) => {
  const t = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  t.texture.anisotropy = maxAniso;
  t.texture.wrapS = THREE.RepeatWrapping;
  return t;
};
const big = renderer.capabilities.maxTextureSize >= 4096 && Math.min(screen.width, screen.height) > 700;
const colorRT = mkTarget(big ? 4096 : 2048, big ? 2048 : 1024), reliefRT = mkTarget(2048, 1024), cloudRT = mkTarget(2048, 1024);
colorRT.texture.colorSpace = THREE.SRGBColorSpace;
function bake() {
  bakeMat.uniforms.count.value = poiDirs.length;
  poiDirs.forEach((d, i) => bakeMat.uniforms.pois.value[i].copy(d));
  for (const [mode, rt] of [[0, colorRT], [1, reliefRT], [2, cloudRT]]) {
    bakeMat.uniforms.mode.value = mode;
    renderer.setRenderTarget(rt);
    renderer.render(bakeScene, bakeCam);
  }
  renderer.setRenderTarget(null);
}

const planet = new THREE.Mesh(
  new THREE.SphereGeometry(1, 160, 110),
  new THREE.MeshStandardMaterial({ map: colorRT.texture, bumpMap: reliefRT.texture, bumpScale: 6, roughnessMap: reliefRT.texture, roughness: 1, metalness: 0 }),
);
scene.add(planet);
const clouds = new THREE.Mesh(
  new THREE.SphereGeometry(1.018, 96, 64),
  new THREE.MeshStandardMaterial({ map: cloudRT.texture, transparent: true, opacity: 0.42, depthWrite: false, roughness: 1 }),
);
scene.add(clouds);

// pure added light that leaves the canvas transparent, so the page's night sky shows through the glow
const ADD = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
const glowVert = `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`;
const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.14, 96, 64), new THREE.ShaderMaterial({
  vertexShader: glowVert,
  fragmentShader: `varying vec3 vN; varying vec3 vV; void main(){ float i=pow(clamp(.6-dot(vN,vV),0.,2.),6.); gl_FragColor=vec4(vec3(.35,.6,1.)*i*.55, 1.); }`,
  side: THREE.BackSide, ...ADD, transparent: true, depthWrite: false,
}));
scene.add(atmosphere);
const rim = new THREE.Mesh(new THREE.SphereGeometry(1.004, 96, 64), new THREE.ShaderMaterial({
  vertexShader: glowVert,
  fragmentShader: `varying vec3 vN; varying vec3 vV; void main(){ float i=pow(1.-max(dot(vN,vV),0.),4.); gl_FragColor=vec4(vec3(.45,.7,1.)*i*.6, 1.); }`,
  ...ADD, transparent: true, depthWrite: false,
}));
scene.add(rim);

// stars
{
  const n = 3500, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 120);
    pos.set([v.x, v.y, v.z], i * 3);
    c.setHSL(0.55 + Math.random() * 0.2, 0.5, 0.65 + Math.random() * 0.35).toArray(col, i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.9, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, map: dotTexture() })));
}
function dotTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "#fff"); g.addColorStop(0.25, "rgba(255,255,255,.75)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const dotTex = dotTexture();

/* ---------- destinations (teleporter pads) ---------- */
const beamMat = (color) => new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color(color) }, power: { value: 1 }, time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform vec3 color; uniform float power; uniform float time; varying vec2 vUv;
    void main(){ float a=pow(1.-vUv.y,1.6)*(.55+.45*sin(vUv.y*40.-time*6.)*.5+.25); gl_FragColor=vec4(color*a*power*1.6, 1.); }`,
  transparent: true, ...ADD, depthWrite: false, side: THREE.DoubleSide,
});
const padGeo = new THREE.CylinderGeometry(0.03, 0.036, 0.008, 32);
const ringGeo = new THREE.RingGeometry(0.036, 0.046, 48).rotateX(-Math.PI / 2);
const beamGeo = new THREE.CylinderGeometry(0.005, 0.016, 0.17, 20, 1, true).translate(0, 0.085, 0);
const gemGeo = new THREE.OctahedronGeometry(0.014);
const hitGeo = new THREE.SphereGeometry(0.075, 8, 6);
const pois = new Map(); // id -> { group, dir, ring, beam, gem, hit, label, data }
const UP = new THREE.Vector3(0, 1, 0);
let worldList = [];

function makePoi(w, dir) {
  const g = new THREE.Group();
  g.position.copy(dir);
  g.quaternion.setFromUnitVectors(UP, dir);
  const pad = new THREE.Mesh(padGeo, new THREE.MeshStandardMaterial({ color: 0x8a93b8, emissive: w.exam.color, emissiveIntensity: 0.25, metalness: 0.6, roughness: 0.35 }));
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: w.exam.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.position.y = 0.006;
  const beam = new THREE.Mesh(beamGeo, beamMat(w.exam.color));
  const gem = new THREE.Mesh(gemGeo, new THREE.MeshStandardMaterial({ color: w.exam.color, emissive: w.exam.color, emissiveIntensity: 1.4, metalness: 0.3, roughness: 0.2 }));
  gem.position.y = 0.05;
  const hit = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 0.05;
  hit.userData.id = w.id;
  g.add(pad, ring, beam, gem, hit);
  scene.add(g);
  const label = document.createElement("button");
  label.className = "gl-poi";
  label.dataset.id = w.id;
  labelLayer.appendChild(label);
  return { group: g, dir, ring, beam, gem, hit, label, phase: Math.random() * 6 };
}

function update(worlds) {
  worldList = worlds;
  const dirs = fibDirs(worlds.length);
  const changed = worlds.length !== poiDirs.length || worlds.some((w, i) => !pois.has(w.id) || !pois.get(w.id).dir.equals(dirs[i]));
  if (changed) {
    for (const p of pois.values()) { scene.remove(p.group); p.label.remove(); }
    pois.clear();
    poiDirs.length = 0;
    worlds.forEach((w, i) => { poiDirs.push(dirs[i]); pois.set(w.id, makePoi(w, dirs[i])); });
    bake();
  }
  for (const w of worlds) {
    const p = pois.get(w.id);
    p.data = w;
    const color = w.done ? "#f7d98b" : w.exam.color;
    p.beam.material.uniforms.color.value.set(color);
    p.ring.material.color.set(color);
    p.gem.material.color.set(color); p.gem.material.emissive.set(color);
    p.power = w.active ? 1.5 : w.done ? 1.3 : w.started ? 1 : 0.55;
    p.beam.scale.y = w.active ? 1.4 : w.done ? 1.25 : 1;
    p.label.style.setProperty("--ex", w.exam.color);
    p.label.className = `gl-poi ${w.active ? "active" : ""} ${w.done ? "done" : ""} ${selected === w.id ? "sel" : ""}`;
    p.label.setAttribute("aria-label", `${w.name}, ${w.exam.name}, ${w.pctText}`);
    p.label.innerHTML = `${w.active ? `<em class="gl-flag">⚑ Current</em>` : ""}
      <span class="gl-ic">${w.icon}</span><span class="gl-tx"><b>${esc(w.name)}</b><small>${w.done ? "✦ Conquered" : w.pctText}</small></span>
      <i class="gl-ex">${w.exam.letter}</i><i class="gl-bar"><i style="width:${Math.round(w.pct * 100)}%"></i></i>`;
  }
  if (selected) showCard(selected);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- picking ---------- */
let selected = null;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let down = null;
canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener("pointerup", (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || busy) return;
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects([planet, ...[...pois.values()].map((p) => p.hit)]);
  const id = hits[0]?.object.userData.id;
  if (id) pick(id);
});
labelLayer.addEventListener("click", (e) => {
  const b = e.target.closest(".gl-poi");
  if (b && !busy) pick(b.dataset.id);
});
card.addEventListener("click", (e) => {
  const a = e.target.closest("[data-gl]");
  if (!a || busy) return;
  if (a.dataset.gl === "enter") enter(selected);
  if (a.dataset.gl === "close") deselect();
});
function pick(id) {
  if (selected === id) return enter(id); // second tap goes in
  select(id);
}
function select(id) {
  selected = id;
  controls.autoRotate = false;
  clearTimeout(idleTimer);
  for (const p of pois.values()) p.label.classList.toggle("sel", p.data.id === id);
  showCard(id);
  flyTo(pois.get(id).dir, Math.max(2.4, Math.min(camera.position.length(), fitDist * 0.9)), D(1.1), "power2.inOut");
}
function deselect() {
  selected = null;
  card.hidden = true;
  for (const p of pois.values()) p.label.classList.remove("sel");
}
function deselectSoon() { if (selected && !busy) deselect(); }
function showCard(id) {
  const w = pois.get(id)?.data;
  if (!w) return;
  card.hidden = false;
  card.style.setProperty("--ex", w.exam.color);
  card.innerHTML = `<button class="gl-x" data-gl="close" aria-label="Close">✕</button>
    <div class="gl-card-top"><span class="gl-card-ic">${w.icon}</span><div><small class="gl-card-ex">${w.exam.name}${w.active ? " · ⚑ Current" : ""}</small><h2>${esc(w.name)}</h2></div></div>
    <div class="gl-card-stats"><span><small>Subject Lv</small><b>${w.level}</b><small>of ${w.maxLevel}</small></span>
      <span><small>Progress</small><b>${Math.floor(w.pct * 100)}%</b><small>${w.xpText}</small></span></div>
    <div class="gl-card-bar"><i style="width:${(w.pct * 100).toFixed(1)}%"></i></div>
    <button class="primary gl-enter" data-gl="enter">⚔ Enter world</button>`;
}

/* ---------- camera moves ---------- */
let busy = false, camTween = null;
function flyTo(dir, dist, dur, ease, fov) {
  camTween?.kill();
  const fromDir = camera.position.clone().normalize(), fromDist = camera.position.length(), q = new THREE.Quaternion().setFromUnitVectors(fromDir, dir.clone().normalize());
  const I = new THREE.Quaternion(), tmp = new THREE.Quaternion(), p = { t: 0, fov: camera.fov };
  controls.enabled = false;
  return new Promise((res) => {
    camTween = gsap.to(p, {
      t: 1, fov: fov ?? camera.fov, duration: dur, ease,
      onUpdate() {
        tmp.slerpQuaternions(I, q, p.t);
        camera.position.copy(fromDir).applyQuaternion(tmp).multiplyScalar(fromDist + (dist - fromDist) * p.t);
        camera.fov = p.fov; camera.updateProjectionMatrix();
        camera.lookAt(0, 0, 0);
      },
      onComplete() { controls.enabled = true; controls.update(); res(); },
    });
  });
}
const screenOf = (v) => {
  const p = v.clone().project(camera), r = canvas.getBoundingClientRect();
  return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
};

/* ---------- full-screen effects ---------- */
function warp(cx, cy, color, dur) {
  // streaks of light rushing out of the point she dives into
  const c = document.createElement("canvas"), x = c.getContext("2d"), dpr = Math.min(devicePixelRatio, 2);
  c.className = "fx-warp"; c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  fx.appendChild(c);
  const lines = Array.from({ length: 160 }, () => ({ a: Math.random() * Math.PI * 2, r: Math.random() * 60, v: 0.4 + Math.random() * 1.4, w: 0.5 + Math.random() * 2 }));
  const st = { t: 0 };
  return gsap.to(st, {
    t: 1, duration: dur, ease: "power2.in",
    onUpdate() {
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.clearRect(0, 0, innerWidth, innerHeight);
      x.globalCompositeOperation = "lighter";
      for (const l of lines) {
        const r0 = l.r + st.t * st.t * 1400 * l.v, r1 = r0 + 30 + st.t * 420 * l.v;
        const g = x.createLinearGradient(cx + Math.cos(l.a) * r0, cy + Math.sin(l.a) * r0, cx + Math.cos(l.a) * r1, cy + Math.sin(l.a) * r1);
        g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(1, color);
        x.strokeStyle = g; x.lineWidth = l.w * (0.5 + st.t * 1.5); x.globalAlpha = Math.min(1, st.t * 2.5);
        x.beginPath(); x.moveTo(cx + Math.cos(l.a) * r0, cy + Math.sin(l.a) * r0); x.lineTo(cx + Math.cos(l.a) * r1, cy + Math.sin(l.a) * r1); x.stroke();
      }
    },
    onComplete() { gsap.to(c, { opacity: 0, duration: 0.35, onComplete: () => c.remove() }); },
  });
}
function portal(cx, cy, color) {
  // a rune-ringed portal that bursts open from the destination and swallows the screen
  const el = document.createElement("div");
  el.className = "fx-portal";
  el.style.cssText = `left:${cx}px;top:${cy}px;--c:${color}`;
  el.innerHTML = `<i class="fx-core"></i><i class="fx-rune r1"></i><i class="fx-rune r2"></i>`;
  fx.appendChild(el);
  const size = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) * 2.3;
  return { el, size };
}
function titleCard(w) {
  // a game-style area name that fades in over the new page
  const el = document.createElement("div");
  el.className = "fx-title";
  el.style.setProperty("--c", w.exam.color);
  el.innerHTML = `<small>${w.exam.name} · Subject Lv ${w.level}</small><b>${esc(w.name)}</b><i></i>`;
  fx.appendChild(el);
  gsap.timeline({ onComplete: () => el.remove() })
    .fromTo(el, { opacity: 0 }, { opacity: 1, duration: D(0.35) })
    .fromTo(el.querySelector("b"), { letterSpacing: "0.6em", filter: "blur(6px)" }, { letterSpacing: "0.14em", filter: "blur(0px)", duration: D(1.1), ease: "expo.out" }, 0)
    .fromTo(el.querySelector("i"), { scaleX: 0 }, { scaleX: 1, duration: D(0.9), ease: "expo.out" }, 0.1)
    .to(el, { opacity: 0, duration: D(0.6) }, "+=0.7");
}
function revealView(cx, cy) {
  const v = document.getElementById("view"), r = v.getBoundingClientRect();
  cx -= r.left; cy -= r.top; // clip-path is measured from the page area, not the screen
  const kids = v.querySelectorAll(".world-head, .world-view .hint, .worldmap, .panel");
  gsap.fromTo(v, { clipPath: `circle(0% at ${cx}px ${cy}px)` }, { clipPath: `circle(150% at ${cx}px ${cy}px)`, duration: D(0.9), ease: "expo.out", clearProps: "clipPath" });
  gsap.fromTo(kids, { y: 70, opacity: 0, scale: 0.94, rotateX: -18, transformPerspective: 900, filter: "blur(10px)" },
    { y: 0, opacity: 1, scale: 1, rotateX: 0, filter: "blur(0px)", duration: D(0.9), ease: "expo.out", stagger: 0.09, delay: 0.08, clearProps: "transform,filter,opacity" });
}

/* enter a world from the globe: fly to it, dive in through a portal, the page assembles out of the light */
async function enter(id) {
  const p = pois.get(id);
  if (!p || busy) return;
  busy = true;
  card.hidden = true;
  controls.autoRotate = false;
  const w = p.data, color = w.done ? "#f7d98b" : w.exam.color;
  const toward = camera.position.clone().normalize().dot(p.dir);
  if (toward < 0.995) await flyTo(p.dir, Math.min(camera.position.length(), 2.4), D(0.7), "power2.inOut");
  gsap.to(p, { power: 4, duration: 0.6 });
  const s = screenOf(p.dir.clone().multiplyScalar(1.05));
  const dive = D(1);
  warp(s.x, s.y, color, dive);
  const { el, size } = portal(s.x, s.y, color);
  const tl = gsap.timeline();
  tl.fromTo(el, { width: 0, height: 0, opacity: 0 }, { width: size * 0.12, height: size * 0.12, opacity: 1, duration: dive * 0.55, ease: "back.out(2)" }, 0)
    .to(el, { width: size, height: size, duration: dive * 0.45, ease: "power3.in" }, dive * 0.55);
  await flyTo(p.dir, 1.08, dive, "power3.in", 78);
  window.QuestApp.openWorld(id);
  revealView(s.x, s.y);
  titleCard(w);
  gsap.to(el, { opacity: 0, duration: D(0.6), delay: 0.1, onComplete: () => el.remove() });
  resetCamera(p.dir);
  deselect();
  busy = false;
}
function resetCamera(dir) {
  camera.fov = 40; camera.updateProjectionMatrix();
  camera.position.copy(dir).multiplyScalar(fitDist * 0.9);
  camera.lookAt(0, 0, 0);
  controls.update();
  for (const p of pois.values()) gsap.killTweensOf(p);
  update(worldList); // back to each beacon's normal brightness
}

/* leave a world page: it collapses into light, then the camera pulls back out of that world */
async function exit(id) {
  if (busy) return;
  busy = true;
  const p = pois.get(id), v = document.getElementById("view");
  await gsap.to(v, { clipPath: `circle(0% at 50% 40%)`, filter: "brightness(2.5)", duration: D(0.45), ease: "power3.in" });
  gsap.set(v, { clearProps: "clipPath,filter" });
  window.QuestApp.goMap();
  if (p) {
    camera.position.copy(p.dir).multiplyScalar(1.1);
    camera.fov = 78; camera.updateProjectionMatrix(); camera.lookAt(0, 0, 0);
    flash("#ffffff", 0.35);
    await flyTo(p.dir, fitDist * 0.92, D(1.3), "expo.out", 40);
  }
  busy = false;
  idleTimer = setTimeout(() => { if (!selected && !reduce) controls.autoRotate = true; }, 6000);
}
function flash(color, dur) {
  const el = document.createElement("div");
  el.className = "fx-flash"; el.style.background = color;
  fx.appendChild(el);
  gsap.fromTo(el, { opacity: 0.85 }, { opacity: 0, duration: D(dur), ease: "power2.out", onComplete: () => el.remove() });
}

/* teleport: the page dissolves, the globe returns, a beam of light arcs from one pad to the other
   with the camera chasing it, then she dives into the destination */
const arcGroup = new THREE.Group();
scene.add(arcGroup);
async function teleport(fromId, toId) {
  const a = pois.get(fromId), b = pois.get(toId);
  if (!a || !b || busy) return;
  busy = true;
  const v = document.getElementById("view"), color = b.data.exam.color;
  const btn = document.querySelector("[data-action=teleporter]")?.getBoundingClientRect();
  const bx = btn ? btn.left + btn.width / 2 : innerWidth / 2, by = btn ? btn.top + btn.height / 2 : innerHeight / 2;
  const vr = v.getBoundingClientRect();
  await gsap.to(v, { clipPath: `circle(0% at ${bx - vr.left}px ${by - vr.top}px)`, filter: "brightness(3) saturate(0)", duration: D(0.5), ease: "power3.in" });
  gsap.set(v, { clearProps: "clipPath,filter" });
  window.QuestApp.goMap();
  card.hidden = true;
  controls.autoRotate = false;
  controls.enabled = false;
  const dist = fitDist * 0.9;
  camera.position.copy(a.dir).multiplyScalar(dist); camera.fov = 40; camera.updateProjectionMatrix(); camera.lookAt(0, 0, 0);
  flash(a.data.exam.color, 0.5);
  a.power = 4;
  // the arc: a lifted great-circle from pad to pad
  const angle = a.dir.angleTo(b.dir), lift = 0.18 + angle * 0.22, pts = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 120, d = new THREE.Vector3().copy(a.dir).lerp(b.dir, t);
    if (d.lengthSq() < 1e-6) d.set(0, 1, 0);
    // proper slerp so the arc hugs the planet
    const q = new THREE.Quaternion().setFromUnitVectors(a.dir, b.dir), qq = new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), q, t);
    pts.push(a.dir.clone().applyQuaternion(qq).multiplyScalar(1.03 + Math.sin(Math.PI * t) * lift));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const arcMat = new THREE.ShaderMaterial({
    uniforms: { prog: { value: 0 }, color: { value: new THREE.Color(color) }, fade: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float prog; uniform vec3 color; uniform float fade; varying vec2 vUv;
      void main(){ float on=step(vUv.x,prog); float head=smoothstep(prog-.12,prog,vUv.x)*on; gl_FragColor=vec4((color*.9+vec3(1.)*head)*on*fade*(.5+head), 1.); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.007, 8), arcMat);
  const orb = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  orb.scale.setScalar(0.16);
  arcGroup.add(tube, orb);
  const fromDir = a.dir.clone(), q = new THREE.Quaternion().setFromUnitVectors(a.dir, b.dir), I = new THREE.Quaternion(), tmp = new THREE.Quaternion();
  const st = { t: 0 };
  await gsap.to(st, {
    t: 1, duration: D(0.3 + angle * 0.75), ease: "power1.inOut", delay: D(0.25),
    onUpdate() {
      arcMat.uniforms.prog.value = st.t;
      orb.position.copy(curve.getPointAt(st.t));
      tmp.slerpQuaternions(I, q, gsap.parseEase("power2.inOut")(st.t));
      camera.position.copy(fromDir).applyQuaternion(tmp).multiplyScalar(dist + Math.sin(Math.PI * st.t) * (0.4 + angle * 0.3));
      camera.lookAt(0, 0, 0);
    },
  });
  shockwave(b);
  gsap.to(orb.scale, { x: 0.5, y: 0.5, duration: 0.35 });
  gsap.to(orb.material, { opacity: 0, duration: 0.4 });
  gsap.to(arcMat.uniforms.fade, { value: 0, duration: 0.8, onComplete: () => { arcGroup.remove(tube, orb); tube.geometry.dispose(); arcMat.dispose(); } });
  controls.enabled = true; controls.update();
  await new Promise((r) => setTimeout(r, reduce ? 0 : 280));
  busy = false;
  await enter(toId);
}
function shockwave(p) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: p.data.exam.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.position.y = 0.008;
  p.group.add(m);
  gsap.to(m.scale, { x: 5, z: 5, duration: 0.8, ease: "expo.out" });
  gsap.to(m.material, { opacity: 0, duration: 0.8, onComplete: () => { p.group.remove(m); m.material.dispose(); } });
}

/* ---------- loop ---------- */
let visible = false;
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // distance that shows the whole planet across the narrower side (portrait tablets need to stand further back)
  const halfH = Math.tan(THREE.MathUtils.degToRad(20)), halfW = halfH * camera.aspect;
  fitDist = Math.max(2.9, 1.12 / Math.min(halfH * 1.18, halfW));
  controls.maxDistance = fitDist * 1.6;
  if (!fitted) { fitted = true; camera.position.setLength(fitDist); }
}
let fitDist = 3, fitted = false;
new ResizeObserver(resize).observe(stage);
// the globe fills the screen below the (sticky) top bar
const header = document.querySelector("header");
const setHdr = () => document.documentElement.style.setProperty("--hdr", `${header.offsetHeight}px`);
new ResizeObserver(setHdr).observe(header);
setHdr();
const camDir = new THREE.Vector3(), wp = new THREE.Vector3(), clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  if (!visible || document.hidden) return;
  if (controls.enabled) controls.update();
  clouds.rotation.y += dt * 0.008;
  camDir.copy(camera.position).normalize();
  const W = stage.clientWidth, H = stage.clientHeight, dist = camera.position.length();
  for (const p of pois.values()) {
    const pulse = 1 + Math.sin(t * 2.2 + p.phase) * 0.12;
    p.ring.scale.set(pulse, 1, pulse);
    p.ring.material.opacity = 0.55 + Math.sin(t * 2.2 + p.phase) * 0.3;
    p.gem.position.y = 0.05 + Math.sin(t * 1.6 + p.phase) * 0.008;
    p.gem.rotation.y += dt * 1.2;
    p.beam.material.uniforms.time.value = t;
    // label above the pad, faded out as it turns away round the planet (beams too, so none poke out past the edge)
    const facing = p.dir.dot(camDir);
    p.beam.material.uniforms.power.value = p.power * Math.max(0, Math.min(1, (facing - 0.05) / 0.25));
    p.group.visible = facing > 0.02;
    wp.copy(p.dir).multiplyScalar(1.09).project(camera);
    const x = ((wp.x + 1) / 2) * W, y = ((1 - wp.y) / 2) * H;
    const o = Math.max(0, Math.min(1, (facing - 0.25) / 0.25));
    const sc = Math.max(0.72, Math.min(1.08, 1.25 - dist * 0.12)) * (0.85 + o * 0.15);
    const L = p.label;
    L.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%) scale(${sc.toFixed(3)})`;
    L.style.opacity = o.toFixed(3);
    L.style.pointerEvents = o > 0.5 ? "auto" : "none";
    L.style.zIndex = String(Math.round(facing * 100) + 100);
  }
  renderer.render(scene, camera);
});

function setVisible(v) {
  if (v === visible) return;
  visible = v;
  stage.hidden = !v;
  if (v) { resize(); clock.getDelta(); }
  else { deselect(); }
}

window.Globe = { ready: true, update, setVisible, enter, exit, teleport, get busy() { return busy; } };
window.dispatchEvent(new Event("globe-ready"));
