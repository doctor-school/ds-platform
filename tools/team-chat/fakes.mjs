// tools/team-chat/fakes.mjs — in-process test doubles of the two services the
// team-chat tools talk to, analogous to the API's `FakeTelegramBotApi`
// (apps/api/src/materials/telegram/telegram-bot-api.fake.ts): each records its
// calls and answers from tables a test fills, so no test reaches the network.
// Contract parity with `clients.mjs`: the same method names and shapes.

import { TelegramError } from "./clients.mjs";

/** Telegram as the bot sees it: held updates, confirmed by a higher `offset`. */
export class FakeTelegram {
  constructor() {
    this.calls = [];
    /** Updates Telegram holds until a `getUpdates` with a higher offset. */
    this.pending = [];
    /** Errors the next calls throw, in order (a conflict, a 429, …). */
    this.failures = [];
    this.me = {
      id: 7_000_000_001,
      is_bot: true,
      username: "synthetic_test_bot",
    };
    this.files = new Map();
    this.downloads = new Map();
    /** One-shot error per method: the next call of that method throws it. */
    this.failAt = new Map();
    /** The id the next sent message gets. */
    this.nextMessageId = 1000;
  }

  push(...updates) {
    this.pending.push(...updates);
  }

  fail(method) {
    const next = this.failures.shift();
    if (next) throw next;
    const once = this.failAt.get(method);
    if (once) {
      this.failAt.delete(method);
      throw once;
    }
    return method;
  }

  /** Records a send and answers with the Message(s) Telegram would return. */
  send(method, params, count) {
    this.calls.push({ method, params });
    this.fail(method);
    const messages = Array.from({ length: count }, () => ({
      message_id: this.nextMessageId++,
      chat: { id: Number(params.chat_id) },
    }));
    return method === "sendMediaGroup" ? messages : messages[0];
  }

  async sendMessage(params) {
    return this.send("sendMessage", params, 1);
  }

  async sendPhoto(params) {
    return this.send("sendPhoto", params, 1);
  }

  async sendMediaGroup(params) {
    return this.send("sendMediaGroup", params, params.media.length);
  }

  /** Answers with one MessageId per forwarded message, as Telegram does. */
  async forwardMessages(params) {
    this.calls.push({ method: "forwardMessages", params });
    this.fail("forwardMessages");
    return params.message_ids.map(() => ({
      message_id: this.nextMessageId++,
    }));
  }

  async setMessageReaction(params) {
    this.calls.push({ method: "setMessageReaction", params });
    this.fail("setMessageReaction");
    return true;
  }

  async getUpdates(params) {
    this.calls.push({ method: "getUpdates", params });
    this.fail("getUpdates");
    if (params.offset !== undefined) {
      this.pending = this.pending.filter((u) => u.update_id >= params.offset);
    }
    return this.pending
      .slice(0, params.limit ?? 100)
      .map((u) => JSON.parse(JSON.stringify(u)));
  }

  async getMe() {
    this.calls.push({ method: "getMe" });
    this.fail("getMe");
    return this.me;
  }

  async getFile(fileId) {
    this.calls.push({ method: "getFile", fileId });
    this.fail("getFile");
    const file = this.files.get(fileId);
    if (!file)
      throw new TelegramError("getFile", 400, "Bad Request: wrong file_id");
    return file;
  }

  async download(filePath) {
    this.calls.push({ method: "download", filePath });
    const bytes = this.downloads.get(filePath);
    if (!bytes) throw new TelegramError("download", 404, "download failed");
    return bytes;
  }
}

/** The private desk repo's Issues, in memory. */
export class FakeDesk {
  constructor() {
    this.repo = "example-org/example-desk";
    this.calls = [];
    this.labels = new Set();
    this.issues = [];
    this.nextId = 1;
    /** Make the n-th (1-based) `createComment` of this fake throw. */
    this.failCommentAt = 0;
    this.commentCount = 0;
    /** One-shot hooks: `{ method, nth, fn }` runs `fn` before the n-th call. */
    this.hooks = [];
  }

  /**
   * Runs `fn` (once) just before the `nth` (1-based, counted from now) call of
   * `method` is answered — a second consumer interleaved at that point.
   */
  before(method, nth, fn) {
    const seen = this.calls.filter((c) => c.method === method).length;
    this.hooks.push({ method, at: seen + nth, fn });
  }

  async hook(method) {
    const count = this.calls.filter((c) => c.method === method).length;
    const i = this.hooks.findIndex(
      (h) => h.method === method && h.at === count,
    );
    if (i === -1) return;
    const [{ fn }] = this.hooks.splice(i, 1);
    await fn();
  }

  /** Seeds an Issue with existing comment bodies; returns its number. */
  seed(title, labels, bodies = []) {
    const number = this.issues.length + 1;
    this.issues.push({
      number,
      title,
      labels: [...labels],
      body: "",
      comments: bodies.map((body) => ({ id: this.nextId++, body })),
    });
    return number;
  }

  issue(title) {
    return this.issues.find((i) => i.title === title);
  }

  async ensureLabel(name) {
    this.calls.push({ method: "ensureLabel", name });
    this.labels.add(name);
  }

  async listIssues(label, { state = "all" } = {}) {
    this.calls.push({ method: "listIssues", label, state });
    await this.hook("listIssues");
    return this.issues
      .filter((i) => i.labels.includes(label))
      .filter((i) => state === "all" || (i.state ?? "open") === state)
      .map((i) => ({
        number: i.number,
        title: i.title,
        state: i.state ?? "open",
        body: i.body,
        labels: [...i.labels],
      }));
  }

  async closeIssue(number) {
    this.calls.push({ method: "closeIssue", number });
    await this.hook("closeIssue");
    this.issues.find((i) => i.number === number).state = "closed";
  }

  async getIssue(number) {
    this.calls.push({ method: "getIssue", number });
    const issue = this.issues.find((i) => i.number === number);
    if (!issue) {
      const err = new Error(`github GET /issues/${number}: 404 Not Found`);
      err.status = 404;
      throw err;
    }
    return {
      number,
      title: issue.title,
      state: issue.state ?? "open",
      body: issue.body,
      labels: [...issue.labels],
    };
  }

  async createIssue({ title, body, labels }) {
    this.calls.push({ method: "createIssue", title });
    await this.hook("createIssue");
    const number = this.seed(title, labels ?? []);
    this.issues.at(-1).body = body;
    return number;
  }

  async listComments(number) {
    this.calls.push({ method: "listComments", number });
    await this.hook("listComments");
    return this.issues
      .find((i) => i.number === number)
      .comments.map((c) => ({ ...c }));
  }

  async createComment(number, body) {
    this.calls.push({ method: "createComment", number });
    await this.hook("createComment");
    this.commentCount += 1;
    if (this.commentCount === this.failCommentAt) {
      const err = new Error("github POST comments: 502 Bad Gateway");
      err.status = 502;
      throw err;
    }
    const comment = { id: this.nextId++, body };
    this.issues.find((i) => i.number === number).comments.push(comment);
    return comment.id;
  }
}
