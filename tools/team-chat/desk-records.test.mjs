// tools/team-chat/desk-records.test.mjs — the record formats of the private
// team-chat desk (design 2026-12-10 §4.2). Synthetic values only: this repo is
// public, so no fixture carries real chat content.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  HISTORY_LOG_TITLE,
  LOG_LABEL,
  REQUEST_PREFIX,
  REQUEST_STATES,
  SENT_KINDS,
  buildHeader,
  buildSentRecord,
  dayLogTitle,
  formatMedia,
  isoSeconds,
  messageKey,
  parseHeader,
  parseLogComment,
  parseSentRecord,
  utcDay,
} from "./desk-records.mjs";

test("day log title is `log: YYYY-MM-DD` of the UTC day", () => {
  // 2026-12-10T23:30:00Z is still the 10th in UTC.
  const sec = Date.UTC(2026, 11, 10, 23, 30) / 1000;
  assert.equal(utcDay(sec), "2026-12-10");
  assert.equal(dayLogTitle("2026-12-10"), "log: 2026-12-10");
  assert.equal(HISTORY_LOG_TITLE, "log: history");
  assert.equal(LOG_LABEL, "log");
});

test("request states are the §4.2 labels", () => {
  assert.deepEqual(REQUEST_STATES, [
    "triage",
    "answered",
    "proposal",
    "declined",
    "accepted",
    "in-work",
    "awaiting-release",
  ]);
});

test("message key carries the edit date only for an edit", () => {
  assert.equal(messageKey({ chatId: -1001234, messageId: 7 }), "tg:-1001234:7");
  assert.equal(
    messageKey({ chatId: -1001234, messageId: 7, editDate: 1765400000 }),
    "tg:-1001234:7@1765400000",
  );
});

test("header is built in the §4.2 format and parses back", () => {
  const header = buildHeader({
    chatId: -1001234,
    messageId: 7,
    editDate: 1765400000,
    date: 1765400000,
    author: "Test Person",
    replyTo: 5,
    media: [
      { kind: "photo", ref: "AgAD-file" },
      { kind: "document", ref: "BQAD-file" },
    ],
  });
  assert.equal(
    header,
    "tg:-1001234:7@1765400000 · 2025-12-10T20:53:20Z · Test Person · reply-to:5 · media:photo:AgAD-file,document:BQAD-file",
  );
  assert.deepEqual(parseHeader(header), {
    key: "tg:-1001234:7@1765400000",
    baseKey: "tg:-1001234:7",
    chatId: "-1001234",
    messageId: 7,
    editDate: 1765400000,
    time: "2025-12-10T20:53:20Z",
    author: "Test Person",
    replyTo: 5,
    media: "photo:AgAD-file,document:BQAD-file",
  });
});

test("header without reply, media or author uses the dash", () => {
  const header = buildHeader({
    chatId: -42,
    messageId: 1,
    date: 0,
    author: "",
    replyTo: null,
    media: [],
  });
  assert.equal(
    header,
    "tg:-42:1 · 1970-01-01T00:00:00Z · — · reply-to:— · media:—",
  );
  const parsed = parseHeader(header);
  assert.equal(parsed.editDate, 0);
  assert.equal(parsed.replyTo, null);
  assert.equal(parsed.media, "—");
});

test("an author name cannot break the header separators", () => {
  const header = buildHeader({
    chatId: -42,
    messageId: 2,
    date: 0,
    author: "Name · with\nbreak",
    replyTo: null,
    media: [],
  });
  assert.equal(header.split("\n").length, 1);
  assert.equal(parseHeader(header).author, "Name - with break");
});

test("non-header lines do not parse", () => {
  assert.equal(parseHeader("just text"), null);
  assert.equal(parseHeader("tg:-1:2 is mentioned in text"), null);
});

test("a log comment splits into header and text", () => {
  const body = `${buildHeader({ chatId: -42, messageId: 3, date: 0, author: "A", replyTo: null, media: [] })}\nline one\nline two`;
  const parsed = parseLogComment(body);
  assert.equal(parsed.header.key, "tg:-42:3");
  assert.equal(parsed.text, "line one\nline two");
  assert.equal(parseLogComment("no header here"), null);
});

test("media list formats as kind:ref pairs or the dash", () => {
  assert.equal(formatMedia([]), "—");
  assert.equal(
    formatMedia([{ kind: "export", ref: "photos/p1.jpg" }]),
    "export:photos/p1.jpg",
  );
  assert.equal(isoSeconds(1), "1970-01-01T00:00:01Z");
});

test("a sent record is built in its format and parses back", () => {
  assert.deepEqual(SENT_KINDS, ["reply", "done"]);
  assert.equal(REQUEST_PREFIX, "request: ");
  const body = buildSentRecord({
    kind: "reply",
    chatId: -1001,
    messageIds: [11, 12],
    replyTo: 42,
    photos: 2,
    date: 0,
    text: "line one\nline two",
  });
  assert.equal(
    body.split("\n")[0],
    "sent:reply · chat:-1001 · ids:11,12 · reply-to:42 · photos:2 · 1970-01-01T00:00:00Z",
  );
  assert.deepEqual(parseSentRecord(body), {
    kind: "reply",
    chatId: "-1001",
    messageIds: [11, 12],
    replyTo: 42,
    photos: 2,
    time: "1970-01-01T00:00:00Z",
    text: "line one\nline two",
  });
});

test("a sent record without a reply target uses the dash; bad input is refused", () => {
  const body = buildSentRecord({
    kind: "done",
    chatId: "-1002",
    messageIds: [5],
    replyTo: null,
    photos: 0,
    date: 1,
    text: "",
  });
  assert.equal(parseSentRecord(body).replyTo, null);
  assert.equal(parseSentRecord(body).text, "");
  assert.throws(
    () =>
      buildSentRecord({
        kind: "other",
        chatId: "-1",
        messageIds: [1],
        date: 0,
        text: "",
      }),
    /kind/u,
  );
  assert.throws(
    () =>
      buildSentRecord({
        kind: "reply",
        chatId: "-1",
        messageIds: [],
        date: 0,
        text: "",
      }),
    /message id/u,
  );
  assert.equal(
    parseSentRecord(
      "tg:-1:2 · 1970-01-01T00:00:00Z · A · reply-to:— · media:—",
    ),
    null,
  );
  assert.equal(
    parseSentRecord("sent:reply · chat:-1 · ids: · reply-to:— · photos:0 · x"),
    null,
  );
});
