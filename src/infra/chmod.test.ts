import { constants } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const mockChmodSync = vi.hoisted(() => vi.fn());
const mockAccessSync = vi.hoisted(() => vi.fn());

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return { ...actual, chmodSync: mockChmodSync, accessSync: mockAccessSync };
});

import { tryChmodSync } from "./chmod.js";

function makeErrno(code: string, message: string): NodeJS.ErrnoException {
  const err = new Error(message) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

afterEach(() => {
  mockChmodSync.mockReset();
  mockAccessSync.mockReset();
});

describe("tryChmodSync", () => {
  it("succeeds when chmod succeeds", () => {
    mockChmodSync.mockImplementation(() => {});
    expect(() => tryChmodSync("/tmp/test", 0o700)).not.toThrow();
    expect(mockChmodSync).toHaveBeenCalledWith("/tmp/test", 0o700);
    expect(mockAccessSync).not.toHaveBeenCalled();
  });

  it("tolerates EPERM when path is accessible", () => {
    mockChmodSync.mockImplementation(() => {
      throw makeErrno("EPERM", "operation not permitted");
    });
    mockAccessSync.mockImplementation(() => {});
    expect(() => tryChmodSync("/tmp/test", 0o700)).not.toThrow();
  });

  it("rethrows EPERM when path is not accessible", () => {
    const original = makeErrno("EPERM", "operation not permitted");
    mockChmodSync.mockImplementation(() => {
      throw original;
    });
    mockAccessSync.mockImplementation(() => {
      throw new Error("not accessible");
    });
    expect(() => tryChmodSync("/tmp/test", 0o700)).toThrow(original);
  });

  it("tolerates EACCES when path is accessible", () => {
    mockChmodSync.mockImplementation(() => {
      throw makeErrno("EACCES", "permission denied");
    });
    mockAccessSync.mockImplementation(() => {});
    expect(() => tryChmodSync("/tmp/test", 0o600)).not.toThrow();
  });

  it("tolerates EROFS when path is accessible", () => {
    mockChmodSync.mockImplementation(() => {
      throw makeErrno("EROFS", "read-only file system");
    });
    mockAccessSync.mockImplementation(() => {});
    expect(() => tryChmodSync("/tmp/test", 0o600)).not.toThrow();
  });

  it("rethrows unexpected errors immediately", () => {
    const original = makeErrno("EINVAL", "invalid argument");
    mockChmodSync.mockImplementation(() => {
      throw original;
    });
    expect(() => tryChmodSync("/tmp/test", 0o700)).toThrow(original);
    expect(mockAccessSync).not.toHaveBeenCalled();
  });

  it("checks X_OK when execute bit is set in mode", () => {
    mockChmodSync.mockImplementation(() => {
      throw makeErrno("EPERM", "operation not permitted");
    });
    mockAccessSync.mockImplementation(() => {});
    tryChmodSync("/tmp/test", 0o700);
    expect(mockAccessSync).toHaveBeenCalledWith(
      "/tmp/test",
      constants.R_OK | constants.W_OK | constants.X_OK,
    );
  });

  it("checks only R_OK | W_OK when execute bit is not set", () => {
    mockChmodSync.mockImplementation(() => {
      throw makeErrno("EPERM", "operation not permitted");
    });
    mockAccessSync.mockImplementation(() => {});
    tryChmodSync("/tmp/test", 0o600);
    expect(mockAccessSync).toHaveBeenCalledWith("/tmp/test", constants.R_OK | constants.W_OK);
  });

  it("throws original EPERM, not the accessSync error, when path is inaccessible", () => {
    const original = makeErrno("EPERM", "operation not permitted");
    mockChmodSync.mockImplementation(() => {
      throw original;
    });
    mockAccessSync.mockImplementation(() => {
      throw makeErrno("EACCES", "permission denied");
    });
    expect(() => tryChmodSync("/tmp/test", 0o700)).toThrow(original);
    expect(() => tryChmodSync("/tmp/test", 0o700)).toThrow("operation not permitted");
  });
});
