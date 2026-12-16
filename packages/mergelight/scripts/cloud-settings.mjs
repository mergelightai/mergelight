#!/usr/bin/env node
// Reads the org/repo AI settings from the Mergelight server before the Action chooses and installs
// which AI CLIs to run. Whatever goes wrong here must not stop the review: the Action falls back
// cleanly to workflow inputs and automatic provider detection.

import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchContext } from "../dist/cloud.js";

/** Fetches dashboard AI settings (if connected) and returns them, or null when unset or unavailable. */
export async function readCloudSettings(deps = {}) {
  const ctx = await fetchContext({ log: console.log, ...deps });
  return ctx.ai ?? null;
}

/** Writes validated key=value lines to GITHUB_OUTPUT. Values are already constrained by readAiSettings. */
export function writeOutputs(ai, outputFile) {
  if (!ai || !outputFile) return;
  const lines = [];
  if (ai.provider) lines.push(`provider=${ai.provider}`);
  if (ai.model) lines.push(`model=${ai.model}`);
  if (ai.verify_with) lines.push(`verify_with=${ai.verify_with}`);
  if (ai.verify_model) lines.push(`verify_model=${ai.verify_model}`);
  if (ai.effort) lines.push(`effort=${ai.effort}`);
  if (lines.length) appendFileSync(outputFile, `${lines.join("\n")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ai = await readCloudSettings();
  writeOutputs(ai, process.env.GITHUB_OUTPUT);
}
