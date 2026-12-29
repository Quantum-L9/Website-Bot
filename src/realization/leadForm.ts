// L9_META: layer=realization, role=lead_form_contract, status=active, version=1.0.0
//
// The intake form a client names in its inputs (website-bot.lead-form/v1): one file with the kinds of
// visitor, the questions each is asked, and what the form's provider and the reader of an answer need.
// The contact page takes its paths, labels, headings and intros from it, so none of them is typed
// again in the DomainSpec. The provider still owns the form a visitor fills in and what happens to it.
//
// schemas/lead-form.schema.json states the shape. What it cannot state is checked here: that every
// reference names something the file holds, and that each control has what it needs.
import { readFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { parse } from "yaml";
import SCHEMA from "../../schemas/lead-form.schema.json" with { type: "json" };
import type { ContactFormSpec, DomainSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { validateAgainstSchema } from "../recursive/contracts/validate.js";

export type LeadFormControl =
  | "text"
  | "textarea"
  | "email"
  | "tel"
  | "radio"
  | "select"
  | "buttons"
  | "upload"
  | "toggle";

export interface LeadFormOption {
  code: string;
  label: string;
}

export interface LeadFormField {
  id: string;
  /** The path that asks it; every path when absent. */
  path?: string;
  label: string;
  help?: string;
  control: LeadFormControl;
  required: boolean;
  cognito_name: string;
  placeholder?: string;
  options?: LeadFormOption[];
  multiple?: boolean;
  /** How an answer outside the options is read: the provider's form then takes the visitor's own words. */
  other?: string;
  pattern?: string;
  validation?: { pattern: string; inputmode?: string };
  accept?: string[];
  count?: { min: number; max: number };
  /** The toggle that opens it. */
  under?: string;
  show_if?: { field: string; equals: string };
  /** `field` names an earlier choice; every other key is one of its codes and the label it gives. */
  label_by?: Record<string, string>;
}

export interface LeadFormPath {
  code: string;
  label: string;
  heading: string;
  intro?: string;
  submit: string;
  cognito_action: string;
}

export interface LeadForm {
  schema: "website-bot.lead-form/v1";
  schema_version: string;
  client_id: string;
  provider: "cognito_forms";
  route: string;
  status: string;
  paths: { field: string; label: string; cognito_name?: string; options: LeadFormPath[] };
  included?: { label: string; items: string[]; path?: string };
  fields: LeadFormField[];
  /** The forms made for the paths, by path code, as the owner records them. */
  provider_forms?: Record<string, unknown>;
  assurance?: string;
  states: Record<string, string>;
  hidden_fields?: {
    cognito_name: string;
    path?: string | null;
    purpose: string;
    value: string;
  }[];
}

const CHOICES: readonly LeadFormControl[] = ["radio", "select", "buttons"];

/**
 * The fragment that opens a path on the contact page: the one the file records for the path's form
 * (provider_forms.<code>.path_id), so links already given out keep working, else its code.
 */
export function pathAnchor(form: LeadForm, code: string): string {
  const recorded = (form.provider_forms?.[code] as { path_id?: unknown } | undefined)?.path_id;
  return typeof recorded === "string" ? recorded : code.replaceAll("_", "-");
}

/** The questions of one path, in order: its own and those of every path. */
export const fieldsOf = (form: LeadForm, code: string): LeadFormField[] =>
  form.fields.filter((field) => field.path === undefined || field.path === code);

/** Whether a visitor may choose several. */
export const isMultiple = (field: LeadFormField): boolean =>
  field.control === "buttons" && field.multiple !== false;

export const patternOf = (field: LeadFormField): string | undefined =>
  field.pattern ?? field.validation?.pattern;

const repeated = (values: readonly string[]): string[] => [
  ...new Set(values.filter((value, index) => values.indexOf(value) !== index)),
];

/** What each control needs, and what only it may carry. */
function controlProblems(field: LeadFormField): string[] {
  const { control } = field;
  const problems: string[] = [];
  const only = (key: keyof LeadFormField, controls: readonly LeadFormControl[]) => {
    if (field[key] !== undefined && !controls.includes(control))
      problems.push(`${key} does not belong to a ${control}`);
  };
  only("options", CHOICES);
  only("multiple", ["buttons"]);
  only("other", CHOICES);
  only("accept", ["upload"]);
  only("count", ["upload"]);
  only("pattern", ["text", "tel"]);
  only("validation", ["text", "tel"]);
  if (CHOICES.includes(control) && !field.options) problems.push("a choice needs options");
  for (const code of repeated((field.options ?? []).map((option) => option.code)))
    problems.push(`option ${code} is given twice`);
  if (control === "upload") {
    if (!field.accept || !field.count) problems.push("an upload needs accept and count");
    else if (field.count.min > field.count.max) problems.push("count.min is above count.max");
    else if (field.required !== field.count.min > 0)
      problems.push("required and count.min disagree about whether a file is needed");
  }
  if (field.pattern !== undefined && field.validation) problems.push("give one pattern");
  const pattern = patternOf(field);
  if (pattern !== undefined)
    try {
      new RegExp(pattern);
    } catch {
      problems.push("its pattern is not a regular expression");
    }
  return problems;
}

/** What a field says about other fields. Each has to stand before it, on a path that also asks it. */
function referenceProblems(field: LeadFormField, before: readonly LeadFormField[]): string[] {
  const problems: string[] = [];
  const named = (id: string, key: string): LeadFormField | undefined => {
    const other = before.find((candidate) => candidate.id === id);
    if (!other) problems.push(`${key} names ${id}, which is not a field before it`);
    else if (other.path !== undefined && other.path !== field.path)
      problems.push(`${key} names ${id}, which another path asks`);
    else return other;
    return undefined;
  };
  const codes = (other: LeadFormField) => (other.options ?? []).map((option) => option.code);
  if (field.under !== undefined) {
    const toggle = named(field.under, "under");
    if (toggle && toggle.control !== "toggle") problems.push(`under names ${toggle.id}, no toggle`);
  }
  if (field.show_if) {
    const other = named(field.show_if.field, "show_if");
    if (other && !codes(other).includes(field.show_if.equals))
      problems.push(`show_if asks for ${field.show_if.equals}, no option of ${other.id}`);
  }
  if (field.label_by) {
    const { field: source, ...labels } = field.label_by;
    const other = named(source as string, "label_by");
    for (const [code, label] of Object.entries(labels)) {
      if (other && !codes(other).includes(code))
        problems.push(`label_by gives ${code}, no option of ${other.id}`);
      if (typeof label !== "string" || !label.trim()) problems.push(`label_by.${code} is no label`);
    }
  }
  return problems;
}

/** Everything wrong with a lead form file; empty when it can be used. */
export function leadFormProblems(value: unknown): string[] {
  const shape = validateAgainstSchema(SCHEMA as never, value, "lead_form");
  if (shape) return [shape];
  const form = value as LeadForm;
  const problems: string[] = [];
  const paths = form.paths.options.map((path) => path.code);
  if (paths.length > 3) problems.push("paths: a page offers two or three");
  for (const code of repeated(paths)) problems.push(`paths: ${code} is given twice`);
  const anchors = paths.map((code) => pathAnchor(form, code));
  for (const anchor of repeated(anchors)) problems.push(`paths: two open at #${anchor}`);
  for (const anchor of anchors)
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(anchor) || anchor === "main" || anchor === "quote")
      problems.push(`paths: #${anchor} cannot be a fragment of the contact page`);
  if (form.included?.path !== undefined && !paths.includes(form.included.path))
    problems.push(`included names ${form.included.path}, which is not a path`);
  for (const id of repeated(form.fields.map((field) => field.id)))
    problems.push(`fields: ${id} is given twice`);
  for (const [index, field] of form.fields.entries()) {
    const own = [
      ...(field.path !== undefined && !paths.includes(field.path)
        ? [`${field.path} is not a path`]
        : []),
      ...controlProblems(field),
      ...referenceProblems(field, form.fields.slice(0, index)),
    ];
    problems.push(...own.map((problem) => `fields.${field.id}: ${problem}`));
  }
  for (const hidden of form.hidden_fields ?? [])
    if (typeof hidden.path === "string" && !paths.includes(hidden.path))
      problems.push(`hidden_fields.${hidden.cognito_name}: ${hidden.path} is not a path`);
  // Each path is a form of its own at the provider, where a name stands once.
  for (const code of paths) {
    const asked = fieldsOf(form, code);
    if (asked.length === 0) problems.push(`paths: ${code} asks nothing`);
    const hidden = (form.hidden_fields ?? []).filter((field) => (field.path ?? code) === code);
    for (const name of repeated([...asked, ...hidden].map((field) => field.cognito_name)))
      problems.push(`paths.${code}: cognito_name ${name} is given twice`);
  }
  return problems;
}

/** A lead form file, or a refusal that names everything wrong with it. */
export function readLeadForm(path: string, root = process.cwd()): LeadForm {
  const refuse = (reason: string): never => {
    throw new BuildError("VALIDATION_FAILED", `lead form ${path}: ${reason}`);
  };
  if (isAbsolute(path) || normalize(path).startsWith("..")) refuse("it is outside the repository");
  let value: unknown;
  try {
    value = parse(readFileSync(join(root, path), "utf-8"));
  } catch (error) {
    refuse(error instanceof Error ? error.message : String(error));
  }
  const problems = leadFormProblems(value);
  if (problems.length > 0) refuse(problems.join("; "));
  return value as LeadForm;
}

/** The contact form a lead form file states, with the address of each path's provider form. */
export function contactFormOf(form: LeadForm, contact: ContactFormSpec): ContactFormSpec {
  const { lead_form: _file, embed_urls: embeds = {}, ...rest } = contact;
  const codes = form.paths.options.map((path) => path.code);
  const unknown = Object.keys(embeds).filter((code) => !codes.includes(code));
  if (unknown.length > 0)
    throw new BuildError(
      "VALIDATION_FAILED",
      `seo_contract.contact_form.embed_urls names ${unknown.join(", ")}; the lead form has ${codes.join(", ")}`,
    );
  const missing = codes.filter((code) => !embeds[code]);
  if (missing.length > 0 && missing.length < codes.length)
    throw new BuildError(
      "VALIDATION_FAILED",
      `seo_contract.contact_form.embed_urls gives no address for ${missing.join(", ")}; give every path's or none`,
    );
  const note = contact.unbound_note ?? form.states.unbound;
  if (missing.length > 0 && !note)
    throw new BuildError(
      "VALIDATION_FAILED",
      "the lead form's states.unbound, or contact_form.unbound_note, must say what a visitor can do while no form is connected",
    );
  return {
    ...rest,
    paths: form.paths.options.map(({ code, label, heading, intro }) => ({
      id: pathAnchor(form, code),
      label,
      heading,
      ...(intro ? { intro } : {}),
      ...(embeds[code] ? { embed_url: embeds[code] } : {}),
    })),
    ...(note ? { unbound_note: note } : {}),
  };
}

/**
 * The spec with its contact form filled in from the lead form file it names; the same spec when it
 * names none. Every stage after this reads the paths as if they had been written in the spec.
 */
export function withLeadForm(spec: DomainSpec, root = process.cwd()): DomainSpec {
  const contact = spec.seo_contract?.contact_form;
  if (!contact?.lead_form) return spec;
  const form = readLeadForm(contact.lead_form, root);
  const expected = { client_id: spec.client_id, route: spec.seo_contract?.contact_route };
  for (const key of ["client_id", "route"] as const)
    if (form[key] !== expected[key])
      throw new BuildError(
        "VALIDATION_FAILED",
        `lead form ${contact.lead_form}: ${key} is ${form[key]}, the DomainSpec says ${expected[key]}`,
      );
  return {
    ...spec,
    seo_contract: { ...spec.seo_contract, contact_form: contactFormOf(form, contact) },
  };
}
