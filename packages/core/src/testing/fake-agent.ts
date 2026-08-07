import { ValidationError } from "../errors.js";
import type {
  AgentAdapter,
  ResumeExecutionInput,
  StartExecutionInput,
} from "../ports/agent.js";
import type { AgentEvent, AgentRun } from "../types.js";

export type FakeAgentEventSource = (
  input: StartExecutionInput,
) => AsyncIterable<AgentEvent> | Promise<AsyncIterable<AgentEvent>>;

export type FakeAgentResumeEventSource = (
  input: ResumeExecutionInput,
) => AsyncIterable<AgentEvent> | Promise<AsyncIterable<AgentEvent>>;

export type FakeAgentAdapterOptions = {
  kind?: string;
  sessionRef?: string;
  startEvents?: FakeAgentEventSource;
  resumeEvents?: FakeAgentResumeEventSource;
};

async function* defaultStartEvents(): AsyncIterable<AgentEvent> {
  yield { type: "execution_started" };
  yield { type: "execution_completed", summary: "fake agent completed" };
}

async function* defaultResumeEvents(
  input: ResumeExecutionInput,
): AsyncIterable<AgentEvent> {
  yield { type: "execution_started" };
  yield {
    type: "progress",
    message: `Resumed with answer: ${input.answer.answer}`,
  };
  yield {
    type: "execution_completed",
    summary: "fake agent resumed and completed",
  };
}

async function toAsyncIterable(
  source: AsyncIterable<AgentEvent> | Promise<AsyncIterable<AgentEvent>>,
): Promise<AsyncIterable<AgentEvent>> {
  return await source;
}

export type FakeAgentAdapter = AgentAdapter & {
  readonly sessionRef: string;
};

export function createFakeAgentAdapter(
  options: FakeAgentAdapterOptions = {},
): FakeAgentAdapter {
  const sessionRef = options.sessionRef ?? "fake-session-1";
  const kind = options.kind ?? "fake";

  return {
    kind,
    sessionRef,
    async start(input: StartExecutionInput): Promise<AgentRun> {
      const events = options.startEvents
        ? await toAsyncIterable(options.startEvents(input))
        : defaultStartEvents();
      return { sessionRef, events };
    },
    async resume(input: ResumeExecutionInput): Promise<AgentRun> {
      if (input.sessionRef !== sessionRef) {
        throw new ValidationError(
          `FakeAgentAdapter resume requires sessionRef ${sessionRef}, got ${input.sessionRef}`,
        );
      }
      const events = options.resumeEvents
        ? await toAsyncIterable(options.resumeEvents(input))
        : defaultResumeEvents(input);
      return { sessionRef, events };
    },
  };
}
