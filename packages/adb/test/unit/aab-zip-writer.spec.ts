import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';

import {fs, tempDir, zip} from '@appium/support';

import {ZipWriter} from '../../lib/aab/zip-writer.js';

interface Parsed {
  name: string;
  method: number;
  size: number;
  compressedSize: number;
  dataOffset: number;
}

/** Parses the central directory and the local headers of the given archive. */
function parseZip(buf: Buffer): Parsed[] {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const result: Parsed[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const nameLength = buf.readUInt16LE(pos + 28);
    const extraLength = buf.readUInt16LE(pos + 30);
    const commentLength = buf.readUInt16LE(pos + 32);
    const local = buf.readUInt32LE(pos + 42);
    result.push({
      name: buf.toString('utf8', pos + 46, pos + 46 + nameLength),
      method: buf.readUInt16LE(pos + 10),
      compressedSize: buf.readUInt32LE(pos + 20),
      size: buf.readUInt32LE(pos + 24),
      dataOffset: local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28),
    });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return result;
}

describe('aab ZipWriter', function () {
  let tmpRoot: string;

  before(async function () {
    tmpRoot = await tempDir.openDir();
  });

  after(async function () {
    await fs.rimraf(tmpRoot);
  });

  it('writes stored and deflated entries that can be extracted back', async function () {
    const text = Buffer.from('hello world '.repeat(500));
    const random = crypto.randomBytes(4096);
    const src = path.join(tmpRoot, 'src.bin');
    await fs.writeFile(src, random);
    const dst = path.join(tmpRoot, 'a.zip');
    const writer = new ZipWriter(dst);
    await writer.addBuffer('dir/text.txt', text, {compress: {level: 9}});
    await writer.addFile('stored.bin', src, {compress: false});
    await writer.addBuffer('empty', Buffer.alloc(0), {compress: {level: 6}});
    await writer.finish();

    const parsed = parseZip(await readFile(dst));
    assert.deepEqual(
      parsed.map((e) => [e.name, e.method]),
      [
        ['dir/text.txt', 8],
        ['stored.bin', 0],
        ['empty', 0],
      ],
    );
    assert.ok(parsed[0].compressedSize < parsed[0].size);

    const out = path.join(tmpRoot, 'a-out');
    await zip.extractAllTo(dst, out);
    assert.deepEqual(await readFile(path.join(out, 'dir', 'text.txt')), text);
    assert.deepEqual(await readFile(path.join(out, 'stored.bin')), random);
  });

  it('keeps the entry stored if the compression does not pay off', async function () {
    const dst = path.join(tmpRoot, 'keep.zip');
    const writer = new ZipWriter(dst);
    const data = Buffer.from('abc'.repeat(100));
    await writer.addBuffer('kept', data, {compress: {level: 6, keep: (c, s) => c < s}});
    await writer.addBuffer('dropped', data, {compress: {level: 6, keep: () => false}});
    await writer.finish();
    assert.deepEqual(
      parseZip(await readFile(dst)).map((e) => [e.name, e.method]),
      [
        ['kept', 8],
        ['dropped', 0],
      ],
    );
  });

  it('aligns the data of stored entries only', async function () {
    const dst = path.join(tmpRoot, 'aligned.zip');
    const writer = new ZipWriter(dst);
    await writer.addBuffer('a.txt', Buffer.from('x'), {compress: false, align: 4});
    await writer.addBuffer('lib/arm64-v8a/libfoo.so', Buffer.alloc(100, 1), {compress: false, align: 4096});
    await writer.addBuffer('odd-name-1', Buffer.from('y'), {compress: false, align: 4});
    await writer.addBuffer('deflated', Buffer.from('z'.repeat(1000)), {compress: {level: 6}, align: 4096});
    await writer.finish();
    const parsed = parseZip(await readFile(dst));
    assert.equal(parsed[0].dataOffset % 4, 0);
    assert.equal(parsed[1].dataOffset % 4096, 0);
    assert.equal(parsed[2].dataOffset % 4, 0);
    assert.equal(parsed[3].method, 8);
  });

  it('aligns the data to 64 KiB within the limit of the extra field', async function () {
    const dst = path.join(tmpRoot, 'aligned-64k.zip');
    const writer = new ZipWriter(dst);
    await writer.addBuffer('a', Buffer.alloc(10), {compress: false});
    await writer.addBuffer('b.so', Buffer.alloc(10), {compress: false, align: 65536});
    await writer.addBuffer('c', Buffer.alloc(10), {compress: false});
    await writer.addBuffer('d.so', Buffer.alloc(10), {compress: false, align: 65536});
    await writer.finish();
    const parsed = parseZip(await readFile(dst));
    assert.equal(parsed[1].dataOffset % 65536, 0);
    assert.equal(parsed[3].dataOffset % 65536, 0);
  });

  it('fails if the 64 KiB padding does not fit the extra field', async function () {
    const writer = new ZipWriter(path.join(tmpRoot, 'unaligned-64k.zip'));
    // The next entry has to be padded by 3 bytes, which is below the minimal extra field
    await writer.addBuffer('a', Buffer.alloc(65536 - 3 - 62), {compress: false});
    await assert.rejects(writer.addBuffer('b', Buffer.alloc(1), {compress: false, align: 65536}), /does not fit/);
    writer.destroy();
  });

  it('is reproducible', async function () {
    const build = async (name: string) => {
      const dst = path.join(tmpRoot, name);
      const writer = new ZipWriter(dst);
      await writer.addBuffer('x', Buffer.from('1'.repeat(200)), {compress: {level: 9}});
      await writer.finish();
      return await readFile(dst);
    };
    assert.deepEqual(await build('r1.zip'), await build('r2.zip'));
  });

  it('rejects duplicate entries', async function () {
    const writer = new ZipWriter(path.join(tmpRoot, 'dup.zip'));
    await writer.addBuffer('x', Buffer.from('1'), {compress: false});
    await assert.rejects(writer.addBuffer('x', Buffer.from('2'), {compress: false}), /Duplicate zip entry/);
    writer.destroy();
  });
});
