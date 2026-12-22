#!/usr/bin/env node
/**
 * Build IncidentX-v<version>.zip from the repository, excluding dependencies, build caches,
 * local secrets, runtime uploads and test artifacts.
 *
 * The archive is written in pure Node.js so it works the same on Windows, macOS and Linux.
 * Entry names always use forward slashes (ZIP specification) and text files have UTF-8 names.
 * The Docker entrypoint keeps its executable Unix mode when extracted on Linux/macOS.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
const zipName = `IncidentX-v${version}.zip`;
const zipPath = path.join(root, zipName);
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'incidentx-release-'));

const EXCLUDED_DIRS = new Set(['node_modules', '.next', 'dist', '.git', '.freebuff', 'uploads', '.tmp-uploads', 'playwright-report', 'test-results', 'blob-report', 'coverage', 'release']);
const EXCLUDED_FILES = new Set(['.env', '.env.local', '.DS_Store', 'Thumbs.db', 'next-env.d.ts', 'tsconfig.tsbuildinfo']);
const isExcludedFile = (name) => EXCLUDED_FILES.has(name) || /^IncidentX-v.*\.zip$/i.test(name) || /\.log$/i.test(name) || /\.tsbuildinfo$/i.test(name);

function copyFiltered(sourceDir, targetDir, relative = '') {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      copyFiltered(path.join(sourceDir, entry.name), path.join(targetDir, entry.name), rel);
    } else if (entry.isFile()) {
      if (isExcludedFile(entry.name)) continue;
      if (/\.env\.(local|production|development)$/i.test(entry.name)) continue;
      fs.copyFileSync(path.join(sourceDir, entry.name), path.join(targetDir, entry.name));
    }
  }
}

function collectFiles(directory, relative = '') {
  const files = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(full, rel));
    else if (entry.isFile()) files.push({ name: rel.replace(/\\/g, '/'), full });
  }
  return files;
}

// ----- Minimal ZIP writer (deflate, UTF-8 names, Unix modes, forward slashes) -----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const data = fs.readFileSync(file.full);
    const nameBuffer = Buffer.from(file.name, 'utf8');
    const stat = fs.statSync(file.full);
    const { dosTime, dosDate } = dosDateTime(stat.mtime);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(data);
    const mode = file.name.endsWith('/docker-entrypoint.sh') || file.name.endsWith('.sh') ? 0o100755 : 0o100644;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed to extract
    local.writeUInt16LE(0x0800, 6); // UTF-8 file names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // made by: Unix, version 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + payload.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function readZipEntryNames(buffer) {
  // Locate the end-of-central-directory record and walk the central directory.
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error('ZIP verification failed: end-of-central-directory record not found');
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let pointer = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) throw new Error('ZIP verification failed: invalid central directory entry');
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    names.push(buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8'));
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

try {
  console.log(`Staging IncidentX v${version} from ${root}...`);
  copyFiltered(root, stage);

  // Never ship real environment files; keep templates only.
  for (const dir of ['', 'backend', 'frontend']) {
    for (const candidate of ['.env', '.env.local']) {
      fs.rmSync(path.join(stage, dir, candidate), { force: true });
    }
  }

  const files = collectFiles(stage);
  const zipBuffer = buildZip(files);
  fs.writeFileSync(zipPath, zipBuffer);

  // Verify archive structure, entry naming, exclusions, and required files.
  const entries = readZipEntryNames(zipBuffer);
  if (entries.length !== files.length) throw new Error('ZIP verification failed: entry count mismatch');
  const badSeparators = entries.filter((entry) => entry.includes('\\'));
  if (badSeparators.length) throw new Error(`ZIP verification failed: non-portable entry names: ${badSeparators.slice(0, 5).join(', ')}`);

  const forbidden = entries.filter((entry) => /(^|\/)(node_modules|\.next|dist|\.git)(\/|$)/.test(entry) || /(^|\/)\.env$/.test(entry) || /\.zip$/i.test(entry) || /\.log$/i.test(entry));
  if (forbidden.length) throw new Error(`Release archive contains excluded entries: ${forbidden.slice(0, 5).join(', ')}`);

  const required = [
    'README.md',
    'CHANGELOG.md',
    'VERSION',
    'docker-compose.yml',
    '.env.example',
    'backend/prisma/schema.prisma',
    'backend/prisma/migrations/20261215000000_init/migration.sql',
    'backend/prisma/seed.ts',
    'backend/package-lock.json',
    'frontend/package-lock.json',
    'backend/tests/unit.test.ts',
    'backend/tests/integration.test.ts',
    'e2e/incidentx.spec.ts',
    'scripts/send-sample-alert.js',
    'scripts/smoke-test.js',
    'scripts/make-release.js',
    'docs/ARCHITECTURE.md',
    'docs/API.md',
    'docs/TESTING.md',
    'docs/DEMO.md',
    'docs/SECURITY.md',
    'docs/FINAL_SUMMARY.md',
  ];
  for (const file of required) {
    if (!entries.includes(file)) throw new Error(`Release archive is missing required file: ${file}`);
  }

  const sizeMb = (zipBuffer.length / (1024 * 1024)).toFixed(2);
  console.log(`Created ${zipPath}`);
  console.log(`Archive entries: ${entries.length}; size: ${sizeMb} MB; verified: forward-slash entry names, no node_modules, build output, .env files, logs, or nested archives.`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
