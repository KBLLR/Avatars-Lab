import { PerspectiveCamera, Vector3 } from "three";

/** Preserve the composition by dollying back along the current viewing axis. */
export function fitCameraToPoints(camera: PerspectiveCamera, points: readonly Vector3[]): void {
  if (!points.length) return;
  camera.updateMatrixWorld();
  const vertical = Math.tan(camera.getEffectiveFOV() * Math.PI / 360) * 0.88;
  const horizontal = vertical * camera.aspect;
  const local = new Vector3();
  let retreat = 0;
  for (const point of points) {
    local.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const depth = Math.max(camera.near, Math.abs(local.x) / horizontal, Math.abs(local.y) / vertical);
    retreat = Math.max(retreat, depth + local.z);
  }
  if (retreat > 0) camera.translateZ(retreat);
  camera.updateMatrixWorld();
}
