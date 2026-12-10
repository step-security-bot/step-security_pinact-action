import process from "node:process";
import { Buffer } from "node:buffer";
import { AwsClient } from "aws4fetch";

const encodeBase64 = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString("base64");
const decodeBase64 = (str: string): Uint8Array =>
  Buffer.from(str, "base64");
const encodeBase64Url = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString("base64url");

export type Jwt = {
  jwt: string;
  expiresAt: string;
};

export type CreateJwt = (
  appId: string | number,
  timeDifference?: number,
) => Promise<Jwt>;

export type Credentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
};

export type CredentialsProvider =
  | Credentials
  | (() => Credentials | Promise<Credentials>);

export type Fetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type Inputs = {
  keyId: string;
  region?: string;
  credentials?: CredentialsProvider;
  fetch?: Fetch;
};

export const regionFromKeyId = (keyId: string): string => {
  if (!keyId.startsWith("arn:")) {
    return "";
  }
  return keyId.split(":")[3] ?? "";
};

const resolveRegion = (inputs: Inputs): string => {
  const region = inputs.region || regionFromKeyId(inputs.keyId) ||
    process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  if (!region) {
    throw new Error(
      "the AWS region is unknown: pass region, pass keyId as an ARN, or set AWS_REGION",
    );
  }
  return region;
};

const resolveCredentials = async (
  credentials: CredentialsProvider | undefined,
): Promise<Credentials> => {
  if (typeof credentials === "function") {
    return await credentials();
  }
  if (credentials) {
    return credentials;
  }
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      "no AWS credentials: pass credentials, or set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY",
    );
  }
  return {
    accessKeyId,
    secretAccessKey,
    sessionToken: process.env.AWS_SESSION_TOKEN,
  };
};

const expiresIn = 600;
const issuedAtMargin = 60;
const cacheMargin = 60;

const encoder = new TextEncoder();

const encodedHeader = encodeBase64Url(encoder.encode(JSON.stringify({
  alg: "RS256",
  typ: "JWT",
})));

type Cache = {
  appId: string;
  expiration: number;
  jwt: Jwt;
};

const sign = async (
  inputs: Inputs,
  region: string,
  message: Uint8Array,
): Promise<Uint8Array> => {
  const credentials = await resolveCredentials(inputs.credentials);
  const client = new AwsClient({ ...credentials, service: "kms", region });
  const request = await client.sign(`https://kms.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": "TrentService.Sign",
    },
    body: JSON.stringify({
      KeyId: inputs.keyId,
      Message: encodeBase64(message),
      MessageType: "RAW",
      SigningAlgorithm: "RSASSA_PKCS1_V1_5_SHA_256",
    }),
  });
  const doFetch = inputs.fetch ?? globalThis.fetch;
  const response = await doFetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: await request.text(),
  });
  if (!response.ok) {
    throw new Error(
      `AWS KMS returned ${response.status}: ${await response.text()}`,
    );
  }
  const { Signature } = await response.json() as { Signature?: string };
  if (!Signature) {
    throw new Error("AWS KMS returned no signature");
  }
  return decodeBase64(Signature);
};

export const createJwt = (inputs: Inputs): CreateJwt => {
  const region = resolveRegion(inputs);
  let cache: Cache | undefined;

  return async (appId: string | number, timeDifference?: number) => {
    const iss = String(appId);
    const now = Math.floor(Date.now() / 1000) + (timeDifference ?? 0);

    if (timeDifference) {
      cache = undefined;
    } else if (
      cache && cache.appId === iss && cache.expiration - now > cacheMargin
    ) {
      return cache.jwt;
    }

    const iat = now - issuedAtMargin;
    const exp = iat + expiresIn;
    const encodedPayload = encodeBase64Url(encoder.encode(JSON.stringify({
      iat,
      exp,
      iss,
    })));
    const message = `${encodedHeader}.${encodedPayload}`;

    const signature = await sign(inputs, region, encoder.encode(message));

    const jwt = {
      jwt: `${message}.${encodeBase64Url(signature)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
    if (!timeDifference) {
      cache = { appId: iss, expiration: exp, jwt };
    }
    return jwt;
  };
};
