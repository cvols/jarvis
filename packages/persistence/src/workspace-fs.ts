import type {
  ApprovedSpecification,
  LoadApprovedSpecificationInput,
  ProjectWorkspacePort,
  WriteFeatureDecisionInput,
  WriteFeatureDecisionResult,
} from "@jarvis/core";
import fs from "node:fs/promises";
import path from "node:path";
import { parse as parseToml } from "smol-toml";

type FeatureMetadata = {
  id: string;
  title: string;
  status: string;
  specVersion: number;
  createdAt?: string;
  approvedAt?: string;
};

function featureDir(workspacePath: string, featureId: string): string {
  return path.join(workspacePath, "features", featureId);
}

function shortDecisionId(decisionId: string): string {
  const stripped = decisionId.replace(/^dec_/, "");
  return stripped.slice(0, 8);
}

function isoIshFilenameTimestamp(answeredAtMs: number): string {
  const iso = new Date(answeredAtMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  return iso.replace(/:/g, "-");
}

function decisionFilename(input: WriteFeatureDecisionInput): string {
  return `${isoIshFilenameTimestamp(input.answeredAtMs)}_${shortDecisionId(input.decisionId)}.md`;
}

function renderDecisionMarkdown(input: WriteFeatureDecisionInput): string {
  const lines = [
    `# Decision ${input.decisionId}`,
    "",
    `- type: ${input.type}`,
    `- answeredAt: ${new Date(input.answeredAtMs).toISOString()}`,
    "",
    "## Question",
    "",
    input.question,
    "",
    "## Answer",
    "",
    input.answer,
  ];

  if (input.why) {
    lines.push("", "## Why", "", input.why);
  }
  if (input.options && input.options.length > 0) {
    lines.push("", "## Options", "");
    for (const option of input.options) {
      lines.push(`- ${option}`);
    }
  }
  if (input.recommendation) {
    lines.push("", "## Recommendation", "", input.recommendation);
  }
  if (input.repoContext) {
    lines.push("", "## Repo context", "", input.repoContext);
  }

  lines.push("");
  return lines.join("\n");
}

async function loadFeatureMetadata(
  workspacePath: string,
  featureId: string,
): Promise<FeatureMetadata> {
  const metadataPath = path.join(featureDir(workspacePath, featureId), "metadata.toml");
  let raw: string;
  try {
    raw = await fs.readFile(metadataPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      throw new Error(
        `Feature metadata not found for ${featureId} at ${metadataPath}`,
      );
    }
    throw error;
  }

  const parsed = parseToml(raw) as Record<string, unknown>;
  if (typeof parsed.id !== "string" || parsed.id !== featureId) {
    throw new Error(
      `Feature metadata id mismatch: expected ${featureId}, got ${String(parsed.id)}`,
    );
  }
  if (typeof parsed.title !== "string") {
    throw new Error(`Feature metadata missing title for ${featureId}`);
  }
  if (typeof parsed.status !== "string") {
    throw new Error(`Feature metadata missing status for ${featureId}`);
  }
  if (typeof parsed.specVersion !== "number" || !Number.isInteger(parsed.specVersion)) {
    throw new Error(
      `Feature metadata missing authoritative integer specVersion for ${featureId}`,
    );
  }

  return {
    id: parsed.id,
    title: parsed.title,
    status: parsed.status,
    specVersion: parsed.specVersion,
    createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : undefined,
    approvedAt: typeof parsed.approvedAt === "string" ? parsed.approvedAt : undefined,
  };
}

async function loadApprovedSpecification(
  input: LoadApprovedSpecificationInput,
): Promise<ApprovedSpecification> {
  const metadata = await loadFeatureMetadata(input.workspacePath, input.featureId);

  if (metadata.status === "draft") {
    throw new Error(
      `Feature ${input.featureId} is draft; only approved specifications can be loaded for execution`,
    );
  }
  if (metadata.status !== "approved") {
    throw new Error(
      `Feature ${input.featureId} has unsupported product status "${metadata.status}" for execution load`,
    );
  }

  const specPath = path.join(
    featureDir(input.workspacePath, input.featureId),
    "spec.md",
  );
  let body: string;
  try {
    body = await fs.readFile(specPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      throw new Error(`Approved specification body not found at ${specPath}`);
    }
    throw error;
  }

  return {
    featureId: metadata.id,
    title: metadata.title,
    specVersion: metadata.specVersion,
    productStatus: "approved",
    body,
  };
}

async function writeFeatureDecision(
  input: WriteFeatureDecisionInput,
): Promise<WriteFeatureDecisionResult> {
  const decisionsDir = path.join(
    featureDir(input.workspacePath, input.featureId),
    "decisions",
  );
  await fs.mkdir(decisionsDir, { recursive: true });

  const filename = decisionFilename(input);
  const relativePath = path.posix.join(
    "features",
    input.featureId,
    "decisions",
    filename,
  );
  const finalPath = path.join(decisionsDir, filename);
  const tempPath = path.join(
    decisionsDir,
    `.${filename}.${process.pid}.${Date.now()}.tmp`,
  );

  const content = renderDecisionMarkdown(input);

  try {
    await fs.writeFile(tempPath, content, "utf8");
    await fs.rename(tempPath, finalPath);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => undefined);
    throw error;
  }

  return { relativePath };
}

export function createFsProjectWorkspace(): ProjectWorkspacePort {
  return {
    loadApprovedSpecification,
    writeFeatureDecision,
  };
}
