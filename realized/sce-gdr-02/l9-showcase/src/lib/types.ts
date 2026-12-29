// L9_META: layer=generated_site, role=site_types, status=generated (SCE-GDR-02 L3).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// Shapes of the three pinned semantic inputs: the DomainSpec body, the SEO-Bot structured content
// package routes, and the website-bot.presentation-spec/v1 body.
export interface SpecRoute {
  slug: string;
  title: string;
  purpose?: string;
  noindex?: boolean;
}

export interface SiteSpec {
  client_id: string;
  business_name: string;
  /** The page language, a BCP 47 tag; the shell uses en when the spec declares none. */
  language?: string;
  routes: SpecRoute[];
  seo_contract?: { site_url?: string; contact_email?: string; contact_route?: string; phone?: string };
  conversion_authority?: { primary_action?: string; secondary_actions?: string[]; contact_label?: string };
  footer_groups?: { label: string; routes: string[] }[];
  assets?: { providedImages?: { id: string; disclosure?: string }[]; downloads?: { id: string; path: string; label: string; route: string; section: string }[] };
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
  /** Links inside the body copy: which words, in which block (and list item) of which section. */
  contextual_links?: {
    section_id: string;
    block_index: number;
    item_index?: number;
    target_route_id: string;
    anchor_text: string;
  }[];
}

/** An image this run delivers (website-bot.delivered-images/v1): placement, public path, size. */
export interface DeliveredImage {
  id: string;
  placement: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  source: string;
  sha256: string;
  /**
   * Narrower renditions for the srcset, ascending by width (Campaign 15 L3). A rendition of a
   * client-provided logo names the client file it was made from (derivedFrom); that file itself is
   * published unchanged and stays the widest candidate.
   */
  variants?: Array<{ src: string; width: number; height: number; sha256: string; derivedFrom?: string }>;
}

export interface FigureStep {
  section: string;
  item?: number;
}

export interface Figure {
  kind: string;
  capability?: string;
  form?: string;
  states: string[];
  steps?: FigureStep[];
  edges?: { from: string; to: string }[];
  current?: string;
  highlight?: string;
  annotations?: string;
  fictional?: boolean;
  caption?: string;
  caption_detail?: string;
  skip_label?: string;
  stage_indicator?: boolean;
  scroll_linked?: boolean;
  copy_relation?: string;
  pacing?: string;
  active_step_emphasis?: boolean;
  framed?: boolean;
  narrow?: { layout?: string; density?: string };
  [extra: string]: unknown;
}

/** What this run verified for lead capture (website-bot.lead-capture/v1). Null means: render none. */
export interface LeadCapture {
  schema: string;
  client_id: string;
  form_action: string | null;
  form_route: string | null;
  primary_action: { label: string; href: string } | null;
  phone_action: { label: string; href: string } | null;
  /** The contact email as a link, only when this run verified the address. */
  email_action: { label: string; href: string } | null;
  /** The contact route's own action, only as this run verified it (operator decision D15). */
  contact_action: {
    kind: "embedded_form" | "email";
    route: string;
    provider?: string;
    embedUrl?: string;
    /** One form for each kind of inquiry, in the order the page offers them. */
    paths?: { id: string; label: string; embedUrl: string }[];
    email?: string;
  } | null;
  match_site_style?: true;
  /** The inquiries of a contact page whose form provider is not connected yet. */
  pending_inquiry?: { note: string; paths: { id: string; label: string; heading?: string; intro?: string }[] };
}

/** The trusted shell's Content-Security-Policy (website-bot.shell-policy/v1), from verified configuration. */
export interface ShellPolicy {
  schema: string;
  client_id: string;
  header: string;
  meta: string;
  declared_origins: string[];
  /** The other response-header values vercel.json binds (Campaign 15 L1). */
  response_headers: {
    strict_transport_security: string;
    x_content_type_options: string;
    x_frame_options: string;
    referrer_policy: string;
    permissions_policy: string;
    asset_cache_control: string;
  };
}

/** The JSON-LD this run generated (website-bot.structured-data/v1), beside the shell's own identity. */
export interface StructuredData {
  schema: string;
  client_id: string;
  /** On every page. */
  site_wide: Record<string, unknown>[];
  /** On one route only, by its slug. */
  per_route: Record<string, Record<string, unknown>[]>;
}

/** A picture a section declares: the visual role and how it sits, never a file. */
export interface SectionImage {
  role: string;
  picture?: string;
  treatment: string;
  scenes?: number;
  scenes_picture?: string;
  narrow?: string;
  frame?: string;
  open?: string;
  aspect?: string;
  narrow_aspect?: string;
  focus?: string;
  edge?: string;
  overlap?: string;
  motif?: string;
}

/** A composed visual treatment of a section, realized by a registered scene capability. */
export interface SceneLayer {
  source: string;
  role?: string;
  depth: string;
}

export interface Scene {
  capability: string;
  layers?: SceneLayer[];
  motion: { kind: string; intensity: string };
  fallback: string;
}

export interface PresentationSection {
  content: string[];
  intent: string;
  tone?: string;
  label?: string;
  arrangement: {
    layout: string;
    align?: string;
    ratio?: string;
    copy_side?: string;
    divider?: string;
    stagger?: boolean;
  };
  hierarchy: {
    focal?: string;
    heading_scale?: string;
    heading_role?: string;
    heading_treatment?: string;
    measure?: string;
    eyebrow?: boolean;
    lede?: string;
  };
  ground?: {
    field: string;
    light_x?: string;
    light_y?: string;
    intensity?: string;
    horizon?: boolean;
  };
  mark?: { placement: string; prominence: string; narrow_placement?: string };
  actions?: string;
  block_roles?: { section: string; block: number; role: string }[];
  list_style?: string;
  separator?: string;
  rhythm?: string;
  faq_presentation?: string;
  figure?: Figure;
  image?: SectionImage;
  scene?: Scene;
  responsive?: { narrow?: string; align?: string };
}

export interface PresentationRoute {
  route: string;
  page_index?: string[];
  fold: string[];
  sections: PresentationSection[];
}

/** The six colours every palette declares. */
export type Palette = Record<"ground" | "surface" | "text" | "accent" | "accent_strong" | "accent_soft", string>;

export interface Presentation {
  schema: string;
  spec_id: string;
  client_id: string;
  visual_system: {
    palette: {
      scheme: string;
      roles: Palette;
      text_emphasis?: string;
      rule_tone?: string;
      rule_strength?: string;
      focus_tone?: string;
    };
    type: {
      roles: Record<string, string>;
      scale?: { base?: string; contrast?: string };
      weight?: { display?: string; statement?: string };
      tracking?: Record<string, string>;
      eyebrow_case?: string;
      balanced_headings?: boolean;
      figures?: string;
      loading?: string;
    };
    space?: { gutter?: string; content_width?: string; default_rhythm?: string };
    surfaces?: { separator?: string; radius?: string };
    brand_mark?: { asset: string; ground?: string; name?: string };
    motifs?: Record<string, string>;
    imagery?: { medium: string; light: string; grade: string };
    motion?: { policy?: string; page_transition?: string };
  };
  navigation: {
    placement: string;
    material?: string;
    active_state?: string;
    progress_indicator?: boolean;
    routes?: string[];
    narrow?: { pattern?: string; show_current_route?: boolean; label?: string };
  };
  footer: { composition: string; align?: string; tone?: string };
  actions: { primary: string; secondary: string; shape?: string; persistent?: string };
  exclusions?: string[];
  routes: PresentationRoute[];
}
