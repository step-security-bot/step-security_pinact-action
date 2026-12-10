import * as path from "node:path";
import * as exec from "@actions/exec";

export const listFixedFiles = async (
  rootDir: string,
  files: Set<string>,
): Promise<Set<string>> => {
  const result = await exec.getExecOutput(
    "git",
    ["ls-files", "-z", "--modified", "--others", "--exclude-standard"].concat([
      ...files,
    ]),
    {
      cwd: rootDir || undefined,
    },
  );
  return new Set(
    result.stdout.split("\0").filter((file) => file.length > 0),
  );
};

export const normalizeFixedFile = (file: string): string => {
  const normalized = path.posix.normalize(file).replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") {
    throw new Error(
      `a fixed file must not be the root directory: ${JSON.stringify(file)}`,
    );
  }
  if (
    path.posix.isAbsolute(normalized) || normalized === ".." ||
    normalized.startsWith("../")
  ) {
    throw new Error(
      `a fixed file must be a relative path in the root directory: ${
        JSON.stringify(file)
      }`,
    );
  }
  return normalized;
};

export const listDeletedDirs = (
  listedDirs: string[],
  newPaths: string[],
): string[] => {
  const parents = new Set<string>();
  for (const p of newPaths) {
    const elems = p.split("/");
    for (let i = 1; i < elems.length; i++) {
      parents.add(elems.slice(0, i).join("/"));
    }
  }
  return listedDirs.filter((dir) => !parents.has(dir));
};
