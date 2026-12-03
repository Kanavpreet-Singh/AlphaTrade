"use client";

// The homepage arena: each model's equity curve is a light curtain racing down a
// track lined with a skyline of real candlesticks. Vanilla three.js, one
// requestAnimationFrame loop, no React re-renders per frame.

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export type Racer = { id: string; name: string; color: string; returns: number[] };
export type SkylineRow = { ohlc: [number, number, number, number][] };
export type ArenaHandle = { replay: () => void; skip: () => void };

type Props = {
  racers: Racer[];
  skyline: SkylineRow[];
  raceSeconds?: number;
  onProgress?: (p: number) => void;
  onLabelsReady?: (els: HTMLElement[]) => void;
  labelRefs: React.RefObject<(HTMLDivElement | null)[]>;
  handleRef?: Ref<ArenaHandle>;
};

const VOID = new THREE.Color("#070b1a");
const GAIN = new THREE.Color("#22b07d");
const LOSS = new THREE.Color("#e5484d");
const TRACK_LEN = 560;
const LANE_GAP = 3.2;

const yFor = (r: number) => Math.max(0.35, 4.2 + r * 0.85);

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const curtainVert = /* glsl */ `
  attribute float aT;
  attribute float aH;
  varying float vT;
  varying float vH;
  varying float vDist;
  void main() {
    vT = aT; vH = aH;
    vDist = distance((modelMatrix * vec4(position, 1.0)).xyz, cameraPosition);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const curtainFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uTime;
  varying float vT;
  varying float vH;
  varying float vDist;
  void main() {
    if (vT > uProgress) discard;
    float near = smoothstep(5.0, 15.0, vDist);
    float body = pow(vH, 2.6) * 0.26;
    float rim = smoothstep(0.955, 1.0, vH) * 0.9;
    float head = smoothstep(uProgress - 0.05, uProgress, vT);
    float shimmer = 0.06 * sin(vT * 420.0 - uTime * 5.0) * vH;
    float a = body + rim + head * vH * 0.45 + shimmer;
    gl_FragColor = vec4(uColor * (0.7 + head * 0.9), a * near);
  }
`;

const floorVert = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const floorFrag = /* glsl */ `
  uniform vec3 uCam;
  uniform float uHeadZ;
  varying vec3 vWorld;
  void main() {
    vec2 g = fract(vWorld.xz / 2.4) - 0.5;
    float dotMask = smoothstep(0.07, 0.0, length(g));
    float dist = length(vWorld - uCam);
    float fade = exp(-dist * 0.016);
    float lane = smoothstep(9.0, 0.0, abs(vWorld.x)) * 0.10;
    float pulse = smoothstep(14.0, 0.0, abs(vWorld.z - uHeadZ)) * smoothstep(10.0, 0.0, abs(vWorld.x)) * 0.25;
    vec3 col = vec3(0.36, 0.45, 0.85) * dotMask * 0.55 + vec3(0.95, 0.70, 0.24) * pulse + vec3(0.20, 0.28, 0.65) * lane;
    gl_FragColor = vec4(col * fade, 1.0);
  }
`;

export function ArenaScene({ racers, skyline, raceSeconds = 8, onProgress, labelRefs, handleRef }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const control = useRef({ start: 0, skipped: false });

  useImperativeHandle(handleRef, () => ({
    replay: () => {
      control.current.start = performance.now();
      control.current.skipped = false;
    },
    skip: () => {
      control.current.skipped = true;
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !small, powerPreference: "high-performance", alpha: false });
    } catch {
      host.dataset.fallback = "true";
      onProgress?.(1);
      return;
    }
    let pixelRatio = Math.min(window.devicePixelRatio, small ? 1.5 : 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(VOID);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    Object.assign(renderer.domElement.style, { width: "100%", height: "100%", display: "block" });
    host.appendChild(renderer.domElement);
    renderer.domElement.setAttribute("aria-hidden", "true");

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(VOID, 0.0105);
    const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 900);

    const N = racers[0].returns.length;
    const zAt = (i: number) => -((i / (N - 1)) * TRACK_LEN);
    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(o: T) => (disposables.push(o), o);

    // ---------- floor ----------
    const floorMat = track(
      new THREE.ShaderMaterial({
        vertexShader: floorVert,
        fragmentShader: floorFrag,
        uniforms: { uCam: { value: new THREE.Vector3() }, uHeadZ: { value: 0 } },
      }),
    );
    const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(260, TRACK_LEN + 200)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -TRACK_LEN / 2);
    scene.add(floor);

    // ---------- racers ----------
    const lanes = racers.map((_, i) => (i - (racers.length - 1) / 2) * LANE_GAP);
    const racerObjs = racers.map((r, ri) => {
      const color = new THREE.Color(r.color);
      const x = lanes[ri];
      const pos: number[] = [];
      const aT: number[] = [];
      const aH: number[] = [];
      const idx: number[] = [];
      r.returns.forEach((ret, i) => {
        const z = zAt(i);
        const y = yFor(ret);
        pos.push(x, 0, z, x, y, z);
        aT.push(i / (N - 1), i / (N - 1));
        aH.push(0, 1);
        if (i > 0) {
          const b = (i - 1) * 2;
          idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      });
      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("aT", new THREE.Float32BufferAttribute(aT, 1));
      geo.setAttribute("aH", new THREE.Float32BufferAttribute(aH, 1));
      geo.setIndex(idx);
      const mat = track(
        new THREE.ShaderMaterial({
          vertexShader: curtainVert,
          fragmentShader: curtainFrag,
          uniforms: { uColor: { value: color }, uProgress: { value: 0 }, uTime: { value: 0 } },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        }),
      );
      const curtain = new THREE.Mesh(geo, mat);
      curtain.frustumCulled = false;
      scene.add(curtain);

      // Glowing head: a sprite with a radial texture.
      const head = new THREE.Sprite(
        track(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })),
      );
      head.scale.setScalar(3.2);
      scene.add(head);
      const core = new THREE.Mesh(track(new THREE.SphereGeometry(0.28, 16, 16)), track(new THREE.MeshBasicMaterial({ color: 0xffffff })));
      scene.add(core);
      return { mat, head, core, x, returns: r.returns };
    });

    // ---------- candlestick skyline ----------
    const rowsPerSide = small ? 2 : Math.min(4, Math.ceil(skyline.length / 2));
    const candleCount = rowsPerSide * 2 * Math.max(...skyline.map((r) => r.ohlc.length));
    const box = track(new THREE.BoxGeometry(1, 1, 1));
    const bodyMat = track(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 }));
    const bodies = new THREE.InstancedMesh(box, bodyMat, candleCount);
    const wicks = new THREE.InstancedMesh(box, bodyMat, candleCount);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    let k = 0;
    for (let side = -1; side <= 1; side += 2) {
      for (let row = 0; row < rowsPerSide; row++) {
        const data = skyline[(row * 2 + (side > 0 ? 1 : 0)) % skyline.length].ohlc.slice(-N);
        const lo = Math.min(...data.map((d) => d[2]));
        const hi = Math.max(...data.map((d) => d[1]));
        const height = 9 + row * 6;
        const base = row * 1.5;
        const toY = (p: number) => base + ((p - lo) / (hi - lo)) * height;
        const x = side * (15 + row * 8);
        const depth = (TRACK_LEN / data.length) * 0.62;
        data.forEach(([o, h, l, c], i) => {
          const z = -(i / (data.length - 1)) * TRACK_LEN;
          const yTop = toY(Math.max(o, c));
          const yBot = toY(Math.min(o, c));
          const bh = Math.max(0.12, yTop - yBot);
          const col = (c >= o ? GAIN : LOSS).clone().multiplyScalar(0.55 - row * 0.08);
          m4.compose(new THREE.Vector3(x, yBot + bh / 2, z), q, new THREE.Vector3(1.5, bh, depth));
          bodies.setMatrixAt(k, m4);
          bodies.setColorAt(k, col);
          const wh = Math.max(0.12, toY(h) - toY(l));
          m4.compose(new THREE.Vector3(x, toY(l) + wh / 2, z), q, new THREE.Vector3(0.14, wh, 0.14));
          wicks.setMatrixAt(k, m4);
          wicks.setColorAt(k, col.clone().multiplyScalar(0.8));
          k++;
        });
      }
    }
    bodies.count = wicks.count = k;
    scene.add(bodies, wicks);

    // ---------- finish gate ----------
    const gateZ = zAt(N - 1) - 6;
    const gold = new THREE.Color("#f2b33d");
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(11, 0.16, 12, 160)), track(new THREE.MeshBasicMaterial({ color: gold })));
    ring.position.set(0, 7, gateZ);
    const ring2 = new THREE.Mesh(track(new THREE.TorusGeometry(12.6, 0.05, 8, 160, Math.PI * 1.4)), track(new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.6 })));
    ring2.position.copy(ring.position);
    scene.add(ring, ring2);

    // ---------- drifting data motes ----------
    const moteCount = small ? 500 : 1400;
    const motePos = new Float32Array(moteCount * 3);
    const moteSpeed = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 120;
      motePos[i * 3 + 1] = Math.random() * 40;
      motePos[i * 3 + 2] = -Math.random() * (TRACK_LEN + 60) + 30;
      moteSpeed[i] = 0.4 + Math.random() * 1.2;
    }
    const moteGeo = track(new THREE.BufferGeometry());
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    const motes = new THREE.Points(
      moteGeo,
      track(new THREE.PointsMaterial({ size: 0.22, color: new THREE.Color("#9fb3ff"), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })),
    );
    scene.add(motes);

    // ---------- post ----------
    let composer: EffectComposer | null = null;
    let bloom: UnrealBloomPass | null = null;
    const setupComposer = () => {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.7, 0.5, 0.22);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
    };
    if (!small) setupComposer();

    // ---------- sizing ----------
    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      camera.aspect = w / h;
      camera.fov = w / h < 0.8 ? 72 : w / h < 1.3 ? 60 : 50;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer?.setSize(w, h);
      bloom?.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    // ---------- input ----------
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => {
      pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    // ---------- loop ----------
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0 });
    io.observe(host);

    control.current.start = performance.now();
    if (reduced) control.current.skipped = true;
    // `?race=0.5` freezes the race at a point in time (handy for screenshots).
    const frozenParam = new URLSearchParams(window.location.search).get("race");
    const frozen = frozenParam !== null && !Number.isNaN(+frozenParam) ? Math.min(1, Math.max(0, +frozenParam)) : null;
    let raf = 0;
    let frames = 0;
    let slowFrames = 0;
    let last = performance.now();
    const v = new THREE.Vector3();
    const look = new THREE.Vector3();
    const camPos = new THREE.Vector3(0, 30, 40);
    const camLook = new THREE.Vector3(0, 4, -60);
    let lastReported = -1;
    let labelTick = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // Adaptive quality: drop bloom and resolution on slow devices.
      frames++;
      if (frames > 20 && frames < 140 && dt > 0.026) slowFrames++;
      if (frames === 140 && slowFrames > 50) {
        composer = null;
        bloom = null;
        pixelRatio = 1;
        renderer.setPixelRatio(1);
        resize();
      }

      const t = now / 1000;
      const raw = frozen !== null ? frozen : control.current.skipped ? 1 : Math.min(1, (now - control.current.start) / (raceSeconds * 1000));
      const p = easeInOut(raw);
      if (Math.abs(p - lastReported) > 0.004 || (p === 1 && lastReported !== 1)) {
        lastReported = p;
        onProgress?.(p);
      }

      const f = p * (N - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(N - 1, i0 + 1);
      const fr = f - i0;
      const headZ = zAt(i0) + (zAt(i1) - zAt(i0)) * fr;

      racerObjs.forEach((r, ri) => {
        r.mat.uniforms.uProgress.value = p + 0.0005;
        r.mat.uniforms.uTime.value = t;
        const y = yFor(r.returns[i0] + (r.returns[i1] - r.returns[i0]) * fr);
        r.head.position.set(r.x, y, headZ);
        r.core.position.set(r.x, y, headZ);
        const s = 3 + Math.sin(t * 3 + ri) * 0.35;
        r.head.scale.setScalar(s);
      });

      // Camera: overview → chase → hero shot of the finish, with pointer parallax.
      pointer.x += (pointer.tx - pointer.x) * 0.04;
      pointer.y += (pointer.ty - pointer.y) * 0.04;
      const intro = 1 - smooth(0, 0.18, p);
      const outro = smooth(0.82, 1, p);
      const sway = Math.sin(p * Math.PI * 2) * 5 * (1 - outro);
      const idle = p === 1 && !reduced ? Math.sin(t * 0.25) : 0;
      // Chase cam that settles behind the pack as it crosses the gold gate.
      // On wide screens the gate is framed right of centre, clear of the title.
      const wide = camera.aspect >= 1;
      const endZ = gateZ + (wide ? 48 : 50);
      camPos.set(
        sway + pointer.x * (4 + outro * 3) + idle * 2 * outro,
        6 + intro * 22 + outro * (wide ? 4.5 : 7) - pointer.y * 2,
        headZ + 18 + intro * 26 + (endZ - (headZ + 18)) * outro,
      );
      look.set(-outro * (wide ? 9 : 0), 4.5 + outro * (wide ? 0.5 : 2.5), headZ - 26 + (gateZ - 4 - (headZ - 26)) * outro);
      // Snap on big jumps (skip, replay, frozen frame); glide otherwise.
      if (camera.position.distanceTo(camPos) > 60) {
        camera.position.copy(camPos);
        camLook.copy(look);
      } else {
        camera.position.lerp(camPos, p === 1 ? 0.06 : 0.2);
        camLook.lerp(look, 0.12);
      }
      camera.lookAt(camLook);

      floorMat.uniforms.uCam.value.copy(camera.position);
      floorMat.uniforms.uHeadZ.value = headZ;
      ring.rotation.z = t * 0.15;
      ring2.rotation.z = -t * 0.35;
      (ring.material as THREE.MeshBasicMaterial).color.copy(gold).multiplyScalar(0.8 + outro * 0.8);

      if (!reduced) {
        for (let m = 0; m < moteCount; m++) {
          motePos[m * 3 + 1] += moteSpeed[m] * dt;
          if (motePos[m * 3 + 1] > 40) motePos[m * 3 + 1] = 0;
        }
        moteGeo.attributes.position.needsUpdate = true;
      }

      // HUD labels follow the race heads in screen space.
      const els = labelRefs.current;
      if (els) {
        const w = host.clientWidth;
        const h = host.clientHeight;
        labelTick++;
        racerObjs.forEach((r, ri) => {
          const el = els[ri];
          if (!el) return;
          v.copy(r.core.position).project(camera);
          const onScreen = p < 0.8 && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
          el.style.opacity = onScreen ? "1" : "0";
          el.style.transform = `translate3d(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px, 0)`;
          if (labelTick % 4 === 0) {
            const ret = r.returns[i0] + (r.returns[i1] - r.returns[i0]) * fr;
            const valueEl = el.querySelector("[data-ret]");
            if (valueEl) valueEl.textContent = `${ret >= 0 ? "+" : "−"}${Math.abs(ret).toFixed(2)}%`;
          }
        });
      }

      if (composer) composer.render();
      else renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      disposables.forEach((d) => d.dispose());
      bodies.dispose();
      wicks.dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
    // The scene is built once per data set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [racers, skyline, raceSeconds]);

  return <div ref={hostRef} className="absolute inset-0" />;
}

let glowTex: THREE.Texture | null = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.22)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
