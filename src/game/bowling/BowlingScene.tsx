// React Three Fiber + Rapier 3D Bowling scene.
// Renders a stylized low-poly alley, 10 pins with Rapier rigid-body collisions,
// active player ball, pre-throw aim indicator, camera choreography, and pin-setter animations.

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  BallCollider,
  CuboidCollider,
  CylinderCollider,
  Physics,
  RigidBody,
  useRapier,
  type RapierRigidBody,
} from '@react-three/rapier';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  IS_SOFTWARE_GL,
  createContactShadowTexture,
  createPinLatheGeometry,
  createWoodLaneTexture,
} from './alleyMaterials';
import type { BowlingTurnPhase } from '../types';

export const LANE_HALF_WIDTH = 0.72;
export const BALL_RADIUS = 0.155;
export const BALL_START_Z = 4.55;
export const PIN_DECK_HEAD_Z = -4.25;

// Standard 10-pin triangle positions (Pin 1 in front -> Pins 7..10 cleanly inside ±0.72m lane edges)
export const PIN_HOME_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [0, -4.25], // Pin 1 (Headpin)
  [-0.205, -4.64], // Pin 2
  [0.205, -4.64], // Pin 3
  [-0.41, -5.03], // Pin 4
  [0, -5.03], // Pin 5
  [0.41, -5.03], // Pin 6
  [-0.615, -5.42], // Pin 7
  [-0.205, -5.42], // Pin 8
  [0.205, -5.42], // Pin 9
  [0.615, -5.42], // Pin 10
];

export interface ThrowLaunchCommand {
  id: number;
  aimX: number;
  power: number; // 0..1
  directionAngleDeg: number;
  curveFactor: number; // -1..1 subtle natural hook
}

export interface BowlingSimulationBridge {
  turnPhase: BowlingTurnPhase;
  aimX: number;
  standingPins: boolean[];
  activePlayerColor: string;
  throwCommand: ThrowLaunchCommand | null;
  resetCounter: number;
  onThrowSettled: (nextStandingPins: boolean[]) => void;
  onResetAnimationComplete: () => void;
}

// Pre-allocated scratch math helpers (zero per-frame GC inside useFrame)
const _upVec = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _camTargetPos = new THREE.Vector3(0, 1.66, 7.82);
const _camTargetLook = new THREE.Vector3(0, -0.04, -2.1);
const _camCurrentLook = new THREE.Vector3(0, -0.04, -2.1);

/**
 * Generates procedural studio PBR reflections via RoomEnvironment without external HDR URLs.
 */
function StudioEnvironment() {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = new RoomEnvironment();
    const envTexture = pmrem.fromScene(env, 0.04).texture;
    scene.environment = envTexture;
    scene.environmentIntensity = 0.72;
    env.dispose();
    pmrem.dispose();

    return () => {
      scene.environment = null;
      envTexture.dispose();
    };
  }, [gl, scene]);

  return null;
}

/**
 * Paces both WebGL rendering and Rapier fixed-step physics on CPU/Software WebGL
 * using gl.fenceSync + 80ms cooldown so headless captures and DOM UI stay responsive.
 */
function SoftwareGlPacer() {
  const { gl, invalidate } = useThree();
  const { step } = useRapier();

  useEffect(() => {
    if (!IS_SOFTWARE_GL) return;
    let cancelled = false;
    let timerId = 0;
    let lastTickMs = performance.now();

    const context = gl.getContext() as WebGL2RenderingContext;

    const advanceAndRender = () => {
      if (cancelled) return;
      const now = performance.now();
      const elapsedS = Math.min(Math.max((now - lastTickMs) / 1000, 1 / 60), 0.14);
      lastTickMs = now;
      step(elapsedS);
      invalidate();
      scheduleNext();
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const sync =
        typeof context.fenceSync === 'function'
          ? context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0)
          : null;
      context.flush();

      if (!sync) {
        timerId = window.setTimeout(advanceAndRender, 80);
        return;
      }

      const poll = () => {
        if (cancelled) {
          context.deleteSync(sync);
          return;
        }
        const status = context.getSyncParameter(sync, context.SYNC_STATUS);
        if (status === context.UNSIGNALED) {
          timerId = window.setTimeout(poll, 6);
        } else {
          context.deleteSync(sync);
          timerId = window.setTimeout(advanceAndRender, 80);
        }
      };

      timerId = window.setTimeout(poll, 6);
    };

    // Initial render passes frame 0 before stepping physics so pin positions sync first
    invalidate();
    scheduleNext();

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [gl, invalidate, step]);

  return null;
}

interface BowlingWorldProps {
  bridgeRef: React.RefObject<BowlingSimulationBridge>;
}

function BowlingWorld({ bridgeRef }: BowlingWorldProps) {
  const { gl, camera } = useThree();
  const ballBodyRef = useRef<RapierRigidBody | null>(null);
  const pinBodyRefs = useRef<Array<RapierRigidBody | null>>(Array(10).fill(null));
  const pinVisualRefs = useRef<Array<THREE.Group | null>>(Array(10).fill(null));
  const sweepBarRef = useRef<THREE.Group | null>(null);
  const returnBallRef = useRef<THREE.Mesh | null>(null);
  const aimGroupRef = useRef<THREE.Group | null>(null);
  const ballShellMatRef = useRef<THREE.MeshPhysicalMaterial | null>(null);
  const returnBallMatRef = useRef<THREE.MeshPhysicalMaterial | null>(null);
  const hoodAccentMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const sweepAccentMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const aimLineMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const aimTipMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const lastColorRef = useRef<string>('');

  const lastLaunchedIdRef = useRef<number>(0);
  const lastResetCounterRef = useRef<number>(-1);
  const throwElapsedRef = useRef<number>(0);
  const settleTimerRef = useRef<number>(0);
  const resetAnimTimerRef = useRef<number>(0);
  const settledForThrowIdRef = useRef<number>(0);
  const curveBiasRef = useRef<number>(0);

  const maxAnisotropy = useMemo(
    () => Math.min(8, gl.capabilities.getMaxAnisotropy()),
    [gl]
  );

  const laneTexture = useMemo(() => createWoodLaneTexture(maxAnisotropy), [maxAnisotropy]);
  const contactShadowTex = useMemo(() => createContactShadowTexture(), []);
  const pinGeo = useMemo(() => createPinLatheGeometry(), []);

  useEffect(() => {
    return () => {
      laneTexture.dispose();
      contactShadowTex.dispose();
      pinGeo.dispose();
    };
  }, [laneTexture, contactShadowTex, pinGeo]);

  // Places standing pins cleanly at their triangle coordinates and parks knocked pins out of play
  const syncPinDeckBodies = (standingPins: boolean[]) => {
    for (let i = 0; i < 10; i++) {
      const body = pinBodyRefs.current[i];
      if (!body) continue;
      const [px, pz] = PIN_HOME_POSITIONS[i];
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      if (standingPins[i]) {
        body.setTranslation({ x: px, y: 0.255, z: pz }, true);
        body.wakeUp();
      } else {
        body.setTranslation({ x: px, y: -3.5, z: pz - 3.0 }, true);
        body.sleep();
      }
    }
  };

  // Resets the active bowling ball on the approach line for aiming
  const parkBallForAiming = (aimX: number) => {
    const ball = ballBodyRef.current;
    if (!ball) return;
    ball.setBodyType(2, true); // 2 = KinematicPositionBased
    ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
    ball.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    ball.setNextKinematicTranslation({ x: aimX, y: BALL_RADIUS + 0.005, z: BALL_START_Z });
    ball.setTranslation({ x: aimX, y: BALL_RADIUS + 0.005, z: BALL_START_Z }, true);
  };

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const simDt = Math.min(rawDelta, 0.25);
    const bridge = bridgeRef.current;
    if (!bridge) return;

    // 0. Sync active player colors cleanly in place
    if (bridge.activePlayerColor !== lastColorRef.current) {
      lastColorRef.current = bridge.activePlayerColor;
      ballShellMatRef.current?.color.set(bridge.activePlayerColor);
      returnBallMatRef.current?.color.set(bridge.activePlayerColor);
      if (hoodAccentMatRef.current) {
        hoodAccentMatRef.current.color.set(bridge.activePlayerColor);
        hoodAccentMatRef.current.emissive.set(bridge.activePlayerColor);
      }
      sweepAccentMatRef.current?.color.set(bridge.activePlayerColor);
      if (aimLineMatRef.current) {
        aimLineMatRef.current.color.set(bridge.activePlayerColor);
        aimLineMatRef.current.emissive.set(bridge.activePlayerColor);
      }
      if (aimTipMatRef.current) {
        aimTipMatRef.current.color.set(bridge.activePlayerColor);
        aimTipMatRef.current.emissive.set(bridge.activePlayerColor);
      }
    }

    // 1. Apply explicit frame/ball reset triggers once Rapier rigid bodies are mounted
    if (
      bridge.resetCounter !== lastResetCounterRef.current &&
      pinBodyRefs.current[0] &&
      ballBodyRef.current
    ) {
      lastResetCounterRef.current = bridge.resetCounter;
      resetAnimTimerRef.current = 0;
      throwElapsedRef.current = 0;
      settleTimerRef.current = 0;
      syncPinDeckBodies(bridge.standingPins);
      parkBallForAiming(bridge.aimX);
    }

    // 2. Launch newly triggered throw command
    const cmd = bridge.throwCommand;
    if (cmd && cmd.id !== lastLaunchedIdRef.current) {
      lastLaunchedIdRef.current = cmd.id;
      throwElapsedRef.current = 0;
      settleTimerRef.current = 0;
      curveBiasRef.current = cmd.curveFactor;

      const ball = ballBodyRef.current;
      if (ball) {
        ball.setBodyType(0, true); // 0 = Dynamic
        ball.setTranslation({ x: cmd.aimX, y: BALL_RADIUS + 0.008, z: BALL_START_Z }, true);
        ball.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);

        const speed = 10.5 + cmd.power * 9.5; // 10.5 to 20.0 m/s
        const rad = (cmd.directionAngleDeg * Math.PI) / 180;
        const swingLateral = Math.sin(rad) * 0.65;
        const vx = Math.max(-1.8, Math.min(1.8, swingLateral + cmd.curveFactor * 0.15));
        const vz = -speed;

        ball.setLinvel({ x: vx, y: 0, z: vz }, true);
        ball.setAngvel(
          {
            x: -speed / BALL_RADIUS,
            y: cmd.curveFactor * 12,
            z: -cmd.curveFactor * 5,
          },
          true
        );
        ball.wakeUp();
      }
    }

    // 3. Per-phase physics & camera targets
    const ball = ballBodyRef.current;

    if (bridge.turnPhase === 'aiming') {
      if (ball) {
        if (ball.bodyType() !== 2) {
          ball.setBodyType(2, true);
        }
        ball.setNextKinematicTranslation({
          x: bridge.aimX,
          y: BALL_RADIUS + 0.006,
          z: BALL_START_Z,
        });
      }
      if (aimGroupRef.current) {
        aimGroupRef.current.visible = true;
        aimGroupRef.current.position.x = bridge.aimX;
        const pulse = 1 + Math.sin(state.clock.elapsedTime * 5) * 0.05;
        aimGroupRef.current.scale.set(pulse, 1, 1);
      }
      if (sweepBarRef.current) {
        sweepBarRef.current.position.y = THREE.MathUtils.damp(
          sweepBarRef.current.position.y,
          1.45,
          10,
          dt
        );
      }
      if (returnBallRef.current) {
        returnBallRef.current.visible = false;
      }

      // Camera frames the full bowling ball cleanly above the bottom HUD bar while keeping all 10 pins prominent
      _camTargetPos.set(bridge.aimX * 0.38, 1.66, 7.82);
      _camTargetLook.set(bridge.aimX * 0.22, -0.04, -2.1);
    } else if (bridge.turnPhase === 'rolling' || bridge.turnPhase === 'settling') {
      if (aimGroupRef.current) {
        aimGroupRef.current.visible = false;
      }

      throwElapsedRef.current += simDt;

      if (ball) {
        const bPos = ball.translation();
        const bVel = ball.linvel();

        // Subtle back-end lane hook only while ball stays inside the wooden lane boundaries
        if (bPos.z < 0.5 && bPos.z > -5.7 && Math.abs(bPos.x) < LANE_HALF_WIDTH - 0.08 && bPos.y > -0.02) {
          ball.applyImpulse({ x: curveBiasRef.current * 2.2 * simDt, y: 0, z: 0 }, true);
        }

        // Camera glides smoothly down the lane behind the ball, then settles overlooking the pins
        const camZ = Math.max(bPos.z + 2.45, -1.25);
        const camX = THREE.MathUtils.clamp(bPos.x * 0.4, -0.55, 0.55);
        _camTargetPos.set(camX, 1.32, camZ);
        _camTargetLook.set(bPos.x * 0.3, 0.26, Math.min(bPos.z - 2.4, -4.85));

        const ballPastPit = bPos.z < -6.0 || bPos.y < -0.5;
        const speedSq = bVel.x * bVel.x + bVel.z * bVel.z;
        const ballNearlyStopped = speedSq < 0.25 && throwElapsedRef.current > 1.0;

        if (
          (ballPastPit || ballNearlyStopped || throwElapsedRef.current > 3.2) &&
          settledForThrowIdRef.current !== lastLaunchedIdRef.current
        ) {
          settleTimerRef.current += simDt;
          if (settleTimerRef.current >= 0.95 || throwElapsedRef.current > 4.0) {
            settledForThrowIdRef.current = lastLaunchedIdRef.current;
            const nextStanding: boolean[] = Array(10).fill(false);
            for (let i = 0; i < 10; i++) {
              if (!bridge.standingPins[i]) {
                nextStanding[i] = false;
                continue;
              }
              const pBody = pinBodyRefs.current[i];
              if (!pBody) {
                nextStanding[i] = false;
                continue;
              }
              const pos = pBody.translation();
              const rot = pBody.rotation();
              _quat.set(rot.x, rot.y, rot.z, rot.w);
              _upVec.set(0, 1, 0).applyQuaternion(_quat);
              const isUpright =
                _upVec.y > 0.72 && pos.y > 0.14 && pos.z > -5.9 && Math.abs(pos.x) < 0.88;
              nextStanding[i] = isUpright;
            }
            bridge.onThrowSettled(nextStanding);
          }
        }
      }
    } else if (bridge.turnPhase === 'callout') {
      _camTargetPos.set(0.28, 1.28, -1.2);
      _camTargetLook.set(0, 0.3, -4.85);
    } else if (bridge.turnPhase === 'resetting') {
      resetAnimTimerRef.current += simDt;
      const t = Math.min(1, resetAnimTimerRef.current / 0.65);

      if (sweepBarRef.current) {
        const sweepY =
          t < 0.5
            ? THREE.MathUtils.lerp(1.45, 0.34, t * 2)
            : THREE.MathUtils.lerp(0.34, 1.45, (t - 0.5) * 2);
        sweepBarRef.current.position.y = sweepY;
      }

      if (returnBallRef.current) {
        returnBallRef.current.visible = true;
        returnBallRef.current.position.set(
          -1.32,
          0.17,
          THREE.MathUtils.lerp(-5.8, BALL_START_Z, t)
        );
        returnBallRef.current.rotation.x += simDt * 16;
      }

      _camTargetPos.set(bridge.aimX * 0.38, 1.66, 7.82);
      _camTargetLook.set(bridge.aimX * 0.22, -0.04, -2.1);

      if (t >= 1) {
        if (returnBallRef.current) {
          returnBallRef.current.visible = false;
        }
        bridge.onResetAnimationComplete();
      }
    }

    // 4. Hide knocked-out pins that were parked below deck
    for (let i = 0; i < 10; i++) {
      const pBody = pinBodyRefs.current[i];
      const pGroup = pinVisualRefs.current[i];
      if (pBody && pGroup) {
        pGroup.visible = pBody.translation().y > -0.5;
      }
    }

    // 5. Smooth exponential camera damping
    const dampLambda = IS_SOFTWARE_GL ? 11 : 6.0;
    const alpha = 1 - Math.exp(-dampLambda * dt);
    camera.position.lerp(_camTargetPos, alpha);
    _camCurrentLook.lerp(_camTargetLook, alpha);
    camera.lookAt(_camCurrentLook);
  });

  const activeColor = bridgeRef.current?.activePlayerColor ?? '#1D4ED8';

  return (
    <>
      <color attach="background" args={['#0F172A']} />
      <fog attach="fog" args={['#0F172A', 12, 30]} />

      <StudioEnvironment />

      {/* Warm directional key light + cool sky/ground HemisphereLight + dedicated pin-deck spotlight */}
      <hemisphereLight args={['#CBD5E1', '#1E293B', 0.95]} />
      <directionalLight
        position={[4.2, 8.5, 3.5]}
        intensity={1.85}
        color="#FFF7ED"
        castShadow={!IS_SOFTWARE_GL}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0005}
        shadow-normalBias={0.02}
        shadow-camera-near={1}
        shadow-camera-far={24}
        shadow-camera-left={-3.5}
        shadow-camera-right={3.5}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
      />
      <pointLight position={[0, 2.1, -4.6]} intensity={7.5} distance={9} color="#FFFBEB" />

      {/* Expansive Seamless Arena Floor (fades smoothly into horizon fog) */}
      <mesh position={[0, -0.22, 0]} receiveShadow={!IS_SOFTWARE_GL}>
        <boxGeometry args={[64, 0.16, 64]} />
        <meshStandardMaterial color="#162033" roughness={0.9} metalness={0.08} />
      </mesh>

      {/* Stylized Adjacent Decorative Lanes for Authentic Alley Depth */}
      {[-3.2, 3.2].map((laneOffset) => (
        <group key={laneOffset} position={[laneOffset, -0.09, 1.8]}>
          <mesh>
            <boxGeometry args={[1.4, 0.14, 17]} />
            <meshStandardMaterial color="#1E293B" roughness={0.65} />
          </mesh>
          <mesh position={[0, 0.8, -8.3]}>
            <boxGeometry args={[2.2, 1.6, 0.6]} />
            <meshStandardMaterial color="#131C2E" roughness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Composite Back Wall & Pin-Setter Archway */}
      <group position={[0, 0, -6.2]}>
        {/* Recessed dark pin pit backdrop for strong white-pin contrast */}
        <mesh position={[0, 0.62, -0.45]} receiveShadow={!IS_SOFTWARE_GL}>
          <boxGeometry args={[2.65, 1.65, 0.35]} />
          <meshStandardMaterial color="#090F1C" roughness={0.85} />
        </mesh>
        {/* Stylized Pin-Setter Arch Header */}
        <mesh position={[0, 1.56, -0.15]} castShadow={!IS_SOFTWARE_GL}>
          <boxGeometry args={[2.76, 0.56, 0.85]} />
          <meshStandardMaterial color="#1E293B" roughness={0.45} metalness={0.25} />
        </mesh>
        {/* Left & Right Arch Pillars */}
        <mesh position={[-1.26, 0.68, -0.15]} castShadow={!IS_SOFTWARE_GL}>
          <boxGeometry args={[0.24, 1.45, 0.85]} />
          <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.2} />
        </mesh>
        <mesh position={[1.26, 0.68, -0.15]} castShadow={!IS_SOFTWARE_GL}>
          <boxGeometry args={[0.24, 1.45, 0.85]} />
          <meshStandardMaterial color="#1E293B" roughness={0.5} metalness={0.2} />
        </mesh>
        {/* Active Player Color Accent Strip */}
        <mesh position={[0, 1.32, 0.29]}>
          <boxGeometry args={[2.26, 0.08, 0.06]} />
          <meshStandardMaterial
            ref={hoodAccentMatRef}
            color={activeColor}
            emissive={activeColor}
            emissiveIntensity={0.85}
            roughness={0.25}
          />
        </mesh>
        {/* Geometric Emblem Triangles on Hood */}
        {[-0.65, 0, 0.65].map((xPos, idx) => (
          <mesh key={idx} position={[xPos, 1.58, 0.29]} rotation={[0, 0, Math.PI]}>
            <coneGeometry args={[0.11, 0.16, 3]} />
            <meshStandardMaterial
              color="#F59E0B"
              emissive="#F59E0B"
              emissiveIntensity={0.45}
              roughness={0.3}
            />
          </mesh>
        ))}
      </group>

      {/* Left Ball Return Rail Track */}
      <group position={[-1.32, 0, 1.8]}>
        <mesh position={[0, 0.02, 0]}>
          <boxGeometry args={[0.16, 0.08, 16.5]} />
          <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.35} />
        </mesh>
        <mesh ref={returnBallRef} visible={false} castShadow={!IS_SOFTWARE_GL}>
          <sphereGeometry args={[BALL_RADIUS, 16, 12]} />
          <meshPhysicalMaterial
            ref={returnBallMatRef}
            color={activeColor}
            roughness={0.18}
            clearcoat={0.8}
          />
        </mesh>
      </group>

      {/* Animated Pin-Setter Sweep Bar */}
      <group ref={sweepBarRef} position={[0, 1.45, -3.9]}>
        <mesh>
          <boxGeometry args={[1.64, 0.12, 0.09]} />
          <meshStandardMaterial color="#E2E8F0" roughness={0.3} metalness={0.55} />
        </mesh>
        <mesh position={[0, 0, 0.05]}>
          <boxGeometry args={[1.48, 0.04, 0.02]} />
          <meshStandardMaterial ref={sweepAccentMatRef} color={activeColor} roughness={0.3} />
        </mesh>
      </group>

      {/* Stylized Lane Visual Markings (Foul Line + Aim Chevrons) */}
      <mesh position={[0, 0.008, 3.65]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.44, 0.09]} />
        <meshStandardMaterial
          color="#BE123C"
          roughness={0.4}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>
      {[-0.45, -0.3, -0.15, 0, 0.15, 0.3, 0.45].map((ax, idx) => (
        <mesh
          key={idx}
          position={[ax, 0.009, 1.35 - Math.abs(idx - 3) * 0.18]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <circleGeometry args={[0.036, 3]} />
          <meshStandardMaterial
            color="#334155"
            roughness={0.45}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      ))}

      {/* Pre-throw Aim Indicator on Lane */}
      <group ref={aimGroupRef} position={[0, 0.015, 2.75]}>
        <mesh position={[0, 0, -0.7]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.05, 2.0]} />
          <meshStandardMaterial
            ref={aimLineMatRef}
            color={activeColor}
            emissive={activeColor}
            emissiveIntensity={0.6}
            transparent
            opacity={0.82}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, 0.01, -1.8]} rotation={[-Math.PI / 2, 0, Math.PI]}>
          <circleGeometry args={[0.14, 3]} />
          <meshStandardMaterial
            ref={aimTipMatRef}
            color={activeColor}
            emissive={activeColor}
            emissiveIntensity={0.85}
          />
        </mesh>
      </group>

      {/* Rapier Physics World (fixed 1/60s sub-stepping prevents frame-delta tunneling on CPU WebGL) */}
      <Physics
        gravity={[0, -9.81, 0]}
        timeStep={1 / 60}
        paused={IS_SOFTWARE_GL}
        interpolate={!IS_SOFTWARE_GL}
      >
        <SoftwareGlPacer />
        {/* Main Wood Bowling Lane with deep 0.8m floor collider whose top face sits at exact y = 0 */}
        <RigidBody
          type="fixed"
          colliders={false}
          position={[0, -0.4, 2.2]}
          friction={0.07}
          restitution={0.18}
        >
          <CuboidCollider args={[0.72, 0.4, 8.8]} />
          <mesh position={[0, 0.32, 0]} receiveShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[1.44, 0.16, 17.6]} />
            <meshStandardMaterial
              map={laneTexture}
              color="#ffffff"
              roughness={0.22}
              metalness={0.04}
            />
          </mesh>
        </RigidBody>

        {/* Left & Right Gutters + Outer Curb Rails + Back Pit Wall */}
        <RigidBody type="fixed" colliders={false} position={[-0.92, -0.17, 2.2]} friction={0.15} restitution={0.15}>
          <CuboidCollider args={[0.2, 0.12, 8.8]} />
          <mesh receiveShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[0.4, 0.08, 17.6]} />
            <meshStandardMaterial color="#334155" roughness={0.65} />
          </mesh>
        </RigidBody>
        <RigidBody type="fixed" colliders={false} position={[0.92, -0.17, 2.2]} friction={0.15} restitution={0.15}>
          <CuboidCollider args={[0.2, 0.12, 8.8]} />
          <mesh receiveShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[0.4, 0.08, 17.6]} />
            <meshStandardMaterial color="#334155" roughness={0.65} />
          </mesh>
        </RigidBody>
        <RigidBody type="fixed" colliders={false} position={[-1.16, 0.02, 2.2]} friction={0.15} restitution={0.15}>
          <CuboidCollider args={[0.06, 0.18, 8.9]} />
          <mesh castShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[0.12, 0.36, 17.8]} />
            <meshStandardMaterial color="#0284C7" roughness={0.45} metalness={0.15} />
          </mesh>
        </RigidBody>
        <RigidBody type="fixed" colliders={false} position={[1.16, 0.02, 2.2]} friction={0.15} restitution={0.15}>
          <CuboidCollider args={[0.06, 0.18, 8.9]} />
          <mesh castShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[0.12, 0.36, 17.8]} />
            <meshStandardMaterial color="#0284C7" roughness={0.45} metalness={0.15} />
          </mesh>
        </RigidBody>
        <RigidBody type="fixed" colliders={false} position={[0, 0.45, -6.35]} friction={0.25} restitution={0.12}>
          <CuboidCollider args={[1.4, 0.9, 0.25]} />
        </RigidBody>

        {/* 10 Composite Bowling Pins (RigidBody centered at y=0.255 so CylinderCollider sits flush at y=0.005) */}
        {PIN_HOME_POSITIONS.map(([px, pz], idx) => (
          <RigidBody
            key={idx}
            ref={(el) => {
              pinBodyRefs.current[idx] = el;
            }}
            position={[px, 0.255, pz]}
            colliders={false}
            mass={1.35}
            restitution={0.42}
            friction={0.45}
            linearDamping={0.18}
            angularDamping={0.22}
          >
            <CylinderCollider args={[0.25, 0.07]} />
            <group
              position={[0, -0.25, 0]}
              ref={(el) => {
                pinVisualRefs.current[idx] = el;
              }}
            >
              {/* Primary Lathe body */}
              <mesh geometry={pinGeo} castShadow={!IS_SOFTWARE_GL} receiveShadow={!IS_SOFTWARE_GL}>
                <meshStandardMaterial color="#FFFFFF" roughness={0.24} metalness={0.04} />
              </mesh>
              {/* Bold Red neck collar accents */}
              <mesh position={[0, 0.36, 0]}>
                <cylinderGeometry args={[0.038, 0.041, 0.026, 14]} />
                <meshStandardMaterial color="#DC2626" roughness={0.42} />
              </mesh>
              <mesh position={[0, 0.405, 0]}>
                <cylinderGeometry args={[0.039, 0.035, 0.022, 14]} />
                <meshStandardMaterial color="#DC2626" roughness={0.42} />
              </mesh>
              {/* Contact grounding disc */}
              <mesh position={[0, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.1, 16]} />
                <meshBasicMaterial
                  map={contactShadowTex}
                  transparent
                  opacity={0.48}
                  depthWrite={false}
                />
              </mesh>
            </group>
          </RigidBody>
        ))}

        {/* Composite Active Player Bowling Ball */}
        <RigidBody
          ref={ballBodyRef}
          type="kinematicPosition"
          position={[0, BALL_RADIUS + 0.006, BALL_START_Z]}
          colliders={false}
          ccd={true}
          mass={6.5}
          restitution={0.25}
          friction={0.08}
          linearDamping={0.04}
          angularDamping={0.08}
        >
          <BallCollider args={[BALL_RADIUS]} />
          <group>
            <mesh castShadow={!IS_SOFTWARE_GL}>
              <sphereGeometry args={[BALL_RADIUS, 20, 16]} />
              <meshPhysicalMaterial
                ref={ballShellMatRef}
                color={activeColor}
                roughness={0.16}
                metalness={0.1}
                clearcoat={0.85}
                clearcoatRoughness={0.14}
              />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[BALL_RADIUS * 0.992, 0.01, 8, 24]} />
              <meshStandardMaterial color="#F8FAFC" roughness={0.35} />
            </mesh>
            <mesh position={[0.028, BALL_RADIUS * 0.93, 0.022]}>
              <cylinderGeometry args={[0.014, 0.014, 0.02, 10]} />
              <meshStandardMaterial color="#0F172A" roughness={0.85} />
            </mesh>
            <mesh position={[-0.028, BALL_RADIUS * 0.93, 0.022]}>
              <cylinderGeometry args={[0.014, 0.014, 0.02, 10]} />
              <meshStandardMaterial color="#0F172A" roughness={0.85} />
            </mesh>
            <mesh position={[0, BALL_RADIUS * 0.92, -0.034]}>
              <cylinderGeometry args={[0.016, 0.016, 0.02, 10]} />
              <meshStandardMaterial color="#0F172A" roughness={0.85} />
            </mesh>
          </group>
        </RigidBody>
      </Physics>
    </>
  );
}

export interface BowlingCanvasProps {
  bridgeRef: React.RefObject<BowlingSimulationBridge>;
}

export function BowlingCanvas({ bridgeRef }: BowlingCanvasProps) {
  return (
    <div data-testid="bowling-canvas-wrapper" className="h-full w-full">
      <Canvas
        shadows={!IS_SOFTWARE_GL}
        dpr={IS_SOFTWARE_GL ? 1 : [1, 2]}
        frameloop={IS_SOFTWARE_GL ? 'demand' : 'always'}
        camera={{ position: [0, 1.66, 7.82], fov: 46, near: 0.1, far: 80 }}
        gl={{
          antialias: !IS_SOFTWARE_GL,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.1,
        }}
      >
        <BowlingWorld bridgeRef={bridgeRef} />
      </Canvas>
    </div>
  );
}
