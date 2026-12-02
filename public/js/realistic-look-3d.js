/**
 * The Studio's realistic look, shared by the Studio (/studio/) and the Library's 3D view
 * (product-stage-3d.js): photo-studio HDRI lighting and a soft contact shadow under the product,
 * with no extra lights, so finishes are lit the way a product photographer would light them.
 */
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

/** Default studio HDRI (CC0, Poly Haven; public/assets/hdri/README.md): neutral grey, strip lights. */
const DEFAULT_HDRI = "photo_studio_01";

const hdriCache = new Map();

/** A studio HDRI from public/assets/hdri/ as an equirect texture (lighting and backdrop), cached. */
export function loadStudioHdri(id = DEFAULT_HDRI) {
  if (!hdriCache.has(id)) {
    const promise = new HDRLoader().loadAsync(`/assets/hdri/${id}.hdr`).then((texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      return texture;
    });
    promise.catch(() => hdriCache.delete(id));
    hdriCache.set(id, promise);
  }
  return hdriCache.get(id);
}

/**
 * Soft contact shadow for Material Preview (no light is added, so finishes are lit by the HDRI
 * alone): the scene seen from below as a silhouette, blurred, laid on the floor.
 */
export function createContactShadow(renderer) {
  const size = 512;
  const target = new THREE.WebGLRenderTarget(size, size);
  const blurTarget = new THREE.WebGLRenderTarget(size, size);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: target.texture, transparent: true, depthWrite: false, opacity: 0.7 }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.001;
  plane.renderOrder = 1;
  plane.name = "contact-shadow";
  // Flip so the texture (seen from below) lines up with the floor (seen from above).
  plane.scale.y = -1;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  camera.rotation.x = Math.PI / 2;
  const depthMaterial = new THREE.MeshDepthMaterial({ depthTest: false, depthWrite: false });
  depthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uDarkness = { value: 1.6 };
    shader.fragmentShader = `uniform float uDarkness;\n${shader.fragmentShader.replace(
      "gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );",
      "gl_FragColor = vec4( vec3( 0.0 ), ( 1.0 - fragCoordZ ) * uDarkness );",
    )}`;
  };
  const blur = (horizontal) =>
    new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uDelta: { value: horizontal ? new THREE.Vector2(1 / size, 0) : new THREE.Vector2(0, 1 / size) }, uAmount: { value: 2 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uDelta; uniform float uAmount; varying vec2 vUv;
        void main(){ vec4 s = vec4(0.0); float t = 0.0;
          for (int i = -6; i <= 6; i++) { float w = exp(-float(i*i) / 18.0); s += texture2D(tDiffuse, vUv + uDelta * uAmount * float(i)) * w; t += w; }
          gl_FragColor = s / t; }`,
      depthTest: false,
      depthWrite: false,
    });
  const blurH = blur(true);
  const blurV = blur(false);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurH);
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function update(scene, box) {
    if (box.isEmpty()) {
      plane.visible = false;
      return;
    }
    const size3 = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const extent = Math.max(size3.x, size3.z) * 1.9 + 0.4;
    plane.position.x = center.x;
    plane.position.z = center.z;
    plane.scale.set(extent, -extent, 1);
    camera.left = -extent / 2;
    camera.right = extent / 2;
    camera.top = extent / 2;
    camera.bottom = -extent / 2;
    camera.near = 0;
    camera.far = Math.max(size3.y * 0.5, 0.2);
    camera.position.set(center.x, 0, center.z);
    camera.updateProjectionMatrix();
    plane.visible = false;
    const prev = {
      bg: scene.background,
      override: scene.overrideMaterial,
      target: renderer.getRenderTarget(),
      clearAlpha: renderer.getClearAlpha(),
      clear: renderer.getClearColor(new THREE.Color()),
    };
    const hidden = [];
    scene.traverse((o) => {
      if (o.userData.studioHelper && o.visible) {
        hidden.push(o);
        o.visible = false;
      }
    });
    scene.background = null;
    scene.overrideMaterial = depthMaterial;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    scene.overrideMaterial = prev.override;
    scene.background = prev.bg;
    hidden.forEach((o) => (o.visible = true));
    for (let i = 0; i < 2; i++) {
      quad.material = blurH;
      blurH.uniforms.tDiffuse.value = target.texture;
      renderer.setRenderTarget(blurTarget);
      renderer.render(quadScene, quadCam);
      quad.material = blurV;
      blurV.uniforms.tDiffuse.value = blurTarget.texture;
      renderer.setRenderTarget(target);
      renderer.render(quadScene, quadCam);
    }
    renderer.setRenderTarget(prev.target);
    renderer.setClearColor(prev.clear, prev.clearAlpha);
    plane.visible = true;
  }
  return {
    plane,
    update,
    dispose() {
      target.dispose();
      blurTarget.dispose();
      plane.geometry.dispose();
      plane.material.dispose();
      depthMaterial.dispose();
      blurH.dispose();
      blurV.dispose();
      quad.geometry.dispose();
    },
  };
}

/**
 * The floor for path-traced views: a matte disc that fades out towards its edge (alpha map), so
 * the product sits in a pool of floor blending into the backdrop, like a photo-studio sweep, with
 * no hard horizon. fit(box) sizes it to about six times the products' footprint.
 */
export function createStudioFloor({ color = "#d9d9d9" } = {}) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.45, "#fff");
  g.addColorStop(1, "#000");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const fade = new THREE.CanvasTexture(c);
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, alphaMap: fade, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 96), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = "Studio floor";
  mesh.visible = false;
  return {
    mesh,
    material,
    fit(box) {
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      mesh.position.set(center.x, 0, center.z);
      mesh.scale.setScalar(Math.max(size.x, size.z, size.y * 0.6) * 3 + 0.5);
      mesh.updateMatrixWorld(true);
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      fade.dispose();
    },
  };
}
