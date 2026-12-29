// Synthetic PR bodies and shots only; nothing here reaches GitHub or Telegram (#4938).
import { test } from "node:test";
import assert from "node:assert/strict";

import { parseArgs, runPreview } from "./preview.mjs";

const bodyWith = (note) =>
  `## Summary\n\nx\n\n## Public note (RU)\n\n${note}\n\n## Linked\n\nCloses #1\n`;
const NOTE = [
  "Сайт: оба",
  "Заголовок: Очно & онлайн",
  "На карточках событий появилась метка.",
  "public-shot: public-badge-after.png public-badge-before.png",
].join("\n");

async function preview(
  note,
  { args = { pr: 7, bodyFile: null }, ...over } = {},
) {
  const out = [];
  const err = [];
  const reads = [];
  const code = await runPreview(args, {
    fetchPr: () => ({ body: bodyWith(note), headSha: "a".repeat(40) }),
    readShot: (path, ref) => {
      reads.push([path, ref]);
      return Buffer.from("png");
    },
    readBody: () => bodyWith(NOTE),
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    ...over,
  });
  return { code, out: out.join(""), err: err.join(""), reads };
}

test("prints the post of an open PR as the channel shows it: shots in order, then the text", async () => {
  const { code, out, reads } = await preview(NOTE);
  assert.equal(code, 0);
  assert.equal(
    out,
    [
      "[фото: public-badge-before.png]",
      "[фото: public-badge-after.png]",
      "Очно & онлайн",
      "",
      "На карточках событий появилась метка.",
      "",
      "Работает и в Академии, и на сайте для врачей.",
      "",
    ].join("\n"),
  );
  // The PR is open: its shots exist at the head only.
  assert.deepEqual(reads[0], [
    ".github/ui-evidence/7/public-badge-after.png",
    "a".repeat(40),
  ]);
});

test("several after shots show in the note's order", async () => {
  const { out } = await preview(
    NOTE.replace(
      /public-shot:.*/,
      "public-shot: public-vote-after.png public-results-after.png",
    ),
  );
  assert.match(
    out,
    /^\[фото: public-vote-after\.png\]\n\[фото: public-results-after\.png\]\n/,
  );
});

test("a text over the caption limit shows as two messages, the way it is sent", async () => {
  const long = `${"слово ".repeat(200).trim()}.`;
  const { out } = await preview(
    NOTE.replace("На карточках событий появилась метка.", long),
  );
  const [first, second] = out.split("--- следующее сообщение ---\n");
  assert.match(first, /^Очно & онлайн\n/);
  assert.match(second, /^\[фото: public-badge-before\.png\]/);
});

test("--body-file previews a draft body before it is on the PR", async () => {
  const { code, out } = await preview("none", {
    args: { pr: 7, bodyFile: "draft.md" },
  });
  assert.equal(code, 0);
  assert.match(out, /Очно & онлайн/);
});

test("a note the composer would hold back prints no post and exits 1 with the reason", async () => {
  const noHeadline = await preview(NOTE.replace(/Заголовок:.*\n/, ""));
  assert.equal(noHeadline.code, 1);
  assert.equal(noHeadline.out, "");
  assert.match(noHeadline.err, /Заголовок: </);
  const noShot = await preview(NOTE, { readShot: () => null });
  assert.equal(noShot.code, 1);
  assert.match(noShot.err, /does not exist/);
});

test("`none` means no post, exit 0", async () => {
  const { code, out, err } = await preview("none — экран тот же");
  assert.equal(code, 0);
  assert.equal(out, "");
  assert.match(err, /no post/);
});

test("parseArgs takes one PR number and an optional --body-file", () => {
  assert.deepEqual(parseArgs(["7"]), { pr: 7, bodyFile: null });
  assert.deepEqual(parseArgs(["#7", "--body-file", "a.md"]), {
    pr: 7,
    bodyFile: "a.md",
  });
  for (const bad of [[], ["x"], ["7", "8"], ["7", "--body-file"], ["--z"]])
    assert.throws(() => parseArgs(bad), /Usage/);
});
