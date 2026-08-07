import type {
  AgentEvent,
  DecisionRecord,
  EventRecord,
  ExecutionRecord,
  FeatureRecord,
  ProjectRecord,
} from "@jarvis/core";

export type RenderWriter = {
  writeLine: (line: string) => void;
};

export function createStdoutWriter(): RenderWriter {
  return {
    writeLine(line: string) {
      process.stdout.write(`${line}\n`);
    },
  };
}

export type FeatureStatusRow = {
  feature: FeatureRecord;
  pendingDecision: DecisionRecord | null;
  activeExecution: ExecutionRecord | null;
};

export type ProjectStatusView = {
  project: ProjectRecord;
  features: FeatureStatusRow[];
};

export type FeatureDetailView = {
  project: ProjectRecord;
  feature: FeatureRecord;
  pendingDecision: DecisionRecord | null;
  executions: ExecutionRecord[];
  decisions: DecisionRecord[];
};

/** Map a normalized AgentEvent to a pleasant engineering-manager line. */
export function formatAgentEvent(
  event: AgentEvent,
  ctx?: { featureId?: string },
): string {
  const tag = ctx?.featureId ? `[${ctx.featureId}] ` : "";
  switch (event.type) {
    case "execution_started":
      return `${tag}started${event.message ? ` - ${event.message}` : ""}`;
    case "progress":
      return `${tag}progress: ${event.message}`;
    case "tool_activity":
      return `${tag}tool: ${event.message}`;
    case "execution_completed":
      return `${tag}completed${event.summary ? ` - ${event.summary}` : ""}`;
    case "execution_failed":
      return `${tag}failed - ${event.error}`;
    case "execution_interrupted":
      return `${tag}interrupted - ${event.reason}`;
  }
}

export function renderAgentEvent(
  writer: RenderWriter,
  event: AgentEvent,
  ctx?: { featureId?: string },
): void {
  writer.writeLine(formatAgentEvent(event, ctx));
}

export function formatProjectStatus(view: ProjectStatusView): string[] {
  const lines: string[] = [
    `project ${view.project.id} (${view.project.name})`,
    `  workspace: ${view.project.workspacePath}`,
    `  agent/model: ${view.project.defaultAgent} / ${view.project.defaultModel}`,
  ];

  if (view.features.length === 0) {
    lines.push("  features: (none)");
    return lines;
  }

  lines.push("  features:");
  for (const row of view.features) {
    const parts = [`${row.feature.id}: ${row.feature.status}`];
    if (row.activeExecution) {
      parts.push(
        `exec ${row.activeExecution.id} (${row.activeExecution.status})`,
      );
    }
    if (row.pendingDecision) {
      parts.push(`pending decision ${row.pendingDecision.id}`);
    }
    lines.push(`    - ${parts.join(" | ")}`);
  }
  return lines;
}

export function formatFeatureDetail(view: FeatureDetailView): string[] {
  const { feature, project, pendingDecision, executions, decisions } = view;
  const lines: string[] = [
    `feature ${feature.id} @ ${project.id}`,
    `  status: ${feature.status}`,
    `  observedSpecVersion: ${feature.observedSpecVersion ?? "(none)"}`,
    `  branch: ${feature.branchName ?? "(none)"}`,
    `  worktree: ${feature.worktreePath ?? "(none)"}`,
    `  pr: ${
      feature.githubPrUrl
        ? `${feature.githubPrUrl}${feature.githubPrNumber != null ? ` (#${feature.githubPrNumber})` : ""}`
        : "(none)"
    }`,
  ];

  if (pendingDecision) {
    lines.push(`  pending decision: ${pendingDecision.id}`);
    lines.push(`    type: ${pendingDecision.type}`);
    lines.push(`    question: ${pendingDecision.question}`);
    if (pendingDecision.why) {
      lines.push(`    why: ${pendingDecision.why}`);
    }
  } else {
    lines.push("  pending decision: (none)");
  }

  lines.push(`  executions (${executions.length}):`);
  if (executions.length === 0) {
    lines.push("    (none)");
  } else {
    for (const exec of executions) {
      lines.push(
        `    - ${exec.id}: ${exec.status} spec v${exec.specVersion}${
          exec.exitSummary ? ` - ${exec.exitSummary}` : ""
        }`,
      );
    }
  }

  const answered = decisions.filter((d) => d.status === "answered");
  lines.push(`  answered decisions (${answered.length}):`);
  if (answered.length === 0) {
    lines.push("    (none)");
  } else {
    for (const d of answered) {
      lines.push(
        `    - ${d.id}: ${d.answer ?? ""}${d.workspacePath ? ` @ ${d.workspacePath}` : ""}`,
      );
    }
  }

  return lines;
}

export function formatHistory(events: EventRecord[]): string[] {
  if (events.length === 0) {
    return ["(no events)"];
  }
  return events.map((event) => {
    const when = new Date(event.createdAtMs).toISOString();
    const scope = event.executionId ? ` exec=${event.executionId}` : "";
    return `${when} ${event.type}${scope} ${event.payloadJson}`;
  });
}

export function formatLifecycleResult(input: {
  action: string;
  feature: FeatureRecord;
  execution: ExecutionRecord;
}): string[] {
  return [
    `${input.action}: ${input.feature.id}`,
    `  feature status: ${input.feature.status}`,
    `  execution: ${input.execution.id} (${input.execution.status})`,
    ...(input.execution.exitSummary
      ? [`  exit: ${input.execution.exitSummary}`]
      : []),
  ];
}

export function formatDecisionResult(
  action: "ask" | "answer",
  decision: DecisionRecord,
): string[] {
  if (action === "ask") {
    return [
      `decision requested: ${decision.id}`,
      `  type: ${decision.type}`,
      `  question: ${decision.question}`,
      `  feature: ${decision.featureId} (execution ${decision.executionId})`,
    ];
  }
  return [
    `decision answered: ${decision.id}`,
    `  answer: ${decision.answer ?? ""}`,
    ...(decision.workspacePath
      ? [`  durable: ${decision.workspacePath}`]
      : []),
  ];
}

export function renderLines(writer: RenderWriter, lines: string[]): void {
  for (const line of lines) {
    writer.writeLine(line);
  }
}
