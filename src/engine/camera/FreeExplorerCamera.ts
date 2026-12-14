import * as THREE from 'three';
import { latLonToLocal, type MagdeburgPOI } from '../../config/magdeburg';
import type { TerrainSampler } from '../world/TerrainSampler';

export type ExplorerViewMode = 'aerial' | 'street';

export class FreeExplorerCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3();

  private yaw = 0;
  private pitch = -0.25;
  private distance = 68;
  private viewMode: ExplorerViewMode = 'aerial';

  // Smooth fly-to animation
  private flyActive = false;
  private flyTime = 0;
  private readonly flyDuration = 1.15;
  private readonly flyStartPos = new THREE.Vector3();
  private readonly flyEndPos = new THREE.Vector3();
  private readonly flyStartTarget = new THREE.Vector3();
  private readonly flyEndTarget = new THREE.Vector3();

  // Input state
  private keys = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private draggingButton = -1;
  private lastPointer = { x: 0, y: 0 };
  private lastPinchDist = 0;

  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    private readonly domElement: HTMLElement,
    private readonly sampler: TerrainSampler,
    initialPoi: MagdeburgPOI,
    aspect: number
  ) {
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.4, 3400);
    this.jumpToPOI(initialPoi, 'aerial');
    this.bindEvents();
  }

  jumpToPOI(poi: MagdeburgPOI, mode: ExplorerViewMode = this.viewMode): void {
    this.viewMode = mode;
    const xz = latLonToLocal(poi.lat, poi.lon);
    const groundY = this.sampler.getSurfaceHeight(xz.x, xz.z);
    const scale = mode === 'street' ? 0.35 : 1.0;

    this.target.set(
      xz.x + poi.lookOffset[0],
      groundY + poi.lookOffset[1] * scale,
      xz.z + poi.lookOffset[2]
    );

    const camX = xz.x + poi.cameraOffset[0] * scale;
    const camZ = xz.z + poi.cameraOffset[2] * scale;
    const camGroundY = this.sampler.getSurfaceHeight(camX, camZ);
    const camY =
      mode === 'street'
        ? camGroundY + 3.8
        : Math.max(camGroundY + 8, groundY + poi.cameraOffset[1]);

    this.camera.position.set(camX, camY, camZ);
    this.syncAnglesFromPosition();
    this.flyActive = false;
  }

  flyToPOI(poi: MagdeburgPOI, mode: ExplorerViewMode = this.viewMode): void {
    this.viewMode = mode;
    const xz = latLonToLocal(poi.lat, poi.lon);
    const groundY = this.sampler.getSurfaceHeight(xz.x, xz.z);
    const scale = mode === 'street' ? 0.35 : 1.0;

    this.flyStartPos.copy(this.camera.position);
    this.flyStartTarget.copy(this.target);

    this.flyEndTarget.set(
      xz.x + poi.lookOffset[0],
      groundY + poi.lookOffset[1] * scale,
      xz.z + poi.lookOffset[2]
    );

    const camX = xz.x + poi.cameraOffset[0] * scale;
    const camZ = xz.z + poi.cameraOffset[2] * scale;
    const camGroundY = this.sampler.getSurfaceHeight(camX, camZ);
    const camY =
      mode === 'street'
        ? camGroundY + 3.8
        : Math.max(camGroundY + 8, groundY + poi.cameraOffset[1]);

    this.flyEndPos.set(camX, camY, camZ);
    this.flyTime = 0;
    this.flyActive = true;
  }

  setViewMode(mode: ExplorerViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    const groundY = this.sampler.getSurfaceHeight(this.camera.position.x, this.camera.position.z);
    if (mode === 'street') {
      this.camera.position.y = groundY + 3.5;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -0.25, 0.35);
    } else {
      this.camera.position.y = Math.max(this.camera.position.y, groundY + 26);
      this.pitch = -0.28;
    }
    this.updateCameraLook();
  }

  getViewMode(): ExplorerViewMode {
    return this.viewMode;
  }

  private syncAnglesFromPosition(): void {
    const dir = this.target.clone().sub(this.camera.position);
    this.distance = Math.max(8, dir.length());
    dir.normalize();
    this.yaw = Math.atan2(dir.x, dir.z);
    this.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -0.95, 0.95)), -1.25, 0.85);
    this.camera.lookAt(this.target);
  }

  private updateCameraLook(): void {
    const cosP = Math.cos(this.pitch);
    this.forward.set(
      Math.sin(this.yaw) * cosP,
      Math.sin(this.pitch),
      Math.cos(this.yaw) * cosP
    );
    this.target.copy(this.camera.position).addScaledVector(this.forward, this.distance);
    this.camera.lookAt(this.target);
  }

  update(deltaSec: number): void {
    const dt = Math.min(0.1, deltaSec);

    if (this.flyActive) {
      this.flyTime += dt;
      const t = Math.min(1, this.flyTime / this.flyDuration);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(this.flyStartPos, this.flyEndPos, ease);
      this.target.lerpVectors(this.flyStartTarget, this.flyEndTarget, ease);
      this.camera.lookAt(this.target);
      if (t >= 1) {
        this.flyActive = false;
        this.syncAnglesFromPosition();
      }
      return;
    }

    // Keyboard WASD / Arrow flight
    let moveFwd = 0;
    let moveRight = 0;
    let moveUp = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveFwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveFwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;
    if (this.keys.has('KeyE') || this.keys.has('Space')) moveUp += 1;
    if (this.keys.has('KeyQ') || this.keys.has('KeyC')) moveUp -= 1;

    if (moveFwd !== 0 || moveRight !== 0 || moveUp !== 0) {
      const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.6 : 1.0;
      const speed = (this.viewMode === 'street' ? 18 : 58) * boost * dt;

      const cosP = Math.cos(this.pitch);
      this.forward.set(Math.sin(this.yaw) * cosP, Math.sin(this.pitch), Math.cos(this.yaw) * cosP);
      this.right.crossVectors(this.forward, this.up).normalize();

      this.camera.position.addScaledVector(this.forward, moveFwd * speed);
      this.camera.position.addScaledVector(this.right, moveRight * speed);
      this.camera.position.y += moveUp * speed * 0.75;
    }

    const groundY = this.sampler.getSurfaceHeight(this.camera.position.x, this.camera.position.z);
    const minClearance = this.viewMode === 'street' ? 2.2 : 3.0;
    if (this.camera.position.y < groundY + minClearance) {
      this.camera.position.y = groundY + minClearance;
    }

    this.updateCameraLook();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent) => {
    this.flyActive = false;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.draggingButton = e.button;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    } else if (this.pointers.size === 2) {
      const pts = Array.from(this.pointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 1) {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };

      if (this.draggingButton === 2 || e.shiftKey) {
        // Right-drag pan horizontally
        const fwdXZ = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        const rightXZ = new THREE.Vector3().crossVectors(fwdXZ, this.up).normalize();
        const panScale = this.viewMode === 'street' ? 0.14 : 0.45;
        this.camera.position.addScaledVector(rightXZ, -dx * panScale);
        this.camera.position.addScaledVector(fwdXZ, dy * panScale);
      } else {
        // Look rotation
        this.yaw -= dx * 0.0042;
        this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0038, -1.25, 0.85);
      }
      this.updateCameraLook();
    } else if (this.pointers.size === 2) {
      const pts = Array.from(this.pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const delta = dist - this.lastPinchDist;
      this.lastPinchDist = dist;

      const cosP = Math.cos(this.pitch);
      this.forward.set(Math.sin(this.yaw) * cosP, Math.sin(this.pitch), Math.cos(this.yaw) * cosP);
      this.camera.position.addScaledVector(this.forward, delta * 0.35);
      this.updateCameraLook();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 1) {
      const remaining = Array.from(this.pointers.values())[0];
      this.lastPointer = { x: remaining.x, y: remaining.y };
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.flyActive = false;
    const cosP = Math.cos(this.pitch);
    this.forward.set(Math.sin(this.yaw) * cosP, Math.sin(this.pitch), Math.cos(this.yaw) * cosP);
    const step = -Math.sign(e.deltaY) * (this.viewMode === 'street' ? 4.5 : 14.0);
    this.camera.position.addScaledVector(this.forward, step);
    const groundY = this.sampler.getSurfaceHeight(this.camera.position.x, this.camera.position.z);
    if (this.camera.position.y < groundY + 2.2) {
      this.camera.position.y = groundY + 2.2;
    }
    this.updateCameraLook();
  };

  private onContextMenu = (e: MouseEvent) => e.preventDefault();

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }
}
