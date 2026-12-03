// React Three Fiber + Rapier 3D Table Tennis court, physics simulation, timing ring,
// automatic paddle tracking with forehand/backhand animations, and ball trail.

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  BallCollider,
  CuboidCollider,
  Physics,
  RigidBody,
  useRapier,
  type RapierRigidBody,
} from '@react-three/rapier';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  IS_SOFTWARE_GL,
  createContactShadowTexture,
  createCourtFloorTexture,
  createNetMeshTexture,
  createPaddleBladeGeometry,
  createTableTopTexture,
} from './tableMaterials';
import {
  TABLE_TENNIS_PHYSICS,
  TABLE_TENNIS_TIMING,
} from './tableTennisConfig';
import type { CourtSide, StrokeSide } from './tableTennisRules';

export interface ShotLaunchCommand {
  id: number;
  hitterSide: CourtSide;
  isServe: boolean;
  startX: number;
  startY: number;
  startZ: number;
  vx: number;
  vy: number;
  vz: number;
  topspin: number;
  sidespin: number;
  strokeSide: StrokeSide;
}

export type RallyOutcomeEvent =
  | { type: 'point_scored'; scorerSide: CourtSide; reason: string }
  | { type: 'let' }
  | { type: 'receiver_bounce_ready'; receiverSide: CourtSide };

export interface LiveTimingTarget {
  active: boolean;
  side: CourtSide;
  idealHitEpochMs: number;
  ballX: number;
  ballY: number;
  ballZ: number;
  targetSideBounces: number;
}

export interface TableTennisSimulationBridge {
  phase: 'waiting_serve' | 'in_rally' | 'point_over';
  serverSide: CourtSide;
  farIsAi: boolean;
  nearColor: string;
  farColor: string;
  aimX: number; // -0.66..0.66
  shotCommand: ShotLaunchCommand | null;
  resetBallCounter: number;
  liveTimingTarget: LiveTimingTarget;
  onRallyOutcome: (event: RallyOutcomeEvent) => void;
}

const TRAIL_COUNT = 14;
const _camTargetPos = new THREE.Vector3(0, 1.98, 3.16);
const _camTargetLook = new THREE.Vector3(0, 0.74, -0.32);
const _camCurrentLook = new THREE.Vector3(0, 0.74, -0.32);
const _trailDummy = new THREE.Object3D();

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
    scene.environmentIntensity = 0.65;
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
      const elapsedS = Math.min(Math.max((now - lastTickMs) / 1000, 1 / 60), 0.25);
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

    invalidate();
    scheduleNext();

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [gl, invalidate, step]);

  return null;
}

interface PaddleVisualProps {
  colorHex: string;
  groupRef: React.RefObject<THREE.Group | null>;
  bladeGeo: THREE.ExtrudeGeometry;
  rubberMatRef: React.RefObject<THREE.MeshStandardMaterial | null>;
  position: [number, number, number];
  facingSign: 1 | -1;
}

/**
 * Composite 5-part Table Tennis paddle: handle grip, collar, beveled blade, colored & black rubbers.
 */
function PaddleModel({
  colorHex,
  groupRef,
  bladeGeo,
  rubberMatRef,
  position,
  facingSign,
}: PaddleVisualProps) {
  return (
    <group ref={groupRef} position={position} rotation={[0, facingSign === 1 ? 0 : Math.PI, 0]}>
      {/* Wooden Flared Handle */}
      <mesh position={[0, -0.145, 0]} castShadow={!IS_SOFTWARE_GL}>
        <cylinderGeometry args={[0.015, 0.019, 0.11, 12]} />
        <meshStandardMaterial color="#C89B6E" roughness={0.68} metalness={0.02} />
      </mesh>
      {/* Handle Accent Band */}
      <mesh position={[0, -0.105, 0]}>
        <cylinderGeometry args={[0.017, 0.016, 0.022, 12]} />
        <meshStandardMaterial color={colorHex} roughness={0.45} />
      </mesh>
      {/* Wood Core Blade (0.006m thick: -0.003..+0.003) */}
      <mesh geometry={bladeGeo} castShadow={!IS_SOFTWARE_GL}>
        <meshStandardMaterial color="#D9B384" roughness={0.6} />
      </mesh>
      {/* Camera-Facing Player-Colored Tournament Rubber */}
      <mesh
        geometry={bladeGeo}
        position={[0, 0, facingSign * 0.0034]}
        scale={[0.96, 0.96, 0.45]}
      >
        <meshStandardMaterial ref={rubberMatRef} color={colorHex} roughness={0.4} />
      </mesh>
      {/* Reverse Dark Charcoal Rubber */}
      <mesh
        geometry={bladeGeo}
        position={[0, 0, -facingSign * 0.0034]}
        scale={[0.96, 0.96, 0.45]}
      >
        <meshStandardMaterial color="#1E293B" roughness={0.48} />
      </mesh>
    </group>
  );
}

interface TableTennisWorldProps {
  bridgeRef: React.RefObject<TableTennisSimulationBridge>;
}

function TableTennisWorld({ bridgeRef }: TableTennisWorldProps) {
  const { gl, camera } = useThree();
  const ballBodyRef = useRef<RapierRigidBody | null>(null);
  const nearPaddleRef = useRef<THREE.Group | null>(null);
  const farPaddleRef = useRef<THREE.Group | null>(null);
  const nearRubberMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const farRubberMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const ballShadowRef = useRef<THREE.Mesh | null>(null);
  const trailMeshRef = useRef<THREE.InstancedMesh | null>(null);

  const timingGroupRef = useRef<THREE.Group | null>(null);
  const timingInnerRingRef = useRef<THREE.Mesh | null>(null);
  const timingInnerMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const timingOuterMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const aimMarkerRef = useRef<THREE.Group | null>(null);
  const aimMarkerMatRef = useRef<THREE.MeshBasicMaterial | null>(null);

  const lastShotIdRef = useRef<number>(0);
  const lastResetCounterRef = useRef<number>(-1);
  const lastColorsRef = useRef<{ near: string; far: string }>({ near: '', far: '' });

  // Active shot physics & rules state (mutated inside useFrame / collision handlers)
  const flightRef = useRef({
    active: false,
    hitterSide: 'near' as CourtSide,
    isServe: false,
    ownSideBounces: 0,
    targetSideBounces: 0,
    touchedNet: false,
    lastBounceMs: 0,
    lastBounceSide: null as CourtSide | null,
    topspin: 0,
    sidespin: 0,
    flightElapsedS: 0,
    bounceNotified: false,
    pointResolved: false,
  });

  // Paddle swing animation timers (-1..1 roll + forward pitch)
  const paddleAnimRef = useRef<{
    near: { timer: number; stroke: StrokeSide };
    far: { timer: number; stroke: StrokeSide };
  }>({
    near: { timer: 0, stroke: 'forehand' },
    far: { timer: 0, stroke: 'forehand' },
  });

  // Ring-buffer of recent ball positions for zero-GC trail rendering
  const trailPointsRef = useRef<Array<{ x: number; y: number; z: number }>>(
    Array.from({ length: TRAIL_COUNT }, () => ({ x: 0, y: 0.9, z: 1.54 }))
  );

  const maxAnisotropy = useMemo(
    () => Math.min(8, gl.capabilities.getMaxAnisotropy()),
    [gl]
  );

  const tableTopTex = useMemo(() => createTableTopTexture(maxAnisotropy), [maxAnisotropy]);
  const netTex = useMemo(() => createNetMeshTexture(), []);
  const floorTex = useMemo(() => createCourtFloorTexture(maxAnisotropy), [maxAnisotropy]);
  const contactShadowTex = useMemo(() => createContactShadowTexture(), []);
  const bladeGeo = useMemo(() => createPaddleBladeGeometry(), []);

  useEffect(() => {
    return () => {
      tableTopTex.dispose();
      netTex.dispose();
      floorTex.dispose();
      contactShadowTex.dispose();
      bladeGeo.dispose();
    };
  }, [tableTopTex, netTex, floorTex, contactShadowTex, bladeGeo]);

  const {
    tableHalfWidth,
    tableHalfLength,
    tableHeight,
    netHeight,
    ballRadius,
    ballColliderRadius,
    tableRestitution,
    airDamping,
    paddlePlaneZ,
    topspinStrength,
    sidespinStrength,
  } = TABLE_TENNIS_PHYSICS;

  const parkBallForServe = (serverSide: CourtSide, aimX: number) => {
    const ball = ballBodyRef.current;
    if (!ball) return;
    const z = serverSide === 'near' ? paddlePlaneZ - 0.08 : -paddlePlaneZ + 0.08;
    const x = serverSide === 'near' ? Math.max(-0.48, Math.min(0.48, aimX * 0.55)) : 0;
    const y = tableHeight + 0.28;

    ball.setGravityScale(0, true);
    ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
    ball.setTranslation({ x, y, z }, true);

    flightRef.current.active = false;
    flightRef.current.pointResolved = false;

    for (let i = 0; i < TRAIL_COUNT; i++) {
      trailPointsRef.current[i] = { x, y, z };
    }
  };

  const resolvePoint = (scorerSide: CourtSide, reason: string) => {
    const f = flightRef.current;
    if (f.pointResolved) return;
    console.info('[TT-DBG] resolvePoint', { scorerSide, reason, own: f.ownSideBounces, target: f.targetSideBounces, net: f.touchedNet, pos: ballBodyRef.current?.translation() });
    f.pointResolved = true;
    f.active = false;
    bridgeRef.current.liveTimingTarget.active = false;
    bridgeRef.current.onRallyOutcome({
      type: 'point_scored',
      scorerSide,
      reason,
    });
  };

  const handleBallCollision = (kind: string | undefined) => {
    const f = flightRef.current;
    const bridge = bridgeRef.current;
    const ball = ballBodyRef.current;
    console.info('[TT-DBG] collision', { kind, active: f.active, resolved: f.pointResolved, pos: ball?.translation(), linvel: ball?.linvel() });
    if (!f.active || f.pointResolved || !ball || !kind) return;

    const nowMs = performance.now();
    const pos = ball.translation();

    if (kind === 'net') {
      f.touchedNet = true;
      return;
    }

    if (kind === 'floor') {
      const targetSide: CourtSide = f.hitterSide === 'near' ? 'far' : 'near';
      if (f.targetSideBounces >= 1) {
        resolvePoint(f.hitterSide, 'Winner! Past receiver');
      } else {
        resolvePoint(targetSide, f.touchedNet ? 'Into the net!' : 'Out of bounds');
      }
      return;
    }

    if (kind === 'table') {
      const bounceSide: CourtSide = pos.z >= 0 ? 'near' : 'far';
      if (f.lastBounceSide === bounceSide && nowMs - f.lastBounceMs < 65) return; // Debounce multi-substep contacts on same half
      f.lastBounceMs = nowMs;
      f.lastBounceSide = bounceSide;

      const targetSide: CourtSide = f.hitterSide === 'near' ? 'far' : 'near';

      // Apply topspin forward kick & sidespin lateral kick on table bounce
      const v = ball.linvel();
      const dirSign = f.hitterSide === 'near' ? -1 : 1;
      if (Math.abs(f.topspin) > 0.05 || Math.abs(f.sidespin) > 0.05) {
        ball.setLinvel(
          {
            x: v.x + f.sidespin * 0.48,
            y: Math.max(1.25, v.y * (1 - Math.max(0, f.topspin) * 0.08)),
            z: v.z + dirSign * Math.max(0, f.topspin) * 0.42,
          },
          true
        );
      }

      if (f.isServe) {
        if (bounceSide === f.hitterSide) {
          f.ownSideBounces += 1;
          if (f.ownSideBounces >= 2) {
            resolvePoint(targetSide, 'Serve fault: double bounce');
          }
        } else {
          f.targetSideBounces += 1;
          if (f.ownSideBounces === 0) {
            resolvePoint(targetSide, 'Serve fault: missed own half');
          } else if (f.touchedNet && f.targetSideBounces === 1) {
            f.pointResolved = true;
            f.active = false;
            bridge.liveTimingTarget.active = false;
            bridge.onRallyOutcome({ type: 'let' });
          } else if (f.targetSideBounces === 1 && !f.bounceNotified) {
            f.bounceNotified = true;
            bridge.onRallyOutcome({
              type: 'receiver_bounce_ready',
              receiverSide: targetSide,
            });
          } else if (f.targetSideBounces >= 2) {
            resolvePoint(f.hitterSide, 'Ace! Unreturned serve');
          }
        }
      } else {
        // Normal rally shot
        if (bounceSide === f.hitterSide) {
          resolvePoint(targetSide, 'Hit own side');
        } else {
          f.targetSideBounces += 1;
          if (f.targetSideBounces === 1 && !f.bounceNotified) {
            f.bounceNotified = true;
            bridge.onRallyOutcome({
              type: 'receiver_bounce_ready',
              receiverSide: targetSide,
            });
          } else if (f.targetSideBounces >= 2) {
            resolvePoint(f.hitterSide, 'Winner! Double bounce');
          }
        }
      }
    }
  };

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const simDt = Math.min(rawDelta, 0.25);
    const bridge = bridgeRef.current;
    if (!bridge) return;

    // 0. Keep player paddle colors updated cleanly
    if (
      bridge.nearColor !== lastColorsRef.current.near ||
      bridge.farColor !== lastColorsRef.current.far
    ) {
      lastColorsRef.current = { near: bridge.nearColor, far: bridge.farColor };
      nearRubberMatRef.current?.color.set(bridge.nearColor);
      farRubberMatRef.current?.color.set(bridge.farColor);
      aimMarkerMatRef.current?.color.set(bridge.nearColor);
    }

    // 1. Handle explicit point reset back to serve pose
    if (bridge.resetBallCounter !== lastResetCounterRef.current && ballBodyRef.current) {
      lastResetCounterRef.current = bridge.resetBallCounter;
      parkBallForServe(bridge.serverSide, bridge.aimX);
    }

    // 2. Launch newly queued serve or return shot
    const cmd = bridge.shotCommand;
    if (cmd && cmd.id !== lastShotIdRef.current && ballBodyRef.current) {
      lastShotIdRef.current = cmd.id;
      const ball = ballBodyRef.current;

      ball.setGravityScale(1, true);
      ball.setTranslation({ x: cmd.startX, y: cmd.startY, z: cmd.startZ }, true);
      ball.setLinvel({ x: cmd.vx, y: cmd.vy, z: cmd.vz }, true);
      ball.setAngvel(
        {
          x: (cmd.hitterSide === 'near' ? -1 : 1) * cmd.topspin * 35,
          y: cmd.sidespin * 28,
          z: 0,
        },
        true
      );
      ball.wakeUp();

      console.info('[TT-DBG] launch', { startY: cmd.startY, startZ: cmd.startZ, vy: cmd.vy, vz: cmd.vz, bodyType: ball.bodyType() });
      flightRef.current = {
        active: true,
        hitterSide: cmd.hitterSide,
        isServe: cmd.isServe,
        ownSideBounces: 0,
        targetSideBounces: 0,
        touchedNet: false,
        lastBounceMs: 0,
        lastBounceSide: null,
        topspin: cmd.topspin,
        sidespin: cmd.sidespin,
        flightElapsedS: 0,
        bounceNotified: false,
        pointResolved: false,
      };

      paddleAnimRef.current[cmd.hitterSide] = {
        timer: 0.26,
        stroke: cmd.strokeSide,
      };
    }

    const ball = ballBodyRef.current;
    let bx = 0;
    let by = tableHeight + 0.25;
    let bz = bridge.serverSide === 'near' ? paddlePlaneZ - 0.08 : -paddlePlaneZ + 0.08;

    if (ball) {
      if (bridge.phase === 'waiting_serve') {
        ball.setGravityScale(0, true);
        ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
        const bob = Math.sin(state.clock.elapsedTime * 3.5) * 0.025;
        const holdX =
          bridge.serverSide === 'near' ? Math.max(-0.48, Math.min(0.48, bridge.aimX * 0.55)) : 0;
        const holdZ = bridge.serverSide === 'near' ? paddlePlaneZ - 0.08 : -paddlePlaneZ + 0.08;
        const holdY = tableHeight + 0.26 + bob;
        ball.setTranslation({ x: holdX, y: holdY, z: holdZ }, true);
        bx = holdX;
        by = holdY;
        bz = holdZ;
      } else {
        const pos = ball.translation();
        const vel = ball.linvel();
        bx = pos.x;
        by = pos.y;
        bz = pos.z;

        const f = flightRef.current;
        if (f.active && !f.pointResolved) {
          console.info('[TT-DBG] tick', { y: Number(pos.y.toFixed(3)), z: Number(pos.z.toFixed(3)), vy: Number(vel.y.toFixed(2)), vz: Number(vel.z.toFixed(2)), bt: ball.bodyType() });
          f.flightElapsedS += simDt;

          // Apply continuous aerodynamic Magnus curve from topspin & sidespin
          if (Math.abs(f.topspin) > 0.04 || Math.abs(f.sidespin) > 0.04) {
            const fx = f.sidespin * sidespinStrength * 0.0027;
            const fy = -Math.max(0, f.topspin) * topspinStrength * 0.0027;
            ball.applyImpulse({ x: fx * simDt * 60 * 0.016, y: fy * simDt * 60 * 0.016, z: 0 }, true);
          }

          // Update live timing ring & ideal hit prediction for the receiving side
          const receivingSide: CourtSide = f.hitterSide === 'near' ? 'far' : 'near';
          const targetPlaneZ = receivingSide === 'near' ? paddlePlaneZ : -paddlePlaneZ;
          const movingTowardReceiver =
            receivingSide === 'near' ? vel.z > 0.4 : vel.z < -0.4;

          if (movingTowardReceiver) {
            const distZ = Math.abs(targetPlaneZ - pos.z);
            const timeRemainingMs = (distZ / Math.max(0.5, Math.abs(vel.z))) * 1000;
            bridge.liveTimingTarget.active = true;
            bridge.liveTimingTarget.side = receivingSide;
            bridge.liveTimingTarget.idealHitEpochMs = Date.now() + timeRemainingMs;
            bridge.liveTimingTarget.ballX = pos.x;
            bridge.liveTimingTarget.ballY = pos.y;
            bridge.liveTimingTarget.ballZ = pos.z;
            bridge.liveTimingTarget.targetSideBounces = f.targetSideBounces;

            // Update 3D visual timing ring only when a human player is receiving
            const isHumanReceiver = !(receivingSide === 'far' && bridge.farIsAi);
            if (timingGroupRef.current && timingInnerRingRef.current) {
              const showRing =
                isHumanReceiver &&
                timeRemainingMs < TABLE_TENNIS_TIMING.ringLeadTimeMs &&
                distZ > 0.01;
              timingGroupRef.current.visible = showRing;
              if (showRing) {
                const predX = THREE.MathUtils.clamp(
                  pos.x + vel.x * (timeRemainingMs / 1000) * 0.75,
                  -tableHalfWidth - 0.3,
                  tableHalfWidth + 0.3
                );
                const predY = THREE.MathUtils.clamp(pos.y, tableHeight + 0.08, tableHeight + 0.55);
                timingGroupRef.current.position.set(predX, predY, targetPlaneZ - (receivingSide === 'near' ? 0.08 : -0.08));

                const progress = THREE.MathUtils.clamp(
                  timeRemainingMs / TABLE_TENNIS_TIMING.ringLeadTimeMs,
                  0,
                  1
                );
                const ringScale = 0.9 + progress * 1.6;
                timingInnerRingRef.current.scale.set(ringScale, ringScale, 1);

                const inWindow = timeRemainingMs <= TABLE_TENNIS_TIMING.hitWindowMs * 0.55;
                if (timingInnerMatRef.current && timingOuterMatRef.current) {
                  timingInnerMatRef.current.color.set(inWindow ? '#10B981' : '#FBBF24');
                  timingOuterMatRef.current.color.set(inWindow ? '#34D399' : '#F8FAFC');
                }
              }
            }
          } else {
            bridge.liveTimingTarget.active = false;
            if (timingGroupRef.current) timingGroupRef.current.visible = false;
          }

          // Out-of-bounds / passed-receiver detection
          const targetSide: CourtSide = f.hitterSide === 'near' ? 'far' : 'near';
          const passedNear = pos.z > paddlePlaneZ + 0.55;
          const passedFar = pos.z < -paddlePlaneZ - 0.55;
          const fellLow = pos.y < 0.22;

          if (passedNear || passedFar || fellLow || f.flightElapsedS > 4.2) {
            if (f.targetSideBounces >= 1) {
              resolvePoint(f.hitterSide, 'Missed return');
            } else {
              resolvePoint(targetSide, f.touchedNet ? 'Into the net!' : 'Out of bounds');
            }
          }
        } else {
          bridge.liveTimingTarget.active = false;
          if (timingGroupRef.current) timingGroupRef.current.visible = false;
        }
      }
    }

    if (bridge.phase === 'waiting_serve' && timingGroupRef.current) {
      timingGroupRef.current.visible = false;
    }

    // 3. Automatic paddle position tracking + smooth forehand/backhand swing animations
    const nearTargetX =
      bridge.phase === 'waiting_serve' && bridge.serverSide === 'near'
        ? Math.max(-0.48, Math.min(0.48, bridge.aimX * 0.55))
        : THREE.MathUtils.clamp(bx, -tableHalfWidth - 0.28, tableHalfWidth + 0.28);
    const farTargetX =
      bridge.phase === 'waiting_serve' && bridge.serverSide === 'far'
        ? 0
        : THREE.MathUtils.clamp(bx, -tableHalfWidth - 0.28, tableHalfWidth + 0.28);

    const nearTargetY =
      bridge.phase === 'in_rally' && bz > 0
        ? THREE.MathUtils.clamp(by, tableHeight + 0.08, tableHeight + 0.45)
        : tableHeight + 0.16;
    const farTargetY =
      bridge.phase === 'in_rally' && bz < 0
        ? THREE.MathUtils.clamp(by, tableHeight + 0.08, tableHeight + 0.45)
        : tableHeight + 0.16;

    const paddleDamp = IS_SOFTWARE_GL ? 16 : 12;
    if (nearPaddleRef.current) {
      nearPaddleRef.current.position.x = THREE.MathUtils.damp(
        nearPaddleRef.current.position.x,
        nearTargetX,
        paddleDamp,
        dt
      );
      nearPaddleRef.current.position.y = THREE.MathUtils.damp(
        nearPaddleRef.current.position.y,
        nearTargetY,
        paddleDamp,
        dt
      );
      const anim = paddleAnimRef.current.near;
      if (anim.timer > 0) {
        anim.timer = Math.max(0, anim.timer - simDt);
        const s = Math.sin((anim.timer / 0.26) * Math.PI);
        const sign = anim.stroke === 'forehand' ? -1 : 1;
        nearPaddleRef.current.rotation.set(-0.45 * s, sign * 0.65 * s, sign * 0.4 * s);
        nearPaddleRef.current.position.z = paddlePlaneZ - 0.18 * s;
      } else {
        nearPaddleRef.current.rotation.set(0.12, 0, bridge.aimX * -0.28);
        nearPaddleRef.current.position.z = paddlePlaneZ;
      }
    }

    if (farPaddleRef.current) {
      farPaddleRef.current.position.x = THREE.MathUtils.damp(
        farPaddleRef.current.position.x,
        farTargetX,
        paddleDamp,
        dt
      );
      farPaddleRef.current.position.y = THREE.MathUtils.damp(
        farPaddleRef.current.position.y,
        farTargetY,
        paddleDamp,
        dt
      );
      const anim = paddleAnimRef.current.far;
      if (anim.timer > 0) {
        anim.timer = Math.max(0, anim.timer - simDt);
        const s = Math.sin((anim.timer / 0.26) * Math.PI);
        const sign = anim.stroke === 'forehand' ? -1 : 1;
        farPaddleRef.current.rotation.set(-0.45 * s, Math.PI + sign * 0.65 * s, sign * 0.4 * s);
        farPaddleRef.current.position.z = -paddlePlaneZ + 0.18 * s;
      } else {
        farPaddleRef.current.rotation.set(0.12, Math.PI, 0);
        farPaddleRef.current.position.z = -paddlePlaneZ;
      }
    }

    // 4. Ball contact shadow on table surface when ball is above table bounds
    if (ballShadowRef.current) {
      const overTable =
        Math.abs(bx) <= tableHalfWidth + 0.04 &&
        Math.abs(bz) <= tableHalfLength + 0.04 &&
        by >= tableHeight - 0.02;
      ballShadowRef.current.visible = overTable;
      if (overTable) {
        ballShadowRef.current.position.set(bx, tableHeight + 0.004, bz);
        const heightDelta = Math.max(0, by - tableHeight);
        const shadowScale = THREE.MathUtils.clamp(1 - heightDelta * 0.5, 0.35, 1.0);
        ballShadowRef.current.scale.setScalar(shadowScale);
      }
    }

    // 5. Aim indicator disc on opponent's half
    if (aimMarkerRef.current) {
      aimMarkerRef.current.visible = bridge.phase !== 'point_over';
      aimMarkerRef.current.position.set(bridge.aimX, tableHeight + 0.006, -0.88);
    }

    // 6. Update zero-GC instanced ball trail
    if (trailMeshRef.current) {
      const pts = trailPointsRef.current;
      for (let i = TRAIL_COUNT - 1; i > 0; i--) {
        pts[i].x = pts[i - 1].x;
        pts[i].y = pts[i - 1].y;
        pts[i].z = pts[i - 1].z;
      }
      pts[0].x = bx;
      pts[0].y = by;
      pts[0].z = bz;

      for (let i = 0; i < TRAIL_COUNT; i++) {
        const ratio = 1 - i / TRAIL_COUNT;
        const scale = bridge.phase === 'in_rally' ? ratio * 0.72 : 0;
        _trailDummy.position.set(pts[i].x, pts[i].y, pts[i].z);
        _trailDummy.scale.setScalar(scale);
        _trailDummy.updateMatrix();
        trailMeshRef.current.setMatrixAt(i, _trailDummy.matrix);
      }
      trailMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 7. Gentle camera follow behind near player tracking rally lateral action
    const targetCamX = THREE.MathUtils.clamp(bx * 0.24, -0.42, 0.42);
    _camTargetPos.set(targetCamX, 1.98, 3.16);
    _camTargetLook.set(bx * 0.16, 0.74, -0.32);

    const dampLambda = IS_SOFTWARE_GL ? 10 : 5.5;
    const alpha = 1 - Math.exp(-dampLambda * dt);
    camera.position.lerp(_camTargetPos, alpha);
    _camCurrentLook.lerp(_camTargetLook, alpha);
    camera.lookAt(_camCurrentLook);
  });

  const nearColor = bridgeRef.current?.nearColor ?? '#1D4ED8';
  const farColor = bridgeRef.current?.farColor ?? '#B45309';

  return (
    <>
      <color attach="background" args={['#0E1729']} />
      <fog attach="fog" args={['#0E1729', 9, 24]} />

      <StudioEnvironment />

      {/* Warm overhead sports hall key light + cool Hemisphere fill */}
      <hemisphereLight args={['#CBD5E1', '#1E293B', 0.95]} />
      <directionalLight
        position={[2.4, 5.8, 2.2]}
        intensity={1.85}
        color="#FFF8EC"
        castShadow={!IS_SOFTWARE_GL}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0005}
        shadow-normalBias={0.02}
        shadow-camera-near={0.5}
        shadow-camera-far={16}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <pointLight position={[0, 3.2, 0]} intensity={5.2} distance={10} color="#E0F2FE" />

      {/* Indoor Court Floor + Perimeter Arena Surround Boards */}
      <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow={!IS_SOFTWARE_GL}>
        <planeGeometry args={[28, 28]} />
        <meshStandardMaterial map={floorTex} color="#ffffff" roughness={0.78} metalness={0.04} />
      </mesh>
      {[
        { pos: [0, 0.36, -4.6] as [number, number, number], size: [8.4, 0.72, 0.08] as [number, number, number] },
        { pos: [-4.2, 0.36, 0] as [number, number, number], size: [0.08, 0.72, 9.2] as [number, number, number] },
        { pos: [4.2, 0.36, 0] as [number, number, number], size: [0.08, 0.72, 9.2] as [number, number, number] },
      ].map((barrier, i) => (
        <mesh key={i} position={barrier.pos}>
          <boxGeometry args={barrier.size} />
          <meshStandardMaterial color="#1E293B" roughness={0.65} metalness={0.15} />
        </mesh>
      ))}
      <mesh position={[0, 0.66, -4.55]}>
        <boxGeometry args={[7.8, 0.06, 0.02]} />
        <meshStandardMaterial color="#38BDF8" emissive="#0284C7" emissiveIntensity={0.35} roughness={0.3} />
      </mesh>

      {/* Table Steel Frame & 4 Angled Legs (visual grounding beneath physics deck) */}
      <group>
        <mesh position={[0, tableHeight - 0.06, 0]}>
          <boxGeometry args={[tableHalfWidth * 2 - 0.08, 0.06, tableHalfLength * 2 - 0.08]} />
          <meshStandardMaterial color="#0F172A" roughness={0.45} metalness={0.5} />
        </mesh>
        {[
          [-0.62, -1.05],
          [0.62, -1.05],
          [-0.62, 1.05],
          [0.62, 1.05],
        ].map(([lx, lz], idx) => (
          <group key={idx} position={[lx, tableHeight * 0.5 - 0.02, lz]}>
            <mesh castShadow={!IS_SOFTWARE_GL}>
              <boxGeometry args={[0.055, tableHeight - 0.05, 0.055]} />
              <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.65} />
            </mesh>
            <mesh position={[0, -(tableHeight * 0.5 - 0.02), 0]}>
              <cylinderGeometry args={[0.04, 0.045, 0.025, 12]} />
              <meshStandardMaterial color="#0F172A" roughness={0.85} />
            </mesh>
          </group>
        ))}
        {/* Crossbars connecting left & right leg pairs */}
        {[-1.05, 1.05].map((lz, idx) => (
          <mesh key={idx} position={[0, 0.24, lz]}>
            <boxGeometry args={[1.24, 0.035, 0.035]} />
            <meshStandardMaterial color="#475569" roughness={0.38} metalness={0.6} />
          </mesh>
        ))}
      </group>

      {/* Net Clamp Posts & White Top Tape */}
      <group position={[0, tableHeight, 0]}>
        <mesh position={[-(tableHalfWidth + 0.06), netHeight * 0.5, 0]}>
          <cylinderGeometry args={[0.014, 0.016, netHeight + 0.03, 10]} />
          <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.75} />
        </mesh>
        <mesh position={[tableHalfWidth + 0.06, netHeight * 0.5, 0]}>
          <cylinderGeometry args={[0.014, 0.016, netHeight + 0.03, 10]} />
          <meshStandardMaterial color="#64748B" roughness={0.3} metalness={0.75} />
        </mesh>
        <mesh position={[0, netHeight - 0.01, 0]}>
          <boxGeometry args={[tableHalfWidth * 2 + 0.14, 0.02, 0.012]} />
          <meshStandardMaterial color="#F8FAFC" roughness={0.45} />
        </mesh>
      </group>

      {/* Ball Shadow Disc over Table */}
      <mesh
        ref={ballShadowRef}
        visible={false}
        position={[0, tableHeight + 0.004, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <circleGeometry args={[0.045, 16]} />
        <meshBasicMaterial map={contactShadowTex} transparent opacity={0.55} depthWrite={false} />
      </mesh>

      {/* Opponent-side Aim Target Ring */}
      <group ref={aimMarkerRef} position={[0, tableHeight + 0.006, -0.88]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.065, 0.088, 24]} />
          <meshBasicMaterial
            ref={aimMarkerMatRef}
            color={nearColor}
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.022, 12]} />
          <meshBasicMaterial color="#F8FAFC" transparent opacity={0.85} depthWrite={false} />
        </mesh>
      </group>

      {/* Timing Ring & Sweet-Spot Marker */}
      <group ref={timingGroupRef} visible={false}>
        <mesh>
          <ringGeometry args={[0.115, 0.135, 32]} />
          <meshBasicMaterial
            ref={timingOuterMatRef}
            color="#F8FAFC"
            transparent
            opacity={0.92}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <mesh ref={timingInnerRingRef}>
          <ringGeometry args={[0.09, 0.11, 32]} />
          <meshBasicMaterial
            ref={timingInnerMatRef}
            color="#FBBF24"
            transparent
            opacity={0.88}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Player Paddles (Near + Far) */}
      <PaddleModel
        colorHex={nearColor}
        groupRef={nearPaddleRef}
        bladeGeo={bladeGeo}
        rubberMatRef={nearRubberMatRef}
        position={[0, tableHeight + 0.16, paddlePlaneZ]}
        facingSign={1}
      />
      <PaddleModel
        colorHex={farColor}
        groupRef={farPaddleRef}
        bladeGeo={bladeGeo}
        rubberMatRef={farRubberMatRef}
        position={[0, tableHeight + 0.16, -paddlePlaneZ]}
        facingSign={-1}
      />

      {/* Instanced Fading Ball Trail */}
      <instancedMesh ref={trailMeshRef} args={[undefined, undefined, TRAIL_COUNT]} frustumCulled={false}>
        <sphereGeometry args={[ballRadius, 10, 8]} />
        <meshBasicMaterial color="#FDBA74" transparent opacity={0.42} depthWrite={false} />
      </instancedMesh>

      {/* Rapier Physics World (fixed 1/60s sub-steps + CCD prevent ball tunneling) */}
      <Physics
        gravity={[0, TABLE_TENNIS_PHYSICS.gravity, 0]}
        timeStep={1 / 60}
        paused={IS_SOFTWARE_GL}
        interpolate={!IS_SOFTWARE_GL}
      >
        <SoftwareGlPacer />

        {/* Fixed Arena Floor Collider */}
        <RigidBody
          type="fixed"
          colliders={false}
          position={[0, -0.25, 0]}
          userData={{ kind: 'floor' }}
          onCollisionEnter={() => handleBallCollision('floor')}
        >
          <CuboidCollider args={[12, 0.25, 12]} />
        </RigidBody>

        {/* Thick Table Top Collider (top face at exact y = 0.76m, bottom at 0.52m) */}
        <RigidBody
          type="fixed"
          colliders={false}
          position={[0, tableHeight - 0.12, 0]}
          restitution={tableRestitution}
          friction={0.18}
          userData={{ kind: 'table' }}
          onCollisionEnter={() => handleBallCollision('table')}
        >
          <CuboidCollider args={[tableHalfWidth, 0.12, tableHalfLength]} />
          <mesh position={[0, 0.105, 0]} receiveShadow={!IS_SOFTWARE_GL}>
            <boxGeometry args={[tableHalfWidth * 2, 0.03, tableHalfLength * 2]} />
            <meshStandardMaterial map={tableTopTex} color="#ffffff" roughness={0.42} metalness={0.05} />
          </mesh>
        </RigidBody>

        {/* Net Collider + Woven Nylon Mesh */}
        <RigidBody
          type="fixed"
          colliders={false}
          position={[0, tableHeight + netHeight * 0.5, 0]}
          restitution={0.28}
          friction={0.45}
          userData={{ kind: 'net' }}
          onCollisionEnter={() => handleBallCollision('net')}
        >
          <CuboidCollider args={[tableHalfWidth + 0.06, netHeight * 0.5, 0.018]} />
          <mesh>
            <boxGeometry args={[tableHalfWidth * 2 + 0.12, netHeight - 0.012, 0.008]} />
            <meshStandardMaterial
              map={netTex}
              color="#ffffff"
              transparent
              alphaTest={0.08}
              roughness={0.8}
            />
          </mesh>
        </RigidBody>

        {/* Dynamic Ping-Pong Ball with CCD */}
        <RigidBody
          ref={ballBodyRef}
          type="dynamic"
          gravityScale={0}
          position={[0, tableHeight + 0.26, paddlePlaneZ - 0.08]}
          colliders={false}
          ccd={true}
          mass={0.0027}
          restitution={0.9}
          friction={0.14}
          linearDamping={airDamping}
          angularDamping={0.15}
        >
          <BallCollider args={[ballColliderRadius]} />
          <mesh castShadow={!IS_SOFTWARE_GL}>
            <sphereGeometry args={[ballRadius, 18, 14]} />
            <meshStandardMaterial color="#FB923C" roughness={0.34} metalness={0.04} />
          </mesh>
        </RigidBody>
      </Physics>
    </>
  );
}

export interface TableTennisCanvasProps {
  bridgeRef: React.RefObject<TableTennisSimulationBridge>;
}

export function TableTennisCanvas({ bridgeRef }: TableTennisCanvasProps) {
  return (
    <div data-testid="table-tennis-canvas-wrapper" className="h-full w-full">
      <Canvas
        shadows={!IS_SOFTWARE_GL}
        dpr={IS_SOFTWARE_GL ? 1 : [1, 2]}
        frameloop={IS_SOFTWARE_GL ? 'demand' : 'always'}
        camera={{ position: [0, 1.98, 3.16], fov: 46, near: 0.08, far: 60 }}
        gl={{
          antialias: !IS_SOFTWARE_GL,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
      >
        <TableTennisWorld bridgeRef={bridgeRef} />
      </Canvas>
    </div>
  );
}
