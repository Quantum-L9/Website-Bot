// L9_META: layer=test, role=image_generation_port_contract, status=active, version=1.0.0
//
// The image port (campaign 8 D3, WB-5a): Gemini is the one registered adapter, its model,
// endpoint and cost are configuration, and an absent credential is a typed
// not-configured result rather than an exception. No network: fetch is captured.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createImageGenerator,
  GeminiImageGenerator,
} from "../../src/services/images/GeminiImageGenerator.js";
import {
  defaultImageModel,
  ImageProviderConfigError,
  resolveImageGenerator,
} from "../../src/services/images/ImageGenerationPort.js";

const shipped = JSON.parse(
  readFileSync(new URL("../../src/services/images/image-providers.json", import.meta.url), "utf8"),
) as {
  provider: string;
  providers: { gemini: { model: string; endpoint_base: string; cost_per_image_usd: number } };
};

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function capture<T>(run: () => Promise<T>): Promise<{ urls: string[]; result: T }> {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    urls.push(String(url));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: "image/png", data: PNG.toString("base64") } }],
            },
            finishReason: "STOP",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    return { urls, result: await run() };
  } finally {
    globalThis.fetch = original;
  }
}

function overlay(doc: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), "image-providers-")), "providers.json");
  writeFileSync(path, typeof doc === "string" ? doc : JSON.stringify(doc));
  return path;
}

void test("I1 with no GEMINI_API_KEY the port returns the typed not-configured result", () => {
  const resolution = resolveImageGenerator({ env: {} as NodeJS.ProcessEnv });
  assert.equal(resolution.status, "not_configured");
  if (resolution.status !== "not_configured") return;
  assert.equal(resolution.provider, "gemini");
  assert.equal(resolution.model, shipped.providers.gemini.model);
  assert.deepEqual([...resolution.missing], ["GEMINI_API_KEY", "GOOGLE_API_KEY"]);
  assert.match(resolution.reason, /GEMINI_API_KEY/);
  // Blank values count as absent.
  const blank = resolveImageGenerator({ env: { GEMINI_API_KEY: "  " } as NodeJS.ProcessEnv });
  assert.equal(blank.status, "not_configured");
});

void test("I2 the legacy factory keeps returning undefined when no key is set", () => {
  const saved = { gemini: process.env.GEMINI_API_KEY, google: process.env.GOOGLE_API_KEY };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    assert.equal(createImageGenerator(), undefined);
  } finally {
    if (saved.gemini !== undefined) process.env.GEMINI_API_KEY = saved.gemini;
    if (saved.google !== undefined) process.env.GOOGLE_API_KEY = saved.google;
  }
});

void test("I3 a configured key yields the Gemini adapter with the shipped model and endpoint", async () => {
  const resolution = resolveImageGenerator({ env: { GEMINI_API_KEY: "k" } as NodeJS.ProcessEnv });
  assert.equal(resolution.status, "configured");
  if (resolution.status !== "configured") return;
  assert.ok(resolution.generator instanceof GeminiImageGenerator);
  assert.equal(defaultImageModel(), shipped.providers.gemini.model);
  const { urls, result } = await capture(() => resolution.generator.generate({ prompt: "hero" }));
  assert.equal(urls.length, 1);
  assert.equal(
    urls[0],
    `${shipped.providers.gemini.endpoint_base}/v1beta/models/${shipped.providers.gemini.model}:generateContent`,
  );
  assert.equal(result.model, shipped.providers.gemini.model);
  assert.equal(result.estimatedCostUsd, shipped.providers.gemini.cost_per_image_usd);
  // GOOGLE_API_KEY still configures Gemini.
  assert.equal(
    resolveImageGenerator({ env: { GOOGLE_API_KEY: "g" } as NodeJS.ProcessEnv }).status,
    "configured",
  );
});

void test("I4 the image model is configuration: an overlay or the spec model changes what is sent", async () => {
  const path = overlay({
    providers: { gemini: { model: "gemini-3-pro-image", cost_per_image_usd: 0.1 } },
  });
  const viaOverlay = resolveImageGenerator({
    env: { GEMINI_API_KEY: "k", IMAGE_PROVIDERS_FILE: path } as NodeJS.ProcessEnv,
  });
  assert.equal(viaOverlay.status, "configured");
  if (viaOverlay.status !== "configured") return;
  const sent = await capture(() => viaOverlay.generator.generate({ prompt: "hero" }));
  assert.match(sent.urls[0], /models\/gemini-3-pro-image:generateContent$/);
  assert.equal(sent.result.estimatedCostUsd, 0.1);

  const viaSpec = resolveImageGenerator({
    env: { GEMINI_API_KEY: "k" } as NodeJS.ProcessEnv,
    model: "gemini-3.1-flash-image",
  });
  assert.equal(viaSpec.model, "gemini-3.1-flash-image");
});

void test("I5 an invalid configuration is a config error, distinct from not-configured", () => {
  const bad = [
    overlay("{nope"),
    overlay({ provider: "dalle" }),
    overlay({ providers: { dalle: { model: "x" } } }),
    overlay({ providers: { gemini: { endpoint_base: "http://insecure.example" } } }),
    overlay({ providers: { gemini: { seed: 1 } } }),
    join(tmpdir(), "image-providers-missing", "nope.json"),
  ];
  for (const path of bad) {
    assert.throws(
      () =>
        resolveImageGenerator({
          env: { IMAGE_PROVIDERS_FILE: path } as NodeJS.ProcessEnv,
        }),
      ImageProviderConfigError,
      path,
    );
  }
});

void test("I6 the port never reaches the text adapter", () => {
  const port = readFileSync(
    new URL("../../src/services/images/ImageGenerationPort.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(port, /from ["'][^"']*services\/llm|from ["']\.\.\/llm/);
  assert.doesNotMatch(port, /deepseek/i);
});
