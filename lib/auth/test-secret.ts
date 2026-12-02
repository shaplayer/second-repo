/** Tests for signed value verification. Run with `npm test`. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { finish, test } from "../../scripts/testing";
import { appSecret, sign, verify } from "./secret";

async function main() {
  console.log("secret tests");
  const now = 1_700_000_000_000;
  const purpose = "test-purpose";

  await test("valid signed values round-trip, including Unicode and empty values", () => {
    for (const value of ["hello.world", "hello \u{1F30D}", ""]) {
      assert.equal(verify(sign(value, purpose, 1_000, now), purpose, now), value);
    }
  });

  await test("signed values expire after their expiry time", () => {
    const signed = sign("value", purpose, 1_000, now);
    assert.equal(verify(signed, purpose, now + 999), "value");
    assert.equal(verify(signed, purpose, now + 1_000), "value");
    assert.equal(verify(signed, purpose, now + 1_001), null);
  });

  await test("missing and incorrectly formatted values are rejected", () => {
    for (const signed of [null, undefined, "", "one", "one.two", "one.two.three.four", ".."]) {
      assert.equal(verify(signed, purpose, now), null);
    }
  });

  await test("the purpose and every signed component are authenticated", () => {
    const signed = sign("value", purpose, 1_000, now);
    const [body, expiry, signature] = signed.split(".");
    const changedSignature = `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;

    assert.equal(verify(signed, "another-purpose", now), null);
    assert.equal(verify(`${body}A.${expiry}.${signature}`, purpose, now), null);
    assert.equal(verify(`${body}.${Number(expiry) + 1}.${signature}`, purpose, now), null);
    assert.equal(verify(`${body}.${expiry}.${changedSignature}`, purpose, now), null);
    assert.equal(verify(`${body}.${expiry}.${signature.slice(1)}`, purpose, now), null);
  });

  await test("authenticated expiry values must contain only digits", () => {
    const body = Buffer.from("value").toString("base64url");
    for (const expiry of ["", "-1", "1e13", " 1700000001000"]) {
      const payload = `${body}.${expiry}`;
      const signature = createHmac("sha256", appSecret()).update(`${purpose}\n${payload}`).digest("base64url");
      assert.equal(verify(`${payload}.${signature}`, purpose, now), null, expiry);
    }
  });

  if (!finish("secret tests")) process.exit(1);
}

main().catch((error) => {
  console.error("secret tests could not run:", (error as Error).message);
  process.exit(1);
});
