import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = join(here, "..", "..", "fixtures");

/**
 * Parse a hex fixture file (supporting `#` line comments and whitespace)
 * into a Uint8Array without using Node's Buffer.
 */
export function parseHex(text, sourceLabel = "hex") {
  const tokens = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const commentIdx = rawLine.indexOf("#");
    const line = (commentIdx === -1 ? rawLine : rawLine.slice(0, commentIdx)).trim();
    if (line.length === 0) continue;
    const cleaned = line.replace(/\s+/g, "");
    if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
      throw new Error(`Invalid hex line in ${sourceLabel}: ${JSON.stringify(rawLine)}`);
    }
    for (let i = 0; i < cleaned.length; i += 2) {
      tokens.push(Number.parseInt(cleaned.slice(i, i + 2), 16));
    }
  }
  return Uint8Array.from(tokens);
}

/**
 * Format a Uint8Array as readable 16-bytes-per-line lowercase hex with an
 * optional leading `#` comment header.
 */
export function formatHex(bytes, headerLines = []) {
  const lines = headerLines.map((line) => (line.length === 0 ? "#" : `# ${line}`));
  for (let i = 0; i < bytes.byteLength; i += 16) {
    const row = [];
    const end = Math.min(i + 16, bytes.byteLength);
    for (let j = i; j < end; j++) {
      row.push(bytes[j].toString(16).padStart(2, "0"));
    }
    lines.push(row.join(" "));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Format a Uint8Array as compact lowercase hex (for failure diagnostics).
 */
export function toHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Load a single fixture by filename (e.g. "01-cups-get-printer-attributes.hex").
 */
export function loadFixture(filename) {
  const fullPath = join(FIXTURES_DIR, filename);
  const text = readFileSync(fullPath, "utf8");
  return parseHex(text, filename);
}

/**
 * Load all `.hex` fixtures in sorted filename order.
 */
export function loadAllFixtures() {
  const names = readdirSync(FIXTURES_DIR)
    .filter((name) => name.endsWith(".hex"))
    .sort();
  return names.map((name) => ({
    name,
    bytes: loadFixture(name),
  }));
}
