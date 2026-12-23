// One JSON file per room plus a folder of photos. Nothing else to run.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
        for (const p of room.players) p.online = false;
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

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const code of this.dirty) {
      const room = this.rooms.get(code);
      if (!room) continue;
      const file = join(this.roomDir, `${code}.json`);
      try {
        writeFileSync(`${file}.tmp`, JSON.stringify(room));
        renameSync(`${file}.tmp`, file);
      } catch (err) {
        console.error(`Could not save room ${code}:`, err);
      }
    }
    this.dirty.clear();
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
