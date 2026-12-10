import process from "node:process";
import * as exec from "@actions/exec";

const repositoryEnvNames = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"];

export const getSubmoduleSHA = async (dir: string): Promise<string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !repositoryEnvNames.includes(key)) {
      env[key] = value;
    }
  }
  let stdout: string;
  try {
    const result = await exec.getExecOutput(
      "git",
      [
        "-C",
        dir,
        "rev-parse",
        "--is-inside-work-tree",
        "--show-prefix",
        "HEAD",
      ],
      { env },
    );
    stdout = result.stdout;
  } catch (error: unknown) {
    throw new Error(
      `failed to check if a directory ${dir} is a submodule: ${error}`,
      { cause: error },
    );
  }
  const [insideWorkTree, prefix, sha] = stdout.split("\n");
  if (
    !["true", "false"].includes(insideWorkTree) ||
    prefix === undefined ||
    !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha ?? "")
  ) {
    throw new Error(
      `failed to check if a directory ${dir} is a submodule: unexpected output of git rev-parse: ${stdout}`,
    );
  }
  if (insideWorkTree !== "true" || prefix !== "") {
    return "";
  }
  return sha;
};
