import { inspect } from "node:util";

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
