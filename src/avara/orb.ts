import * as THREE from "three";

export type OrbMode = "idle" | "thinking" | "listening" | "speaking" | "building";
const COLORS: Record<OrbMode, [number, number, number]> = {
  idle: [0.86, 0.82, 0.76], thinking: [0.55, 0.62, 0.98], listening: [0.32, 0.86, 0.74],
  speaking: [0.98, 0.6, 0.32], building: [0.96, 0.84, 0.38],
};

const vertexShader = `
uniform float uTime; uniform float uLevel; uniform float uSpeed;
varying vec3 vNormal; varying vec3 vView; varying float vWave;
float wave(vec3 p) {
  return sin(p.x * 3.1 + uTime * uSpeed) * sin(p.y * 2.7 - uTime * 0.8 * uSpeed) * sin(p.z * 3.3 + uTime * 0.6 * uSpeed)
    + 0.5 * sin(p.x * 6.0 - uTime * 1.3) * sin(p.z * 5.0 + uTime * 1.1);
}
void main() {
  float w = wave(normal);
  float breathe = 0.03 * sin(uTime * 1.2);
  vec3 displaced = position + normal * (breathe + w * (0.05 + uLevel * 0.32));
  vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
  vNormal = normalize(normalMatrix * normal); vView = normalize(-mv.xyz); vWave = w;
  gl_Position = projectionMatrix * mv;
}`;
const fragmentShader = `
uniform vec3 uColor; uniform float uLevel;
varying vec3 vNormal; varying vec3 vView; varying float vWave;
void main() {
  float fresnel = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.2);
  vec3 core = uColor * (0.35 + 0.25 * vWave);
  vec3 glow = mix(uColor, vec3(1.0), 0.35) * fresnel * (1.2 + uLevel * 1.6);
  gl_FragColor = vec4(core + glow, 0.92);
}`;

export class AvaraOrb {
  readonly element: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
  private material: THREE.ShaderMaterial;
  private mesh: THREE.Mesh;
  private clock = new THREE.Clock();
  private raf = 0;
  private level = 0;
  private target = 0;
  private mode: OrbMode = "idle";
  private resize: ResizeObserver;
  frames = 0;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.element = this.renderer.domElement;
    this.element.setAttribute("aria-hidden", "true");
    host.append(this.element);
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true,
      uniforms: { uTime: { value: 0 }, uLevel: { value: 0 }, uSpeed: { value: 0.6 }, uColor: { value: new THREE.Vector3(...COLORS.idle) } },
    });
    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 48), this.material);
    this.scene.add(this.mesh);
    this.camera.position.set(0, 0, 4.2);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    this.loop();
  }

  setMode(mode: OrbMode) {
    this.mode = mode;
    this.host.dataset.mode = mode;
    this.material.uniforms.uSpeed.value = mode === "building" ? 2.2 : mode === "thinking" ? 1.4 : 0.6;
  }
  setLevel(level: number) { this.target = Math.max(0, Math.min(1, level)); }

  private fit() {
    const { width, height } = this.host.getBoundingClientRect();
    const w = Math.max(1, width), h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const t = this.clock.getElapsedTime();
    const pulse = this.mode === "building" ? 0.35 + 0.25 * Math.sin(t * 4) : this.mode === "thinking" ? 0.2 + 0.15 * Math.sin(t * 3) : 0;
    this.level += (Math.max(this.target, pulse) - this.level) * 0.18;
    const u = this.material.uniforms;
    u.uTime.value = t;
    u.uLevel.value = this.level;
    (u.uColor.value as THREE.Vector3).lerp(new THREE.Vector3(...COLORS[this.mode]), 0.06);
    this.mesh.rotation.y = t * 0.15;
    this.mesh.rotation.x = Math.sin(t * 0.2) * 0.2;
    this.renderer.render(this.scene, this.camera);
    this.frames += 1;
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resize.disconnect();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
    this.element.remove();
  }
}

/** Reads an AnalyserNode's RMS level (0..1) for the orb. */
export function meter(analyser: AnalyserNode): () => number {
  const data = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (const value of data) sum += value * value;
    return Math.min(1, Math.sqrt(sum / data.length) * 4);
  };
}
