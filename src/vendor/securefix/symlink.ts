import * as fs from "node:fs";
import * as path from "node:path";

export type Symlink = {
  path: string;
  target: string;
};

export const isUnderSymlink = (baseDir: string, file: string): boolean => {
  const elems = file.split("/");
  let p = baseDir;
  for (const elem of elems.slice(0, -1)) {
    p = path.join(p, elem);
    const stats = lstat(p);
    if (stats === undefined) {
      return false;
    }
    if (stats.isSymbolicLink()) {
      return true;
    }
  }
  return false;
};

export const readSymlink = (filePath: string): string | undefined => {
  const stats = lstat(filePath);
  if (!stats?.isSymbolicLink()) {
    return undefined;
  }
  return fs.readlinkSync(filePath);
};

const lstat = (filePath: string): fs.Stats | undefined => {
  try {
    return fs.lstatSync(filePath);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return undefined;
    }
    throw error;
  }
};
