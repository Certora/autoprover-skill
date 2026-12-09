import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
}

export interface Note {
  id: string;
  ownerId: string;
  title: string;
  body: string;
  updatedAt: number;
}

export class Store {
  private users = new Map<string, User>();
  private usersByEmail = new Map<string, string>();
  private sessions = new Map<string, string>();
  private notes = new Map<string, Note>();

  createUser(email: string, password: string): User | undefined {
    if (this.usersByEmail.has(email)) return undefined;
    const salt = randomBytes(16).toString("hex");
    const user: User = {
      id: randomUUID(),
      email,
      salt,
      passwordHash: scryptSync(password, salt, 32).toString("hex"),
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(email, user.id);
    return user;
  }

  checkPassword(email: string, password: string): User | undefined {
    const id = this.usersByEmail.get(email);
    const user = id ? this.users.get(id) : undefined;
    if (!user) return undefined;
    const given = scryptSync(password, user.salt, 32);
    const stored = Buffer.from(user.passwordHash, "hex");
    return timingSafeEqual(given, stored) ? user : undefined;
  }

  openSession(userId: string): string {
    const token = randomBytes(24).toString("hex");
    this.sessions.set(token, userId);
    return token;
  }

  closeSession(token: string): void {
    this.sessions.delete(token);
  }

  userForToken(token: string): User | undefined {
    const id = this.sessions.get(token);
    return id ? this.users.get(id) : undefined;
  }

  insertNote(ownerId: string, title: string, body: string): Note {
    const note: Note = { id: randomUUID(), ownerId, title, body, updatedAt: Date.now() };
    this.notes.set(note.id, note);
    return note;
  }

  getNote(id: string): Note | undefined {
    return this.notes.get(id);
  }

  notesOf(ownerId: string): Note[] {
    return [...this.notes.values()].filter((n) => n.ownerId === ownerId);
  }

  saveNote(note: Note): void {
    this.notes.set(note.id, { ...note, updatedAt: Date.now() });
  }

  deleteNote(id: string): void {
    this.notes.delete(id);
  }
}
