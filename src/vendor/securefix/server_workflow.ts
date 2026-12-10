import {
  parseWorkflowRef,
  validateRepository,
  type WorkflowRef,
} from "../dispatch/workflow_ref";

export type Server = {
  owner: string;
  repo: string;
  workflowRef?: WorkflowRef;
};

export const resolveServer = (
  clientOwner: string,
  serverRepository: string | undefined,
  serverWorkflowRef: string | undefined,
): Server => {
  if (!serverWorkflowRef) {
    if (!serverRepository) {
      throw new Error(
        "Either serverRepository or serverWorkflowRef is required",
      );
    }
    return { owner: clientOwner, repo: serverRepository };
  }
  let workflowRef: WorkflowRef;
  try {
    workflowRef = parseWorkflowRef(serverWorkflowRef);
  } catch (error) {
    throw new Error(`serverWorkflowRef is invalid: ${message(error)}`, {
      cause: error,
    });
  }
  if (serverRepository) {
    try {
      validateRepository(workflowRef, clientOwner, serverRepository);
    } catch (error) {
      throw new Error(
        `serverRepository and serverWorkflowRef must point to the same repository: ${
          message(error)
        }`,
        { cause: error },
      );
    }
  }
  return { owner: workflowRef.owner, repo: workflowRef.repo, workflowRef };
};

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
