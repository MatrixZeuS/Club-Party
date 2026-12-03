// Procedural textures, geometry profiles, and GPU/software-WebGL detection for Bowling.
// Zero external asset URLs: everything is generated in code for instant offline & sandbox reliability.

import * as THREE from 'three';

/**
 * Detects software WebGL (SwiftShader, llvmpipe, WARP) from the WebGL2 renderer string.
 * Used strictly for rendering cost (pixel ratio, shadows, antialias, frame pacing) without altering scene logic.
 */
export const IS_SOFTWARE_GL: boolean = (() => {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
})();

/**
 * Creates a tileable stylized maple lane plank CanvasTexture in SRGB color space.
 */
export function createWoodLaneTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#E6B87D';
    ctx.fillRect(0, 0, 512, 512);

    // Alternating maple boards across the lane width
    const boardCount = 24;
    const boardWidth = 512 / boardCount;
    const tones = ['#E9BE85', '#DFAD6F', '#ECC58F', '#D8A364', '#E4B578'];

    for (let i = 0; i < boardCount; i++) {
      ctx.fillStyle = tones[(i * 7 + 3) % tones.length];
      ctx.fillRect(i * boardWidth, 0, boardWidth, 512);

      // Subtle board seam
      ctx.fillStyle = 'rgba(120, 72, 28, 0.22)';
      ctx.fillRect(i * boardWidth, 0, 1.5, 512);

      // Staggered horizontal plank joints
      const jointY = ((i * 137) % 420) + 40;
      ctx.fillStyle = 'rgba(110, 64, 24, 0.18)';
      ctx.fillRect(i * boardWidth, jointY, boardWidth, 2);
    }

    // Subtle longitudinal wood grain streaks
    ctx.fillStyle = 'rgba(145, 86, 36, 0.08)';
    for (let g = 0; g < 90; g++) {
      const gx = (g * 59) % 508;
      const gy = (g * 97) % 460;
      ctx.fillRect(gx, gy, 2, 48);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 6);
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Creates a radial soft contact shadow texture for grounding pins and balls.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.55)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.22)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates the classic bowling pin LatheGeometry profile with a bottom-center pivot (y = 0..0.51m).
 */
export function createPinLatheGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.044, 0.0),
    new THREE.Vector2(0.068, 0.075),
    new THREE.Vector2(0.084, 0.165),
    new THREE.Vector2(0.072, 0.255),
    new THREE.Vector2(0.039, 0.34),
    new THREE.Vector2(0.032, 0.388),
    new THREE.Vector2(0.047, 0.442),
    new THREE.Vector2(0.042, 0.486),
    new THREE.Vector2(0.02, 0.506),
    new THREE.Vector2(0.0, 0.512),
  ];
  const geom = new THREE.LatheGeometry(points, 14);
  geom.computeVertexNormals();
  return geom;
}
