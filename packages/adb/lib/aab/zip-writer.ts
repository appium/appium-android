import {createReadStream, createWriteStream, type WriteStream} from 'node:fs';
import {readFile, rm, stat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import zlib from 'node:zlib';

import {tempDir} from '@appium/support';

const LOCAL_HEADER_SIZE = 30;
const MAX_IN_MEMORY_BYTES = 32 * 1024 * 1024;
const MAX_ZIP32 = 0xffffffff;
const MAX_ENTRIES = 0xffff;
// Fixed timestamp (1981-01-01 00:00) for reproducible output, like bundletool does
const DOS_TIME = 0;
const DOS_DATE = (1 << 9) | (1 << 5) | 1;
// zipalign's padding extra field id
const ALIGN_EXTRA_ID = 0xd935;
const MAX_EXTRA_LENGTH = 0xffff;
const UTF8_FLAG = 0x0800;

export interface AddFileOptions {
  /** `false` stores the content as is. Otherwise the deflate level is given. */
  compress: false | {level: number; keep?: (compressedSize: number, size: number) => boolean};
  /** The offset multiple of the stored data (ignored for compressed entries) */
  align?: number;
}

interface CentralEntry {
  name: Buffer;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

type Content = {buffer: Buffer} | {path: string};

/**
 * A minimal streaming ZIP writer with per-entry compression and alignment control
 * (neither `archiver` options exposed by `@appium/support` nor `zipalign` are needed).
 */
export class ZipWriter {
  private readonly out: WriteStream;
  private readonly entries: CentralEntry[] = [];
  private readonly names = new Set<string>();
  private position = 0;
  private failure: Error | undefined;

  constructor(dstPath: string) {
    this.out = createWriteStream(dstPath);
    this.out.on('error', (e) => {
      this.failure = e;
    });
  }

  /** Adds a file from the file system. */
  async addFile(name: string, srcPath: string, opts: AddFileOptions): Promise<void> {
    const {size} = await stat(srcPath);
    const content: Content = size <= MAX_IN_MEMORY_BYTES ? {buffer: await readFile(srcPath)} : {path: srcPath};
    await this.add(name, content, size, opts);
  }

  /** Adds an in-memory entry. */
  async addBuffer(name: string, buffer: Buffer, opts: AddFileOptions): Promise<void> {
    await this.add(name, {buffer}, buffer.length, opts);
  }

  /** Writes the central directory and closes the archive. */
  async finish(): Promise<void> {
    const cdOffset = this.position;
    for (const e of this.entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4); // version made by
      h.writeUInt16LE(e.method === 0 ? 10 : 20, 6);
      h.writeUInt16LE(UTF8_FLAG, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(DOS_TIME, 12);
      h.writeUInt16LE(DOS_DATE, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.compressedSize, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.offset, 42);
      await this.write(h);
      await this.write(e.name);
    }
    const cdSize = this.position - cdOffset;
    this.assertZip32(cdOffset + cdSize);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdOffset, 16);
    await this.write(end);
    await new Promise<void>((resolve, reject) => {
      this.out.end((e?: Error | null) => (e ? reject(e) : resolve()));
    });
  }

  /** Aborts writing and releases the file descriptor. */
  destroy(): void {
    this.out.destroy();
  }

  private async add(name: string, content: Content, size: number, opts: AddFileOptions): Promise<void> {
    if (this.names.has(name)) {
      throw new Error(`Duplicate zip entry '${name}'`);
    }
    if (this.entries.length >= MAX_ENTRIES) {
      throw new Error('ZIP64 archives are not supported');
    }
    this.names.add(name);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = await this.crc32(content);

    let tmpPath: string | undefined;
    try {
      let method = 0;
      let compressed: Content = content;
      let compressedSize = size;
      if (opts.compress && size > 0) {
        const candidate = await this.deflate(content, opts.compress.level);
        tmpPath = 'path' in candidate ? candidate.path : undefined;
        const candidateSize = 'buffer' in candidate ? candidate.buffer.length : (await stat(candidate.path)).size;
        if (!opts.compress.keep || opts.compress.keep(candidateSize, size)) {
          method = 8;
          compressed = candidate;
          compressedSize = candidateSize;
        }
      }
      this.assertZip32(this.position + LOCAL_HEADER_SIZE + nameBuf.length + compressedSize);

      const offset = this.position;
      const extra = method === 0 ? this.alignmentExtra(name, nameBuf.length, opts.align ?? 0) : Buffer.alloc(0);
      const h = Buffer.alloc(LOCAL_HEADER_SIZE);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(method === 0 ? 10 : 20, 4);
      h.writeUInt16LE(UTF8_FLAG, 6);
      h.writeUInt16LE(method, 8);
      h.writeUInt16LE(DOS_TIME, 10);
      h.writeUInt16LE(DOS_DATE, 12);
      h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(compressedSize, 18);
      h.writeUInt32LE(size, 22);
      h.writeUInt16LE(nameBuf.length, 26);
      h.writeUInt16LE(extra.length, 28);
      await this.write(h);
      await this.write(nameBuf);
      await this.write(extra);
      if ('buffer' in compressed) {
        await this.write(compressed.buffer);
      } else {
        for await (const chunk of createReadStream(compressed.path)) {
          await this.write(chunk as Buffer);
        }
      }
      this.entries.push({name: nameBuf, method, crc, compressedSize, size, offset});
    } finally {
      if (tmpPath) {
        await rm(tmpPath, {force: true});
      }
    }
  }

  private alignmentExtra(name: string, nameLength: number, align: number): Buffer {
    if (align <= 1) {
      return Buffer.alloc(0);
    }
    let pad = (align - ((this.position + LOCAL_HEADER_SIZE + nameLength) % align)) % align;
    if (!pad) {
      return Buffer.alloc(0);
    }
    // The extra field header is 4 bytes + 2 bytes of the alignment value
    while (pad < 6) {
      pad += align;
    }
    // Possible with 64 KiB only: the padding of 1-5 bytes needs one more page
    if (pad > MAX_EXTRA_LENGTH) {
      throw new Error(`Cannot align the entry '${name}' to ${align} bytes: the padding does not fit the extra field`);
    }
    const extra = Buffer.alloc(pad);
    extra.writeUInt16LE(ALIGN_EXTRA_ID, 0);
    extra.writeUInt16LE(pad - 4, 2);
    // Stored as 16 bits, so 64 KiB becomes 0
    extra.writeUInt16LE(align & 0xffff, 4);
    return extra;
  }

  private async crc32(content: Content): Promise<number> {
    if ('buffer' in content) {
      return zlib.crc32(content.buffer);
    }
    let crc = 0;
    for await (const chunk of createReadStream(content.path)) {
      crc = zlib.crc32(chunk as Buffer, crc);
    }
    return crc;
  }

  private async deflate(content: Content, level: number): Promise<Content> {
    if ('buffer' in content) {
      return {
        buffer: await new Promise<Buffer>((resolve, reject) =>
          zlib.deflateRaw(content.buffer, {level}, (e, result) => (e ? reject(e) : resolve(result))),
        ),
      };
    }
    const tmp = await tempDir.path({prefix: 'zip-deflate-', suffix: '.bin'});
    await pipeline(createReadStream(content.path), zlib.createDeflateRaw({level}), createWriteStream(tmp));
    return {path: tmp};
  }

  private assertZip32(end: number): void {
    if (end > MAX_ZIP32) {
      throw new Error('ZIP64 archives are not supported');
    }
  }

  private async write(chunk: Buffer): Promise<void> {
    if (this.failure) {
      throw this.failure;
    }
    if (!chunk.length) {
      return;
    }
    this.position += chunk.length;
    if (!this.out.write(chunk)) {
      await new Promise<void>((resolve, reject) => {
        const onError = (e: Error) => reject(e);
        this.out.once('error', onError);
        this.out.once('drain', () => {
          this.out.off('error', onError);
          resolve();
        });
      });
    }
  }
}
