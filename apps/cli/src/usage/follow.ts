import { open, readFile, stat } from 'node:fs/promises';
import * as zlib from 'node:zlib';

/** What a stat says of a file that matters here. */
export interface FileStat {
  size: number;
  mtimeMs: number;
}

/**
 * Follows JSONL files line by line, remembering how far each has been read,
 * so reading one again only reads what was appended since. A line split
 * across two reads (even mid-character) is held until it ends. A file that
 * shrank was rewritten, and is read again from the start.
 *
 * Agents' usage logs are append-only JSONL, so every usage reader shares
 * this; what a line means is the harness adapter's business. A `.zst` file
 * (Codex compresses a finished session's rollout) is read whole, once: it is
 * never appended to.
 */

/** Node's zstd, where this Node has it (22.15 and later): older ones skip `.zst` files. */
const zstd = (zlib as unknown as { zstdDecompressSync?: (buf: Buffer) => Buffer })
  .zstdDecompressSync;

/** Read this much of a file at a time. */
const CHUNK = 4 * 1024 * 1024;
const EMPTY = Buffer.alloc(0);
/** How many bytes before a kept place are kept with it, to tell the file is still the one read. */
const TAIL = 64;

interface Followed {
  /** Bytes read so far. */
  offset: number;
  /** A line not yet ended, as bytes: it may end mid-character. */
  rest: Buffer;
  /** The last bytes of the lines read whole (up to `TAIL` of them). */
  tail: Buffer;
  /** The file's modified time when last looked at. */
  mtimeMs: number;
  /** Picked up from a kept place: check `tail` is still there before reading on. */
  verify?: boolean;
}

/**
 * How far a file was read, kept across restarts: the end of its last whole
 * line, the bytes just before it (base64), so a file rewritten since is told
 * apart from one only appended to, and its modified time then: a file the
 * same size and time as when it was read is trusted unread.
 */
export interface FollowedPlace {
  path: string;
  offset: number;
  tail: string;
  mtimeMs: number;
}

export class JsonlFollower {
  private files = new Map<string, Followed>();

  /** Whether a file has been followed before. */
  has(path: string): boolean {
    return this.files.has(path);
  }

  /** Every file's place, up to its last whole line. */
  places(): FollowedPlace[] {
    return [...this.files.keys()].flatMap((path) => this.place(path) ?? []);
  }

  /** A file's place, if it has been followed. */
  place(path: string): FollowedPlace | undefined {
    const f = this.files.get(path);
    return f
      ? {
          path,
          offset: f.offset - f.rest.length,
          tail: f.tail.toString('base64'),
          mtimeMs: f.mtimeMs,
        }
      : undefined;
  }

  /** When a followed file last changed, as last seen; undefined for one never followed. */
  changedAt(path: string): number | undefined {
    return this.files.get(path)?.mtimeMs;
  }

  /** Whether following a file that stats as `st` now would read anything (or check anything). */
  pending(path: string, st: FileStat): boolean {
    const f = this.files.get(path);
    if (!f) {
      return st.size > 0;
    }
    return f.verify ? !(st.size === f.offset && st.mtimeMs === f.mtimeMs) : st.size !== f.offset;
  }

  /** Read a file again from its start next time. */
  rewind(path: string): void {
    const f = this.files.get(path);
    if (f) {
      reset(f);
      f.verify = false;
    }
  }

  /** Every byte read so far, of whole lines: it grows whenever anything new is read. */
  get read(): number {
    let total = 0;
    for (const f of this.files.values()) {
      total += f.offset - f.rest.length;
    }
    return total;
  }

  /** Every file followed so far. */
  paths(): string[] {
    return [...this.files.keys()];
  }

  /** Stop following a file (gone): if it comes back, it is read from the start. */
  forget(path: string): void {
    this.files.delete(path);
  }

  /** Carry on from places kept before; a file whose kept tail is gone is read again from the start. */
  restore(places: readonly FollowedPlace[]): void {
    for (const place of places) {
      if (Number.isInteger(place.offset) && place.offset > 0) {
        const tail = Buffer.from(place.tail, 'base64');
        const mtimeMs = Number.isFinite(place.mtimeMs) ? place.mtimeMs : 0;
        this.files.set(place.path, {
          offset: place.offset,
          rest: EMPTY,
          tail,
          mtimeMs,
          verify: true,
        });
      }
    }
  }

  /**
   * Hand every complete line appended to `path` since the last call to
   * `onLine`. A file read before that has since shrunk or been rewritten is
   * read again from the start, and `onRestart` is told first, so what was
   * read from it can be forgotten. `known`: the file's stat, when the caller
   * has just taken it. Never throws.
   */
  async follow(
    path: string,
    onLine: (line: string) => void,
    onRestart?: () => void,
    known?: FileStat
  ): Promise<void> {
    let followed = this.files.get(path);
    if (!followed) {
      followed = { offset: 0, rest: EMPTY, tail: EMPTY, mtimeMs: 0 };
      this.files.set(path, followed);
    }
    let st: FileStat;
    try {
      st = known ?? (await stat(path));
    } catch {
      return;
    }
    const size = st.size;
    if (followed.verify && size === followed.offset && st.mtimeMs === followed.mtimeMs) {
      // Untouched since it was read (same size, same time): trusted, not opened.
      followed.verify = false;
      return;
    }
    followed.mtimeMs = st.mtimeMs;
    if (size < followed.offset) {
      reset(followed);
      onRestart?.();
    }
    if (size === followed.offset && !followed.verify) {
      return;
    }
    if (path.endsWith('.zst')) {
      await this.followCompressed(path, followed, size, onLine, onRestart);
      return;
    }
    let handle;
    try {
      handle = await open(path, 'r');
    } catch {
      return;
    }
    try {
      if (followed.verify) {
        followed.verify = false;
        const want = followed.tail;
        const got = Buffer.alloc(want.length);
        const at = followed.offset - want.length;
        const { bytesRead } =
          at >= 0 ? await handle.read(got, 0, want.length, at) : { bytesRead: -1 };
        if (bytesRead !== want.length || !got.equals(want)) {
          // Not the file that was read: rewritten since. Read it all again.
          reset(followed);
          onRestart?.();
        }
      }
      const buf = Buffer.alloc(Math.min(CHUNK, size - followed.offset));
      while (followed.offset < size) {
        const { bytesRead } = await handle.read(buf, 0, buf.length, followed.offset);
        if (bytesRead === 0) {
          break;
        }
        followed.offset += bytesRead;
        const bytes = Buffer.concat([followed.rest, buf.subarray(0, bytesRead)]);
        const end = bytes.lastIndexOf(0x0a);
        // Copied, not sliced: the read buffer is reused for the next chunk.
        followed.rest = Buffer.from(bytes.subarray(end + 1));
        if (end >= 0) {
          const whole =
            end + 1 >= TAIL
              ? bytes.subarray(end + 1 - TAIL, end + 1)
              : Buffer.concat([followed.tail, bytes.subarray(0, end + 1)]);
          followed.tail = Buffer.from(whole.subarray(Math.max(0, whole.length - TAIL)));
          for (const line of bytes.toString('utf8', 0, end).split('\n')) {
            onLine(line);
          }
        }
      }
    } catch {
      // A file that vanished mid-read: whatever was read stays read.
    } finally {
      await handle.close();
    }
  }

  /** A compressed file, read whole: again from the start if it changed at all. */
  private async followCompressed(
    path: string,
    followed: Followed,
    size: number,
    onLine: (line: string) => void,
    onRestart?: () => void
  ): Promise<void> {
    followed.verify = false;
    if (followed.offset > 0) {
      reset(followed);
      onRestart?.();
    }
    let text: string;
    try {
      const raw = await readFile(path);
      text = zstd ? zstd(raw).toString('utf8') : '';
      followed.tail = Buffer.from(raw.subarray(Math.max(0, raw.length - TAIL)));
    } catch {
      // Unreadable, or not zstd after all: left as read, so it is not tried again until it changes.
      text = '';
    }
    followed.offset = size;
    for (const line of text.split('\n')) {
      if (line) {
        onLine(line);
      }
    }
  }
}

function reset(followed: Followed): void {
  followed.offset = 0;
  followed.rest = EMPTY;
  followed.tail = EMPTY;
}
