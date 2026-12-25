import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "reference-printer.sh");

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isExecutableFile(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function hasIppEvePrinter() {
  const fromPath = spawnSync("sh", ["-c", "command -v ippeveprinter"], {
    stdio: "ignore",
  });
  if (fromPath.status === 0) return true;
  for (const p of [
    "/usr/sbin/ippeveprinter",
    "/sbin/ippeveprinter",
    "/usr/local/sbin/ippeveprinter",
    "/opt/homebrew/sbin/ippeveprinter",
  ]) {
    if (isExecutableFile(p)) return true;
  }
  return false;
}

function listSpoolDirs(tmpRoot) {
  if (!fs.existsSync(tmpRoot)) return [];
  return fs
    .readdirSync(tmpRoot)
    .filter((name) => name.startsWith("ippeveprinter."));
}

async function listIppEvePrintersUnder(tmpRoot) {
  const { stdout } = await execFileAsync("ps", ["-ww", "-eo", "pid=,args="]);
  const prefix = tmpRoot.endsWith(path.sep) ? tmpRoot : tmpRoot + path.sep;
  const matches = [];
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes("ippeveprinter") && trimmed.includes(prefix)) {
      const pid = Number(trimmed.split(/\s+/, 1)[0]);
      if (Number.isInteger(pid) && pid > 0) matches.push(pid);
    }
  }
  return matches;
}

async function listProcessesMatching(needle) {
  const { stdout } = await execFileAsync("ps", ["-ww", "-eo", "pid=,args="]);
  const matches = [];
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes(needle)) {
      const pid = Number(trimmed.split(/\s+/, 1)[0]);
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
        matches.push(pid);
      }
    }
  }
  return matches;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createIsolatedTmpRoot(t) {
  const tmpRoot = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ipp-fetch-ref-test-")),
  );
  const env = { ...process.env, IPP_REFERENCE_TMP_DIR: tmpRoot };

  t.after(async () => {
    try {
      const pids = await listIppEvePrintersUnder(tmpRoot);
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // already exited
        }
      }
    } catch {
      // ps lookup failed; still remove tmpRoot below
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  return {
    tmpRoot,
    stateFile: path.join(tmpRoot, "reference-printer.state"),
    env,
  };
}

describe("scripts/reference-printer.sh safety guards", () => {
  it("stop refuses a fake state file without killing an unrelated process or removing a scratch folder", async (t) => {
    const { tmpRoot, stateFile, env } = createIsolatedTmpRoot(t);

    const unrelatedDir = fs.mkdtempSync(path.join(tmpRoot, "unrelated-"));
    const markerFile = path.join(unrelatedDir, "keep.txt");
    fs.writeFileSync(markerFile, "do not delete\n");

    const fakeSpoolDir = fs.mkdtempSync(
      path.join(tmpRoot, "ippeveprinter.fake-"),
    );
    const fakeSpoolMarker = path.join(fakeSpoolDir, "keep-spool.txt");
    fs.writeFileSync(fakeSpoolMarker, "also keep\n");

    const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
      stdio: "ignore",
    });
    assert.ok(sleeper.pid && isPidAlive(sleeper.pid));
    t.after(() => {
      try {
        sleeper.kill("SIGKILL");
      } catch {
        // already exited
      }
    });

    // Case 1: unrelated PID + unrelated folder outside tmp/ippeveprinter.*
    fs.writeFileSync(
      stateFile,
      `PID=${sleeper.pid}\nPORT=19999\nSPOOL_DIR=${unrelatedDir}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    await assert.rejects(
      () => execFileAsync(SCRIPT_PATH, ["stop"], { env }),
      (err) => {
        assert.match(err.stderr, /refusing to stop/i);
        return true;
      },
    );

    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(isPidAlive(sleeper.pid), true);
    assert.equal(fs.existsSync(markerFile), true);

    // Case 2: unrelated PID + folder that matches tmp/ippeveprinter.* (reused PID)
    fs.writeFileSync(
      stateFile,
      `PID=${sleeper.pid}\nPORT=19999\nSPOOL_DIR=${fakeSpoolDir}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    await assert.rejects(
      () => execFileAsync(SCRIPT_PATH, ["stop"], { env }),
      (err) => {
        assert.match(err.stderr, /refusing to stop/i);
        return true;
      },
    );

    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(isPidAlive(sleeper.pid), true);
    assert.equal(fs.existsSync(fakeSpoolMarker), true);

    // start against that same live unrelated PID reports an actionable refusal message
    await assert.rejects(
      () => execFileAsync(SCRIPT_PATH, ["start"], { env }),
      (err) => {
        assert.match(
          err.stderr,
          new RegExp(
            `refusing to start: .* names live PID ${sleeper.pid}, which is not this printer; delete the file if no reference printer is running`,
          ),
        );
        return true;
      },
    );
    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(isPidAlive(sleeper.pid), true);

    // Case 3: path traversal attempt inside SPOOL_DIR
    fs.writeFileSync(
      stateFile,
      `PID=${sleeper.pid}\nPORT=19999\nSPOOL_DIR=${path.join(tmpRoot, "ippeveprinter.x", "..", path.basename(unrelatedDir))}\n`,
    );
    await assert.rejects(
      () => execFileAsync(SCRIPT_PATH, ["stop"], { env }),
      (err) => {
        assert.match(err.stderr, /refusing to stop/i);
        return true;
      },
    );

    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(isPidAlive(sleeper.pid), true);
    assert.equal(fs.existsSync(markerFile), true);

    // Case 4: start via a symlinked tmp root and stop via the physical target root
    if (hasIppEvePrinter()) {
      const targetRoot = path.join(tmpRoot, "real-root");
      const linkRoot = path.join(tmpRoot, "link-root");
      fs.mkdirSync(targetRoot);
      fs.symlinkSync(targetRoot, linkRoot);
      const linkEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: linkRoot };
      const targetEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: targetRoot };
      const { stdout } = await execFileAsync(SCRIPT_PATH, ["start"], {
        env: linkEnv,
      });
      assert.match(stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);

      const targetState = path.join(targetRoot, "reference-printer.state");
      const stateText = fs.readFileSync(targetState, "utf8");
      const pidMatch = /^PID=(\d+)$/m.exec(stateText);
      assert.ok(pidMatch, `expected PID in ${targetState}`);
      const printerPid = Number(pidMatch[1]);
      assert.equal(isPidAlive(printerPid), true);

      await execFileAsync(SCRIPT_PATH, ["stop"], { env: targetEnv });
      assert.equal(isPidAlive(printerPid), false);
      assert.equal(fs.existsSync(targetState), false);
      assert.deepEqual(listSpoolDirs(targetRoot), []);
    }
  });

  it("TERM at early points during startup leaks no ippeveprinter process or spool folder", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, stateFile, env } = createIsolatedTmpRoot(t);

    const cases = [
      { args: ["start"], delayMs: 20 },
      { args: ["start"], delayMs: 60 },
      { args: ["start"], delayMs: 120 },
      { args: ["--", "sleep", "10"], delayMs: 30 },
      { args: ["--", "sleep", "10"], delayMs: 100 },
      { args: ["--", "sleep", "10"], delayMs: 250 },
    ];

    for (const { args, delayMs } of cases) {
      const child = spawn(SCRIPT_PATH, args, {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const exitPromise = new Promise((resolve) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });

      await sleep(delayMs);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      await exitPromise;

      // Stop whenever start mode has already published STATE_FILE (not only on
      // exit code 0): a SIGTERM right after mv + CLEANUP_ACTIVE=0 / trap - can
      // terminate with rc=143 or SIGTERM while leaving a properly recorded
      // printer, so subsequent assertions still catch any untracked leaks.
      if (args[0] === "start" && fs.existsSync(stateFile)) {
        await execFileAsync(SCRIPT_PATH, ["stop"], { env });
      }

      // Brief settle window for kernel process reaping
      await sleep(50);

      const leakedDirs = listSpoolDirs(tmpRoot);
      const leakedPids = await listIppEvePrintersUnder(tmpRoot);
      assert.deepEqual(
        leakedDirs,
        [],
        `leaked spool dir(s) after SIGTERM at ${delayMs}ms (${args.join(" ")}): ${leakedDirs.join(", ")}`,
      );
      assert.deepEqual(
        leakedPids,
        [],
        `leaked ippeveprinter PID(s) after SIGTERM at ${delayMs}ms (${args.join(" ")}): ${leakedPids.join(", ")}`,
      );
    }
  });

  it("run mode preserves stdin and delivers SIGINT to wrapped command grandchildren", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, env } = createIsolatedTmpRoot(t);

    // 1. Stdin passes through cleanly to the wrapped command
    const stdinResult = await new Promise((resolve, reject) => {
      const child = spawn(SCRIPT_PATH, ["--", "cat"], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal, stdout, stderr }));
      child.stdin.end("hello-from-stdin\n");
    });
    assert.equal(stdinResult.code, 0, stdinResult.stderr);
    assert.equal(stdinResult.stdout, "hello-from-stdin\n");

    // 2. SIGINT to the process group (Ctrl-C) terminates wrapped grandchildren without orphans
    const grandchildPidFile = path.join(tmpRoot, "grandchild.pid");
    const child = spawn(
      SCRIPT_PATH,
      [
        "--",
        "sh",
        "-c",
        'sh -c "echo \\$\\$ > \\"$1\\"; exec sleep 30" _ "$1"',
        "_",
        grandchildPidFile,
      ],
      {
        env,
        detached: true,
        stdio: "ignore",
      },
    );
    const exitPromise = new Promise((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

    let grandchildPid = 0;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (fs.existsSync(grandchildPidFile)) {
        const parsed = Number(fs.readFileSync(grandchildPidFile, "utf8").trim());
        if (Number.isInteger(parsed) && parsed > 0) {
          grandchildPid = parsed;
          break;
        }
      }
      await sleep(50);
    }
    assert.ok(grandchildPid > 0, "expected wrapped grandchild to record its PID");
    assert.equal(isPidAlive(grandchildPid), true);

    t.after(() => {
      if (grandchildPid > 0 && isPidAlive(grandchildPid)) {
        try {
          process.kill(grandchildPid, "SIGKILL");
        } catch {
          // already exited
        }
      }
    });

    process.kill(-child.pid, "SIGINT");
    await exitPromise;
    await sleep(150);

    assert.equal(
      isPidAlive(grandchildPid),
      false,
      `wrapped grandchild PID ${grandchildPid} survived process-group SIGINT`,
    );
    assert.deepEqual(await listIppEvePrintersUnder(tmpRoot), []);
    assert.deepEqual(listSpoolDirs(tmpRoot), []);
  });

  it("stale or empty state files and a..b tmp roots do not block start, stop, or run", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, stateFile, env } = createIsolatedTmpRoot(t);

    // Spawn a short-lived child to get a guaranteed-dead PID
    const deadChild = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = deadChild.pid;
    assert.ok(deadPid && !isPidAlive(deadPid));

    // 1. Dead PID with out-of-root SPOOL_DIR (ippeveprinter.* basename outside
    //    IPP_REFERENCE_TMP_DIR) lets start/stop succeed and leaves the folder untouched
    const root = path.join(tmpRoot, "root");
    const rootState = path.join(root, "reference-printer.state");
    const rootEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: root };
    fs.mkdirSync(root);

    const outOfRoot = path.join(
      tmpRoot,
      "old-checkout",
      "tmp",
      "ippeveprinter.moved",
    );
    fs.mkdirSync(outOfRoot, { recursive: true });
    const outMarker = path.join(outOfRoot, "keep.txt");
    fs.writeFileSync(outMarker, "untouched\n");

    const inRootNonSpool = path.join(root, "not-a-spool");
    fs.mkdirSync(inRootNonSpool);
    const inRootMarker = path.join(inRootNonSpool, "keep.txt");
    fs.writeFileSync(inRootMarker, "keep in root\n");

    // First verify dead-PID stop removes the stale state file while keeping outOfRoot
    fs.writeFileSync(
      rootState,
      `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${outOfRoot}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    await execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv });
    assert.equal(fs.existsSync(rootState), false);
    assert.equal(fs.existsSync(outMarker), true);

    fs.writeFileSync(
      rootState,
      `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${outOfRoot}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    const started1 = await execFileAsync(SCRIPT_PATH, ["start"], {
      env: rootEnv,
    });
    assert.match(started1.stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
    assert.equal(fs.existsSync(outMarker), true);
    await execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv });
    assert.equal(fs.existsSync(outMarker), true);
    assert.deepEqual(await listIppEvePrintersUnder(root), []);
    assert.deepEqual(listSpoolDirs(root), []);

    // Dead PID with a non-spool folder inside root must also leave it untouched
    fs.writeFileSync(
      rootState,
      `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${inRootNonSpool}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    const startedInRoot = await execFileAsync(SCRIPT_PATH, ["start"], {
      env: rootEnv,
    });
    assert.match(
      startedInRoot.stdout.trim(),
      /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/,
    );
    assert.equal(fs.existsSync(inRootMarker), true);
    await execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv });
    assert.equal(fs.existsSync(inRootMarker), true);
    assert.deepEqual(await listIppEvePrintersUnder(root), []);
    assert.deepEqual(listSpoolDirs(root), []);

    // Live printer under a different TMP_ROOT must not be stopped via root's state file
    const otherRoot = path.join(tmpRoot, "other-checkout", "tmp");
    const otherState = path.join(otherRoot, "reference-printer.state");
    const otherEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: otherRoot };
    await execFileAsync(SCRIPT_PATH, ["start"], { env: otherEnv });
    const otherStateText = fs.readFileSync(otherState, "utf8");
    const otherPid = Number(/^PID=(\d+)$/m.exec(otherStateText)[1]);
    assert.equal(isPidAlive(otherPid), true);
    try {
      fs.writeFileSync(rootState, otherStateText);
      await assert.rejects(
        () => execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv }),
        (err) => {
          assert.match(err.stderr, /refusing to stop/i);
          return true;
        },
      );
      assert.equal(isPidAlive(otherPid), true);
    } finally {
      fs.rmSync(rootState, { force: true });
      await execFileAsync(SCRIPT_PATH, ["stop"], { env: otherEnv });
    }
    assert.equal(isPidAlive(otherPid), false);
    assert.deepEqual(await listIppEvePrintersUnder(otherRoot), []);
    assert.deepEqual(listSpoolDirs(otherRoot), []);

    // 2. Empty state file lets start succeed
    fs.writeFileSync(stateFile, "");
    const started2 = await execFileAsync(SCRIPT_PATH, ["start"], { env });
    assert.match(started2.stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
    await execFileAsync(SCRIPT_PATH, ["stop"], { env });
    assert.deepEqual(await listIppEvePrintersUnder(tmpRoot), []);
    assert.deepEqual(listSpoolDirs(tmpRoot), []);

    // 3. Tmp root containing ".." inside a directory name (a..b) works across start, stop, and run
    const dotdotRoot = path.join(tmpRoot, "a..b");
    const dotdotEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: dotdotRoot };
    const started3 = await execFileAsync(SCRIPT_PATH, ["start"], {
      env: dotdotEnv,
    });
    assert.match(started3.stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
    await execFileAsync(SCRIPT_PATH, ["stop"], { env: dotdotEnv });
    assert.deepEqual(await listIppEvePrintersUnder(dotdotRoot), []);
    assert.deepEqual(listSpoolDirs(dotdotRoot), []);

    const runRes = await execFileAsync(
      SCRIPT_PATH,
      ["--", "sh", "-c", 'test -n "$IPP_REFERENCE_URL" && printf ok'],
      { env: dotdotEnv },
    );
    assert.equal(runRes.stdout, "ok");
    assert.deepEqual(await listIppEvePrintersUnder(dotdotRoot), []);
    assert.deepEqual(listSpoolDirs(dotdotRoot), []);
  });

  it("relative IPP_REFERENCE_TMP_DIR resolves against repo root across different cwds", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot } = createIsolatedTmpRoot(t);
    const fakeRepo = path.join(tmpRoot, "repo");
    const fakeScriptsDir = path.join(fakeRepo, "scripts");
    const fakeScript = path.join(fakeScriptsDir, "reference-printer.sh");
    fs.mkdirSync(fakeScriptsDir, { recursive: true });
    fs.copyFileSync(SCRIPT_PATH, fakeScript);
    fs.chmodSync(fakeScript, 0o755);

    const cwdStart = path.join(tmpRoot, "cwd-start");
    const cwdStop = path.join(tmpRoot, "cwd-stop");
    fs.mkdirSync(cwdStart);
    fs.mkdirSync(cwdStop);

    const relEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: "rel-tmp" };
    const expectedRoot = path.join(fakeRepo, "rel-tmp");
    const expectedState = path.join(expectedRoot, "reference-printer.state");

    const { stdout } = await execFileAsync(fakeScript, ["start"], {
      cwd: cwdStart,
      env: relEnv,
    });
    assert.match(stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
    assert.equal(fs.existsSync(expectedState), true);
    assert.equal(fs.existsSync(path.join(cwdStart, "rel-tmp")), false);

    const stateText = fs.readFileSync(expectedState, "utf8");
    const pidMatch = /^PID=(\d+)$/m.exec(stateText);
    assert.ok(pidMatch, `expected PID in ${expectedState}`);
    const printerPid = Number(pidMatch[1]);
    assert.equal(isPidAlive(printerPid), true);

    await execFileAsync(fakeScript, ["stop"], {
      cwd: cwdStop,
      env: relEnv,
    });
    assert.equal(isPidAlive(printerPid), false);
    assert.equal(fs.existsSync(expectedState), false);
    assert.deepEqual(listSpoolDirs(expectedRoot), []);
    assert.deepEqual(await listIppEvePrintersUnder(tmpRoot), []);
  });

  it("symlinked SPOOL_DIR with trailing slash, //, or /./ does not touch outside target on stop or start", async (t) => {
    const { tmpRoot } = createIsolatedTmpRoot(t);
    const root = path.join(tmpRoot, "root");
    const outsideTarget = path.join(tmpRoot, "outside-target");
    const outsideMarker = path.join(outsideTarget, "keep.txt");
    fs.mkdirSync(root);
    fs.mkdirSync(outsideTarget);
    fs.writeFileSync(outsideMarker, "do not delete\n");

    const linkPath = path.join(root, "ippeveprinter.link");
    fs.symlinkSync(outsideTarget, linkPath);

    const rootState = path.join(root, "reference-printer.state");
    const rootEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: root };

    const deadChild = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = deadChild.pid;
    assert.ok(deadPid && !isPidAlive(deadPid));

    // Reject trailing slash, bare symlink, //, /./, and /. on stop
    const dangerousSpools = [
      `${linkPath}/`,
      linkPath,
      `${root}//ippeveprinter.link/`,
      `${root}/./ippeveprinter.link/`,
      `${linkPath}/.`,
    ];
    for (const spool of dangerousSpools) {
      fs.writeFileSync(
        rootState,
        `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${spool}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
      );
      await execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv });
      assert.equal(
        fs.existsSync(rootState),
        false,
        `stale state file remained after dead-PID stop for SPOOL_DIR=${spool}`,
      );
      assert.equal(
        fs.existsSync(outsideMarker),
        true,
        `outside marker was deleted on stop for SPOOL_DIR=${spool}`,
      );
      assert.equal(
        fs.lstatSync(linkPath).isSymbolicLink(),
        true,
        `symlink was removed on stop for SPOOL_DIR=${spool}`,
      );
    }

    // Also verify start with dead PID and trailing-slash symlink preserves outside marker
    if (hasIppEvePrinter()) {
      fs.writeFileSync(
        rootState,
        `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${linkPath}/\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
      );
      const { stdout } = await execFileAsync(SCRIPT_PATH, ["start"], {
        env: rootEnv,
      });
      assert.match(stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
      assert.equal(fs.existsSync(outsideMarker), true);
      assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);

      await execFileAsync(SCRIPT_PATH, ["stop"], { env: rootEnv });
      assert.equal(fs.existsSync(outsideMarker), true);
      assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
      assert.deepEqual(await listIppEvePrintersUnder(root), []);
    }
  });

  it("remove_spool_under_root validates its own input when reached directly via stop", async (t) => {
    const { tmpRoot } = createIsolatedTmpRoot(t);
    const fakeRepo = path.join(tmpRoot, "repo");
    const fakeScriptsDir = path.join(fakeRepo, "scripts");
    const editedScript = path.join(fakeScriptsDir, "reference-printer.sh");
    fs.mkdirSync(fakeScriptsDir, { recursive: true });

    // Hand-edit a scratch copy so cmd_stop's dead-PID path invokes
    // remove_spool_under_root directly without its outer guard.
    const original = fs.readFileSync(SCRIPT_PATH, "utf8");
    const outerGuard =
      '  if [ "$pid_alive" -eq 0 ]; then\n    if is_valid_spool_dir "$spool" && [ -d "$spool" ]; then\n      remove_spool_under_root "$spool" || true\n    fi';
    assert.ok(
      original.includes(outerGuard),
      "expected dead-PID caller guard in scripts/reference-printer.sh",
    );
    const unguardedCaller =
      '  if [ "$pid_alive" -eq 0 ]; then\n    remove_spool_under_root "$spool" || true';
    fs.writeFileSync(
      editedScript,
      original.replace(outerGuard, unguardedCaller),
    );
    fs.chmodSync(editedScript, 0o755);

    const root = path.join(tmpRoot, "root");
    const notASpool = path.join(root, "not-a-spool");
    const emptySuffixSpool = path.join(root, "ippeveprinter.");
    fs.mkdirSync(notASpool, { recursive: true });
    fs.mkdirSync(emptySuffixSpool, { recursive: true });

    const rootMarker = path.join(root, "keep-root.txt");
    const notSpoolMarker = path.join(notASpool, "keep.txt");
    const emptySuffixMarker = path.join(emptySuffixSpool, "keep.txt");
    fs.writeFileSync(rootMarker, "keep root\n");
    fs.writeFileSync(notSpoolMarker, "keep folder\n");
    fs.writeFileSync(emptySuffixMarker, "keep empty suffix\n");

    const rootState = path.join(root, "reference-printer.state");
    const rootEnv = { ...process.env, IPP_REFERENCE_TMP_DIR: root };

    const deadChild = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = deadChild.pid;
    assert.ok(deadPid && !isPidAlive(deadPid));

    for (const badSpool of ["", "/", root, notASpool, emptySuffixSpool]) {
      fs.writeFileSync(
        rootState,
        `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${badSpool}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
      );
      await execFileAsync(editedScript, ["stop"], { env: rootEnv });
      assert.equal(fs.existsSync(rootState), false);
      assert.equal(
        fs.existsSync(rootMarker),
        true,
        `root marker deleted when SPOOL_DIR=${JSON.stringify(badSpool)}`,
      );
      assert.equal(
        fs.existsSync(notSpoolMarker),
        true,
        `not-a-spool marker deleted when SPOOL_DIR=${JSON.stringify(badSpool)}`,
      );
      assert.equal(
        fs.existsSync(emptySuffixMarker),
        true,
        `ippeveprinter. marker deleted when SPOOL_DIR=${JSON.stringify(badSpool)}`,
      );
    }
  });

  it("refuses IPP_REFERENCE_TMP_DIR resolving to / across start, stop, and run", async () => {
    for (const rootDir of ["/", "/tmp/.."]) {
      const env = { ...process.env, IPP_REFERENCE_TMP_DIR: rootDir };
      for (const args of [["start"], ["stop"], ["--", "true"]]) {
        await assert.rejects(
          () => execFileAsync(SCRIPT_PATH, args, { env }),
          (err) => {
            assert.match(
              err.stderr,
              /refusing to use \/ as IPP_REFERENCE_TMP_DIR/i,
            );
            return true;
          },
          `expected ${args.join(" ")} with IPP_REFERENCE_TMP_DIR=${rootDir} to fail`,
        );
      }
    }
  });

  it("TERM in the fork-to-PID window before PRINTER_PID=$! or CMD_PID=$! orphans nothing", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, env } = createIsolatedTmpRoot(t);
    const original = fs.readFileSync(SCRIPT_PATH, "utf8");
    const uniqueToken = `ipp-fork-win-${process.pid}-${Date.now()}`;
    t.after(async () => {
      try {
        for (const pid of await listProcessesMatching(uniqueToken)) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // already exited
          }
        }
      } catch {
        // ignore cleanup ps error
      }
    });

    const cases = [
      {
        label: "start before PRINTER_PID=$!",
        target: "PRINTER_PID=$!",
        args: ["start"],
      },
      {
        label: "run before PRINTER_PID=$!",
        target: "PRINTER_PID=$!",
        args: ["--", "sh", "-c", `sleep 30 # ${uniqueToken}`],
      },
      {
        label: "run before CMD_PID=$!",
        target: "CMD_PID=$!",
        args: ["--", "sh", "-c", `sleep 30 # ${uniqueToken}`],
      },
    ];

    for (let i = 0; i < cases.length; i++) {
      const { label, target, args } = cases[i];
      const linePattern = new RegExp(`^([ \\t]*)(${target.replace(/\$/g, "\\$")})$`, "m");
      assert.match(
        original,
        linePattern,
        `expected ${target} in scripts/reference-printer.sh`,
      );
      const injected = original.replace(
        linePattern,
        (_match, indent, line) => `${indent}kill -TERM $$\n${indent}${line}`,
      );

      const fakeRepo = path.join(tmpRoot, `repo-${i}`);
      const fakeScriptsDir = path.join(fakeRepo, "scripts");
      const fakeScript = path.join(fakeScriptsDir, "reference-printer.sh");
      fs.mkdirSync(fakeScriptsDir, { recursive: true });
      fs.writeFileSync(fakeScript, injected);
      fs.chmodSync(fakeScript, 0o755);

      const caseRoot = path.join(tmpRoot, `root-${i}`);
      const caseEnv = { ...env, IPP_REFERENCE_TMP_DIR: caseRoot };

      const child = spawn(fakeScript, args, {
        env: caseEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      const { code, signal } = await new Promise((resolve) =>
        child.once("exit", (exitCode, exitSignal) =>
          resolve({ code: exitCode, signal: exitSignal }),
        ),
      );
      assert.ok(
        code === 143 || signal === "SIGTERM",
        `expected SIGTERM exit (143/SIGTERM) on ${label}, got code=${code} signal=${signal} stderr=${stderr}`,
      );
      await sleep(200);

      const leakedPrinters = await listIppEvePrintersUnder(caseRoot);
      const leakedSpools = listSpoolDirs(caseRoot);
      const leakedWrapped = await listProcessesMatching(uniqueToken);

      assert.deepEqual(
        leakedPrinters,
        [],
        `leaked ippeveprinter PID(s) on ${label}: ${leakedPrinters.join(", ")}`,
      );
      assert.deepEqual(
        leakedSpools,
        [],
        `leaked spool dir(s) on ${label}: ${leakedSpools.join(", ")}`,
      );
      assert.deepEqual(
        leakedWrapped,
        [],
        `leaked wrapped command PID(s) on ${label}: ${leakedWrapped.join(", ")}`,
      );
    }
  });

  it("SIGTERM or SIGINT to the script PID alone kills wrapped command grandchildren", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, env } = createIsolatedTmpRoot(t);
    const trackedPids = [];
    t.after(() => {
      for (const pid of trackedPids) {
        if (isPidAlive(pid)) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // already exited
          }
        }
      }
    });

    for (const sig of ["SIGTERM", "SIGINT"]) {
      const grandchildPidFile = path.join(tmpRoot, `grandchild-${sig}.pid`);
      const child = spawn(
        SCRIPT_PATH,
        [
          "--",
          "sh",
          "-c",
          'sh -c "echo \\$\\$ > \\"$1\\"; exec sleep 30" _ "$1"',
          "_",
          grandchildPidFile,
        ],
        {
          env,
          detached: true,
          stdio: "ignore",
        },
      );
      const exitPromise = new Promise((resolve) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });

      let grandchildPid = 0;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (fs.existsSync(grandchildPidFile)) {
          const parsed = Number(
            fs.readFileSync(grandchildPidFile, "utf8").trim(),
          );
          if (Number.isInteger(parsed) && parsed > 0) {
            grandchildPid = parsed;
            trackedPids.push(grandchildPid);
            break;
          }
        }
        await sleep(50);
      }
      assert.ok(
        grandchildPid > 0,
        `expected wrapped grandchild to record its PID (${sig})`,
      );
      assert.equal(isPidAlive(grandchildPid), true);

      // Deliver signal to the script's PID only (not -child.pid).
      process.kill(child.pid, sig);
      await exitPromise;
      await sleep(200);

      assert.equal(
        isPidAlive(grandchildPid),
        false,
        `wrapped grandchild PID ${grandchildPid} survived PID-only ${sig}`,
      );
      assert.deepEqual(await listIppEvePrintersUnder(tmpRoot), []);
      assert.deepEqual(listSpoolDirs(tmpRoot), []);
    }
  });

  it("a second TERM or INT during cleanup still stops ippeveprinter and removes the spool dir", async (t) => {
    if (!hasIppEvePrinter()) {
      t.skip("ippeveprinter is not installed");
      return;
    }

    const { tmpRoot, env } = createIsolatedTmpRoot(t);
    const trackedPids = [];
    t.after(() => {
      for (const pid of trackedPids) {
        if (isPidAlive(pid)) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // already exited
          }
        }
      }
    });

    for (const [firstSig, secondSig] of [
      ["SIGTERM", "SIGTERM"],
      ["SIGTERM", "SIGINT"],
    ]) {
      const pidFile = path.join(tmpRoot, `slow-${firstSig}-${secondSig}.pid`);
      const child = spawn(
        SCRIPT_PATH,
        [
          "--",
          "sh",
          "-c",
          'trap "sleep 0.6; exit 0" TERM INT; echo $$ > "$1"; while true; do sleep 0.1; done',
          "_",
          pidFile,
        ],
        {
          env,
          detached: true,
          stdio: "ignore",
        },
      );
      const exitPromise = new Promise((resolve) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });

      let wrappedPid = 0;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (fs.existsSync(pidFile)) {
          const parsed = Number(fs.readFileSync(pidFile, "utf8").trim());
          if (Number.isInteger(parsed) && parsed > 0) {
            wrappedPid = parsed;
            trackedPids.push(wrappedPid);
            break;
          }
        }
        await sleep(50);
      }
      assert.ok(wrappedPid > 0, "expected slow-exit command to record its PID");

      // First signal starts cleanup_on_exit (blocked in stop_command_group);
      // second signal arrives mid-cleanup and must not abort cleanup before stop_instance.
      process.kill(child.pid, firstSig);
      await sleep(150);
      if (child.exitCode === null && child.signalCode === null) {
        process.kill(child.pid, secondSig);
      }
      await exitPromise;
      await sleep(150);

      assert.equal(
        isPidAlive(wrappedPid),
        false,
        `wrapped PID ${wrappedPid} survived ${firstSig} + ${secondSig}`,
      );
      assert.deepEqual(
        await listIppEvePrintersUnder(tmpRoot),
        [],
        `leaked ippeveprinter after ${firstSig} + ${secondSig}`,
      );
      assert.deepEqual(
        listSpoolDirs(tmpRoot),
        [],
        `leaked spool dir after ${firstSig} + ${secondSig}`,
      );
    }
  });

  it("stop and start state-file guards work when ippeveprinter is unavailable", async (t) => {
    const { tmpRoot, stateFile, env } = createIsolatedTmpRoot(t);
    const fakeRepo = path.join(tmpRoot, "repo");
    const fakeScriptsDir = path.join(fakeRepo, "scripts");
    const noBinScript = path.join(fakeScriptsDir, "reference-printer.sh");
    fs.mkdirSync(fakeScriptsDir, { recursive: true });

    const original = fs.readFileSync(SCRIPT_PATH, "utf8");
    const finderPattern = /^find_ippeveprinter\(\) \{[\s\S]*?^\}/m;
    assert.match(
      original,
      finderPattern,
      "expected find_ippeveprinter() in scripts/reference-printer.sh",
    );
    fs.writeFileSync(
      noBinScript,
      original.replace(finderPattern, "find_ippeveprinter() {\n  return 1\n}"),
    );
    fs.chmodSync(noBinScript, 0o755);

    const sleeper = spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 30000)"],
      { stdio: "ignore" },
    );
    assert.ok(sleeper.pid && isPidAlive(sleeper.pid));
    t.after(() => {
      try {
        sleeper.kill("SIGKILL");
      } catch {
        // already exited
      }
    });

    const fakeSpoolDir = fs.mkdtempSync(
      path.join(tmpRoot, "ippeveprinter.fake-"),
    );
    const fakeSpoolMarker = path.join(fakeSpoolDir, "keep.txt");
    fs.writeFileSync(fakeSpoolMarker, "keep\n");

    // 1. Live unrelated PID: both stop and start refuse before looking for ippeveprinter
    fs.writeFileSync(
      stateFile,
      `PID=${sleeper.pid}\nPORT=19999\nSPOOL_DIR=${fakeSpoolDir}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    await assert.rejects(
      () => execFileAsync(noBinScript, ["stop"], { env }),
      (err) => {
        assert.match(err.stderr, /refusing to stop/i);
        return true;
      },
    );
    await assert.rejects(
      () => execFileAsync(noBinScript, ["start"], { env }),
      (err) => {
        assert.match(
          err.stderr,
          new RegExp(
            `refusing to start: .* names live PID ${sleeper.pid}, which is not this printer; delete the file if no reference printer is running`,
          ),
        );
        return true;
      },
    );
    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(isPidAlive(sleeper.pid), true);
    assert.equal(fs.existsSync(fakeSpoolMarker), true);

    // 2. Dead PID: start reports missing ippeveprinter without mutating stale state;
    //    stop cleans up the stale state file and valid spool directory
    const deadChild = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = deadChild.pid;
    assert.ok(deadPid && !isPidAlive(deadPid));
    fs.writeFileSync(
      stateFile,
      `PID=${deadPid}\nPORT=19999\nSPOOL_DIR=${fakeSpoolDir}\nIPP_REFERENCE_URL=ipp://127.0.0.1:19999/ipp/print\n`,
    );
    await assert.rejects(
      () => execFileAsync(noBinScript, ["start"], { env }),
      (err) => {
        assert.match(err.stderr, /ippeveprinter not found/i);
        return true;
      },
    );
    assert.equal(fs.existsSync(stateFile), true);
    assert.equal(fs.existsSync(fakeSpoolMarker), true);

    await execFileAsync(noBinScript, ["stop"], { env });
    assert.equal(fs.existsSync(stateFile), false);
    assert.equal(fs.existsSync(fakeSpoolDir), false);

    // 3. No state file: start and run fail with missing ippeveprinter
    for (const args of [["start"], ["--", "true"]]) {
      await assert.rejects(
        () => execFileAsync(noBinScript, args, { env }),
        (err) => {
          assert.match(err.stderr, /ippeveprinter not found/i);
          return true;
        },
      );
    }

    // 4. Live verified printer: start with missing ippeveprinter leaves it running;
    //    stop still stops it cleanly without needing ippeveprinter on PATH
    if (hasIppEvePrinter()) {
      const { stdout } = await execFileAsync(SCRIPT_PATH, ["start"], { env });
      assert.match(stdout.trim(), /^ipp:\/\/127\.0\.0\.1:\d+\/ipp\/print$/);
      const stateText = fs.readFileSync(stateFile, "utf8");
      const printerPid = Number(/^PID=(\d+)$/m.exec(stateText)[1]);
      assert.equal(isPidAlive(printerPid), true);

      await assert.rejects(
        () => execFileAsync(noBinScript, ["start"], { env }),
        (err) => {
          assert.match(err.stderr, /ippeveprinter not found/i);
          return true;
        },
      );
      assert.equal(isPidAlive(printerPid), true);
      assert.equal(fs.existsSync(stateFile), true);

      await execFileAsync(noBinScript, ["stop"], { env });
      assert.equal(isPidAlive(printerPid), false);
      assert.equal(fs.existsSync(stateFile), false);
      assert.deepEqual(listSpoolDirs(tmpRoot), []);
    }
  });
});
