import { inspect } from "node:util";
import type * as github from "@actions/github";
import * as core from "@actions/core";
import * as githubAppToken from "../github_app_token";

type Octokit = ReturnType<typeof github.getOctokit>;

export type Inputs = {
  owner: string;
  repo: string;
  name: string;
  description: string;
  octokit?: ReturnType<typeof github.getOctokit>;
  appOctokit?: githubAppToken.Client;
};

export type Deps = {
  getOctokit: (token: string) => Octokit;
  warning: (message: string) => void;
};

export const createWithGetOctokit = async (
  inputs: Inputs,
  deps: Deps,
): Promise<void> => {
  if (inputs.octokit) {
    await createLabel(inputs.octokit, inputs);
    return;
  }
  if (!inputs.appOctokit) {
    throw new Error("Either octokit or appOctokit must be provided");
  }
  const token = await githubAppToken.create({
    octokit: inputs.appOctokit,
    owner: inputs.owner,
    repositories: [inputs.repo],
    permissions: {
      issues: "write",
    },
  });
  core.setSecret(token.token);
  const octokit = deps.getOctokit(token.token);
  try {
    await createLabel(octokit, inputs);
  } finally {
    await revoke(octokit, deps.warning);
  }
};

const revoke = async (
  octokit: Octokit,
  warning: (message: string) => void,
): Promise<void> => {
  core.info("revoking GitHub App token");
  try {
    await octokit.rest.apps.revokeInstallationAccessToken();
  } catch (error) {
    warning(`failed to revoke GitHub App token: ${errorMessage(error)}`);
  }
};

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  try {
    const s = JSON.stringify(error);
    if (s !== undefined) {
      return s;
    }
  } catch {
    // fall through
  }
  return inspect(error);
};

const createLabel = async (octokit: Octokit, inputs: Inputs) => {
  await octokit.rest.issues.createLabel({
    owner: inputs.owner,
    repo: inputs.repo,
    name: inputs.name,
    description: inputs.description,
  });
};
