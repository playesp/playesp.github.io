import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Heart,
  Sparkles,
  Sliders,
  Smile,
  Camera,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Users,
} from 'lucide-react';
import type { UserProfile } from '../../types/index.ts';
import { sound8D } from '../../services/sound8d.ts';

export type TwoPlayerActionId = 'idle' | 'kiss' | 'hug' | 'fight' | 'dance' | 'high_five' | 'manual';
export type AvatarEmotionId = 'happy' | 'romantic' | 'angry' | 'cool' | 'laughing' | 'surprised';

export interface BodyJointPose {
  posX: number; // relative X offset
  posZ: number;
  jumpY: number;
  bodyYaw: number;
  spineLean: number;
  spineTwist: number;
  headNod: number;
  headTurn: number;
  headTilt: number;
  leftArmRaise: number;
  leftArmSwing: number;
  leftElbowBend: number;
  rightArmRaise: number;
  rightArmSwing: number;
  rightElbowBend: number;
  leftLegRaise: number;
  leftKneeBend: number;
  rightLegRaise: number;
  rightKneeBend: number;
}

const DEFAULT_POSE: BodyJointPose = {
  posX: 0,
  posZ: 0,
  jumpY: 0,
  bodyYaw: 0,
  spineLean: 0,
  spineTwist: 0,
  headNod: 0,
  headTurn: 0,
  headTilt: 0,
  leftArmRaise: 0.12,
  leftArmSwing: 0,
  leftElbowBend: 0.2,
  rightArmRaise: 0.12,
  rightArmSwing: 0,
  rightElbowBend: 0.2,
  leftLegRaise: 0,
  leftKneeBend: 0.04,
  rightLegRaise: 0,
  rightKneeBend: 0.04,
};

interface PartnerOption {
  userId: string;
  fullName: string;
  username?: string;
}

interface Virtual3DInteractionStageProps {
  currentUser: UserProfile;
  partners?: PartnerOption[];
  onBroadcastEmote?: (emoji: string, label: string) => void;
}

interface RigRefs {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  headGroup: THREE.Group;
  leftEye: THREE.Mesh;
  rightEye: THREE.Mesh;
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  blushL: THREE.Mesh;
  blushR: THREE.Mesh;
  mouth: THREE.Mesh;
  shoulderL: THREE.Group;
  elbowL: THREE.Group;
  shoulderR: THREE.Group;
  elbowR: THREE.Group;
  hipL: THREE.Group;
  kneeL: THREE.Group;
  hipR: THREE.Group;
  kneeR: THREE.Group;
  auraRing: THREE.Mesh;
  clickableMeshes: THREE.Object3D[];
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|Software|ANGLE \(Google, Vulkan .*SwiftShader/i.test(renderer);
  } catch {
    return true;
  }
}

function makeNameBadgeTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(24, 22, 464, 84, 24);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 22), 256, 65);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStageFloorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 256, 30, 256, 256, 250);
    grad.addColorStop(0, '#312e81');
    grad.addColorStop(0.55, '#1e1b4b');
    grad.addColorStop(1, '#090d1f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(129, 140, 248, 0.25)';
    ctx.lineWidth = 2;
    for (let r = 64; r <= 240; r += 56) {
      ctx.beginPath();
      ctx.arc(256, 256, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let a = 0; a < 12; a++) {
      const theta = (a * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(256, 256);
      ctx.lineTo(256 + Math.cos(theta) * 250, 256 + Math.sin(theta) * 250);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

function buildAvatarRig(opts: {
  playerId: 1 | 2;
  shirtHex: number;
  pantsHex: number;
  skinHex: number;
  hairHex: number;
  accentHex: number;
  label: string;
}): RigRefs {
  const root = new THREE.Group();
  const clickableMeshes: THREE.Object3D[] = [];

  const skinMat = new THREE.MeshStandardMaterial({ color: opts.skinHex, roughness: 0.45, metalness: 0.04 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: opts.shirtHex, roughness: 0.35, metalness: 0.12 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: opts.pantsHex, roughness: 0.55, metalness: 0.08 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.1 });
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hairHex, roughness: 0.5, metalness: 0.08 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: opts.accentHex,
    emissive: opts.accentHex,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.45,
  });

  // Ground contact shadow plane right at y=0.004
  const shadowGeo = new THREE.PlaneGeometry(0.95, 0.95);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: makeContactShadowTexture(),
    transparent: true,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.005;
  root.add(shadowMesh);

  // Subtle floor aura ring around feet
  const auraRing = new THREE.Mesh(
    new THREE.RingGeometry(0.36, 0.43, 36),
    new THREE.MeshBasicMaterial({ color: opts.accentHex, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
  );
  auraRing.rotation.x = -Math.PI / 2;
  auraRing.position.y = 0.008;
  root.add(auraRing);

  // Hips / Pelvis centered cleanly at leg height (0.86)
  const hips = new THREE.Group();
  hips.position.y = 0.86;
  root.add(hips);

  const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.175, 0.14, 18), pantsMat);
  pelvisMesh.castShadow = true;
  pelvisMesh.userData = { part: 'torso', player: opts.playerId };
  hips.add(pelvisMesh);
  clickableMeshes.push(pelvisMesh);

  // Belt accent
  const beltMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.172, 0.04, 18), accentMat);
  beltMesh.position.y = 0.055;
  hips.add(beltMesh);

  // Spine & Torso
  const spine = new THREE.Group();
  spine.position.y = 0.06;
  hips.add(spine);

  const torsoMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.165, 0.44, 20), shirtMat);
  torsoMesh.position.y = 0.22;
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoMesh.userData = { part: 'torso', player: opts.playerId };
  spine.add(torsoMesh);
  clickableMeshes.push(torsoMesh);

  // Chest Heart / Badge Core
  const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 1), accentMat);
  chestCore.position.set(0, 0.30, 0.175);
  spine.add(chestCore);

  // Jacket Collar
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.025, 10, 24), accentMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.45;
  spine.add(collar);

  // Neck + Articulated Head
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.072, 0.09, 14), skinMat);
  neckMesh.position.y = 0.48;
  spine.add(neckMesh);

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.65;
  spine.add(headGroup);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.185, 28, 24), skinMat);
  headMesh.scale.set(1, 1.06, 0.98);
  headMesh.castShadow = true;
  headMesh.userData = { part: 'head', player: opts.playerId };
  headGroup.add(headMesh);
  clickableMeshes.push(headMesh);

  // Styled Hair Cap + Top Crest
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.194, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hairCap.position.y = 0.02;
  hairCap.rotation.x = -0.18;
  hairCap.castShadow = true;
  headGroup.add(hairCap);

  const hairFront = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.09), hairMat);
  hairFront.position.set(0, 0.15, 0.11);
  hairFront.rotation.x = 0.25;
  headGroup.add(hairFront);

  // Headphone / Accessory Ear Cups
  [-1, 1].forEach((side) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), skinMat);
    ear.position.set(side * 0.185, -0.01, 0);
    headGroup.add(ear);
  });

  // Expressive Eyes, Brows, Blush, Mouth
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 12), eyeMat);
  leftEye.position.set(-0.065, 0.02, 0.168);
  headGroup.add(leftEye);

  const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 12), eyeMat);
  rightEye.position.set(0.065, 0.02, 0.168);
  headGroup.add(rightEye);

  const browMat = new THREE.MeshBasicMaterial({ color: opts.hairHex });
  const leftBrow = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.013, 0.016), browMat);
  leftBrow.position.set(-0.065, 0.066, 0.172);
  headGroup.add(leftBrow);

  const rightBrow = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.013, 0.016), browMat);
  rightBrow.position.set(0.065, 0.066, 0.172);
  headGroup.add(rightBrow);

  const blushMat = new THREE.MeshBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.28 });
  const blushL = new THREE.Mesh(new THREE.CircleGeometry(0.028, 16), blushMat);
  blushL.position.set(-0.096, -0.024, 0.162);
  blushL.rotation.y = -0.35;
  headGroup.add(blushL);

  const blushR = new THREE.Mesh(new THREE.CircleGeometry(0.028, 16), blushMat);
  blushR.position.set(0.096, -0.024, 0.162);
  blushR.rotation.y = 0.35;
  headGroup.add(blushR);

  const mouth = new THREE.Mesh(
    new THREE.TorusGeometry(0.032, 0.008, 8, 16, Math.PI),
    new THREE.MeshBasicMaterial({ color: 0xe11d48 })
  );
  mouth.position.set(0, -0.055, 0.17);
  mouth.rotation.z = Math.PI;
  headGroup.add(mouth);

  // Floating Name Sprite above head
  const badgeSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeNameBadgeTexture(opts.label, `#${opts.accentHex.toString(16).padStart(6, '0')}`),
      transparent: true,
    })
  );
  badgeSprite.position.set(0, 0.35, 0);
  badgeSprite.scale.set(0.88, 0.22, 1);
  headGroup.add(badgeSprite);

  // Build Articulated Left & Right Arms
  const buildArm = (side: -1 | 1, partKey: 'left_arm' | 'right_arm') => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.245, 0.41, 0);
    spine.add(shoulder);

    const shoulderJoint = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 14), shirtMat);
    shoulder.add(shoulderJoint);

    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.044, 0.24, 14), shirtMat);
    upperArm.position.y = -0.12;
    upperArm.castShadow = true;
    upperArm.userData = { part: partKey, player: opts.playerId };
    shoulder.add(upperArm);
    clickableMeshes.push(upperArm);

    const elbow = new THREE.Group();
    elbow.position.y = -0.24;
    shoulder.add(elbow);

    const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 12), skinMat);
    elbow.add(elbowJoint);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.22, 14), skinMat);
    forearm.position.y = -0.11;
    forearm.castShadow = true;
    forearm.userData = { part: partKey, player: opts.playerId };
    elbow.add(forearm);
    clickableMeshes.push(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 14), skinMat);
    hand.position.y = -0.24;
    hand.userData = { part: partKey, player: opts.playerId };
    elbow.add(hand);
    clickableMeshes.push(hand);

    return { shoulder, elbow };
  };

  const leftArm = buildArm(-1, 'left_arm');
  const rightArm = buildArm(1, 'right_arm');

  // Build Articulated Left & Right Legs (grounded cleanly at bottom y=0)
  const buildLeg = (side: -1 | 1, partKey: 'left_leg' | 'right_leg') => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.095, -0.04, 0);
    hips.add(hip);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.058, 0.38, 14), pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    thigh.userData = { part: partKey, player: opts.playerId };
    hip.add(thigh);
    clickableMeshes.push(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.38;
    hip.add(knee);

    const kneeJoint = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 12), pantsMat);
    knee.add(kneeJoint);

    const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.046, 0.36, 14), pantsMat);
    calf.position.y = -0.18;
    calf.castShadow = true;
    calf.userData = { part: partKey, player: opts.playerId };
    knee.add(calf);
    clickableMeshes.push(calf);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.19), shoeMat);
    shoe.position.set(0, -0.40, 0.035);
    shoe.castShadow = true;
    knee.add(shoe);

    return { hip, knee };
  };

  const leftLeg = buildLeg(-1, 'left_leg');
  const rightLeg = buildLeg(1, 'right_leg');

  return {
    root,
    hips,
    spine,
    headGroup,
    leftEye,
    rightEye,
    leftBrow,
    rightBrow,
    blushL,
    blushR,
    mouth,
    shoulderL: leftArm.shoulder,
    elbowL: leftArm.elbow,
    shoulderR: rightArm.shoulder,
    elbowR: rightArm.elbow,
    hipL: leftLeg.hip,
    kneeL: leftLeg.knee,
    hipR: rightLeg.hip,
    kneeR: rightLeg.knee,
    auraRing,
    clickableMeshes,
  };
}

export const Virtual3DInteractionStage: React.FC<Virtual3DInteractionStageProps> = ({
  currentUser,
  partners = [],
  onBroadcastEmote,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [selectedPartnerId, setSelectedPartnerId] = useState<string>(partners[0]?.userId || 'partner-default');
  const [actionMode, setActionMode] = useState<TwoPlayerActionId>('idle');
  const [p1Emotion, setP1Emotion] = useState<AvatarEmotionId>('happy');
  const [p2Emotion, setP2Emotion] = useState<AvatarEmotionId>('romantic');
  const [activePlayerEdit, setActivePlayerEdit] = useState<'p1' | 'p2' | 'both'>('p1');
  const [p1Pose, setP1Pose] = useState<BodyJointPose>({ ...DEFAULT_POSE });
  const [p2Pose, setP2Pose] = useState<BodyJointPose>({ ...DEFAULT_POSE });
  const [hudTab, setHudTab] = useState<'actions' | 'body' | 'emotions'>('actions');
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [selectedPartLabel, setSelectedPartLabel] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<'front' | 'closeup' | 'side' | 'cinema'>('front');

  const selectedPartner =
    partners.find((p) => p.userId === selectedPartnerId) || {
      userId: 'partner-default',
      fullName: 'VIP Partner',
    };

  // Mutable live refs consumed smoothly inside 60fps Three.js render loop
  const simStateRef = useRef({
    actionMode: 'idle' as TwoPlayerActionId,
    actionStartedAt: 0,
    p1Emotion: 'happy' as AvatarEmotionId,
    p2Emotion: 'romantic' as AvatarEmotionId,
    p1Pose: { ...DEFAULT_POSE },
    p2Pose: { ...DEFAULT_POSE },
    cameraTargetReq: null as { pos: [number, number, number]; look: [number, number, number] } | null,
  });

  useEffect(() => {
    simStateRef.current.p1Emotion = p1Emotion;
  }, [p1Emotion]);

  useEffect(() => {
    simStateRef.current.p2Emotion = p2Emotion;
  }, [p2Emotion]);

  useEffect(() => {
    simStateRef.current.p1Pose = p1Pose;
  }, [p1Pose]);

  useEffect(() => {
    simStateRef.current.p2Pose = p2Pose;
  }, [p2Pose]);

  const triggerAction = (mode: TwoPlayerActionId) => {
    setActionMode(mode);
    simStateRef.current.actionMode = mode;
    simStateRef.current.actionStartedAt = performance.now() / 1000;

    if (mode === 'kiss') {
      setP1Emotion('romantic');
      setP2Emotion('romantic');
      sound8D.playGiftSound('kiss', 2);
      onBroadcastEmote?.('💋', '3D Real Kiss');
    } else if (mode === 'hug') {
      setP1Emotion('happy');
      setP2Emotion('happy');
      sound8D.play8DChime(620, 'win');
      onBroadcastEmote?.('🤗', '3D Warm Hug');
    } else if (mode === 'fight') {
      setP1Emotion('angry');
      setP2Emotion('angry');
      sound8D.playGiftSound('diwali_4', 1);
      onBroadcastEmote?.('🥊', '3D Play Fight');
    } else if (mode === 'dance') {
      setP1Emotion('laughing');
      setP2Emotion('cool');
      sound8D.playGiftSound('pop_1', 2);
      onBroadcastEmote?.('💃', '3D Stage Dance');
    } else if (mode === 'high_five') {
      setP1Emotion('cool');
      setP2Emotion('happy');
      sound8D.play8DChime(740, 'win');
      onBroadcastEmote?.('🙌', '3D High-Five');
    }
  };

  const applyCameraPreset = (preset: 'front' | 'closeup' | 'side' | 'cinema') => {
    setCameraPreset(preset);
    if (preset === 'front') {
      simStateRef.current.cameraTargetReq = { pos: [0, 1.65, 3.65], look: [0, 1.05, 0] };
    } else if (preset === 'closeup') {
      simStateRef.current.cameraTargetReq = { pos: [0, 1.48, 2.05], look: [0, 1.25, 0] };
    } else if (preset === 'side') {
      simStateRef.current.cameraTargetReq = { pos: [3.2, 1.55, 1.55], look: [0, 1.05, 0] };
    } else {
      simStateRef.current.cameraTargetReq = { pos: [-2.4, 2.3, 3.4], look: [0, 1.0, 0] };
    }
  };

  const updateBodySlider = (key: keyof BodyJointPose, value: number) => {
    if (actionMode !== 'manual') {
      setActionMode('manual');
      simStateRef.current.actionMode = 'manual';
    }
    if (activePlayerEdit === 'p1' || activePlayerEdit === 'both') {
      setP1Pose((prev) => ({ ...prev, [key]: value }));
    }
    if (activePlayerEdit === 'p2' || activePlayerEdit === 'both') {
      setP2Pose((prev) => ({ ...prev, [key]: value }));
    }
  };

  const resetAllPoses = () => {
    setP1Pose({ ...DEFAULT_POSE });
    setP2Pose({ ...DEFAULT_POSE });
    setActionMode('idle');
    simStateRef.current.actionMode = 'idle';
    setP1Emotion('happy');
    setP2Emotion('romantic');
    applyCameraPreset('front');
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 360);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1026);
    scene.fog = new THREE.FogExp2(0x0b1026, 0.055);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    camera.position.set(0, 1.65, 3.65);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.5;
    controls.maxDistance = 7.5;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minPolarAngle = 0.15;
    controls.target.set(0, 1.05, 0);

    // 3-Point Studio Lighting + Action Mood Spotlight
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e1b4b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
    keyLight.position.set(3.2, 5.2, 3.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -3.5;
      keyLight.shadow.camera.right = 3.5;
      keyLight.shadow.camera.top = 3.5;
      keyLight.shadow.camera.bottom = -3.5;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.15);
    rimLight.position.set(-3.5, 3.2, -3.5);
    scene.add(rimLight);

    const actionSpot = new THREE.PointLight(0xf472b6, 1.8, 8);
    actionSpot.position.set(0, 2.3, 0.6);
    scene.add(actionSpot);

    // Grounded Circular 4D Studio Platform (y = 0)
    const stageTop = new THREE.Mesh(
      new THREE.CylinderGeometry(2.65, 2.85, 0.16, 48),
      new THREE.MeshStandardMaterial({
        map: makeStageFloorTexture(),
        roughness: 0.35,
        metalness: 0.25,
      })
    );
    stageTop.position.y = -0.08;
    stageTop.receiveShadow = true;
    scene.add(stageTop);

    const outerGlowRim = new THREE.Mesh(
      new THREE.TorusGeometry(2.68, 0.032, 12, 64),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.85,
        roughness: 0.2,
      })
    );
    outerGlowRim.rotation.x = Math.PI / 2;
    outerGlowRim.position.y = 0.005;
    scene.add(outerGlowRim);

    // Build Player 1 & Player 2 Articulated Rigs
    const p1Rig = buildAvatarRig({
      playerId: 1,
      shirtHex: 0x2563eb,
      pantsHex: 0x1e293b,
      skinHex: 0xf7cbb2,
      hairHex: 0x1e1b4b,
      accentHex: 0x38bdf8,
      label: `${currentUser.fullName} (You)`,
    });
    p1Rig.root.position.set(-0.72, 0, 0);
    p1Rig.root.rotation.y = Math.PI * 0.42;
    scene.add(p1Rig.root);

    const p2Rig = buildAvatarRig({
      playerId: 2,
      shirtHex: 0xe11d48,
      pantsHex: 0x312e81,
      skinHex: 0xfbd3bd,
      hairHex: 0x451a03,
      accentHex: 0xf472b6,
      label: selectedPartner.fullName,
    });
    p2Rig.root.position.set(0.72, 0, 0);
    p2Rig.root.rotation.y = -Math.PI * 0.42;
    scene.add(p2Rig.root);

    // 4D Floating Particle Pool (Hearts / Sparks / Confetti)
    const particleGroup = new THREE.Group();
    scene.add(particleGroup);
    const particles: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number; phase: number }> = [];
    const heartMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    const sparkMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.0,
      roughness: 0.2,
    });
    const pGeo = new THREE.OctahedronGeometry(0.045, 0);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(pGeo, i % 2 === 0 ? heartMat : sparkMat);
      m.position.set((Math.random() - 0.5) * 2.2, 0.3 + Math.random() * 1.9, (Math.random() - 0.5) * 1.4);
      m.visible = false;
      particleGroup.add(m);
      particles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 0.45,
        vy: 0.45 + Math.random() * 0.65,
        vz: (Math.random() - 0.5) * 0.45,
        phase: Math.random() * Math.PI * 2,
      });
    }

    // Raycaster for interactive 3D body part clicking
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const allClickables = [...p1Rig.clickableMeshes, ...p2Rig.clickableMeshes];

    const onPointerDown = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(allClickables, false);
      if (hits.length > 0) {
        const meta = hits[0].object.userData as { part?: string; player?: 1 | 2 };
        if (meta?.player) {
          setActivePlayerEdit(meta.player === 1 ? 'p1' : 'p2');
          const partNameMap: Record<string, string> = {
            head: 'Head / Neck',
            torso: 'Spine / Torso',
            left_arm: 'Left Arm & Hand',
            right_arm: 'Right Arm & Hand',
            left_leg: 'Left Leg & Shoe',
            right_leg: 'Right Leg & Shoe',
          };
          setSelectedPartLabel(
            `Player ${meta.player}: ${partNameMap[meta.part || ''] || 'Body'} Selected`
          );
          setHudTab('body');
          setControlsCollapsed(false);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    // Emotion applier helper
    const applyEmotion = (rig: RigRefs, emotion: AvatarEmotionId, t: number) => {
      const blushMat = rig.blushL.material as THREE.MeshBasicMaterial;
      const mouthMat = rig.mouth.material as THREE.MeshBasicMaterial;

      if (emotion === 'romantic') {
        rig.leftEye.scale.set(1.15, 0.72, 1);
        rig.rightEye.scale.set(1.15, 0.72, 1);
        rig.leftBrow.rotation.z = 0.14;
        rig.rightBrow.rotation.z = -0.14;
        blushMat.opacity = 0.78 + Math.sin(t * 4) * 0.12;
        rig.mouth.rotation.z = Math.PI;
        rig.mouth.scale.set(1.15, 1.05, 1);
        mouthMat.color.setHex(0xf43f5e);
      } else if (emotion === 'angry') {
        rig.leftEye.scale.set(1.0, 0.85, 1);
        rig.rightEye.scale.set(1.0, 0.85, 1);
        rig.leftBrow.rotation.z = -0.38;
        rig.rightBrow.rotation.z = 0.38;
        blushMat.opacity = 0.08;
        rig.mouth.rotation.z = 0;
        rig.mouth.scale.set(1.2, 0.7, 1);
        mouthMat.color.setHex(0x991b1b);
      } else if (emotion === 'laughing') {
        rig.leftEye.scale.set(1.25, 0.35, 1);
        rig.rightEye.scale.set(1.25, 0.35, 1);
        rig.leftBrow.rotation.z = 0.22;
        rig.rightBrow.rotation.z = -0.22;
        blushMat.opacity = 0.55;
        rig.mouth.rotation.z = Math.PI;
        rig.mouth.scale.set(1.45, 1.35 + Math.sin(t * 14) * 0.2, 1);
        mouthMat.color.setHex(0xe11d48);
      } else if (emotion === 'cool') {
        rig.leftEye.scale.set(1.15, 0.55, 1);
        rig.rightEye.scale.set(1.15, 0.55, 1);
        rig.leftBrow.rotation.z = 0.05;
        rig.rightBrow.rotation.z = -0.05;
        blushMat.opacity = 0.12;
        rig.mouth.rotation.z = Math.PI - 0.15;
        rig.mouth.scale.set(1.1, 0.8, 1);
        mouthMat.color.setHex(0xbe185d);
      } else if (emotion === 'surprised') {
        rig.leftEye.scale.set(1.3, 1.45, 1);
        rig.rightEye.scale.set(1.3, 1.45, 1);
        rig.leftBrow.rotation.z = 0.28;
        rig.rightBrow.rotation.z = -0.28;
        blushMat.opacity = 0.35;
        rig.mouth.rotation.z = 0;
        rig.mouth.scale.set(0.85, 1.45, 1);
        mouthMat.color.setHex(0xf43f5e);
      } else {
        // happy default
        rig.leftEye.scale.set(1, 1, 1);
        rig.rightEye.scale.set(1, 1, 1);
        rig.leftBrow.rotation.z = 0.08;
        rig.rightBrow.rotation.z = -0.08;
        blushMat.opacity = 0.28;
        rig.mouth.rotation.z = Math.PI;
        rig.mouth.scale.set(1.1, 1.0, 1);
        mouthMat.color.setHex(0xe11d48);
      }
    };

    // Smooth joint interpolation
    const dampRigPose = (rig: RigRefs, baseSide: -1 | 1, target: BodyJointPose, dt: number) => {
      const k = 10;
      const d = (cur: number, nxt: number) => THREE.MathUtils.damp(cur, nxt, k, dt);

      const baseX = baseSide * 0.72 + target.posX;
      rig.root.position.x = d(rig.root.position.x, baseX);
      rig.root.position.y = d(rig.root.position.y, target.jumpY);
      rig.root.position.z = d(rig.root.position.z, target.posZ);

      const baseYaw = baseSide === -1 ? Math.PI * 0.42 : -Math.PI * 0.42;
      rig.root.rotation.y = d(rig.root.rotation.y, baseYaw + target.bodyYaw);

      rig.spine.rotation.x = d(rig.spine.rotation.x, target.spineLean);
      rig.spine.rotation.y = d(rig.spine.rotation.y, target.spineTwist);

      rig.headGroup.rotation.x = d(rig.headGroup.rotation.x, target.headNod);
      rig.headGroup.rotation.y = d(rig.headGroup.rotation.y, target.headTurn);
      rig.headGroup.rotation.z = d(rig.headGroup.rotation.z, target.headTilt);

      rig.shoulderL.rotation.z = d(rig.shoulderL.rotation.z, -target.leftArmRaise);
      rig.shoulderL.rotation.x = d(rig.shoulderL.rotation.x, -target.leftArmSwing);
      rig.elbowL.rotation.x = d(rig.elbowL.rotation.x, -target.leftElbowBend);

      rig.shoulderR.rotation.z = d(rig.shoulderR.rotation.z, target.rightArmRaise);
      rig.shoulderR.rotation.x = d(rig.shoulderR.rotation.x, -target.rightArmSwing);
      rig.elbowR.rotation.x = d(rig.elbowR.rotation.x, -target.rightElbowBend);

      rig.hipL.rotation.x = d(rig.hipL.rotation.x, -target.leftLegRaise);
      rig.kneeL.rotation.x = d(rig.kneeL.rotation.x, target.leftKneeBend);

      rig.hipR.rotation.x = d(rig.hipR.rotation.x, -target.rightLegRaise);
      rig.kneeR.rotation.x = d(rig.kneeR.rotation.x, target.rightKneeBend);
    };

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 360);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let disposed = false;
    let rafId = 0;
    let prevTime = performance.now() / 1000;

    const tick = () => {
      if (disposed) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, Math.max(0.001, now - prevTime));
      prevTime = now;

      const state = simStateRef.current;
      const elapsed = now - state.actionStartedAt;

      let t1: BodyJointPose = { ...DEFAULT_POSE };
      let t2: BodyJointPose = { ...DEFAULT_POSE };

      if (state.actionMode === 'manual') {
        t1 = { ...state.p1Pose };
        t2 = { ...state.p2Pose };
      } else if (state.actionMode === 'kiss') {
        // Both walk close, face cleanly, lean head with opposite tilt, gentle embrace
        t1 = {
          ...DEFAULT_POSE,
          posX: 0.48,
          bodyYaw: 0.08,
          spineLean: 0.14,
          headNod: -0.06,
          headTilt: 0.17,
          leftArmRaise: 0.25,
          leftArmSwing: 0.75,
          leftElbowBend: 0.72,
          rightArmRaise: 0.32,
          rightArmSwing: 0.85,
          rightElbowBend: 0.82,
        };
        t2 = {
          ...DEFAULT_POSE,
          posX: -0.48,
          bodyYaw: -0.08,
          spineLean: 0.14,
          headNod: -0.04,
          headTilt: -0.17,
          leftArmRaise: 0.28,
          leftArmSwing: 0.8,
          leftElbowBend: 0.75,
          rightArmRaise: 0.26,
          rightArmSwing: 0.7,
          rightElbowBend: 0.7,
        };
        actionSpot.color.setHex(0xf43f5e);
        actionSpot.intensity = 2.6 + Math.sin(now * 4) * 0.4;
      } else if (state.actionMode === 'hug') {
        const sway = Math.sin(now * 2.5) * 0.06;
        t1 = {
          ...DEFAULT_POSE,
          posX: 0.50,
          bodyYaw: 0.06,
          spineLean: 0.16,
          spineTwist: sway,
          headTilt: 0.18,
          headTurn: -0.15,
          leftArmRaise: 0.52,
          leftArmSwing: 1.05,
          leftElbowBend: 0.95,
          rightArmRaise: 0.52,
          rightArmSwing: 1.05,
          rightElbowBend: 0.95,
        };
        t2 = {
          ...DEFAULT_POSE,
          posX: -0.50,
          bodyYaw: -0.06,
          spineLean: 0.16,
          spineTwist: -sway,
          headTilt: -0.18,
          headTurn: 0.15,
          leftArmRaise: 0.46,
          leftArmSwing: 0.98,
          leftElbowBend: 0.9,
          rightArmRaise: 0.46,
          rightArmSwing: 0.98,
          rightElbowBend: 0.9,
        };
        actionSpot.color.setHex(0xfbbf24);
        actionSpot.intensity = 2.4;
      } else if (state.actionMode === 'fight') {
        const punchCycle = Math.sin(now * 8.5);
        const p1Punch = Math.max(0, punchCycle);
        const p2Punch = Math.max(0, -punchCycle);
        t1 = {
          ...DEFAULT_POSE,
          posX: 0.20 + p1Punch * 0.16,
          jumpY: Math.abs(Math.sin(now * 4.2)) * 0.06,
          spineLean: 0.15 + p1Punch * 0.2 - p2Punch * 0.24,
          spineTwist: p1Punch * 0.45 - p2Punch * 0.2,
          headNod: p2Punch * 0.22,
          leftArmRaise: 0.4,
          leftArmSwing: 0.95,
          leftElbowBend: 1.35,
          rightArmRaise: 0.35,
          rightArmSwing: 0.75 + p1Punch * 1.15,
          rightElbowBend: 1.35 - p1Punch * 1.15,
          leftLegRaise: 0.22,
          leftKneeBend: 0.35,
          rightLegRaise: -0.15,
          rightKneeBend: 0.3,
        };
        t2 = {
          ...DEFAULT_POSE,
          posX: -0.20 - p2Punch * 0.16,
          jumpY: Math.abs(Math.cos(now * 4.2)) * 0.06,
          spineLean: 0.15 + p2Punch * 0.2 - p1Punch * 0.24,
          spineTwist: -p2Punch * 0.45 + p1Punch * 0.2,
          headNod: p1Punch * 0.22,
          leftArmRaise: 0.38,
          leftArmSwing: 0.8 + p2Punch * 1.15,
          leftElbowBend: 1.35 - p2Punch * 1.15,
          rightArmRaise: 0.4,
          rightArmSwing: 0.95,
          rightElbowBend: 1.35,
          leftLegRaise: -0.15,
          leftKneeBend: 0.3,
          rightLegRaise: 0.22,
          rightKneeBend: 0.35,
        };
        actionSpot.color.setHex(0xf97316);
        actionSpot.intensity = 2.5 + p1Punch * 0.9;
      } else if (state.actionMode === 'dance') {
        const beat = Math.sin(now * 6.5);
        const hop = Math.abs(Math.sin(now * 6.5)) * 0.11;
        t1 = {
          ...DEFAULT_POSE,
          jumpY: hop,
          bodyYaw: beat * 0.28,
          spineTwist: beat * 0.32,
          headTilt: beat * 0.16,
          leftArmRaise: 0.9 + beat * 0.85,
          leftArmSwing: 0.4,
          leftElbowBend: 0.8,
          rightArmRaise: 0.9 - beat * 0.85,
          rightArmSwing: 0.4,
          rightElbowBend: 0.8,
          leftLegRaise: Math.max(0, beat) * 0.28,
          leftKneeBend: Math.max(0, beat) * 0.4,
          rightLegRaise: Math.max(0, -beat) * 0.28,
          rightKneeBend: Math.max(0, -beat) * 0.4,
        };
        t2 = {
          ...t1,
          bodyYaw: -beat * 0.28,
          spineTwist: -beat * 0.32,
          headTilt: -beat * 0.16,
        };
        actionSpot.color.setHex(0xa855f7);
        actionSpot.intensity = 2.6;
      } else if (state.actionMode === 'high_five') {
        const clap = Math.sin(Math.min(Math.PI, elapsed * 4.5));
        t1 = {
          ...DEFAULT_POSE,
          posX: 0.34 * clap,
          jumpY: 0.1 * clap,
          rightArmRaise: 0.2 + clap * 2.15,
          rightArmSwing: 0.55 * clap,
          rightElbowBend: 0.25,
          leftArmRaise: 0.25,
        };
        t2 = {
          ...DEFAULT_POSE,
          posX: -0.34 * clap,
          jumpY: 0.1 * clap,
          leftArmRaise: 0.2 + clap * 2.15,
          leftArmSwing: 0.55 * clap,
          leftElbowBend: 0.25,
          rightArmRaise: 0.25,
        };
        actionSpot.color.setHex(0x38bdf8);
        actionSpot.intensity = 2.2;
      } else {
        // Gentle idle breathing
        const breathe = Math.sin(now * 2.0);
        t1 = {
          ...DEFAULT_POSE,
          spineLean: breathe * 0.025,
          headTurn: 0.06 * Math.sin(now * 0.8),
          leftArmRaise: 0.14 + breathe * 0.03,
          rightArmRaise: 0.14 + breathe * 0.03,
        };
        t2 = {
          ...DEFAULT_POSE,
          spineLean: -breathe * 0.025,
          headTurn: -0.06 * Math.sin(now * 0.8),
          leftArmRaise: 0.14 - breathe * 0.03,
          rightArmRaise: 0.14 - breathe * 0.03,
        };
        actionSpot.color.setHex(0x818cf8);
        actionSpot.intensity = 1.45;
      }

      dampRigPose(p1Rig, -1, t1, dt);
      dampRigPose(p2Rig, 1, t2, dt);
      applyEmotion(p1Rig, state.p1Emotion, now);
      applyEmotion(p2Rig, state.p2Emotion, now);

      // Update 4D Particle Aura when an interaction is active
      const showParticles = state.actionMode !== 'idle' && state.actionMode !== 'manual';
      particles.forEach((p, idx) => {
        p.mesh.visible = showParticles;
        if (!showParticles) return;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.x += Math.sin(now * 3 + p.phase) * 0.25 * dt;
        p.mesh.rotation.y += 2.2 * dt;
        p.mesh.rotation.x += 1.4 * dt;
        const mMat = p.mesh.material as THREE.MeshStandardMaterial;
        if (state.actionMode === 'fight') {
          mMat.color.setHex(idx % 2 === 0 ? 0xf97316 : 0xfacc15);
          mMat.emissive.setHex(0xf97316);
        } else if (state.actionMode === 'kiss' || state.actionMode === 'hug') {
          mMat.color.setHex(idx % 2 === 0 ? 0xf43f5e : 0xfbbf24);
          mMat.emissive.setHex(0xf43f5e);
        } else {
          mMat.color.setHex(idx % 2 === 0 ? 0x38bdf8 : 0xa855f7);
          mMat.emissive.setHex(0xa855f7);
        }
        if (p.mesh.position.y > 2.35) {
          p.mesh.position.y = 0.25;
          p.mesh.position.x = (Math.random() - 0.5) * 1.4;
        }
      });

      // Camera smooth preset transition if triggered
      if (state.cameraTargetReq) {
        camera.position.lerp(new THREE.Vector3(...state.cameraTargetReq.pos), Math.min(1, dt * 6));
        controls.target.lerp(new THREE.Vector3(...state.cameraTargetReq.look), Math.min(1, dt * 6));
        if (camera.position.distanceTo(new THREE.Vector3(...state.cameraTargetReq.pos)) < 0.04) {
          state.cameraTargetReq = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(tick);
        }, 32);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      controls.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [currentUser.userId, currentUser.fullName, selectedPartner.userId, selectedPartner.fullName]);

  const activePose = activePlayerEdit === 'p2' ? p2Pose : p1Pose;

  return (
    <div className="w-full rounded-2xl border border-slate-700 bg-[#0b1026] text-white overflow-hidden shadow-xl flex flex-col">
      {/* Compact Top Bar above WebGL viewport */}
      <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-lg">🎭</span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-black text-white truncate">
              3D / 4D HD 2-Player Interaction &amp; Body Control Studio
            </div>
            <div className="text-[10px] text-cyan-300 truncate">
              {selectedPartLabel || 'Drag to Orbit 3D · Click Body Parts · Real Kiss, Hug, Fight & Joint Control'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {partners.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1">
              <Users className="w-3.5 h-3.5 text-pink-400" />
              <select
                value={selectedPartnerId}
                onChange={(e) => setSelectedPartnerId(e.target.value)}
                className="bg-transparent text-xs font-bold text-white outline-none cursor-pointer"
              >
                {partners.map((p) => (
                  <option key={p.userId} value={p.userId} className="bg-slate-900 text-white">
                    Partner: {p.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={resetAllPoses}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={() => setControlsCollapsed((c) => !c)}
            className="px-2.5 py-1 rounded-lg bg-[#2874f0] hover:bg-blue-600 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer"
          >
            {controlsCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{controlsCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
          </button>
        </div>
      </div>

      {/* Dedicated Unobstructed Three.js WebGL Canvas Container (Zero backdrop-blur overlays!) */}
      <div
        ref={mountRef}
        className="w-full h-[360px] sm:h-[430px] relative select-none touch-none"
      />

      {/* Single Collapsible Bottom HUD Dock */}
      {!controlsCollapsed && (
        <div className="bg-slate-900 border-t border-slate-800 p-3 space-y-2.5">
          {/* HUD Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHudTab('actions')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                  hudTab === 'actions' ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Heart className="w-3.5 h-3.5" />
                <span>2-Player Actions</span>
              </button>
              <button
                type="button"
                onClick={() => setHudTab('body')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                  hudTab === 'body' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>All Body Parts</span>
              </button>
              <button
                type="button"
                onClick={() => setHudTab('emotions')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                  hudTab === 'emotions' ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Smile className="w-3.5 h-3.5" />
                <span>Emotes &amp; Camera</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              {(['front', 'closeup', 'side', 'cinema'] as const).map((cam) => (
                <button
                  key={cam}
                  type="button"
                  onClick={() => applyCameraPreset(cam)}
                  className={`px-2 py-1 rounded text-[10px] font-bold uppercase cursor-pointer flex items-center gap-1 ${
                    cameraPreset === cam ? 'bg-[#2874f0] text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <Camera className="w-2.5 h-2.5" />
                  <span>{cam}</span>
                </button>
              ))}
            </div>
          </div>

          {/* HUD Tab 1: 2-Player 3D Actions */}
          {hudTab === 'actions' && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[
                { id: 'kiss' as const, icon: '💋', label: 'Real Kiss', cls: 'from-rose-600 to-pink-600' },
                { id: 'hug' as const, icon: '🤗', label: 'Warm Hug', cls: 'from-amber-500 to-orange-600' },
                { id: 'fight' as const, icon: '🥊', label: 'Fight / Ladai', cls: 'from-red-600 to-rose-700' },
                { id: 'dance' as const, icon: '💃', label: 'Party Dance', cls: 'from-purple-600 to-indigo-600' },
                { id: 'high_five' as const, icon: '🙌', label: 'High-Five', cls: 'from-cyan-600 to-blue-600' },
                { id: 'idle' as const, icon: '🧘', label: 'Stand Idle', cls: 'from-slate-700 to-slate-800' },
              ].map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => triggerAction(act.id)}
                  className={`py-2.5 px-2 rounded-xl bg-gradient-to-br ${act.cls} font-black text-xs text-white flex flex-col items-center gap-1 cursor-pointer transition border ${
                    actionMode === act.id ? 'border-yellow-300 ring-2 ring-yellow-300/60 scale-[1.02]' : 'border-white/10 hover:brightness-110'
                  }`}
                >
                  <span className="text-xl">{act.icon}</span>
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )}

          {/* HUD Tab 2: Full Virtual Body Parts Control */}
          {hudTab === 'body' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-300">Control Target:</span>
                  {([
                    { id: 'p1', label: `Player 1 (${currentUser.fullName.split(' ')[0]})` },
                    { id: 'p2', label: `Player 2 (${selectedPartner.fullName.split(' ')[0]})` },
                    { id: 'both', label: 'Both Sync' },
                  ] as const).map((tgt) => (
                    <button
                      key={tgt.id}
                      type="button"
                      onClick={() => setActivePlayerEdit(tgt.id)}
                      className={`px-2.5 py-1 rounded text-[11px] font-black cursor-pointer ${
                        activePlayerEdit === tgt.id ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {tgt.label}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-cyan-300 font-bold">
                  Tip: Drag any slider to control individual virtual joints
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
                {([
                  { key: 'posX', label: 'Move Closer / Side', min: -0.65, max: 0.65, step: 0.02 },
                  { key: 'bodyYaw', label: 'Body Rotate', min: -1.6, max: 1.6, step: 0.05 },
                  { key: 'jumpY', label: 'Jump Height', min: 0, max: 0.6, step: 0.02 },
                  { key: 'spineLean', label: 'Torso Lean', min: -0.6, max: 0.7, step: 0.03 },
                  { key: 'spineTwist', label: 'Torso Twist', min: -0.8, max: 0.8, step: 0.04 },
                  { key: 'headNod', label: 'Head Nod', min: -0.6, max: 0.6, step: 0.03 },
                  { key: 'headTurn', label: 'Head Turn', min: -0.9, max: 0.9, step: 0.04 },
                  { key: 'headTilt', label: 'Head Tilt', min: -0.5, max: 0.5, step: 0.03 },
                  { key: 'leftArmRaise', label: 'Left Arm Up', min: -0.3, max: 2.6, step: 0.05 },
                  { key: 'leftArmSwing', label: 'Left Arm Fwd', min: -1.0, max: 2.2, step: 0.05 },
                  { key: 'leftElbowBend', label: 'Left Elbow', min: 0, max: 2.0, step: 0.05 },
                  { key: 'rightArmRaise', label: 'Right Arm Up', min: -0.3, max: 2.6, step: 0.05 },
                  { key: 'rightArmSwing', label: 'Right Arm Fwd', min: -1.0, max: 2.2, step: 0.05 },
                  { key: 'rightElbowBend', label: 'Right Elbow', min: 0, max: 2.0, step: 0.05 },
                  { key: 'leftLegRaise', label: 'Left Leg Kick', min: -0.8, max: 1.4, step: 0.05 },
                  { key: 'leftKneeBend', label: 'Left Knee Bend', min: 0, max: 1.6, step: 0.05 },
                  { key: 'rightLegRaise', label: 'Right Leg Kick', min: -0.8, max: 1.4, step: 0.05 },
                  { key: 'rightKneeBend', label: 'Right Knee Bend', min: 0, max: 1.6, step: 0.05 },
                ] as const).map((ctrl) => (
                  <label key={ctrl.key} className="p-2 rounded-lg bg-slate-800 border border-slate-700 flex flex-col gap-1">
                    <div className="flex justify-between text-[10px] font-bold text-slate-200">
                      <span>{ctrl.label}</span>
                      <span className="font-mono text-cyan-300">{activePose[ctrl.key].toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={ctrl.min}
                      max={ctrl.max}
                      step={ctrl.step}
                      value={activePose[ctrl.key]}
                      onChange={(e) => updateBodySlider(ctrl.key, Number(e.target.value))}
                      className="w-full accent-cyan-400 h-1.5"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* HUD Tab 3: Emotions & Facial Moods */}
          {hudTab === 'emotions' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 space-y-1.5">
                <div className="text-[11px] font-black text-cyan-300 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Player 1 ({currentUser.fullName}) Emotion:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { id: 'happy', label: '😊 Happy' },
                    { id: 'romantic', label: '😍 Blush' },
                    { id: 'laughing', label: '😂 Laugh' },
                    { id: 'cool', label: '😎 Cool' },
                    { id: 'angry', label: '😠 Fight' },
                    { id: 'surprised', label: '😲 Wow' },
                  ] as const).map((em) => (
                    <button
                      key={em.id}
                      type="button"
                      onClick={() => setP1Emotion(em.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        p1Emotion === em.id ? 'bg-cyan-500 text-slate-950' : 'bg-slate-900 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {em.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 space-y-1.5">
                <div className="text-[11px] font-black text-pink-300 flex items-center gap-1">
                  <Heart className="w-3.5 h-3.5" />
                  <span>Player 2 ({selectedPartner.fullName}) Emotion:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { id: 'romantic', label: '😍 Blush' },
                    { id: 'happy', label: '😊 Happy' },
                    { id: 'laughing', label: '😂 Laugh' },
                    { id: 'cool', label: '😎 Cool' },
                    { id: 'angry', label: '😠 Fight' },
                    { id: 'surprised', label: '😲 Wow' },
                  ] as const).map((em) => (
                    <button
                      key={em.id}
                      type="button"
                      onClick={() => setP2Emotion(em.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        p2Emotion === em.id ? 'bg-pink-500 text-white' : 'bg-slate-900 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {em.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
