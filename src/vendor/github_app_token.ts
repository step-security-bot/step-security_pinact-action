import type { components } from "@octokit/openapi-types";

export type Client = {
  request: (
    route: string,
    parameters?: Record<string, unknown>,
  ) => Promise<{ data: unknown }>;
};

export type Permissions = components["schemas"]["app-permissions"];

export type CommonInputs = {
  octokit: Client;
  permissions?: Permissions;
};

export type OwnerInputs = CommonInputs & {
  owner: string;
  repositories?: string[];
  enterprise?: never;
};

export type EnterpriseInputs = CommonInputs & {
  enterprise: string;
  owner?: never;
  repositories?: never;
};

export type Inputs = OwnerInputs | EnterpriseInputs;

export type Token = {
  token: string;
  expiresAt: string;
  installationId: number;
  appSlug: string;
};

export const hasExpired = (expiresAt: string): boolean => {
  const expires = new Date(expiresAt).getTime();
  const now = Date.now();
  return now >= expires;
};

const request = async <T>(
  octokit: Client,
  route: string,
  parameters?: Record<string, unknown>,
): Promise<T> => {
  const response = await octokit.request(route, parameters);
  return response.data as T;
};

export const create = async (
  inputs: Inputs,
): Promise<Token> => {
  const installation = inputs.enterprise
    ? await request<components["schemas"]["installation"]>(
      inputs.octokit,
      "GET /enterprises/{enterprise}/installation",
      {
        enterprise: inputs.enterprise,
      },
    )
    : await request<components["schemas"]["installation"]>(
      inputs.octokit,
      "GET /users/{username}/installation",
      {
        username: inputs.owner,
      },
    );
  const token = await request<components["schemas"]["installation-token"]>(
    inputs.octokit,
    "POST /app/installations/{installation_id}/access_tokens",
    {
      installation_id: installation.id,
      permissions: inputs.permissions,
      repositories: inputs.repositories,
    },
  );
  return {
    token: token.token,
    expiresAt: token.expires_at,
    installationId: installation.id,
    appSlug: installation.app_slug,
  };
};

const defaultBaseUrl = "https://api.github.com";

export type RevokeOptions = {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
};

export const revoke = async (
  token: string,
  options: RevokeOptions = {},
): Promise<void> => {
  const baseUrl = options.baseUrl ?? defaultBaseUrl;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const response = await fetchFn(
    `${baseUrl.replace(/\/+$/, "")}/installation/token`,
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
    },
  );
  if (!response.ok) {
    throw new Error(
      `failed to revoke the installation access token: ${response.status} ${response.statusText}`,
    );
  }
};
