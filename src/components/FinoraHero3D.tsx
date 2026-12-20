import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useTheme } from '../theme/ThemeProvider.tsx';

interface FinoraHero3DProps {
  className?: string;
  compact?: boolean;
}

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
})();

export const FinoraHero3D: React.FC<FinoraHero3DProps> = ({ className = '', compact = false }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { palette, resolvedAppearance } = useTheme();
  const [fallback, setFallback] = useState(false);

  const colorsRef = useRef({
    primary: palette.primary,
    secondary: palette.secondary,
    accent: palette.accent,
    dark: resolvedAppearance === 'dark',
  });

  useEffect(() => {
    colorsRef.current = {
      primary: palette.primary,
      secondary: palette.secondary,
      accent: palette.accent,
      dark: resolvedAppearance === 'dark',
    };
  }, [palette, resolvedAppearance]);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let renderer: THREE.WebGLRenderer | null = null;
    let frameId = 0;
    let disposed = false;

    try {
      const width = mount.clientWidth || 360;
      const height = mount.clientHeight || 360;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
      camera.position.set(0, 0.4, compact ? 5.6 : 5.2);

      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height);
      mount.innerHTML = '';
      mount.appendChild(renderer.domElement);

      // Procedural studio PBR environment reflections
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();

      // Balanced 3-point warm/cool studio lighting
      const keyLight = new THREE.DirectionalLight(0xfff5e6, 2.2);
      keyLight.position.set(5, 6, 5);
      scene.add(keyLight);

      const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.0);
      scene.add(hemiLight);

      const rimLight = new THREE.DirectionalLight(new THREE.Color(colorsRef.current.secondary), 1.4);
      rimLight.position.set(-5, -2, -4);
      scene.add(rimLight);

      // Composite multi-part procedural financial vault globe (THREE.Group)
      const root = new THREE.Group();
      scene.add(root);

      // 1. Inner faceted vault core
      const coreGeo = new THREE.OctahedronGeometry(0.92, 0);
      const coreMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(colorsRef.current.primary),
        metalness: 0.72,
        roughness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      });
      const core = new THREE.Mesh(coreGeo, coreMat);
      root.add(core);

      // 2. Wireframe geodesic cage
      const cageGeo = new THREE.IcosahedronGeometry(1.42, 1);
      const cageEdges = new THREE.EdgesGeometry(cageGeo);
      const cageMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(colorsRef.current.accent),
        transparent: true,
        opacity: 0.42,
      });
      const cage = new THREE.LineSegments(cageEdges, cageMat);
      root.add(cage);

      // 3. Outer precision anodized orbital ring
      const ring1Geo = new THREE.TorusGeometry(1.75, 0.045, 20, 96);
      const ring1Mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorsRef.current.primary),
        metalness: 0.9,
        roughness: 0.22,
      });
      const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
      ring1.rotation.x = Math.PI * 0.36;
      root.add(ring1);

      // 4. Secondary brushed metallic tilted ring
      const ring2Geo = new THREE.TorusGeometry(2.02, 0.025, 16, 96);
      const ring2Mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorsRef.current.secondary),
        metalness: 0.88,
        roughness: 0.28,
      });
      const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
      ring2.rotation.x = -Math.PI * 0.28;
      ring2.rotation.y = Math.PI * 0.2;
      root.add(ring2);

      // 5. Equatorial compass collar
      const collarGeo = new THREE.TorusGeometry(1.56, 0.015, 12, 80);
      const collarMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        metalness: 0.95,
        roughness: 0.15,
      });
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.rotation.x = Math.PI / 2;
      root.add(collar);

      // 6. Instanced financial nodes orbiting the globe
      const nodeCount = 24;
      const nodeGeo = new THREE.SphereGeometry(0.055, 12, 12);
      const nodeMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorsRef.current.accent),
        metalness: 0.6,
        roughness: 0.25,
      });
      const nodes = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < nodeCount; i++) {
        const theta = (i / nodeCount) * Math.PI * 2;
        const r = i % 2 === 0 ? 1.75 : 2.02;
        const yOff = i % 2 === 0 ? Math.sin(theta * 2) * 0.15 : Math.cos(theta * 3) * 0.12;
        dummy.position.set(Math.cos(theta) * r, yOff, Math.sin(theta) * r);
        const s = 0.7 + (i % 3) * 0.28;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        nodes.setMatrixAt(i, dummy.matrix);
      }
      nodes.instanceMatrix.needsUpdate = true;
      nodes.computeBoundingSphere();
      root.add(nodes);

      // 7. Three small currency-inspired beveled coin medallions orbiting gently
      const coinGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.04, 24);
      const coinMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        metalness: 0.92,
        roughness: 0.16,
      });
      const coins: THREE.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(coinGeo, coinMat);
        c.rotation.x = Math.PI / 2;
        coins.push(c);
        root.add(c);
      }

      // Pointer tilt tracking
      let targetX = 0;
      let targetY = 0;
      const onPointerMove = (e: PointerEvent) => {
        const rect = mount.getBoundingClientRect();
        targetX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 0.6;
        targetY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 0.5;
      };
      mount.addEventListener('pointermove', onPointerMove);

      const onResize = () => {
        if (!mount || !renderer) return;
        const w = mount.clientWidth || 300;
        const h = mount.clientHeight || 300;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const ro = new ResizeObserver(onResize);
      ro.observe(mount);

      const afterDraw = (cb: () => void) => {
        if (!renderer) return;
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        gl.flush();
        if (!sync) {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const poll = () => {
          if (disposed) {
            gl.deleteSync(sync);
            return;
          }
          const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 6);
          } else {
            gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 6);
      };

      const clock = new THREE.Clock();
      const tmpPrimary = new THREE.Color();
      const tmpSecondary = new THREE.Color();
      const tmpAccent = new THREE.Color();

      const tick = () => {
        if (disposed || !renderer) return;
        const dt = Math.min(0.05, clock.getDelta());
        const t = clock.getElapsedTime();

        // Sync active theme palette smoothly
        tmpPrimary.set(colorsRef.current.primary);
        tmpSecondary.set(colorsRef.current.secondary);
        tmpAccent.set(colorsRef.current.accent);
        coreMat.color.lerp(tmpPrimary, 0.08);
        ring1Mat.color.lerp(tmpPrimary, 0.08);
        ring2Mat.color.lerp(tmpSecondary, 0.08);
        rimLight.color.lerp(tmpSecondary, 0.08);
        cageMat.color.lerp(tmpAccent, 0.08);
        nodeMat.color.lerp(tmpAccent, 0.08);

        if (!prefersReduced) {
          core.rotation.y += dt * 0.45;
          core.rotation.x += dt * 0.22;
          cage.rotation.y -= dt * 0.16;
          ring1.rotation.z += dt * 0.28;
          ring2.rotation.z -= dt * 0.2;
          nodes.rotation.y += dt * 0.14;
          coins.forEach((c, idx) => {
            const ang = t * 0.55 + idx * ((Math.PI * 2) / 3);
            c.position.set(Math.cos(ang) * 2.15, Math.sin(ang * 1.4) * 0.6, Math.sin(ang) * 1.25);
            c.rotation.z = ang;
          });
        }

        root.rotation.y = THREE.MathUtils.damp(root.rotation.y, targetX, 3, dt);
        root.rotation.x = THREE.MathUtils.damp(root.rotation.x, targetY, 3, dt);

        renderer.render(scene, camera);

        if (!prefersReduced) {
          if (isSoftwareGl) afterDraw(tick);
          else frameId = requestAnimationFrame(tick);
        }
      };

      tick();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        mount.removeEventListener('pointermove', onPointerMove);
        ro.disconnect();
        coreGeo.dispose();
        coreMat.dispose();
        cageGeo.dispose();
        cageEdges.dispose();
        cageMat.dispose();
        ring1Geo.dispose();
        ring1Mat.dispose();
        ring2Geo.dispose();
        ring2Mat.dispose();
        collarGeo.dispose();
        collarMat.dispose();
        nodeGeo.dispose();
        nodeMat.dispose();
        coinGeo.dispose();
        coinMat.dispose();
        envTex.dispose();
        renderer?.dispose();
      };
    } catch {
      setFallback(true);
    }
  }, [compact]);

  if (fallback) {
    return (
      <div className={`flex items-center justify-center ${className}`}>
        <svg viewBox="0 0 240 240" className="w-48 h-48 opacity-90" aria-hidden="true">
          <circle cx="120" cy="120" r="88" stroke={palette.primary} strokeWidth="2" strokeOpacity="0.4" fill="none" />
          <ellipse cx="120" cy="120" rx="96" ry="38" stroke={palette.secondary} strokeWidth="2" fill="none" transform="rotate(-24 120 120)" />
          <polygon points="120,60 166,120 120,180 74,120" fill={palette.primary} fillOpacity="0.85" />
        </svg>
      </div>
    );
  }

  return <div ref={containerRef} className={`w-full h-full ${className}`} aria-label="Interactive 3D Financial Globe" />;
};
