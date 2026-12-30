// L9_META: layer=provisioning, role=domain_spec_deploy_writer, status=active, version=1.1.0
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse, parseDocument } from "yaml";
import { specDigest } from "../pipeline/ResumeTarget.js";
import type {
  GitHubProvisioningResult,
  ProvisioningRequest,
  VercelProvisioningResult,
} from "./types.js";

export interface SpecWriteResult {
  persisted: boolean;
  path: string;
  backupPath?: string;
  /**
   * Resume digest (ResumeTarget.specDigest) of the spec exactly as this write
   * left it. The run records it so a resume accepts the pipeline's own deploy
   * block and still refuses any other edit.
   */
  writtenSpecDigest?: string;
}

/** Writes a file that is not there; one that is there, the first backup, stays as it is. */
function writeOnce(path: string, text: string): void {
  try {
    writeFileSync(path, text, { encoding: "utf-8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

export class SpecDeploymentWriter {
  write(
    request: ProvisioningRequest,
    github: GitHubProvisioningResult,
    vercel: VercelProvisioningResult,
  ): SpecWriteResult {
    const path = resolve(request.specPath);
    if (!request.persistDeployBlock || request.planOnly) return { persisted: false, path };
    const original = readFileSync(path, "utf-8");
    const document = parseDocument(original);
    if (document.errors.length > 0)
      throw new Error(
        `Cannot persist provisioning result: ${document.errors.map((error) => error.message).join("; ")}`,
      );
    const rootPath = document.has("domain_spec") ? ["domain_spec", "deploy"] : ["deploy"];
    const deploy = {
      github_repo: github.fullName,
      github_repo_id: github.repositoryId,
      source_branch: github.sourceBranch,
      publish_credential_ref: request.github.publishCredentialRef,
      vercel_project_id: vercel.projectId,
      seo_bot_github_credential_ref: request.maintenance.githubCredentialRef,
      ...(request.maintenance.vercelDeployHookRef
        ? { seo_bot_vercel_deploy_hook_ref: request.maintenance.vercelDeployHookRef }
        : {}),
    };
    document.setIn(rootPath, deploy);
    const next = document.toString({ lineWidth: 0 });
    if (next === original) return { persisted: false, path };

    const backupPath = `${path}.before-provisioning`;
    const temporaryPath = `${path}.${process.pid}.tmp`;
    writeOnce(backupPath, original);
    writeFileSync(temporaryPath, next, "utf-8");
    renameSync(temporaryPath, path);
    return { persisted: true, path, backupPath, writtenSpecDigest: specDigest(parse(next)) };
  }

  restore(result: SpecWriteResult): void {
    if (!result.persisted || !result.backupPath || !existsSync(result.backupPath)) return;
    const temporaryPath = `${result.path}.${process.pid}.restore.tmp`;
    writeFileSync(temporaryPath, readFileSync(result.backupPath));
    renameSync(temporaryPath, result.path);
    rmSync(result.backupPath, { force: true });
  }
}
