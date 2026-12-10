import * as github from "@actions/github";
import * as core from "@actions/core";
import * as githubAppToken from "../github_app_token";
import { errorMessage } from "./error_message";
import {
  parseWorkflowRun,
  type WorkflowRef,
  type WorkflowRun,
} from "./workflow_ref";

export {
  parseWorkflowRef,
  validateRepository,
  type WorkflowRef,
  type WorkflowRun,
} from "./workflow_ref";

export type Inputs = {
  workflowRef: WorkflowRef;
  inputs: Record<string, string>;
  octokit?: ReturnType<typeof github.getOctokit>;
  appOctokit?: githubAppToken.Client;
};

export const dispatch = async (
  inputs: Inputs,
): Promise<WorkflowRun | undefined> => {
  const ref = inputs.workflowRef;
  core.info(
    `running the server workflow: ${
      JSON.stringify({ ...ref, inputs: inputs.inputs })
    }`,
  );
  if (inputs.octokit) {
    return await createWorkflowDispatch(inputs.octokit, ref, inputs.inputs);
  }
  if (!inputs.appOctokit) {
    throw new Error("Either octokit or appOctokit must be provided");
  }
  const token = await githubAppToken.create({
    octokit: inputs.appOctokit,
    owner: ref.owner,
    repositories: [ref.repo],
    permissions: {
      actions: "write",
    },
  });
  core.setSecret(token.token);
  const octokit = github.getOctokit(token.token);
  try {
    return await createWorkflowDispatch(octokit, ref, inputs.inputs);
  } finally {
    await revoke(octokit);
  }
};

const revoke = async (
  octokit: ReturnType<typeof github.getOctokit>,
): Promise<void> => {
  core.info("revoking GitHub App token");
  try {
    await octokit.rest.apps.revokeInstallationAccessToken();
  } catch (error) {
    core.warning(`failed to revoke GitHub App token: ${errorMessage(error)}`);
  }
};

const createWorkflowDispatch = async (
  octokit: ReturnType<typeof github.getOctokit>,
  ref: WorkflowRef,
  workflowInputs: Record<string, string>,
): Promise<WorkflowRun | undefined> => {
  const res = await octokit.rest.actions.createWorkflowDispatch({
    owner: ref.owner,
    repo: ref.repo,
    workflow_id: ref.workflow,
    ref: ref.ref,
    inputs: workflowInputs,
    return_run_details: true,
  });
  const run = parseWorkflowRun(res.data);
  if (run) {
    core.notice(`The server workflow run: ${run.url}`);
  }
  return run;
};
