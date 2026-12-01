import test from "node:test";
import assert from "node:assert/strict";
import { companyEmail } from "../public/js/people-picker.js";

test("only full company addresses can be invited", () => {
  assert.equal(companyEmail(" Jordan@CoreHome.com ", "corehome.com"), "jordan@corehome.com");
  assert.equal(companyEmail("jordan@gmail.com", "corehome.com"), null);
  assert.equal(companyEmail("jordan", "corehome.com"), null);
  assert.equal(companyEmail("jordan@corehome.com.evil.com", "corehome.com"), null);
  assert.equal(companyEmail("a b@corehome.com", "corehome.com"), null);
});
