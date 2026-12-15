import assert from "node:assert/strict";
import { finish, test } from "../scripts/testing";
import { shareLinks, validGeneratedXPost, xShareText } from "./share";

async function main() {
  await test("sharing uses the item page for releases and filings", () => {
    for (const path of ["/release/123", "/filing/0000320193-26-000018"]) {
      const links = shareLinks(path, "https://bigstocks.com", "Company news");
      assert.equal(links.url, `https://bigstocks.com${path}`);
      assert.equal(new URL(links.x).origin + new URL(links.x).pathname, "https://twitter.com/intent/tweet");
      assert.equal(new URL(links.linkedin).origin + new URL(links.linkedin).pathname, "https://www.linkedin.com/sharing/share-offsite/");
      for (const link of [links.x, links.linkedin]) {
        assert.equal(new URL(link).searchParams.get("url"), links.url);
      }
    }
  });

  await test("sharing encodes the item URL in each platform link", () => {
    const links = shareLinks("/release/123?source=a%26b", "https://bigstocks.com", "Revenue rises 20% & more 🚀");
    assert.equal(new URL(links.x).searchParams.get("text"), "Revenue rises 20% & more 🚀\n\nRead full article at");
    assert.equal(new URL(links.linkedin).searchParams.has("text"), false);
    for (const link of [links.x, links.linkedin]) {
      assert.equal(new URL(link).searchParams.get("url"), "https://bigstocks.com/release/123?source=a%26b");
    }
  });

  await test("generated posts include disclosure and respect the exact 280-character budget", () => {
    const max = 280 - xShareText("", true).length - 1 - 23;
    assert.equal(validGeneratedXPost("a".repeat(max)), true);
    assert.equal(validGeneratedXPost("a".repeat(max + 1)), false);
    assert.equal(validGeneratedXPost("News from example.com"), false);
    assert.equal(validGeneratedXPost("News https://example.com"), false);
    assert.equal(validGeneratedXPost("News 🚀"), false);
    assert.equal(validGeneratedXPost("Sales rose. What comes next?"), true);
    const links = shareLinks("/release/123", "https://bigstocks.com", "What changed?", true);
    assert.equal(new URL(links.x).searchParams.get("text"), "What changed?\n\nAI-generated. Can contain mistakes.\n\nRead full article at");
    assert.equal(new URL(links.x).searchParams.get("url"), "https://bigstocks.com/release/123");
  });

  await test("generated drafts work on local addresses without exceeding the X length limit", () => {
    const draft = "An analyst at B of A Securities kept a neutral view on Intel but changed the target for the company. Curious what that signals? Read the summary for the details.";
    const localUrl = "http://localhost:3000/release/29150";
    assert.equal(validGeneratedXPost(draft), true);
    assert.equal(validGeneratedXPost(draft, localUrl), true);
    assert.equal(new URL(shareLinks("/release/29150", "http://localhost:3000", draft, true).x).searchParams.get("url"), localUrl);

    for (const url of [localUrl, "http://127.0.0.1:3000/release/29150", "http://[::1]:3000/release/29150"]) {
      const max = 280 - xShareText("", true).length - 1 - Math.max(23, url.length);
      assert.equal(validGeneratedXPost("a".repeat(max), url), true);
      assert.equal(validGeneratedXPost("a".repeat(max + 1), url), false);
    }
    assert.equal(validGeneratedXPost("News", "ftp://localhost/file"), false);
    assert.equal(validGeneratedXPost("News", "not a URL"), false);
  });

  if (!finish("share links")) process.exit(1);
}

main();
