/**
 * Client du serveur Servelly en ligne (E15, règle 8 : seul code autorisé à
 * joindre Internet, et seulement l'adresse du serveur Servelly).
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  cloudActivateResponseSchema,
  cloudRedeemResponseSchema,
  cloudSessionResponseSchema,
  cloudUpdateCheckResponseSchema,
  cloudUploadChangesResponseSchema,
  cloudZResponseSchema,
  type CloudActivateResponse,
  type CloudRedeemResponse,
  type CloudSessionResponse,
  type CloudUpdateInfo,
  type CloudZ,
  type CloudZResponse,
  type OwnerLoginRequest,
  type SignupRequest,
  type SyncChange,
} from '@restokasa/shared';
import type { z } from 'zod';
import {
  GZIP_CONTENT_TYPE,
  SIGNATURE_HEADER,
  STATION_HEADER,
  signBody,
  signingKeyOf,
} from './signing';

/**
 * Adresse provisoire : Nygma n'a pas encore de nom de domaine (2026-12-07).
 * À remplacer à la mise en ligne ; surchargeable par SERVELLY_CLOUD_URL.
 */
export const DEFAULT_CLOUD_URL = 'https://cloud.servelly.example';

export function cloudUrl(): string {
  return (process.env['SERVELLY_CLOUD_URL'] ?? DEFAULT_CLOUD_URL).replace(/\/+$/, '');
}

export type CloudFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | Uint8Array },
) => Promise<{ status: number; json(): Promise<unknown> }>;

const defaultFetch: CloudFetch = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

/** Erreur du serveur en ligne ; `CLOUD_UNREACHABLE` = pas d'Internet */
export class CloudError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/** Identité du poste activé, pour signer les envois */
export interface StationCredential {
  stationId: string;
  stationToken: string;
}

export interface CloudLink {
  readonly baseUrl: string;
  signup(input: SignupRequest): Promise<CloudSessionResponse>;
  login(input: OwnerLoginRequest): Promise<CloudSessionResponse>;
  activate(
    sessionToken: string,
    input: { establishmentId: string; stationLabel: string },
  ): Promise<CloudActivateResponse>;
  redeem(stationToken: string, code: string): Promise<CloudRedeemResponse>;
  /** E16 — un lot de changements (compressé, signé) */
  uploadChanges(
    cred: StationCredential,
    changes: SyncChange[],
  ): Promise<{ received: number; duplicates: number }>;
  /** E16 — le Z, après ses changements ; renvoie l'accusé */
  sendZ(cred: StationCredential, z: CloudZ): Promise<CloudZResponse>;
  /** Mise à jour par Internet : une version plus récente que `version` ? */
  checkUpdate(cred: StationCredential, version: string): Promise<CloudUpdateInfo | null>;
  /**
   * Télécharge le paquet ; sa taille et son empreinte sont comparées à
   * l'annonce (la signature est vérifiée à l'installation, comme sur clé USB).
   */
  downloadUpdate(cred: StationCredential, info: CloudUpdateInfo): Promise<Buffer>;
}

/** Téléchargement d'un fichier (corps binaire) */
export type CloudDownload = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; bytes(): Promise<Uint8Array> }>;

const defaultDownload: CloudDownload = async (url, init) => {
  // Connexions lentes : jusqu'à 30 minutes pour un paquet
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30 * 60_000) });
  return { status: res.status, bytes: async () => new Uint8Array(await res.arrayBuffer()) };
};

export function createCloudLink(
  options: { baseUrl?: string; fetch?: CloudFetch; download?: CloudDownload } = {},
): CloudLink {
  const baseUrl = (options.baseUrl ?? cloudUrl()).replace(/\/+$/, '');
  const doFetch = options.fetch ?? defaultFetch;

  async function send<T>(
    path: string,
    body: string | Uint8Array,
    headers: Record<string, string>,
    schema: z.ZodType<T>,
  ): Promise<T> {
    let res: { status: number; json(): Promise<unknown> };
    try {
      res = await doFetch(`${baseUrl}${path}`, { method: 'POST', headers, body });
    } catch {
      throw new CloudError(0, 'CLOUD_UNREACHABLE');
    }
    const json = await res.json().catch(() => null);
    if (res.status >= 400) {
      const code = (json as { error?: { code?: string } } | null)?.error?.code ?? 'CLOUD_ERROR';
      throw new CloudError(res.status, code);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new CloudError(502, 'CLOUD_BAD_RESPONSE');
    return parsed.data;
  }

  const call = <T>(path: string, body: unknown, schema: z.ZodType<T>, token?: string) =>
    send(
      path,
      JSON.stringify(body),
      {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      schema,
    );

  const signed = <T>(
    cred: StationCredential,
    path: string,
    body: string | Uint8Array,
    contentType: string,
    schema: z.ZodType<T>,
  ) =>
    send(
      path,
      body,
      {
        'content-type': contentType,
        [STATION_HEADER]: cred.stationId,
        [SIGNATURE_HEADER]: signBody(signingKeyOf(cred.stationToken), body),
      },
      schema,
    );

  return {
    baseUrl,
    signup: (input) => call('/v1/accounts', input, cloudSessionResponseSchema),
    login: (input) => call('/v1/sessions', input, cloudSessionResponseSchema),
    activate: (token, input) => call('/v1/activations', input, cloudActivateResponseSchema, token),
    redeem: (token, code) => call('/v1/coupons/redeem', { code }, cloudRedeemResponseSchema, token),
    uploadChanges: (cred, changes) =>
      signed(
        cred,
        '/v1/uploads/changes',
        gzipSync(JSON.stringify({ changes })),
        GZIP_CONTENT_TYPE,
        cloudUploadChangesResponseSchema,
      ),
    checkUpdate: async (cred, version) =>
      (
        await signed(
          cred,
          '/v1/uploads/update',
          JSON.stringify({ version }),
          'application/json',
          cloudUpdateCheckResponseSchema,
        )
      ).available,
    downloadUpdate: async (cred, info) => {
      const body = JSON.stringify({ version: info.version });
      let res: Awaited<ReturnType<CloudDownload>>;
      try {
        res = await (options.download ?? defaultDownload)(`${baseUrl}/v1/uploads/update/file`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [STATION_HEADER]: cred.stationId,
            [SIGNATURE_HEADER]: signBody(signingKeyOf(cred.stationToken), body),
          },
          body,
        });
      } catch {
        throw new CloudError(0, 'CLOUD_UNREACHABLE');
      }
      if (res.status >= 400) throw new CloudError(res.status, 'UPDATE_DOWNLOAD_FAILED');
      let data: Buffer;
      try {
        data = Buffer.from(await res.bytes());
      } catch {
        throw new CloudError(0, 'CLOUD_UNREACHABLE');
      }
      if (
        data.length !== info.size ||
        createHash('sha256').update(data).digest('hex') !== info.sha256
      )
        throw new CloudError(502, 'UPDATE_CORRUPTED');
      return data;
    },
    sendZ: (cred, zr) =>
      signed(cred, '/v1/uploads/z', JSON.stringify(zr), 'application/json', cloudZResponseSchema),
  };
}
