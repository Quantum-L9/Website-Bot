// L9_META: layer=cli, role=structured_data_input_generator, status=active, version=1.0.0
//
// Legacy responsibility R-05: write the committed `website-bot.structured-data/v1` input of a
// compile request. The documents are what RedesignSchemaSerializerStage itself produces from the
// client's DomainSpec envelope and the content package the request pins. A committed request has no
// website blueprint, so the routes that show an FAQ are the ones whose DomainSpec components name
// one. A run replaces this input with its own (src/realization/runCompileRequest.ts).
//
//   npx tsx scripts/generate-structured-data.ts --spec semantic/<client>.semantic-spec.yaml \
//     --content <structured content package> --out semantic/sce-gdr-02/<client>.structured-data.json [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { BuildContext } from "../src/pipeline/BuildContext.js";
import {
  type StructuredDataDocument,
  structuredDataDocument,
} from "../src/realization/structuredDataInput.js";
import { RedesignSchemaSerializerStage } from "../src/stages/RedesignSchemaSerializerStage.js";
import { committedContext } from "./generate-lead-capture.js";

type ContentPackage = NonNullable<BuildContext["structuredContentPackage"]>;

/** The committed document of a DomainSpec envelope and its content package. */
export async function committedStructuredData(
  envelopePath: string,
  contentPath: string,
): Promise<StructuredDataDocument> {
  const committed = await committedContext(envelopePath);
  const content = JSON.parse(readFileSync(contentPath, "utf-8")) as Pick<
    ContentPackage,
    "payload"
  > & { seal?: { client_id?: string } };
  if (content.seal?.client_id !== committed.clientId)
    throw new Error(
      `${contentPath} is for ${String(content.seal?.client_id)}, not ${committed.clientId}`,
    );
  const ctx = {
    ...committed,
    dryRun: false,
    buildIntent: "REDESIGN_IMPROVE",
    generatedSchemas: new Map(),
    structuredContentPackage: {
      ...content,
      payload: {
        ...content.payload,
        // The placeholder packages of invented clients carry no schema inputs: nothing opted out.
        routes: content.payload.routes.map((route) => ({
          ...route,
          schema_content_inputs: route.schema_content_inputs ?? {},
        })),
      },
    },
    websiteBlueprint: {
      payload: {
        routes: committed.domainSpec.routes.map((route) => ({
          route_id: route.slug,
          sections: route.components.map((component) => ({ component_class: component })),
        })),
      },
    },
  } as unknown as BuildContext;
  await new RedesignSchemaSerializerStage().run(ctx);
  return structuredDataDocument(ctx);
}

export const structuredDataText = (document: StructuredDataDocument) =>
  `${JSON.stringify(document, null, 2)}\n`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      spec: { type: "string" },
      content: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean" },
    },
  });
  if (!values.spec || !values.content || !values.out)
    throw new Error("usage: --spec <envelope> --content <package> --out <json> [--check]");
  const text = structuredDataText(
    await committedStructuredData(resolve(values.spec), resolve(values.content)),
  );
  if (values.check) {
    if (readFileSync(resolve(values.out), "utf-8") !== text)
      throw new Error(`${values.out} is stale; regenerate it`);
    console.log(`${values.out}: up to date`);
    return;
  }
  writeFileSync(resolve(values.out), text, "utf-8");
  console.log(`${values.out}: written`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
