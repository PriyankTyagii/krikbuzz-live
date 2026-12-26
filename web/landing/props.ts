// The things on the ground: a willow bat, a leather ball, stumps, and the stadium round them.
// Everything is built here from shapes and small painted canvases, so there are no model
// files to download.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const COLOURS = { night: 0x0a1f15, turf: 0x1f5a36, chalk: 0xf6f8f3, leather: 0x9c1c1c, gold: 0xf0b429 };

function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A cricket ball: polished leather, and rows of stitching standing proud of the seam. */
export function makeBall(radius: number, detail: number): T.Group {
  const group = new T.Group();
  const leather = paint(512, 256, (c) => {
    c.fillStyle = '#a01d1d';
    c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 2600; i += 1) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(60,4,4,.16)' : 'rgba(255,150,130,.07)';
      c.fillRect(Math.random() * 512, Math.random() * 256, 1 + Math.random() * 3, 1);
    }
  });
  group.add(
    new T.Mesh(
      new T.SphereGeometry(radius, detail, detail / 2),
      new T.MeshPhongMaterial({ map: leather, specular: 0x8a6a62, shininess: 58 }),
    ),
  );

  const perRow = 72;
  const rows = [-0.17, -0.1, -0.035, 0.035, 0.1, 0.17];
  const stitches = new T.InstancedMesh(
    new T.BoxGeometry(radius * 0.058, radius * 0.024, radius * 0.02),
    new T.MeshLambertMaterial({ color: 0xf3ead6 }),
    perRow * rows.length,
  );
  const at = new T.Object3D();
  let n = 0;
  rows.forEach((offset, row) => {
    const ring = Math.sqrt(1 - offset * offset) * radius * 1.004;
    for (let i = 0; i < perRow; i += 1) {
      const a = (i / perRow) * Math.PI * 2;
      at.position.set(Math.cos(a) * ring, offset * radius, Math.sin(a) * ring);
      at.lookAt(0, 0, 0);
      at.rotateZ(row % 2 === 0 ? 0.5 : -0.5);
      at.updateMatrix();
      stitches.setMatrixAt(n, at.matrix);
      n += 1;
    }
  });
  group.add(stitches);
  return group;
}

/**
 * A bat, hanging from the top of its handle at the origin. The blade is swept from
 * cross-sections: flat on the hitting side (-z), with a spine down the back (+z).
 */
export function makeBat(): T.Group {
  const group = new T.Group();
  const top = -0.42;
  const length = 0.86;
  const slices = 40;
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const across = [-1, -0.82, -0.4, 0, 0.4, 0.82, 1, 0.82, 0, -0.82];

  for (let s = 0; s <= slices; s += 1) {
    const t = s / slices;
    const shoulder = T.MathUtils.smoothstep(t, 0, 0.12);
    const toe = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.94) / 0.066) ** 2));
    const half = T.MathUtils.lerp(0.03, 0.085, shoulder) * (0.55 + 0.45 * toe);
    const spine = 0.02 + 0.05 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.86)) ** 1.3;
    across.forEach((u, i) => {
      const back = i < 7;
      const z = back ? 0.012 + spine * (1 - Math.abs(u)) ** 0.9 : -0.022;
      positions.push(u * half, top - t * length, Math.abs(u) === 1 ? 0 : z);
      uvs.push(u * 0.5 + 0.5, 1 - t);
    });
  }
  const around = across.length;
  for (let s = 0; s < slices; s += 1) {
    for (let i = 0; i < around; i += 1) {
      const a = s * around + i;
      const b = s * around + ((i + 1) % around);
      index.push(a, a + around, b, b, a + around, b + around);
    }
  }
  const last = slices * around;
  for (let i = 1; i < around - 1; i += 1) index.push(last, last + i + 1, last + i);

  const blade = new T.BufferGeometry();
  blade.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  blade.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  blade.setIndex(index);
  blade.computeVertexNormals();

  const willow = paint(256, 1024, (c) => {
    c.fillStyle = '#e2bf8a';
    c.fillRect(0, 0, 256, 1024);
    for (let x = 6; x < 256; x += 14 + Math.random() * 12) {
      c.strokeStyle = `rgba(140,90,40,${0.18 + Math.random() * 0.2})`;
      c.lineWidth = 1 + Math.random() * 2;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 6, 340, x - 6, 680, x + 3, 1024);
      c.stroke();
    }
    c.fillStyle = '#123b27';
    c.fillRect(0, 210, 256, 330);
    c.fillStyle = '#f0b429';
    c.fillRect(0, 198, 256, 12);
    c.fillRect(0, 540, 256, 12);
    c.save();
    c.translate(128, 375);
    c.rotate(-Math.PI / 2);
    c.fillStyle = '#f6f8f3';
    c.font = '800 62px "Mona Sans Variable", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('Krikbuzz', 0, 0);
    c.restore();
  });
  group.add(new T.Mesh(blade, new T.MeshPhongMaterial({ map: willow, specular: 0x3a3226, shininess: 26, side: T.DoubleSide })));

  const grip = paint(32, 256, (c) => {
    for (let y = 0; y < 256; y += 8) {
      c.fillStyle = y % 16 ? '#7e1717' : '#a82222';
      c.fillRect(0, y, 32, 8);
    }
  });
  const handle = new T.Mesh(new T.CylinderGeometry(0.024, 0.027, 0.46, 18), new T.MeshLambertMaterial({ map: grip }));
  handle.position.y = -0.21;
  group.add(handle);
  return group;
}

export type Wicket = { group: T.Group; stumps: T.Mesh[]; bails: T.Mesh[] };

export function makeWicket(): Wicket {
  const group = new T.Group();
  const wood = new T.MeshLambertMaterial({ color: 0xe8cf9f });
  const stumps = [-0.115, 0, 0.115].map((x) => {
    // Pivots at the ground, so a stump can be knocked over.
    const geometry = new T.CylinderGeometry(0.02, 0.022, 0.74, 14).translate(0, 0.37, 0);
    const stump = new T.Mesh(geometry, wood);
    stump.position.x = x;
    group.add(stump);
    return stump;
  });
  const lit = new T.MeshLambertMaterial({ color: 0xffd9a0, emissive: 0xff5a2a, emissiveIntensity: 0.25 });
  const bails = [-0.058, 0.058].map((x) => {
    const bail = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 0.11, 10).rotateZ(Math.PI / 2), lit);
    bail.position.set(x, 0.752, 0);
    group.add(bail);
    return bail;
  });
  return { group, stumps, bails };
}

/** The bowler's end never gets hit, so it is one fixed piece. */
export function makeFarWicket(): T.Mesh {
  const parts = [-0.115, 0, 0.115].map((x) => new T.CylinderGeometry(0.02, 0.022, 0.74, 10).translate(x, 0.37, 0));
  parts.push(new T.CylinderGeometry(0.012, 0.012, 0.22, 8).rotateZ(Math.PI / 2).translate(0, 0.752, 0));
  return new T.Mesh(mergeGeometries(parts), new T.MeshLambertMaterial({ color: 0xe8cf9f }));
}

/** 0 is standing, 1 is flattened. Driven by a ball in play, or by scrolling. */
export function breakWicket(wicket: Wicket, k: number): void {
  wicket.stumps.forEach((stump, i) => {
    stump.rotation.set(k * (0.75 + i * 0.22), 0, (i - 1) * -0.45 * k);
  });
  wicket.bails.forEach((bail, i) => {
    const side = i === 0 ? -1 : 1;
    bail.position.set(side * (0.058 + k * 0.5), Math.max(0.02, 0.752 + k * 1.5 - k * k * 1.7), k * 0.75);
    bail.rotation.set(k * 7, side * k * 5, side * k * 4);
  });
  (wicket.bails[0]!.material as T.MeshLambertMaterial).emissiveIntensity = k > 0 ? 2.4 : 0.25;
}

export type Plate = { group: T.Group; face: T.MeshLambertMaterial };

/** Scoreboard tins for the "call the over" scene. */
export function makePlates(): Plate[] {
  return ['0–5', '6–10', '11+'].map((text, i) => {
    const map = paint(256, 320, (c) => {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, 256, 320);
      c.fillStyle = '#123b27';
      c.font = '800 112px "Mona Sans Variable", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, 128, 168, 220);
    });
    const face = new T.MeshLambertMaterial({ map });
    const edge = new T.MeshLambertMaterial({ color: 0x0a2618 });
    const group = new T.Group();
    group.add(new T.Mesh(new T.BoxGeometry(1.2, 1.5, 0.07), [edge, edge, edge, edge, face, edge]));
    group.position.x = (i - 1) * 1.38;
    return { group, face };
  });
}

function glow(): T.CanvasTexture {
  return paint(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(230,245,235,.55)');
    g.addColorStop(1, 'rgba(200,230,215,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}

export type Ground = { group: T.Group; cheer(amount: number, now: number): void };

export function makeGround(crowdSize: number): Ground {
  const group = new T.Group();

  const turf = paint(1024, 1024, (c) => {
    for (let i = 0; i < 16; i += 1) {
      c.fillStyle = i % 2 ? '#34552f' : '#3f6338';
      c.fillRect(i * 64, 0, 64, 1024);
    }
    for (let i = 0; i < 9000; i += 1) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(12,34,14,.1)' : 'rgba(170,200,120,.05)';
      c.fillRect(Math.random() * 1024, Math.random() * 1024, 1, 1 + Math.random() * 2);
    }
    c.strokeStyle = '#f6f8f3';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(512, 512, 488, 0, Math.PI * 2);
    c.stroke();
  });
  const field = new T.Mesh(new T.CircleGeometry(66, 72), new T.MeshLambertMaterial({ map: turf }));
  field.rotation.x = -Math.PI / 2;
  field.position.z = -9;
  field.receiveShadow = true;
  group.add(field);

  // Blades of grass close up: one small tile, repeated over the part of the field near the camera.
  const blades = paint(256, 256, (c) => {
    for (let i = 0; i < 2600; i += 1) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      c.strokeStyle = Math.random() < 0.55 ? 'rgba(8,26,10,.3)' : 'rgba(176,206,120,.2)';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (Math.random() - 0.5) * 6, y + 4 + Math.random() * 7);
      c.stroke();
    }
  });
  blades.wrapS = blades.wrapT = T.RepeatWrapping;
  blades.repeat.set(34, 34);
  const near = new T.Mesh(new T.PlaneGeometry(52, 52), new T.MeshLambertMaterial({ map: blades, transparent: true, depthWrite: false }));
  near.rotation.x = -Math.PI / 2;
  near.position.set(0, 0.004, -8);
  near.receiveShadow = true;
  group.add(near);

  const strip = paint(512, 2048, (c) => {
    c.fillStyle = '#b39a70';
    c.fillRect(0, 0, 512, 2048);
    // Rolled soil: soft patches, worn darker where bowlers land and batters stand.
    const patch = (x: number, y: number, r: number, colour: string): void => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, colour);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    };
    for (let i = 0; i < 150; i += 1) {
      patch(Math.random() * 512, Math.random() * 2048, 40 + Math.random() * 110, Math.random() < 0.5 ? 'rgba(96,74,44,.13)' : 'rgba(226,208,168,.13)');
    }
    for (const y of [330, 1790]) for (let i = 0; i < 16; i += 1) patch(150 + Math.random() * 220, y + (Math.random() - 0.5) * 170, 34 + Math.random() * 44, 'rgba(82,58,32,.2)');
    for (let i = 0; i < 9000; i += 1) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(70,52,28,.12)' : 'rgba(244,228,192,.1)';
      c.fillRect(Math.random() * 512, Math.random() * 2048, 1 + Math.random() * 2, 1 + Math.random() * 3);
    }
    c.lineWidth = 1;
    for (let i = 0; i < 80; i += 1) {
      let x = Math.random() * 512;
      let y = Math.random() * 2048;
      c.strokeStyle = 'rgba(66,46,24,.22)';
      c.beginPath();
      c.moveTo(x, y);
      for (let k = 0; k < 5; k += 1) c.lineTo((x += (Math.random() - 0.5) * 24), (y += Math.random() * 16));
      c.stroke();
    }
  });
  const pitch = new T.Mesh(new T.PlaneGeometry(3, 23), new T.MeshLambertMaterial({ map: strip }));
  pitch.rotation.x = -Math.PI / 2;
  pitch.position.set(0, 0.01, -8.6);
  pitch.receiveShadow = true;
  group.add(pitch);

  const chalk = new T.MeshBasicMaterial({ color: 0xe9eee6 });
  const lines: T.BufferGeometry[] = [];
  for (const [w, d, x, z] of [[3, 0.05, 0, -0.55], [2.6, 0.05, 0, 0.7], [3, 0.05, 0, -16.7], [0.05, 1.5, -1.32, 0], [0.05, 1.5, 1.32, 0]] as const) {
    lines.push(new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.02, z));
  }
  group.add(new T.Mesh(mergeGeometries(lines), chalk));

  const stand = new T.Mesh(
    new T.CylinderGeometry(92, 68, 22, 72, 1, true),
    new T.MeshLambertMaterial({ color: 0x0d2a1c, side: T.BackSide }),
  );
  stand.position.set(0, 11.5, -9);
  group.add(stand);

  // The crowd: one point a person. The graphics card moves them, so a cheer costs nothing here.
  const seats = new Float32Array(crowdSize * 3);
  const shirts = new Float32Array(crowdSize * 3);
  const moods = new Float32Array(crowdSize);
  const palette = [0xf6f8f3, 0xe9b04a, 0x5b8fce, 0xc0503f, 0x86b493].map((c) => new T.Color(c));
  for (let i = 0; i < crowdSize; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const h = Math.floor(Math.random() * 22) / 22;
    const r = 68 + h * 21;
    seats.set([Math.cos(a) * r, 1.8 + h * 19.6 + Math.random() * 0.25, Math.sin(a) * r - 9], i * 3);
    const shade = 0.12 + Math.random() * 0.36;
    const shirt = palette[Math.floor(Math.random() * palette.length)]!;
    shirts.set([shirt.r * shade, shirt.g * shade, shirt.b * shade], i * 3);
    moods[i] = Math.random();
  }
  const people = new T.BufferGeometry();
  people.setAttribute('position', new T.BufferAttribute(seats, 3));
  people.setAttribute('shirt', new T.BufferAttribute(shirts, 3));
  people.setAttribute('mood', new T.BufferAttribute(moods, 1));
  const crowd = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { now: { value: 0 }, cheer: { value: 0 }, dots: { value: 700 } },
    vertexShader: `
      attribute vec3 shirt;
      attribute float mood;
      uniform float now, cheer, dots;
      varying vec3 tint;
      void main() {
        vec3 at = position;
        at.y += abs(sin(now * (5.0 + mood * 4.0) + mood * 40.0)) * cheer * (0.35 + mood * 0.7);
        at.x += sin(now * 0.7 + mood * 30.0) * 0.05;
        // A few phones flash, more of them when something happens.
        float flash = step(0.9965 - cheer * 0.03, fract(sin(floor(now * 9.0) * 12.9898 + mood * 7823.3) * 43758.5));
        tint = shirt * (1.0 + cheer * 0.9) + flash * vec3(0.95, 0.92, 0.82);
        vec4 seen = modelViewMatrix * vec4(at, 1.0);
        gl_PointSize = clamp(dots * (0.62 + mood * 0.25) / -seen.z, 1.5, 14.0);
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `
      varying vec3 tint;
      void main() {
        float d = length((gl_PointCoord - 0.5) * vec2(1.35, 1.0));
        gl_FragColor = vec4(tint, 1.0 - smoothstep(0.28, 0.5, d));
        #include <colorspace_fragment>
      }`,
  });
  const stands = new T.Points(people, crowd);
  stands.onBeforeRender = (renderer, _scene, camera) => {
    // Point sizes are in pixels, so they follow the canvas height and the zoom.
    crowd.uniforms.dots!.value = renderer.domElement.height * 0.5 * (camera as T.PerspectiveCamera).projectionMatrix.elements[5]!;
  };
  group.add(stands);

  const halo = glow();
  const bulbs = paint(256, 144, (c) => {
    c.fillStyle = '#16241c';
    c.fillRect(0, 0, 256, 144);
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 7; x += 1) {
      const g = c.createRadialGradient(20 + x * 36, 18 + y * 36, 2, 20 + x * 36, 18 + y * 36, 18);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#f2fff6');
      g.addColorStop(1, 'rgba(180,220,200,0)');
      c.fillStyle = g;
      c.fillRect(2 + x * 36, y * 36, 36, 36);
    }
  });
  for (const a of [-2.25, -1.12, 0.55, 2.6]) {
    const x = Math.cos(a) * 88;
    const z = Math.sin(a) * 88 - 9;
    const mast = new T.Mesh(new T.CylinderGeometry(0.5, 0.9, 44, 8), new T.MeshLambertMaterial({ color: 0x1b3a2a }));
    mast.position.set(x, 22, z);
    group.add(mast);
    const lamps = new T.Mesh(new T.PlaneGeometry(13, 7), new T.MeshBasicMaterial({ map: bulbs, color: 0xf4fff6, side: T.DoubleSide, fog: false }));
    lamps.position.set(x * 0.985, 44, z * 0.985);
    lamps.lookAt(0, 4, -9);
    group.add(lamps);
    const light = new T.Sprite(
      new T.SpriteMaterial({ map: halo, blending: T.AdditiveBlending, transparent: true, opacity: 0.75, depthWrite: false, fog: false }),
    );
    light.position.set(x * 0.95, 44, z * 0.95);
    light.scale.set(56, 44, 1);
    group.add(light);
  }

  return {
    group,
    cheer(amount, now) {
      crowd.uniforms.cheer!.value = amount;
      crowd.uniforms.now!.value = now;
    },
  };
}
