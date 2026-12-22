// One JSON file per room plus a folder of photos. Nothing else to run.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { sampleBoard } from '../shared/boardDoc.ts';
import { ROOM_VERSION, type Room } from './room.ts';

const ROOM_TTL_MS = 120 * 24 * 60 * 60 * 1000; // a semester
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
        for (const p of room.players) {
          p.online = false;
          p.team ??= null;
        }
        // Rooms saved before classic mode came back.
        room.mode ??= 'receipts';
        room.boardDoc ??= sampleBoard();
        room.teamNames ??= ['Pink', 'Blue', 'Lime', 'Gold'];
        room.quiz ??= null;
        room.settings.teams ??= 0;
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

  sweep(now = Date.now()) {
    for (const room of this.rooms.values()) {
      if (now - room.touchedAt < ROOM_TTL_MS || room.players.some((p) => p.online)) continue;
      for (const s of room.stories) this.deletePhoto(s.photo);
      this.rooms.delete(room.code);
      const file = join(this.roomDir, `${room.code}.json`);
      if (existsSync(file)) rmSync(file);
    }
  }
}
