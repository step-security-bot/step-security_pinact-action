export type WorkflowRef = {
  owner: string;
  repo: string;
  workflow: string;
  ref: string;
};

export type WorkflowRun = {
  id: number;
  url: string;
};

const workflowRefPattern =
  /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/\.github\/workflows\/([^/@\s]+\.ya?ml)@(\S+)$/;

const dotsOnlyPattern = /^\.+$/;

const commitSHAPattern = /^[0-9a-f]{40}$/i;

export const parseWorkflowRef = (s: string): WorkflowRef => {
  const m = workflowRefPattern.exec(s);
  if (!m) {
    throw new Error(
      `a workflow ref must be in the format <owner>/<repo>/.github/workflows/<workflow file>@<branch or tag>, got ${s}`,
    );
  }
  if (dotsOnlyPattern.test(m[1]) || dotsOnlyPattern.test(m[2])) {
    throw new Error(
      `the owner and repository of a workflow ref must not consist of only dots: ${s}`,
    );
  }
  if (commitSHAPattern.test(m[4])) {
    throw new Error(
      `the ref of a workflow ref must be a branch or tag, not a commit SHA, because the workflow_dispatch API doesn't accept it: ${s}`,
    );
  }
  return { owner: m[1], repo: m[2], workflow: m[3], ref: m[4] };
};

export const validateRepository = (
  workflowRef: WorkflowRef,
  owner: string,
  repo: string,
): void => {
  if (
    workflowRef.owner.toLowerCase() !== owner.toLowerCase() ||
    workflowRef.repo.toLowerCase() !== repo.toLowerCase()
  ) {
    throw new Error(
      `the server repository ${owner}/${repo} doesn't match the repository of the workflow ref ${workflowRef.owner}/${workflowRef.repo}`,
    );
  }
};

export const parseWorkflowRun = (data: unknown): WorkflowRun | undefined => {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const d = data as Record<string, unknown>;
  if (typeof d.workflow_run_id !== "number" || typeof d.html_url !== "string") {
    return undefined;
  }
  return { id: d.workflow_run_id, url: d.html_url };
};
