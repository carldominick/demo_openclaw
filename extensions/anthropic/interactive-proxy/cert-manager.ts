import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CERT_DIR = join(tmpdir(), "openclaw-claude-proxy-certs");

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

export function ensureCerts(): CertPaths {
  const caPath = join(CERT_DIR, "ca.crt");
  const caKeyPath = join(CERT_DIR, "ca.key");
  const leafCertPath = join(CERT_DIR, "leaf.crt");
  const leafKeyPath = join(CERT_DIR, "leaf.key");

  if (existsSync(caPath) && existsSync(caKeyPath) && existsSync(leafCertPath) && existsSync(leafKeyPath)) {
    return { caPath, caKeyPath, leafCertPath, leafKeyPath };
  }

  mkdirSync(CERT_DIR, { recursive: true });
  const openssl = findOpenssl();
  const csrPath = join(CERT_DIR, "leaf.csr");
  const extPath = join(CERT_DIR, "leaf.ext");

  // CA key + self-signed cert
  runOpenssl(openssl, ["genrsa", "-out", caKeyPath, "2048"]);
  runOpenssl(openssl, [
    "req", "-x509", "-new", "-nodes",
    "-key", caKeyPath,
    "-sha256", "-days", "3650",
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
    "DNS.2=statsig.anthropic.com",
    "DNS.3=console.anthropic.com",
  ].join("\n"));

  runOpenssl(openssl, [
    "x509", "-req",
    "-in", csrPath,
    "-CA", caPath, "-CAkey", caKeyPath, "-CAcreateserial",
    "-out", leafCertPath,
    "-days", "365", "-sha256",
    "-extfile", extPath,
  ]);

  return { caPath, caKeyPath, leafCertPath, leafKeyPath };
}
