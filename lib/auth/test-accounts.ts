/** Tests for account input helpers. Run with `npm test`. */
import assert from "node:assert/strict";
import { maskEmail, normalizeEmail, safeNextPath } from "./accounts";
import { finish, test } from "../../scripts/testing";

async function main() {
  console.log("account tests");

  await test("email addresses are normalized and masked; unsafe next paths are refused", () => {
    assert.equal(normalizeEmail("  Jane.Doe+x@Example.ORG "), "jane.doe+x@example.org");
    assert.equal(normalizeEmail("not an email"), null);
    assert.equal(normalizeEmail(42), null);
    assert.equal(maskEmail("jane@gmail.com"), "j•••@gmail.com");
    assert.equal(safeNextPath("/my-stocks?x=1"), "/my-stocks?x=1");
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil", "my-stocks", "/a\nb"]) {
      assert.equal(safeNextPath(bad), null, bad);
    }
  });

  if (!finish("account tests")) process.exit(1);
}

main().catch((error) => {
  console.error("account tests could not run:", (error as Error).message);
  process.exit(1);
});
