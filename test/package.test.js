import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = path.join(root, "dist");

function distFiles(extension) {
  return fs
    .readdirSync(dist)
    .filter((name) => name.endsWith(extension))
    .map((name) => ({
      name,
      code: fs
        .readFileSync(path.join(dist, name), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/[^\n]*/gm, ""),
    }));
}

function findCompiler() {
  try {
    const manifest = createRequire(import.meta.url).resolve(
      "typescript/package.json",
    );
    return path.join(path.dirname(manifest), "bin", "tsc");
  } catch {
    return undefined; // Checked where the dev dependency is installed.
  }
}

const compiler = findCompiler();

/** Compiler output for a module that imports the package, with only `lib` loaded. */
function typeErrors(source, lib) {
  const scratch = path.join(root, "tmp");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "types-"));
  try {
    fs.writeFileSync(path.join(dir, "consumer.ts"), source);
    fs.writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          lib,
          module: "NodeNext",
          moduleResolution: "NodeNext",
          noEmit: true,
          strict: true,
          target: "ES2022",
          types: [],
        },
        files: ["consumer.ts"],
      }),
    );
    const args = [compiler, "-p", dir, "--pretty", "false"];
    return spawnSync(process.execPath, args, { encoding: "utf8" }).stdout.trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("the package", () => {
  it("ipp #53 and #94: is plain ES modules that run and bundle anywhere", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
    assert.equal(manifest.type, "module");
    assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
    // A lowest version is fine; ipp's "<4" shut out every later Node.
    assert.doesNotMatch(manifest.engines?.node ?? "", /</);

    for (const { name, code } of distFiles(".js")) {
      for (const [, specifier] of code.matchAll(
        /\b(?:from|import)\s+"([^"]+)"/g,
      )) {
        assert.match(specifier, /^\.\//, `${name} imports ${specifier}`);
      }
      assert.doesNotMatch(
        code,
        /\b(?:arguments\.callee|eval\(|require\(|import\(|process\.|__dirname\b|Buffer\.)/,
        name,
      );
    }
  });

  it("has no `any` in its public types", () => {
    for (const { name, code } of distFiles(".d.ts")) {
      assert.doesNotMatch(code, /\bany\b/, name);
    }
  });

  it(
    "type-checks with and without web types, and takes the native fetch",
    { skip: compiler === undefined && "typescript is not installed" },
    () => {
      const common = `
        import { Printer, type IppFetchInit, type IppResult, type JobResult } from "ipp-fetch";
        type IsAny<T> = 0 extends 1 & T ? true : false;
        export const signalIsAny: IsAny<NonNullable<IppFetchInit["signal"]>> = false;
        const printer = new Printer("ipp://printer.local/ipp/print");
        export const job: Promise<JobResult> = printer.print(new Uint8Array(1), { copies: 2 });
        export const canceled: Promise<IppResult> = printer.cancel(1);
        void printer.attributes(["printer-state"], { timeout: 1000 });
        void printer.attributes({ documentFormat: "application/pdf" });
      `;
      assert.equal(typeErrors(common, ["es2022"]), "");
      assert.equal(
        typeErrors(
          `${common}
          export const native = new Printer("ipp://printer.local", { fetch });
          export const wrapped = new Printer("ipp://printer.local", {
            fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
          });
          void native.print(new Blob(["x"]).stream(), { signal: AbortSignal.timeout(1000) });
          `,
          ["es2022", "dom"],
        ),
        "",
      );
      assert.match(
        typeErrors(`${common} void printer.print("report.pdf");`, ["es2022"]),
        /TS2345.*'string'/,
      );
    },
  );
});
