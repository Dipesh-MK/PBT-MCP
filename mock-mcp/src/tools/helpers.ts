import { z } from 'zod';
import { config } from '../config.js';
import type { ToolDefinition } from './types.js';

export const addressSchema = z.object({
  address1: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  countryCode: z.string().optional(),
});

export const mediaDetailsSchema = z.record(z.unknown()).nullable().optional();

export function defineTool<TShape extends z.ZodRawShape>(def: ToolDefinition<TShape>): ToolDefinition {
  return def as unknown as ToolDefinition;
}

export const isDefaultAlias = (val: unknown): boolean => {
  if (val === undefined || val === null) return true;
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (!s) return true;
  return /^(<[^>]+>|\{[^}]+\}|\[[^\]]+\]|null|none|n\/a|default|default[-_ ]?(account|orgunit|org|group)?([-_ ]?id)?|my[-_ ]?(account|orgunit|org|group)([-_ ]?id)?|your[-_ ]?(account|orgunit|org|group)([-_ ]?id)?)$/i.test(
    s
  );
};

export function resolveAccountId(arg: string | undefined, fallback: string | null): string {
  const id = !isDefaultAlias(arg) ? arg!.trim() : fallback || config.defaults.accountId;
  if (!id) throw new Error('accountId is required (pass it explicitly or set a default accountId on the tenant).');
  return id;
}

export function resolveOrgunitId(arg: string | undefined, fallback: string | null): string {
  const id = !isDefaultAlias(arg) ? arg!.trim() : fallback || config.defaults.orgunitId;
  if (!id) throw new Error('orgunitId is required (pass it explicitly or set a default orgunitId on the tenant).');
  return id;
}

export function resolveGroupId(arg: string | undefined, fallback: string | null): string {
  const id = !isDefaultAlias(arg) ? arg!.trim() : fallback || config.defaults.groupId;
  if (!id) throw new Error('groupId is required (pass it explicitly or set a default groupId on the tenant).');
  return id;
}

export function dryRunPreview(action: string, request: Record<string, unknown>, extra?: Record<string, unknown>) {
  return {
    dryRun: true,
    executed: false,
    action,
    wouldSend: request,
    ...(extra || {}),
    note: 'Dry run enabled — no change was sent to PBT and no message credits were charged.',
  };
}

export function validateTwoMonthWindow(fromDate: string, toDate: string) {
  const from = new Date(fromDate);
  const to = new Date(toDate);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error('fromDate and toDate must be valid YYYY-MM-DD dates.');
  }
  if (to < from) {
    throw new Error('toDate must be on or after fromDate.');
  }
  const diffDays = (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24);
  if (diffDays > 62) {
    throw new Error(
      `PBT report window cannot exceed 2 months (approx. 62 days). Requested span is ${Math.ceil(diffDays)} days.`
    );
  }
}

export function validateMediaSizeIfBase64(base64: string | undefined, usedForWhatsapp: boolean) {
  if (!base64) return;
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (usedForWhatsapp && approxBytes > config.maxMediaBytesWhatsApp) {
    throw new Error(`WhatsApp media exceeds PBT 15 MB limit (~${Math.round(approxBytes / 1024)} KB).`);
  }
  if (!usedForWhatsapp && approxBytes > config.maxMediaBytesUS) {
    throw new Error(`MMS media exceeds PBT US 950 KB limit (~${Math.round(approxBytes / 1024)} KB). Canada limit is 750 KB.`);
  }
}
