import process from "node:process";

export type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: Date;
};

export type Credentials = () => Promise<AwsCredentials>;

export type GetIdToken = (audience: string) => Promise<string>;

const defaultAudience = "sts.amazonaws.com";
const defaultRoleSessionName = "GitHubActions";
const defaultDurationSeconds = 900;

export type Inputs = {
  roleArn: string;
  durationSeconds?: number;
  roleSessionName?: string;
  audience?: string;
  region?: string;
  endpoint?: string;
  getIdToken?: GetIdToken;
};

export const getIdToken: GetIdToken = async (
  audience: string,
): Promise<string> => {
  const url = process.env["ACTIONS_ID_TOKEN_REQUEST_URL"];
  if (!url) {
    throw new Error(
      "the environment variable ACTIONS_ID_TOKEN_REQUEST_URL isn't set. The job requires the permission `id-token: write`",
    );
  }
  const token = process.env["ACTIONS_ID_TOKEN_REQUEST_TOKEN"];
  if (!token) {
    throw new Error(
      "the environment variable ACTIONS_ID_TOKEN_REQUEST_TOKEN isn't set. The job requires the permission `id-token: write`",
    );
  }

  const response = await fetch(
    `${url}&audience=${encodeURIComponent(audience)}`,
    {
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  );
  if (!response.ok) {
    throw new Error(
      `failed to get a GitHub OIDC token: ${response.status} ${response.statusText}`,
    );
  }
  const body = await response.json() as Record<string, unknown> | null;
  const idToken = body?.value;
  if (typeof idToken !== "string" || !idToken) {
    throw new Error("GitHub returned no OIDC token");
  }
  console.log(`::add-mask::${idToken}`);
  return idToken;
};

const element = (body: string, tag: string): string | undefined =>
  body.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];

const mask = (secret: string): void => {
  console.log(`::add-mask::${secret}`);
};

const endpointOf = (inputs: Inputs): string =>
  inputs.endpoint ??
    (inputs.region
      ? `https://sts.${inputs.region}.amazonaws.com/`
      : "https://sts.amazonaws.com/");

export const credentials = (inputs: Inputs): Credentials => {
  const audience = inputs.audience ?? defaultAudience;
  const read = inputs.getIdToken ?? getIdToken;
  const endpoint = endpointOf(inputs);

  return async () => {
    const webIdentityToken = await read(audience);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        Action: "AssumeRoleWithWebIdentity",
        Version: "2011-06-15",
        RoleArn: inputs.roleArn,
        RoleSessionName: inputs.roleSessionName ?? defaultRoleSessionName,
        DurationSeconds: String(
          inputs.durationSeconds ?? defaultDurationSeconds,
        ),
        WebIdentityToken: webIdentityToken,
      }),
    });
    const body = await response.text();
    if (!response.ok) {
      const code = element(body, "Code");
      const message = element(body, "Message");
      throw new Error(
        `failed to assume ${inputs.roleArn}: ${response.status}${
          code ? ` ${code}` : ""
        }${message ? `: ${message}` : ""}`,
      );
    }

    const accessKeyId = element(body, "AccessKeyId");
    const secretAccessKey = element(body, "SecretAccessKey");
    const sessionToken = element(body, "SessionToken");
    const expiration = element(body, "Expiration");
    if (!accessKeyId || !secretAccessKey || !sessionToken || !expiration) {
      throw new Error("AWS STS returned no credentials");
    }
    mask(secretAccessKey);
    mask(sessionToken);
    return {
      accessKeyId,
      secretAccessKey,
      sessionToken,
      expiration: new Date(expiration),
    };
  };
};
