import type * as github from "@actions/github";
import type { Octokit } from "@octokit/rest";
import { Buffer } from "node:buffer";
import { lstat, readFile, readlink } from "node:fs/promises";
import path from "node:path";
import type { Stats } from "node:fs";

export interface Logger {
  info(m: string): void;
}

export type Options = {
  owner: string;
  repo: string;
  branch: string;
  message: string;
  rootDir?: string;
  empty?: boolean;
  files?: string[];
  baseSHA?: string;
  baseBranch?: string;
  noParent?: boolean;
  useBaseTree?: boolean;
  deletedFiles?: string[];
  deleteIfNotExist?: boolean;
  submodules?: Array<{ path: string; sha: string }>;
  symlinks?: Symlink[];
  forcePush?: boolean;
  logger?: Logger;
};

export type Symlink = {
  path: string;
  target: string;
};

export type Result = {
  commit: {
    sha: string;
  };
};

export type GitHub = Octokit | ReturnType<typeof github.getOctokit>;

export const createCommit = async (
  octokit: GitHub,
  opts: Options,
): Promise<Result | undefined> => {
  if (
    !opts.files?.length && !opts.deletedFiles?.length &&
    !opts.submodules?.length && !opts.symlinks?.length && !opts.empty
  ) {
    return undefined;
  }
  validateOptions(opts);
  const logger = opts.logger || {
    info: (message: string) => console.info(message),
  };
  const baseBranch = await getBaseBranch(octokit, logger, opts);
  const treeSHA = await getTreeSHA(octokit, opts, baseBranch, logger);
  const parents = opts.noParent ? undefined : [baseBranch.target.oid];
  logger.info(
    `creating a commit: owner=${opts.owner} repo=${opts.repo} tree=${treeSHA} parents=${parents}`,
  );
  const commit = await octokit.rest.git.createCommit({
    owner: opts.owner,
    repo: opts.repo,
    message: opts.message,
    tree: treeSHA,
    parents: parents,
  });
  try {
    return await updateRef(octokit, opts, commit.data.sha, logger);
  } catch (error: unknown) {
    if (!isError(error)) {
      throw error;
    }
    if (!error.message.includes("Reference does not exist")) {
      throw error;
    }
    return await createRef(octokit, opts, commit.data.sha, logger);
  }
};

const isError = (value: unknown): value is Error => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const error = value as Record<keyof Error, unknown>;
  if (typeof error.message !== "string") {
    return false;
  }
  return true;
};

type Error = {
  message: string;
};

type FileType = "blob" | "tree" | "commit";

type FileMode = "100644" | "100755" | "040000" | "160000" | "120000";

type File = {
  path: string;
  content?: string;
  sha?: string;
  mode: FileMode;
  type: FileType;
};

type DeletedFile = {
  path: string;
  sha: null;
  mode: FileMode;
};

type TreeEntry = File | DeletedFile;

type DefaultBranchResponse = {
  repository: {
    defaultBranchRef: Ref;
  };
};

const updateRef = async (
  octokit: GitHub,
  opts: Options,
  sha: string,
  logger: Logger,
): Promise<Result> => {
  logger.info(
    `updating a ref: owner=${opts.owner} repo=${opts.repo} ref=heads/${opts.branch} sha=${sha} force=${
      opts.forcePush || false
    }`,
  );
  const updatedRef = await octokit.rest.git.updateRef({
    owner: opts.owner,
    repo: opts.repo,
    ref: `heads/${opts.branch}`,
    sha: sha,
    force: opts.forcePush || false,
  });
  return {
    commit: {
      sha: updatedRef.data.object.sha,
    },
  };
};

const createRef = async (
  octokit: GitHub,
  opts: Options,
  sha: string,
  logger: Logger,
): Promise<Result> => {
  logger.info(
    `creating a ref: owner=${opts.owner} repo=${opts.repo} ref=refs/heads/${opts.branch} sha=${sha}`,
  );
  const createdRef = await octokit.rest.git.createRef({
    owner: opts.owner,
    repo: opts.repo,
    ref: `refs/heads/${opts.branch}`,
    sha: sha,
  });
  return {
    commit: {
      sha: createdRef.data.object.sha,
    },
  };
};

const getTreeSHA = async (
  octokit: GitHub,
  opts: Options,
  baseBranch: Ref,
  logger: Logger,
): Promise<string> => {
  if (opts.empty) {
    return baseBranch.target.tree.oid;
  }
  let tree: TreeEntry[] = [];
  for (const filePath of opts.files || []) {
    tree.push(await createTreeFile(octokit, opts, filePath));
  }
  for (const filePath of opts.deletedFiles || []) {
    tree.push(createDeletedTreeFile(filePath));
  }
  for (const sub of opts.submodules || []) {
    tree.push({
      path: sub.path,
      mode: "160000",
      type: "commit",
      sha: sub.sha,
    });
  }
  for (const symlink of opts.symlinks || []) {
    tree.push(createSymlinkTreeEntry(symlink));
  }
  validateTree(tree);
  tree = removeDeletionsUnderSymlinks(tree);
  const useBaseTree = opts.useBaseTree ?? !opts.noParent;
  const baseTree = useBaseTree ? baseBranch.target.tree.oid : undefined;
  try {
    return await createTree(octokit, opts, tree, baseTree, logger);
  } catch (error: unknown) {
    if (!baseTree || !isBadObjectState(error)) {
      throw error;
    }
    let replaced: string[];
    try {
      replaced = await findReplacedParents(octokit, opts, baseTree, tree);
    } catch (findError: unknown) {
      if (isError(findError) && findError.message.includes("submodule")) {
        throw findError;
      }
      logger.info(
        `failed to check if files in the base tree are replaced with directories: ${
          isError(findError) ? findError.message : findError
        }`,
      );
      throw error;
    }
    if (replaced.length === 0) {
      throw error;
    }
    for (const parent of replaced) {
      logger.info(
        `deleting ${parent}, which is a file or a symlink in the base tree, to add paths under it`,
      );
    }
    return await createTree(
      octokit,
      opts,
      replaceParents(tree, replaced),
      baseTree,
      logger,
    );
  }
};

const createTree = async (
  octokit: GitHub,
  opts: Options,
  tree: TreeEntry[],
  baseTree: string | undefined,
  logger: Logger,
): Promise<string> => {
  logger.info(
    `creating a tree with ${tree.length} files: owner=${opts.owner} repo=${opts.repo} base_tree=${baseTree}`,
  );
  const treeResp = await octokit.rest.git.createTree({
    owner: opts.owner,
    repo: opts.repo,
    tree: tree,
    base_tree: baseTree,
  });
  return treeResp.data.sha;
};

export const replaceParents = (
  tree: TreeEntry[],
  replaced: string[],
): TreeEntry[] => {
  return [
    ...replaced.map(createDeletedTreeFile),
    ...removeDeletionsUnder(tree, new Set(replaced)),
  ];
};

const isBadObjectState = (error: unknown): boolean =>
  isError(error) && error.message.includes("BadObjectState");

export const validateOptions = (opts: Options): void => {
  for (const key of ["owner", "repo", "branch", "message"] as const) {
    if (!opts[key]) {
      throw new Error(`${key} is required`);
    }
  }
  for (const file of opts.files || []) {
    parseFilePath(opts.rootDir || "", file);
  }
  validateSymlinks(opts);
};

const validateSymlinks = (opts: Options) => {
  if (!opts.symlinks?.length) {
    return;
  }
  const otherPaths = new Set([
    ...(opts.files || []),
    ...(opts.deletedFiles || []),
    ...(opts.submodules || []).map((sub) => sub.path),
  ]);
  const symlinkPaths = new Set<string>();
  for (const symlink of opts.symlinks) {
    if (!symlink.path) {
      throw new Error("symlink path is required");
    }
    if (!symlink.target) {
      throw new Error(`symlink target is required: ${symlink.path}`);
    }
    if (symlinkPaths.has(symlink.path)) {
      throw new Error(`symlink path is duplicated: ${symlink.path}`);
    }
    if (otherPaths.has(symlink.path)) {
      throw new Error(
        `symlink path must not be passed to files, deletedFiles, or submodules: ${symlink.path}`,
      );
    }
    symlinkPaths.add(symlink.path);
  }
};

export const validateTree = (tree: TreeEntry[]): void => {
  const symlinkPaths = getSymlinkPaths(tree);
  if (symlinkPaths.size === 0) {
    return;
  }
  const leafPaths = new Set(
    tree.filter((e) => e.sha !== null && e.mode !== "040000").map((e) =>
      e.path
    ),
  );
  for (const entry of tree) {
    if (entry.sha === null) {
      continue;
    }
    for (const parent of parentDirs(entry.path)) {
      if (symlinkPaths.has(parent)) {
        throw new Error(
          `${entry.path} must not be under the symlink ${parent}`,
        );
      }
      if (symlinkPaths.has(entry.path) && leafPaths.has(parent)) {
        throw new Error(
          `the symlink ${entry.path} must not be under ${parent}, which isn't a directory`,
        );
      }
    }
  }
};

export const removeDeletionsUnderSymlinks = (
  tree: TreeEntry[],
): TreeEntry[] => {
  return removeDeletionsUnder(tree, getSymlinkPaths(tree));
};

const removeDeletionsUnder = (
  tree: TreeEntry[],
  paths: Set<string>,
): TreeEntry[] => {
  if (paths.size === 0) {
    return tree;
  }
  return tree.filter((e) =>
    e.sha !== null ||
    !parentDirs(e.path).some((parent) => paths.has(parent))
  );
};

const getSymlinkPaths = (tree: TreeEntry[]): Set<string> =>
  new Set(
    tree.filter((e) => e.sha !== null && e.mode === "120000").map((e) =>
      e.path
    ),
  );

export const listParentDirs = (tree: TreeEntry[]): string[] => {
  const paths = new Set(tree.map((e) => e.path));
  const parents = new Set<string>();
  for (const entry of tree) {
    if (entry.sha === null) {
      continue;
    }
    for (const parent of parentDirs(entry.path)) {
      if (!paths.has(parent)) {
        parents.add(parent);
      }
    }
  }
  return [...parents];
};

export const pickReplacedParents = (
  typenames: Map<string, string | null>,
): string[] => {
  const replaced: string[] = [];
  for (const [parent, typename] of typenames) {
    if (typename === "Blob") {
      replaced.push(parent);
    } else if (typename === "Commit") {
      throw new Error(
        `${parent} is a submodule in the base tree, so paths under it can't be added`,
      );
    }
  }
  return replaced;
};

const treeQueryChunkSize = 100;

const findReplacedParents = async (
  octokit: GitHub,
  opts: Options,
  baseTree: string,
  tree: TreeEntry[],
): Promise<string[]> => {
  const parents = listParentDirs(tree);
  const typenames = new Map<string, string | null>();
  for (let i = 0; i < parents.length; i += treeQueryChunkSize) {
    const chunk = parents.slice(i, i + treeQueryChunkSize);
    const variables: Record<string, string> = {
      owner: opts.owner,
      repo: opts.repo,
    };
    chunk.forEach((parent, j) => {
      variables[`p${j}`] = `${baseTree}:${parent}`;
    });
    const resp = await octokit.graphql<{
      repository: Record<string, { __typename: string } | null>;
    }>(
      `query($owner: String!, $repo: String!, ${
        chunk.map((_, j) => `$p${j}: String!`).join(", ")
      }) {
  repository(owner: $owner, name: $repo) {
    ${
        chunk.map((_, j) => `p${j}: object(expression: $p${j}) { __typename }`)
          .join("\n    ")
      }
  }
}`,
      variables,
    );
    chunk.forEach((parent, j) => {
      typenames.set(parent, resp.repository[`p${j}`]?.__typename ?? null);
    });
  }
  return pickReplacedParents(typenames);
};

const parentDirs = (p: string): string[] => {
  const elems = p.split("/");
  return elems.slice(1).map((_, i) => elems.slice(0, i + 1).join("/"));
};

const getFileType = (mode: FileMode): FileType => {
  switch (mode) {
    case "100644":
      return "blob";
    case "100755":
      return "blob";
    case "040000":
      return "tree";
    case "160000":
      return "commit";
    case "120000":
      return "blob";
  }
};

const createTreeFile = async (
  octokit: GitHub,
  opts: Options,
  filePath: string,
): Promise<TreeEntry> => {
  const { fullPath, underSymlink } = await validateFilePath(
    opts.rootDir || "",
    filePath,
  );
  if (underSymlink) {
    if (!opts.deleteIfNotExist) {
      throw new Error(
        `a parent directory of a file must not be a symlink: ${filePath}`,
      );
    }
    opts.logger?.info(
      `a parent directory is a symlink, so the file is deleted: ${filePath}`,
    );
    return { path: filePath, sha: null, mode: "100644" };
  }
  const file = await getFileContentAndMode(
    octokit,
    opts,
    fullPath,
    opts.deleteIfNotExist || false,
  );
  if (file.sha === null) {
    return { path: filePath, sha: null, mode: "100644" };
  }
  return { path: filePath, ...file };
};

export const createSymlinkTreeEntry = (symlink: Symlink): File => {
  return {
    path: symlink.path,
    mode: "120000",
    type: "blob",
    content: symlink.target,
  };
};

const createDeletedTreeFile = (filePath: string): DeletedFile => ({
  path: filePath,
  sha: null,
  mode: "100644",
});

const getBaseBranch = async (
  octokit: GitHub,
  logger: Logger,
  opts: Options,
): Promise<Ref> => {
  if (opts.baseSHA) {
    return {
      target: {
        oid: opts.baseSHA,
        tree: {
          oid: await getTree(octokit, opts.owner, opts.repo, opts.baseSHA),
        },
      },
    };
  }
  if (opts.baseBranch) {
    logger.info(
      `getting the base branch: owner=${opts.owner} repo=${opts.repo} branch=${opts.baseBranch}`,
    );
    const branch = await getBranch(octokit, {
      owner: opts.owner,
      repo: opts.repo,
      branch: opts.baseBranch,
    });
    if (branch === undefined) {
      throw new Error(
        `Branch ${opts.branch} does not exist in ${opts.owner}/${opts.repo}`,
      );
    }
    return branch;
  }
  logger.info(
    `getting the branch: owner=${opts.owner} repo=${opts.repo} branch=${opts.branch}`,
  );
  const branch = await getBranch(octokit, {
    owner: opts.owner,
    repo: opts.repo,
    branch: opts.branch,
  });

  if (branch) {
    return branch;
  }
  logger.info(
    `getting the default branch: owner=${opts.owner} repo=${opts.repo}`,
  );
  return await getDefaultBranch(octokit, opts);
};

const getDefaultBranch = async (
  octokit: GitHub,
  opts: Options,
): Promise<Ref> => {
  const { repository } = await octokit.graphql<DefaultBranchResponse>(
    `query($owner: String!, $repo: String!) {
     repository(owner: $owner, name: $repo) {
       defaultBranchRef {
         target {
           ... on Commit {
             oid
             tree {
               oid
             }
           }
         }
       }
     }
   }
  `,
    {
      owner: opts.owner,
      repo: opts.repo,
    },
  );
  return repository.defaultBranchRef;
};

type getBranchInput = {
  owner: string;
  repo: string;
  branch: string;
};

type Ref = {
  target: {
    oid: string;
    tree: {
      oid: string;
    };
  };
};

type getBranchResponse = {
  repository: {
    ref?: Ref;
  };
};

const getBranch = async (
  octokit: GitHub,
  input: getBranchInput,
): Promise<Ref | undefined> => {
  const resp = await octokit.graphql<getBranchResponse>(
    `query($owner: String!, $repo: String!, $ref: String!) {
  repository(owner: $owner, name: $repo) {
    ref(qualifiedName: $ref) {
      target {
        ... on Commit {
          oid
          tree {
            oid
          }
        }
      }
    }
  }
}`,
    {
      owner: input.owner,
      repo: input.repo,
      ref: input.branch,
    },
  );
  return resp.repository.ref;
};

type Err = {
  code: string;
};

const resolvePackedRef = async (
  gitDir: string,
  ref: string,
): Promise<string> => {
  const packedRefsPath = path.join(gitDir, "packed-refs");
  const content = await readFile(packedRefsPath, "utf8");
  for (const line of content.split("\n")) {
    if (line.startsWith("#") || line.trim() === "") {
      continue;
    }
    const [sha, packedRef] = line.split(" ", 2);
    if (packedRef === ref) {
      return validateCommitSHA(sha, gitDir);
    }
  }
  throw new Error(`ref ${ref} not found in packed-refs`);
};

export const validateCommitSHA = (sha: string, gitDir: string): string => {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) {
    throw new Error(`HEAD of a submodule isn't a commit SHA: ${gitDir}`);
  }
  return sha;
};

const resolveGitHEAD = async (gitDir: string): Promise<string> => {
  const headPath = path.join(gitDir, "HEAD");
  const content = (await readFile(headPath, "utf8")).trim();
  if (!content.startsWith("ref: ")) {
    return validateCommitSHA(content, gitDir);
  }
  const ref = content.slice("ref: ".length);
  if (
    !ref.startsWith("refs/") || ref.includes("\\") ||
    path.posix.normalize(ref) !== ref
  ) {
    throw new Error(`HEAD of a submodule has an invalid ref: ${gitDir}`);
  }
  const refPath = path.join(gitDir, ref);
  let sha: string;
  try {
    sha = (await readFile(refPath, "utf8")).trim();
  } catch (error: unknown) {
    if (!isNotFound(error)) {
      throw error;
    }
    return resolvePackedRef(gitDir, ref);
  }
  return validateCommitSHA(sha, gitDir);
};

const getSubmoduleCommitSHA = async (
  dirPath: string,
): Promise<string | undefined> => {
  const dotGitPath = path.join(dirPath, ".git");
  try {
    const stats = await lstat(dotGitPath);
    if (!stats.isFile()) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  const content = (await readFile(dotGitPath, "utf8")).trim();
  const match = content.match(/^gitdir:\s*(.+)$/);
  if (!match) {
    return undefined;
  }
  const gitDir = path.resolve(dirPath, match[1]);
  if (!gitDir.split(path.sep).includes(".git")) {
    throw new Error(
      `gitdir of a submodule must be in a .git directory: ${dirPath}`,
    );
  }
  return resolveGitHEAD(gitDir);
};

export const tryInlineUtf8 = (buf: Buffer): string | undefined => {
  const s = buf.toString("utf8");
  if (Buffer.byteLength(s, "utf8") !== buf.length) return undefined;
  if (!Buffer.from(s, "utf8").equals(buf)) return undefined;
  return s;
};

const createBlobFromBuffer = async (
  octokit: GitHub,
  owner: string,
  repo: string,
  buf: Buffer,
): Promise<string> => {
  const resp = await octokit.rest.git.createBlob({
    owner,
    repo,
    content: buf.toString("base64"),
    encoding: "base64",
  });
  return resp.data.sha;
};

const getFileContentAndMode = async (
  octokit: GitHub,
  opts: Options,
  filePath: string,
  deleteIfNotExist: boolean,
): Promise<Omit<File, "path"> | { sha: null }> => {
  const readRegularFile = async (
    mode: FileMode,
  ): Promise<Omit<File, "path">> => {
    const buf = await readFile(filePath);
    const inline = tryInlineUtf8(buf);
    if (inline !== undefined) {
      return { content: inline, mode, type: getFileType(mode) };
    }
    const sha = await createBlobFromBuffer(octokit, opts.owner, opts.repo, buf);
    return { sha, mode, type: getFileType(mode) };
  };
  let stats: Stats;
  try {
    stats = await lstat(filePath);
  } catch (error: unknown) {
    if (!deleteIfNotExist || !isNotFound(error)) {
      throw error;
    }
    return { sha: null };
  }
  if (stats.isSymbolicLink()) {
    return {
      content: await readlink(filePath),
      mode: "120000",
      type: "blob",
    };
  }
  if (stats.isDirectory()) {
    const commitSHA = await getSubmoduleCommitSHA(filePath);
    if (commitSHA !== undefined) {
      return {
        mode: "160000",
        type: "commit",
        sha: commitSHA,
      };
    }
    return {
      mode: "040000",
      type: "tree",
    };
  }
  if (!stats.isFile()) {
    throw new Error(
      `file must be a regular file, a directory, or a symlink: ${filePath}`,
    );
  }
  return readRegularFile(getFileMode(stats.mode));
};

const isNotFound = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as Record<keyof Err, unknown>).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

export const validateFilePath = async (
  rootDir: string,
  filePath: string,
): Promise<{ fullPath: string; underSymlink: boolean }> => {
  const { base, resolved, components } = parseFilePath(rootDir, filePath);
  for (let i = 1; i < components.length; i++) {
    let stats: Stats;
    try {
      stats = await lstat(path.join(base, ...components.slice(0, i)));
    } catch (error: unknown) {
      if (isNotFound(error)) {
        return { fullPath: resolved, underSymlink: false };
      }
      throw error;
    }
    if (stats.isSymbolicLink()) {
      return { fullPath: resolved, underSymlink: true };
    }
  }
  return { fullPath: resolved, underSymlink: false };
};

const parseFilePath = (
  rootDir: string,
  filePath: string,
): { base: string; resolved: string; components: string[] } => {
  const base = path.resolve(rootDir);
  const resolved = path.resolve(base, filePath);
  const relative = path.relative(base, resolved);
  if (
    path.isAbsolute(filePath) || relative === "" || relative === ".." ||
    relative.startsWith(".." + path.sep) || path.isAbsolute(relative)
  ) {
    throw new Error(`file must be in the root directory: ${filePath}`);
  }
  const components = relative.split(path.sep);
  if (components.join("/") !== filePath) {
    throw new Error(`file path must be normalized: ${filePath}`);
  }
  if (components.some((c) => c.toLowerCase() === ".git")) {
    throw new Error(`file must not be in a .git directory: ${filePath}`);
  }
  return { base, resolved, components };
};

const getFileMode = (mode: number): FileMode => {
  const type = mode & 0o170000;
  const perm = mode & 0o777;

  switch (type) {
    case 0o100000:
      return perm & 0o111 ? "100755" : "100644";
    case 0o040000:
      return "040000";
    case 0o160000:
      return "160000";
    case 0o120000:
      return "120000";
    default:
      return "100644";
  }
};

type getTreeResponse = {
  repository: {
    object: {
      tree: {
        oid: string;
      };
    };
  };
};

const getTree = async (
  octokit: GitHub,
  owner: string,
  repo: string,
  oid: string,
): Promise<string> => {
  const resp = await octokit.graphql<getTreeResponse>(
    `query($owner: String!, $repo: String!, $oid: GitObjectID!) {
  repository(owner: $owner, name: $repo) {
    object(oid: $oid) {
      ... on Commit {
        tree {
          oid
        }
      }
    }
  }
}`,
    {
      owner: owner,
      repo: repo,
      oid: oid,
    },
  );
  return resp.repository.object.tree.oid;
};
