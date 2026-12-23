// One JSON file per room plus a folder of photos. Nothing else to run.
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOM_VERSION, type Room } from './room.ts';

export const PHOTO_NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export class Store {
  readonly rooms = new Map<string, Room>();
  readonly uploads: string;
  private roomDir: string;
  private dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(dataDir: string) {
    this.roomDir = join(dataDir, 'rooms');
    this.uploads = join(dataDir, 'uploads');
    mkdirSync(this.roomDir, { recursive: true });
    mkdirSync(this.uploads, { recursive: true });
    for (const file of readdirSync(this.roomDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const room = JSON.parse(readFileSync(join(this.roomDir, file), 'utf8')) as Room;
        if (room.version !== ROOM_VERSION) continue;
        this.rooms.set(room.code, room);
      } catch (err) {
        console.error(`Skipping unreadable room file ${file}:`, err);
      }
    }
  }

  save(code: string) {
    this.dirty.add(code);
    this.timer ??= setTimeout(() => this.flush(), 200);
  }

  close() {
    this.closed = true;
    this.flush();
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const code of this.dirty) {
      const room = this.rooms.get(code);
      if (!room) {
        this.dirty.delete(code);
        continue;
      }
      const file = join(this.roomDir, `${code}.json`);
      try {
        // On disk for real before it replaces the old copy, so a power cut leaves one or the other.
        const out = openSync(`${file}.tmp`, 'w');
        try {
          writeFileSync(out, JSON.stringify(room));
          fsyncSync(out);
        } finally {
          closeSync(out);
        }
        renameSync(`${file}.tmp`, file);
        this.dirty.delete(code);
      } catch (err) {
        console.error(`Could not save room ${code}, trying again shortly:`, err);
      }
    }
    // Something else had the file open, or the disk is full: keep trying.
    if (this.dirty.size && !this.closed) this.timer = setTimeout(() => this.flush(), 2000);
  }

  savePhoto(data: Buffer): string | null {
    const ext =
      data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg'
      : data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png'
      : data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP' ? 'webp'
      : null;
    if (!ext) return null;
    const name = `${randomBytes(16).toString('hex')}.${ext}`;
    writeFileSync(join(this.uploads, name), data);
    return name;
  }

  deletePhoto(name: string | null) {
    if (name && PHOTO_NAME.test(name)) rmSync(join(this.uploads, name), { force: true });
  }

  /** Shows are kept until their host deletes them. This is the only thing that removes one. */
  delete(room: Room) {
    const photos = [...room.stories, ...Object.values(room.show?.clues ?? {})].map((s) => s.photo);
    for (const photo of new Set(photos)) this.deletePhoto(photo);
    this.rooms.delete(room.code);
    this.dirty.delete(room.code);
    rmSync(join(this.roomDir, `${room.code}.json`), { force: true });
  }
}
