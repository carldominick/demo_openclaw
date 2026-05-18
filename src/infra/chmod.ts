import { accessSync, chmodSync, constants } from "node:fs";

// Best-effort chmod that tolerates EPERM/EACCES/EROFS when the path is already
// accessible.  On K8s fsGroup volumes the container user doesn't own the files,
// so chmod fails, but access is granted through group bits.
export function tryChmodSync(target: string, mode: number): void {
  try {
    chmodSync(target, mode);
  } catch (err: unknown) {
    if (!isExpectedChmodFailure(err)) {
      throw err;
    }
    const verifyFlags =
      (mode & 0o100) !== 0
        ? constants.R_OK | constants.W_OK | constants.X_OK
        : constants.R_OK | constants.W_OK;
    try {
      accessSync(target, verifyFlags);
    } catch {
      throw err;
    }
  }
}

function isExpectedChmodFailure(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("code" in err)) {
    return false;
  }
  const code = (err as { code?: string }).code;
  return code === "EPERM" || code === "EACCES" || code === "EROFS";
}
