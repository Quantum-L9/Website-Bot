// L9_META: layer=generated_site, role=site_types, status=generated (SCE-GDR-01 GDR-E4).
export interface SpecRoute {
  slug: string;
  title: string;
  purpose?: string;
}

export interface SiteSpec {
  client_id: string;
  business_name: string;
  routes: SpecRoute[];
  design?: { status?: string; palette?: Record<string, string>; fonts?: Record<string, string> };
  seo_contract?: { site_url?: string; contact_email?: string; contact_route?: string };
  conversion_authority?: { primary_action?: string };
}

export interface ContentBlock {
  kind: string;
  text?: string;
  items?: string[];
}

export interface ContentSection {
  section_id: string;
  heading: string;
  subheading?: string;
  blocks: ContentBlock[];
  cta?: { label: string; action: string };
}

export interface ContentRoute {
  [extra: string]: unknown;
  route_id: string;
  path: string;
  metadata: { title: string; description: string };
  sections: ContentSection[];
  faqs: { question: string; answer: string }[];
  internal_links: { target_route_id: string; anchor_text: string }[];
}

export interface ProvidedImage {
  id: string;
  path: string;
  altText: string;
  intendedPlacement?: string;
}
