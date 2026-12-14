import assert from "node:assert/strict";
import { finish, test } from "../scripts/testing";
import { shareLinks } from "./share";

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
    assert.equal(new URL(links.x).searchParams.get("text"), "Revenue rises 20% & more 🚀");
    assert.equal(new URL(links.linkedin).searchParams.has("text"), false);
    for (const link of [links.x, links.linkedin]) {
      assert.equal(new URL(link).searchParams.get("url"), "https://bigstocks.com/release/123?source=a%26b");
    }
  });

  if (!finish("share links")) process.exit(1);
}

main();
