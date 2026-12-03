// Procedural textures, extruded paddle geometry, and Software-GL guard for Table Tennis.
// Zero external asset URLs: every surface and material is generated procedurally in code.

import * as THREE from 'three';
import { IS_SOFTWARE_GL, createContactShadowTexture } from '../bowling/alleyMaterials';

export { IS_SOFTWARE_GL, createContactShadowTexture };

/**
 * Generates an official matte navy-blue tournament table-top texture with crisp white markings.
 */
export function createTableTopTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Rich matte tournament blue with subtle playing-surface grain
    ctx.fillStyle = '#153E75';
    ctx.fillRect(0, 0, 512, 1024);

    // Subtle matte micro-sheen variation across half-tables
    const grad = ctx.createLinearGradient(0, 0, 0, 1024);
    grad.addColorStop(0, 'rgba(255,255,255,0.03)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.04)');
    grad.addColorStop(1, 'rgba(255,255,255,0.03)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 1024);

    // Crisp 2cm equivalent white boundary lines + center service line
    ctx.fillStyle = '#F8FAFC';
    const edge = 14;
    ctx.fillRect(0, 0, 512, edge); // Far end line
    ctx.fillRect(0, 1024 - edge, 512, edge); // Near end line
    ctx.fillRect(0, 0, edge, 1024); // Left sideline
    ctx.fillRect(512 - edge, 0, edge, 1024); // Right sideline
    ctx.fillRect(256 - 4, 0, 8, 1024); // Center service line

    // Subtle net shadow line across center
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(0, 512 - 3, 512, 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a semi-transparent woven nylon net grid texture.
 */
export function createNetMeshTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.fillRect(0, 0, 256, 64);

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
    ctx.lineWidth = 1.5;
    for (let x = 0; x <= 256; x += 8) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 64);
      ctx.stroke();
    }
    for (let y = 0; y <= 64; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an indoor synthetic court floor tile texture for the sports hall.
 */
export function createCourtFloorTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#3B1E26'; // Championship crimson-plum court mat
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a beveled teardrop table-tennis paddle blade geometry centered at the blade center.
 */
export function createPaddleBladeGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.088);
  shape.bezierCurveTo(0.058, -0.088, 0.082, -0.036, 0.078, 0.018);
  shape.bezierCurveTo(0.074, 0.068, 0.044, 0.095, 0, 0.095);
  shape.bezierCurveTo(-0.044, 0.095, -0.074, 0.068, -0.078, 0.018);
  shape.bezierCurveTo(-0.082, -0.036, -0.058, -0.088, 0, -0.088);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.004,
    bevelEnabled: true,
    bevelThickness: 0.001,
    bevelSize: 0.0015,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}
