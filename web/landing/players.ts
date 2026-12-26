// The batter and the bowler. Each is a set of limbs hung between points: a pose says where the
// hips, chest, hands and feet are, and the elbows and knees are worked out from that.
// All the parts are fused into one skinned mesh, so a whole player is a single thing to draw.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const UP = new T.Vector3(0, 1, 0);

export type Pose = {
  hip: T.Vector3;
  chest: T.Vector3;
  facing: T.Vector3;
  look: T.Vector3;
  handL: T.Vector3;
  handR: T.Vector3;
  footL: T.Vector3;
  footR: T.Vector3;
};

export const newPose = (): Pose => ({
  hip: new T.Vector3(),
  chest: new T.Vector3(),
  facing: new T.Vector3(0, 0, 1),
  look: new T.Vector3(0, 0, 1),
  handL: new T.Vector3(),
  handR: new T.Vector3(),
  footL: new T.Vector3(),
  footR: new T.Vector3(),
});

export type Player = { group: T.Group; pose: Pose; apply(): void };

/** A limb of length 1 along +y, with rounded ends and a little muscle. */
function limbShape(from: number, to: number, bulge: number, length: number): T.BufferGeometry {
  const points: T.Vector2[] = [];
  for (let i = 0; i <= 5; i += 1) {
    const a = (i / 5) * (Math.PI / 2);
    points.push(new T.Vector2(Math.sin(a) * from, (-Math.cos(a) * from) / length));
  }
  for (let i = 1; i < 9; i += 1) {
    const t = i / 9;
    points.push(new T.Vector2(T.MathUtils.lerp(from, to, t) + bulge * Math.sin(Math.PI * t ** 0.8), t));
  }
  for (let i = 0; i <= 5; i += 1) {
    const a = (i / 5) * (Math.PI / 2);
    points.push(new T.Vector2(Math.cos(a) * to, 1 + (Math.sin(a) * to) / length));
  }
  return new T.LatheGeometry(points, 16);
}

export function makePlayer(kit: { shirt: number; trousers: number; trim: number; batting: boolean }): Player {
  const group = new T.Group();
  const shirt = new T.Color(kit.shirt);
  const trousers = new T.Color(kit.trousers);
  const trim = new T.Color(kit.trim);
  const skin = new T.Color(0x8a5638);
  const white = new T.Color(0xeeece4);
  const dark = new T.Color(0x1c2420);

  const bones: T.Bone[] = [];
  const parts: T.BufferGeometry[] = [];
  const makeBone = (): T.Bone => {
    const bone = new T.Bone();
    bones.push(bone);
    group.add(bone);
    return bone;
  };
  /** Paint a shape one colour and fix it to a bone: its own, or one it shares. */
  const add = (shape: T.BufferGeometry, colour: T.Color, to: T.Bone = makeBone()): T.Bone => {
    const geometry = shape.clone();
    const count = geometry.attributes.position!.count;
    const colours = new Float32Array(count * 3);
    const index = new Uint16Array(count * 4);
    const weight = new Float32Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      colour.toArray(colours, i * 3);
      index[i * 4] = bones.indexOf(to);
      weight[i * 4] = 1;
    }
    geometry.deleteAttribute('uv');
    geometry.setAttribute('color', new T.BufferAttribute(colours, 3));
    geometry.setAttribute('skinIndex', new T.BufferAttribute(index, 4));
    geometry.setAttribute('skinWeight', new T.BufferAttribute(weight, 4));
    parts.push(geometry);
    return to;
  };

  // Body: built around the hips, chest up +y, front +z.
  const body = makeBone();
  const profile = [[0.0, -0.06], [0.135, -0.05], [0.15, 0.04], [0.142, 0.14], [0.165, 0.28], [0.18, 0.39], [0.165, 0.48], [0.1, 0.54], [0.055, 0.565], [0.0, 0.57]];
  add(new T.LatheGeometry(new T.SplineCurve(profile.map(([x, y]) => new T.Vector2(x, y))).getPoints(28).map((p) => new T.Vector2(Math.max(0, p.x), p.y)), 24).scale(1.08, 1, 0.68), shirt, body);
  add(new T.SphereGeometry(0.155, 20, 14).scale(1.02, 0.82, 0.76), trousers, body);
  add(new T.CylinderGeometry(0.05, 0.058, 0.12, 14).translate(0, 0.585, 0), skin, body);

  const head = makeBone();
  add(new T.SphereGeometry(0.105, 22, 18).scale(0.88, 1.16, 1), skin, head);
  add(new T.SphereGeometry(0.02, 8, 8).scale(0.8, 1.2, 1).translate(0, -0.01, 0.105), skin, head);
  if (kit.batting) {
    add(new T.SphereGeometry(0.135, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.95, 1.08, 1.06).translate(0, 0.01, -0.005), trim, head);
    add(new T.CylinderGeometry(0.125, 0.135, 0.012, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(0.12).translate(0, 0.045, 0.06), trim, head);
    for (const y of [-0.015, -0.05, -0.085]) {
      add(new T.TorusGeometry(0.118, 0.0045, 6, 20, Math.PI).rotateX(Math.PI / 2).translate(0, y, 0.03), dark, head);
    }
  } else {
    add(new T.SphereGeometry(0.112, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.46).scale(0.94, 1.14, 1.04).translate(0, 0.012, -0.004), dark, head);
    add(new T.TorusGeometry(0.103, 0.011, 8, 28).rotateX(Math.PI / 2 - 0.1).scale(0.92, 1, 1.04).translate(0, 0.045, 0), trim, head);
  }

  const upperArm = limbShape(0.062, 0.045, 0.008, 0.29);
  const foreArm = limbShape(0.043, 0.03, 0.007, 0.27);
  const thigh = limbShape(0.092, 0.064, 0.008, 0.44);
  const shin = limbShape(0.062, 0.043, 0.01, 0.43);
  const pad = limbShape(0.092, 0.07, 0.006, 0.43).scale(1, 1, 1.05);
  const shoe = new T.SphereGeometry(0.06, 16, 12).scale(0.78, 0.66, 1.95).translate(0, -0.028, 0.045);
  const hand = kit.batting ? new T.SphereGeometry(0.058, 14, 12).scale(1, 0.85, 1.12) : new T.SphereGeometry(0.04, 12, 10).scale(0.9, 1.25, 0.8);

  const side = (sign: 1 | -1) => ({
    sign,
    upperArm: add(upperArm, shirt),
    foreArm: add(foreArm, skin),
    hand: add(hand, kit.batting ? white : skin),
    thigh: add(thigh, trousers),
    shin: add(shin, trousers),
    pad: kit.batting ? add(pad, white) : null,
    shoe: add(shoe, white),
  });
  const left = side(-1);
  const right = side(1);

  const figure = new T.SkinnedMesh(mergeGeometries(parts), new T.MeshLambertMaterial({ vertexColors: true }));
  figure.bind(new T.Skeleton(bones, bones.map(() => new T.Matrix4())), new T.Matrix4());
  figure.castShadow = true;
  figure.frustumCulled = false;
  group.add(figure);

  const pose = newPose();
  const up = new T.Vector3();
  const across = new T.Vector3();
  const ahead = new T.Vector3();
  const root = new T.Vector3();
  const joint = new T.Vector3();
  const along = new T.Vector3();
  const pole = new T.Vector3();
  const basis = new T.Matrix4();

  function lay(mesh: T.Object3D, a: T.Vector3, b: T.Vector3): void {
    along.subVectors(b, a);
    const length = along.length();
    mesh.position.copy(a);
    mesh.scale.set(1, length, 1);
    mesh.quaternion.setFromUnitVectors(UP, along.divideScalar(length || 1));
  }

  /** The elbow or knee between two ends, bent towards `pole`. */
  function bend(a: T.Vector3, b: T.Vector3, first: number, second: number): T.Vector3 {
    along.subVectors(b, a);
    const reach = Math.min(along.length(), (first + second) * 0.998);
    along.normalize();
    const d = (first * first - second * second + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(0, first * first - d * d));
    pole.addScaledVector(along, -pole.dot(along)).normalize();
    return joint.copy(a).addScaledVector(along, d).addScaledVector(pole, h);
  }

  function apply(): void {
    up.subVectors(pose.chest, pose.hip).normalize();
    ahead.copy(pose.facing).addScaledVector(up, -pose.facing.dot(up)).normalize();
    across.crossVectors(up, ahead).normalize();
    body.position.copy(pose.hip);
    body.quaternion.setFromRotationMatrix(basis.makeBasis(across, up, ahead));
    // The player's right is the negative of up x ahead.
    const rightward = across.clone().negate();

    head.position.copy(pose.hip).addScaledVector(up, 0.7).addScaledVector(ahead, 0.02);
    head.lookAt(along.copy(head.position).add(pose.look));

    for (const s of [left, right]) {
      const handAt = s === left ? pose.handL : pose.handR;
      const footAt = s === left ? pose.footL : pose.footR;

      root.copy(pose.hip).addScaledVector(up, 0.455).addScaledVector(rightward, s.sign * 0.185);
      pole.set(0, -0.8, 0).addScaledVector(rightward, s.sign * 0.7).addScaledVector(ahead, -0.35);
      const elbow = bend(root, handAt, 0.29, 0.27).clone();
      lay(s.upperArm, root, elbow);
      lay(s.foreArm, elbow, handAt);
      s.hand.position.copy(handAt);
      s.hand.quaternion.copy(s.foreArm.quaternion);

      root.copy(pose.hip).addScaledVector(rightward, s.sign * 0.09).addScaledVector(up, -0.03);
      pole.copy(ahead).addScaledVector(rightward, s.sign * 0.25);
      const knee = bend(root, footAt, 0.44, 0.43).clone();
      lay(s.thigh, root, knee);
      lay(s.shin, knee, footAt);
      if (s.pad) {
        lay(s.pad, knee, footAt);
        s.pad.position.addScaledVector(ahead, 0.022);
      }
      s.shoe.position.copy(footAt);
      s.shoe.rotation.set(0, Math.atan2(ahead.x, ahead.z), 0);
    }
  }

  return { group, pose, apply };
}
