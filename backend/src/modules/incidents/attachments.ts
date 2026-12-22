import { randomUUID } from 'crypto';
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import type { Response } from 'express';
import { env } from '../../config/env';
import { badRequest } from '../../utils/errors';

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_BYTES, files: 1, fields: 10 },
});

interface FileRule {
  canonicalExt: string;
  canonicalMime: string;
  acceptedMimes: string[];
  magic?: (buffer: Buffer) => boolean;
  text?: boolean;
}

const startsWithBytes = (buffer: Buffer, bytes: number[]) =>
  buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);

const RULES: Record<string, FileRule> = {
  '.png': {
    canonicalExt: '.png',
    canonicalMime: 'image/png',
    acceptedMimes: ['image/png'],
    magic: (b) => startsWithBytes(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  '.jpg': {
    canonicalExt: '.jpg',
    canonicalMime: 'image/jpeg',
    acceptedMimes: ['image/jpeg', 'image/jpg'],
    magic: (b) => startsWithBytes(b, [0xff, 0xd8, 0xff]),
  },
  '.jpeg': {
    canonicalExt: '.jpg',
    canonicalMime: 'image/jpeg',
    acceptedMimes: ['image/jpeg', 'image/jpg'],
    magic: (b) => startsWithBytes(b, [0xff, 0xd8, 0xff]),
  },
  '.webp': {
    canonicalExt: '.webp',
    canonicalMime: 'image/webp',
    acceptedMimes: ['image/webp'],
    magic: (b) => b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  '.gif': {
    canonicalExt: '.gif',
    canonicalMime: 'image/gif',
    acceptedMimes: ['image/gif'],
    magic: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('ascii')),
  },
  '.pdf': {
    canonicalExt: '.pdf',
    canonicalMime: 'application/pdf',
    acceptedMimes: ['application/pdf'],
    magic: (b) => startsWithBytes(b, [0x25, 0x50, 0x44, 0x46, 0x2d]),
  },
  '.txt': { canonicalExt: '.txt', canonicalMime: 'text/plain', acceptedMimes: ['text/plain'], text: true },
  '.log': {
    canonicalExt: '.log',
    canonicalMime: 'text/plain',
    acceptedMimes: ['text/plain', 'application/octet-stream', 'text/x-log'],
    text: true,
  },
  '.csv': {
    canonicalExt: '.csv',
    canonicalMime: 'text/csv',
    acceptedMimes: ['text/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream'],
    text: true,
  },
};

export const PREVIEWABLE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
]);

export function sanitizeOriginalName(name: string): string {
  const base = path
    .win32.basename(path.basename(name || 'attachment'))
    .split('')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .trim();
  return (base || 'attachment').slice(0, 200);
}

export function validateFileContent(originalName: string, declaredMime: string, buffer: Buffer): {
  canonicalMime: string;
  canonicalExt: string;
  safeName: string;
} {
  const safeName = sanitizeOriginalName(originalName);
  const ext = path.extname(safeName).toLowerCase();
  const rule = RULES[ext];
  if (!rule) throw badRequest('Unsupported file type. Allowed: PNG, JPG, WEBP, GIF, PDF, TXT, LOG, CSV.');
  if (buffer.length === 0) throw badRequest('The uploaded file is empty');
  if (buffer.length > env.MAX_UPLOAD_BYTES) throw badRequest('The uploaded file exceeds the size limit');

  const mime = (declaredMime || 'application/octet-stream').toLowerCase();
  if (!rule.acceptedMimes.includes(mime)) throw badRequest(`File content type "${mime}" does not match .${ext.slice(1)}`);
  if (rule.magic && !rule.magic(buffer)) throw badRequest('File signature does not match its extension');
  if (rule.text) {
    if (buffer.includes(0)) throw badRequest('Text files must not contain binary data');
    if (!isUtf8(buffer)) throw badRequest('Text files must be valid UTF-8');
  }
  return { canonicalMime: rule.canonicalMime, canonicalExt: rule.canonicalExt, safeName };
}

export async function persistUpload(buffer: Buffer, canonicalExt: string): Promise<string> {
  const uploadDir = path.resolve(env.UPLOAD_DIR);
  await fs.mkdir(uploadDir, { recursive: true });
  const storageName = `${randomUUID()}${canonicalExt}`;
  const fullPath = path.join(uploadDir, storageName);
  await fs.writeFile(fullPath, buffer, { flag: 'wx', mode: 0o600 });
  return storageName;
}

export async function removeStoredUpload(storageName: string): Promise<void> {
  if (!/^[a-f0-9-]{36}\.[a-z]{3,4}$/i.test(storageName)) return;
  try {
    await fs.unlink(path.join(path.resolve(env.UPLOAD_DIR), storageName));
  } catch {
    // Best-effort cleanup only. The authoritative failure is handled by the caller.
  }
}

export function resolveStoredPath(storageName: string): string {
  if (!/^[a-f0-9-]{36}\.[a-z]{3,4}$/i.test(storageName)) throw badRequest('Invalid attachment storage reference');
  const uploadDir = path.resolve(env.UPLOAD_DIR);
  const resolved = path.resolve(uploadDir, storageName);
  if (!resolved.startsWith(uploadDir + path.sep)) throw badRequest('Invalid attachment path');
  return resolved;
}

export function sendAttachment(
  res: Response,
  attachment: { originalName: string; storageName: string; mimeType: string; size: number },
  disposition: 'inline' | 'attachment',
) {
  const fullPath = resolveStoredPath(attachment.storageName);
  const safeAscii = attachment.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(attachment.originalName);
  res.setHeader('Content-Type', PREVIEWABLE_MIMES.has(attachment.mimeType) ? attachment.mimeType : 'application/octet-stream');
  res.setHeader('Content-Length', String(attachment.size));
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  if (attachment.mimeType !== 'application/pdf') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  }
  // dotfiles: 'allow' is safe here because the storage name is a validated UUID file inside the upload directory.
  return res.sendFile(fullPath, { dotfiles: 'allow' }, (error) => {
    if (error && !res.headersSent) {
      res.status(404).json({ success: false, error: { code: 'FILE_NOT_FOUND', message: 'Stored attachment file was not found' } });
    }
  });
}
