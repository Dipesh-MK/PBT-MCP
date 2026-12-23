import fs from 'node:fs';
import path from 'node:path';
import { config, PBT_ENVIRONMENTS, type PbtEnvironmentMode } from '../config.js';
import { explainPbtCode } from './codes.js';
import type { TenantRecord } from '../tools/types.js';

export interface PbtRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | string[] | undefined>;
  body?: unknown;
  formFile?: {
    fieldName: string;
    filePath?: string;
    fileContentBase64?: string;
    fileName?: string;
    mimeType?: string;
  };
}

export interface PbtClient {
  readonly mode: PbtEnvironmentMode;
  request<T = unknown>(options: PbtRequestOptions): Promise<T>;
}

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active += 1;
      return () => this.release();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve(() => this.release());
      });
    });
  }

  private release() {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();
const concurrencyLimiters = new Map<string, Semaphore>();

function getSemaphore(key: string): Semaphore {
  let sem = concurrencyLimiters.get(key);
  if (!sem) {
    sem = new Semaphore(config.maxConcurrentRequests);
    concurrencyLimiters.set(key, sem);
  }
  return sem;
}

export class PbtApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly appCode?: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'PbtApiError';
  }
}

export class RealPbtClient implements PbtClient {
  readonly mode: PbtEnvironmentMode;
  private readonly envUrls: { apiUrl: string; uiUrl: string; tokenUrl: string };

  constructor(
    private readonly tenantId: string,
    mode: PbtEnvironmentMode,
    private readonly clientId: string,
    private readonly clientSecret: string
  ) {
    this.mode = mode;
    this.envUrls = PBT_ENVIRONMENTS[mode];
  }

  private async getAccessToken(): Promise<string> {
    const cacheKey = `${this.tenantId}:${this.mode}:${this.clientId}`;
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 30_000) {
      return cached.accessToken;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const res = await fetch(this.envUrls.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new PbtApiError(
        `OAuth2 token request failed (${res.status}): ${text || res.statusText}`,
        res.status,
        'g.1401'
      );
    }

    const json = (await res.json()) as { access_token: string; expires_in?: number | string };
    const expiresInSec = Number(json.expires_in || 3600);
    tokenCache.set(cacheKey, {
      accessToken: json.access_token,
      expiresAt: Date.now() + expiresInSec * 1000,
    });
    return json.access_token;
  }

  async request<T = unknown>(options: PbtRequestOptions): Promise<T> {
    const release = await getSemaphore(`${this.tenantId}:${this.mode}`).acquire();
    try {
      const token = await this.getAccessToken();
      const url = new URL(options.path.startsWith('/') ? options.path : `/${options.path}`, this.envUrls.apiUrl);

      if (options.query) {
        for (const [k, v] of Object.entries(options.query)) {
          if (v === undefined || v === null || v === '') continue;
          if (Array.isArray(v)) {
            for (const item of v) url.searchParams.append(k, String(item));
          } else {
            url.searchParams.set(k, String(v));
          }
        }
      }

      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };

      let fetchBody: BodyInit | undefined;
      if (options.formFile) {
        const form = new FormData();
        let buffer: Buffer;
        let fileName = options.formFile.fileName || 'upload.bin';
        if (options.formFile.filePath) {
          buffer = fs.readFileSync(options.formFile.filePath);
          fileName = options.formFile.fileName || path.basename(options.formFile.filePath);
        } else if (options.formFile.fileContentBase64) {
          buffer = Buffer.from(options.formFile.fileContentBase64, 'base64');
        } else {
          throw new PbtApiError('Either filePath or fileContentBase64 must be provided for file uploads.', 400, 'ph.1005');
        }
        const blob = new Blob([new Uint8Array(buffer)], {
          type: options.formFile.mimeType || 'application/octet-stream',
        });
        form.append(options.formFile.fieldName, blob, fileName);
        fetchBody = form;
      } else if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        fetchBody = JSON.stringify(options.body);
      }

      const res = await fetch(url.toString(), {
        method: options.method,
        headers,
        body: fetchBody,
        signal: AbortSignal.timeout(30_000),
      });

      const rawText = await res.text();
      let parsed: unknown = rawText;
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        // leave raw text
      }

      if (!res.ok) {
        const obj = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
        const appCode = typeof obj.appCode === 'string' ? obj.appCode : undefined;
        const explanation = appCode ? explainPbtCode(appCode) : undefined;
        const msg =
          (typeof obj.message === 'string' && obj.message) ||
          (typeof obj.error === 'string' && obj.error) ||
          res.statusText ||
          `PBT API error (${res.status})`;
        throw new PbtApiError(
          explanation?.found && 'info' in explanation
            ? `${msg} [${appCode}: ${explanation.info && 'actionRequired' in explanation.info ? explanation.info.actionRequired : ''}]`
            : msg,
          res.status,
          appCode,
          parsed
        );
      }

      return parsed as T;
    } finally {
      release();
    }
  }
}

export function getPbtClientForTenant(tenant: TenantRecord): PbtClient {
  const mode: PbtEnvironmentMode = tenant.pbt_mode === 'production' ? 'production' : 'sandbox';
  const clientId = tenant.pbt_client_id || config.defaults.clientId;
  const clientSecret = tenant.pbt_client_secret || config.defaults.clientSecret;
  if (!clientId || !clientSecret) {
    throw new PbtApiError(
      `Missing PBT OAuth2 client_id / client_secret for "${tenant.name}". Set PBT_CLIENT_ID and PBT_CLIENT_SECRET in .env or configure them in the Admin Console.`,
      400,
      'g.1401'
    );
  }
  return new RealPbtClient(tenant.id, mode, clientId, clientSecret);
}

export function clearMockClientCache(_tenantId?: string) {
  // No mock clients in Live-only MCP server.
}
