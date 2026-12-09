/**
 * Token requests and sessions bound to the sign-in they came from (OP-110). Every provider that
 * renews a bearer token used to write both out by hand; these are the one copy.
 */
import { createHash } from "node:crypto";
import type { z } from "zod";
import type { SessionStore } from "../api.js";
import { SignInRejectedError, TransientError, UnexpectedResponseError } from "../errors.js";
import type { ProviderHttp, RequestOptions } from "../http.js";
import { isOAuthRefusal, num, readObject, text, type Json } from "./json.js";

export interface OAuthTokenRequest {
  /** Names the carrier in errors, such as "FedEx's token endpoint". */
  readonly carrier: string;
  /** The grant, such as `{ grant_type: "client_credentials", client_id, client_secret }`. */
  readonly grant: Readonly<Record<string, string>>;
  /** Send the grant as JSON instead of a form. */
  readonly json?: boolean;
  readonly headers?: RequestOptions["headers"];
  /**
   * Statuses that refuse the sign-in whatever the body says (FedEx: 401 and 403). A 400 or 401
   * whose OAuth `error` names a refusal (`invalid_grant`, …) refuses it always.
   */
  readonly refused?: readonly number[];
  /** The message of the refusal. Default: "<carrier> refused the sign-in." */
  readonly refusedMessage?: string;
}

export interface OAuthTokens {
  readonly accessToken: string;
  /** A rotated refresh token, when the answer carries one. */
  readonly refreshToken: string | null;
  /** `expires_in` in milliseconds, when the answer gives it. */
  readonly expiresInMs: number | null;
  /** The whole answer, for carriers that send more (an id token, a user id). */
  readonly body: Json;
}

/**
 * One OAuth token request. Only the carrier's explicit refusal is a sign-in problem
 * (`SignInRejectedError`); any other status, a network error included, stays a transient failure
 * that never asks the user to sign in again. A 200 without `access_token` is unexpected.
 */
export async function oauthToken(
  http: ProviderHttp,
  url: URL,
  request: OAuthTokenRequest,
): Promise<OAuthTokens> {
  const response = await http.request(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      ...(request.json === true ? { "content-type": "application/json" } : {}),
      ...request.headers,
    },
    body:
      request.json === true ? JSON.stringify(request.grant) : new URLSearchParams(request.grant),
  });
  if (request.refused?.includes(response.status) === true || isOAuthRefusal(response)) {
    throw new SignInRejectedError(
      request.refusedMessage ?? `${request.carrier} refused the sign-in.`,
    );
  }
  if (response.status !== 200) {
    throw new TransientError(`${request.carrier} answered HTTP ${response.status}.`);
  }
  const body = readObject(response, request.carrier);
  const accessToken = text(body["access_token"]);
  if (accessToken === null) {
    throw new UnexpectedResponseError(`${request.carrier} answered without an access token.`);
  }
  const expiresIn = num(body["expires_in"]);
  return {
    accessToken,
    refreshToken: text(body["refresh_token"]),
    expiresInMs: expiresIn === null ? null : expiresIn * 1000,
    body,
  };
}

/** A short, one-way digest of what a session was made from (a refresh token, a client id). */
export function bindingOf(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/**
 * The connection's stored session, bound to the sign-in it was made from. It is stored as
 * `{ base, ...value }` where `base` is `bindingOf(signedInWith)`: after the user signs in again
 * (a new refresh token, another API key), the old session no longer loads and the provider starts
 * from the new sign-in instead of renewing a stale one.
 */
export class BoundSession<T extends object> {
  readonly base: string;

  constructor(
    private readonly store: SessionStore,
    private readonly schema: z.ZodType<T>,
    signedInWith: string,
  ) {
    this.base = bindingOf(signedInWith);
  }

  /** The stored value when it belongs to this sign-in and fits the schema, else null. */
  load(): T | null {
    const stored = this.store.load();
    if (typeof stored !== "object" || stored === null || !("base" in stored)) {
      return null;
    }
    if (stored.base !== this.base) {
      return null;
    }
    const parsed = this.schema.safeParse(stored);
    return parsed.success ? parsed.data : null;
  }

  save(value: T): Promise<void> {
    return this.store.save({ ...value, base: this.base });
  }
}
