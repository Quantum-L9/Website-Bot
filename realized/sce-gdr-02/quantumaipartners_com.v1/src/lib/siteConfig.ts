// L9_META: layer=generated_site, role=site_configuration, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The shell's verified configuration, read only from the pinned DomainSpec.
import { spec } from "../data/site";

export const siteConfig = {
  businessName: spec.business_name,
  siteUrl: spec.seo_contract?.site_url ?? "",
  contactRoute: spec.seo_contract?.contact_route ?? "",
  contactEmail: spec.seo_contract?.contact_email ?? "",
  primaryAction: spec.conversion_authority?.primary_action ?? "",
} as const;
