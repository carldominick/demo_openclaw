import { execFileSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Stored under the user's home dir rather than tmpdir() for stability; tmpdir
// contents can be wiped on macOS between reboots, causing unnecessary regen.
// The directory is user-private by OS default (700 on Unix, user-ACL on Windows).
const CERT_DIR = join(homedir(), ".openclaw", "proxy-certs");

// CA lifetime matches the leaf (365 days) so both expire together and the
// expiry check below forces a clean regen when either rolls over.
const CERT_DAYS = "365";

export type CertPaths = {
  caPath: string;
  caKeyPath: string;
  leafCertPath: string;
  leafKeyPath: string;
};

function findOpenssl(): string {
  const candidates = [
    "openssl",
    "/usr/bin/openssl",
    "/usr/local/bin/openssl",
    "C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
    "C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe",
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ["version"], { stdio: "pipe" });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error(
    "openssl not found. Install OpenSSL or Git for Windows to use the interactive proxy.",
  );
}

function runOpenssl(bin: string, args: string[]): void {
  // MSYS_NO_PATHCONV=1 prevents Git Bash from mangling absolute paths on Windows
  execFileSync(bin, args, {
    stdio: "pipe",
    env: { ...process.env, MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" },
  });
}

function isCertValid(bin: string, certPath: string): boolean {
  try {
    execFileSync(bin, ["x509", "-noout", "-checkend", "0", "-in", certPath], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function allCertsValid(
  openssl: string,
  caPath: string,
  caKeyPath: string,
  leafCertPath: string,
  leafKeyPath: string,
): boolean {
  return (
    existsSync(caPath) &&
    existsSync(caKeyPath) &&
    existsSync(leafCertPath) &&
    existsSync(leafKeyPath) &&
    isCertValid(openssl, caPath) &&
    isCertValid(openssl, leafCertPath)
  );
}

// Exclusive file lock so two wrapper processes starting simultaneously (e.g. first
// run or expiry) don't interleave cert generation and produce a mismatched CA/leaf
// pair. Uses O_EXCL atomic create as the mutex; stale locks (process died) are
// broken after a 15 s timeout.
function withCertLock<T>(fn: () => T): T {
  const lockPath = join(CERT_DIR, ".gen.lock");
  mkdirSync(CERT_DIR, { recursive: true });

  const deadline = Date.now() + 15_000;
  let fd = -1;
  while (fd < 0) {
    try {
      fd = openSync(lockPath, "wx"); // atomic O_EXCL — fails if lock exists
    } catch {
      if (Date.now() > deadline) {
        // Stale lock from a process that died — break it and re-acquire.
        try { unlinkSync(lockPath); } catch {}
        try {
          fd = openSync(lockPath, "wx");
        } catch {
          throw new Error("Failed to acquire cert generation lock after breaking stale lock");
        }
        break;
      }
      // Brief busy-wait: Atomics.wait works in the main thread on both Node and Bun.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }

  try {
    return fn();
  } finally {
    closeSync(fd);
    try { unlinkSync(lockPath); } catch {}
  }
}

export function ensureCerts(): CertPaths {
  const caPath = join(CERT_DIR, "ca.crt");
  const caKeyPath = join(CERT_DIR, "ca.key");
  const leafCertPath = join(CERT_DIR, "leaf.crt");
  const leafKeyPath = join(CERT_DIR, "leaf.key");

  const openssl = findOpenssl();

  // Fast path: all four files exist and neither cert has expired — no lock needed.
  if (allCertsValid(openssl, caPath, caKeyPath, leafCertPath, leafKeyPath)) {
    return { caPath, caKeyPath, leafCertPath, leafKeyPath };
  }

  return withCertLock(() => {
    // Re-check inside lock: another process may have generated valid certs while
    // we were waiting.
    if (allCertsValid(openssl, caPath, caKeyPath, leafCertPath, leafKeyPath)) {
      return { caPath, caKeyPath, leafCertPath, leafKeyPath };
    }

    // Remove stale cert files before regenerating so there is never a window where
    // a new CA key is paired with an old leaf cert (or vice versa).
    for (const p of [caPath, caKeyPath, leafCertPath, leafKeyPath]) {
      if (existsSync(p)) rmSync(p);
    }

    mkdirSync(CERT_DIR, { recursive: true });
    const csrPath = join(CERT_DIR, "leaf.csr");
    const extPath = join(CERT_DIR, "leaf.ext");

    // CA key + self-signed cert
    runOpenssl(openssl, ["genrsa", "-out", caKeyPath, "2048"]);
    runOpenssl(openssl, [
      "req", "-x509", "-new", "-nodes",
      "-key", caKeyPath,
      "-sha256", "-days", CERT_DAYS,
      "-subj", "/CN=OpenClaw Proxy CA",
      "-out", caPath,
    ]);

    // Leaf key + CSR
    runOpenssl(openssl, ["genrsa", "-out", leafKeyPath, "2048"]);
    runOpenssl(openssl, [
      "req", "-new",
      "-key", leafKeyPath,
      "-subj", "/CN=api.anthropic.com",
      "-out", csrPath,
    ]);

    // SAN extension file
    writeFileSync(extPath, [
      "authorityKeyIdentifier=keyid,issuer",
      "basicConstraints=CA:FALSE",
      "keyUsage=digitalSignature,keyEncipherment",
      "subjectAltName=@alt_names",
      "",
      "[alt_names]",
      "DNS.1=api.anthropic.com",
    ].join("\n"));

    runOpenssl(openssl, [
      "x509", "-req",
      "-in", csrPath,
      "-CA", caPath, "-CAkey", caKeyPath, "-CAcreateserial",
      "-out", leafCertPath,
      "-days", CERT_DAYS, "-sha256",
      "-extfile", extPath,
    ]);

    // Restrict private-key access on Unix. On Windows, C:\Users\<user>\ inherits
    // a user-private NTFS ACL by default, so CERT_DIR under ~/.openclaw/ is
    // already inaccessible to other local accounts without explicit chmod.
    if (process.platform !== "win32") {
      chmodSync(caKeyPath, 0o600);
      chmodSync(leafKeyPath, 0o600);
    }

    return { caPath, caKeyPath, leafCertPath, leafKeyPath };
  });
}
