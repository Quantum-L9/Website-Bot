export function isInsideRoot(root: string, candidate: string): boolean;

export function walkRoots(
  roots: string[],
  options?: {
    onFile?: (absolutePath: string) => void;
    skipDirNames?: string[];
  },
): { skipped_symlinks: number; skipped_symlink_roots: number };

// Compiler-only realization guards (ADR-0024; Campaign 11 L7).
export function listFiles(dir: string, filter?: (relativePath: string) => boolean): string[];
export function decodedVariants(text: string): string[];
export const EXECUTABLE_FRAGMENT_CLASSES: ReadonlyArray<{
  id: string;
  pattern: RegExp;
  squash?: boolean;
}>;
export const PATTERN_TOKEN: RegExp;
export function fragmentClassesIn(text: string, options?: { patternField?: boolean }): string[];
export function executableFragmentFindings(value: unknown, where?: string): string[];
export function semanticChannelFindings(root: string): string[];
export function clientIdentities(
  root: string,
): Array<{ client: string; spec: string; specs: string[]; literals: string[] }>;
export function templateIdentityFindings(
  templateRoot: string,
  identities: ReadonlyArray<{ spec: string; literals: readonly string[] }>,
): string[];
export function opaqueAssetFindings(root: string): string[];
export function realizedIntegrityFindings(
  root: string,
  expectedProducer?: Record<string, string>,
): string[];
export function secondCompilerFindings(root: string): string[];
export const SITE_TREE_WRITERS: ReadonlyMap<string, string>;
export function siteTreeWriterFindings(
  root: string,
  reviewed?: ReadonlyMap<string, string>,
): string[];
export const REALIZER_ENTRY_POINTS: ReadonlySet<string>;
export const RECORDED_REALIZER_BYPASSES: ReadonlyMap<string, string>;
export function realizerEntryFindings(
  root: string,
  reviewed?: ReadonlySet<string>,
  recorded?: ReadonlyMap<string, string>,
): { findings: string[]; open: string[] };
export function rollbackBlockFindings(file: string, text: string): string[];
export function rollbackFindings(root: string): string[];
export function qualifiedProducer(root: string): { compiler: string; version: string } | undefined;
export function compilerNativeFindings(root: string): {
  findings: string[];
  open: string[];
  clients: number;
};
