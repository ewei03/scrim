// Guards against the usual ways untrusted text becomes markup or script. The
// site and the extension show names, crew names, game links and share text
// that other people typed; all of it must go in as text, never as HTML.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

function sourceFiles(dir: string, exts: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path, exts);
    return exts.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = [
  ...sourceFiles(join(ROOT, "src"), /\.(ts|tsx)$/),
  ...sourceFiles(join(ROOT, "extension"), /\.js$/),
].map((path) => ({ path: relative(ROOT, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }));

/** Every line matching a pattern, as "file: line". */
function hits(pattern: RegExp) {
  return files.flatMap(({ path, text }) =>
    text
      .split("\n")
      .filter((line) => pattern.test(line))
      .map((line) => `${path}: ${line.trim()}`),
  );
}

describe("XSS guards", () => {
  it("finds the source files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("uses dangerouslySetInnerHTML only for the fixed theme script", () => {
    expect(hits(/dangerouslySetInnerHTML/)).toEqual([
      "src/app/layout.tsx: <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />",
    ]);
    // ...and that script is a constant: anything filled into it is itself a
    // string literal in the same file, never data.
    const theme = files.find((f) => f.path === "src/components/ThemeToggle.tsx")!.text;
    const script = theme.match(/THEME_INIT_SCRIPT\s*=\s*(`[^`]*`|"[^"]*"|'[^']*')/)?.[1];
    expect(script).toBeDefined();
    for (const [, name] of script!.matchAll(/\$\{\s*([^}]*?)\s*\}/g)) {
      expect(name, `THEME_INIT_SCRIPT fills in ${name}`).toMatch(/^[A-Z_]+$/);
      expect(theme, `${name} must be a string literal`).toMatch(new RegExp(`const ${name}\\s*=\\s*("[^"$]*"|'[^'$]*');`));
    }
  });

  it("sets innerHTML only from fixed templates", () => {
    // The extension's notices: fixed markup, with the text added by textContent.
    const lines = hits(/\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML\(|document\.write\(/);
    expect(lines).toEqual([
      "extension/background.js: shadow.innerHTML = `",
      "extension/scrim-content.js: shadow.innerHTML = `",
    ]);
    for (const { path, text } of files.filter((f) => /\.innerHTML\s*=/.test(f.text))) {
      const template = text.match(/\.innerHTML\s*=\s*`([^`]*)`/)?.[1];
      expect(template, path).toBeDefined();
      expect(template, path).not.toContain("${");
    }
  });

  it("never evaluates strings as code", () => {
    expect(hits(/\beval\(|new Function\(|setTimeout\(\s*["'`]|setInterval\(\s*["'`]/)).toEqual([]);
  });
});
