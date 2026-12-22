// L9_META: layer=test_support, role=seo_bot_leg_fixtures, status=active, version=1.0.0
//
// SEO-Bot seals every build-intelligence artifact for the client and build of
// the request that asked for it, and the HTTP client refuses an answer that
// names another one. A fake SEO-Bot that replays a fixture therefore issues
// it the same way: re-sealed for the request it answers.

import {
  sealIntelligenceArtifact,
  type WebsiteIntelligenceArtifact,
} from "@quantum-l9/bot-interop";

export interface LegIdentity {
  client_id: string;
  build_id: string;
}

/** The client and build a build-intelligence POST names in its JSON body. */
export function legIdentityOf(init: RequestInit | undefined): LegIdentity {
  const body = JSON.parse(String(init?.body)) as Partial<LegIdentity>;
  if (typeof body.client_id !== "string" || typeof body.build_id !== "string")
    throw new Error("build-intelligence request names no client_id and build_id");
  return { client_id: body.client_id, build_id: body.build_id };
}

/** `artifact`, sealed again for `identity` as SEO-Bot seals what it produces. */
export function issuedFor<A extends WebsiteIntelligenceArtifact>(
  artifact: A,
  identity: LegIdentity,
): A {
  return sealIntelligenceArtifact({
    artifact_type: artifact.artifact_type,
    client_id: identity.client_id,
    build_id: identity.build_id,
    producer: artifact.producer,
    produced_at: artifact.produced_at,
    input_refs: artifact.input_refs,
    payload: artifact.payload,
  } as Parameters<typeof sealIntelligenceArtifact>[0]) as A;
}
