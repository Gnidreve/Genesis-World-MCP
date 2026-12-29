/**
 * Guards the step order of the release workflow (ROADMAP P21). The version
 * tag means "completely released": if it exists before everything is
 * published, a re-run after a failure skips the rest and goes green.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../.github/workflows/release-on-version-bump.yml", import.meta.url),
  "utf8"
);

/** Steps of the release job in order, without comment lines. */
const steps = workflow
  .slice(workflow.indexOf("\n  release:\n"))
  .split("\n")
  .filter((line) => !line.trim().startsWith("#"))
  .join("\n")
  .split(/\n {6}- /)
  .slice(1);

/** Index of the only step containing `text`. */
function step(text: string): number {
  const hits = steps.flatMap((s, i) => (s.includes(text) ? [i] : []));
  expect(hits, `steps containing "${text}"`).toHaveLength(1);
  return hits[0];
}

describe("release workflow", () => {
  const uploads = () => [step("docker/build-push-action"), step("npm publish\n")];

  it("creates the version tag last", () => {
    expect(step("git push origin")).toBe(steps.length - 1);
    expect(workflow.match(/git tag /g)).toHaveLength(1);
  });

  it("checks credentials and runs the tests before the first upload", () => {
    const first = Math.min(...uploads());
    for (const text of ["npm whoami", "secrets.DOCKERHUB_TOKEN", "registry: ghcr.io", "npm test"]) {
      expect(step(text), text).toBeLessThan(first);
    }
  });

  it("does not hide a failed step", () => {
    expect(workflow).not.toContain("continue-on-error");
  });
});
