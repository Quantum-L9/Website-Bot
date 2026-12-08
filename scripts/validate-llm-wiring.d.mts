export const LLM_METHOD_CALL: RegExp;
export const SITE_TREE_REFERENCE: RegExp;
export const SITE_CODE_WRITE: RegExp;
export function llmSiteTreeFindings(files: ReadonlyArray<{ rel: string; text: string }>): string[];
