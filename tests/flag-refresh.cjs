/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const columns = [
  "summary", "flags:qe-verify", "flags:qe-verify:setter",
  "flags:qe-verify:requestee", "qe-verify", "keywords",
  "nickname:assigned_to_detail",
];
const values = ["old summary", "-", "old setter", "old requestee", "-", "", "manual assignee"];
const errors = [];
let note = "";
let responseCode = 200;
let result;
const idRange = {
  getValue: () => 123,
  getWidth: () => 1,
  getHeight: () => 1,
  getRow: () => 2,
  setNote: value => { note = value; },
  clearNote: () => { note = ""; },
  offset: () => ({
    getCell: (row, col) => ({ setValue: value => { values[col - 1] = value; } }),
    setBackground: () => {},
  }),
};
const sheet = { getLastRow: () => 2, getRange: () => idRange };
const context = vm.createContext({
  Logger: { log: message => {
    if (String(message).startsWith("Error getting column value:")) {
      errors.push(message);
    }
  } },
  UrlFetchApp: { fetch: url => {
    assert(url.includes("flags"), "flag fields must be requested");
    return {
      getResponseCode: () => responseCode,
      getContentText: () => JSON.stringify(result),
    };
  } },
  SpreadsheetApp: {
    getActiveSpreadsheet: () => ({}),
    getActiveSheet: () => sheet,
  },
  PropertiesService: {
    getDocumentProperties: () => ({
      getProperty: key => key === "BUG_COLUMNS" ? columns.join(",") : null,
    }),
  },
  ScriptApp: { getUserTriggers: () => [] },
});

for (const file of ["Bug.js", "Integration.js", "Sheet.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
}

function refresh(fields) {
  responseCode = 200;
  result = { bugs: [Object.assign({
    id: 123,
    summary: "Updated",
    keywords: ["regression", "test"],
    assigned_to_detail: { real_name: "Example Person (:example)", email: "example@example.invalid" },
    whiteboard: "",
    cf_qa_whiteboard: "",
  }, fields)] };
  vm.runInContext("updateActiveSheet()", context);
}

refresh({ flags: [{ name: "qe-verify", status: "+", setter: "new setter", requestee: "new requestee" }] });
assert(values[0].includes("Updated"));
assert.deepStrictEqual(values.slice(1), [
  "+", "new setter", "new requestee", "+", "regression, test", "example",
], "update selected flag properties and preserve generic field formatting");

refresh({ flags: [{ name: "qe-verify", status: "-", setter: "another setter" }] });
assert.deepStrictEqual(values.slice(1, 5), ["-", "another setter", "", "-"],
  "clear a property missing from a matching flag");

refresh({ flags: [{ name: "review", status: "+" }], cf_qa_whiteboard: "[qa+]", whiteboard: "[qa-]" });
assert.deepStrictEqual(values.slice(1, 5), ["", "", "", "+"],
  "clear removed flag fields and prefer the QA whiteboard fallback");

refresh({ flags: [{ name: "qe-verify", status: "?", setter: "setter" }] });
refresh({ flags: [], whiteboard: "[qa-]" });
assert.deepStrictEqual(values.slice(1, 5), ["", "", "", "-"],
  "clear stale flag fields when the flags array is empty and fall back to the whiteboard");

refresh({ flags: [] });
assert.strictEqual(values[4], "?", "keep the default qe-verify fallback");

refresh({ flags: [{ name: "qe-verify", status: "+", setter: "setter" }] });
refresh({});
assert.deepStrictEqual(values.slice(1, 4), ["+", "setter", ""],
  "do not clear flag fields when the response omits the flags array");

values[6] = "manual assignee";
responseCode = 401;
result = { error: true, code: 102, message: "Restricted" };
vm.runInContext("updateActiveSheet()", context);
assert(values[0].includes("(SECURE BUG)"));
assert.deepStrictEqual(values.slice(1, 4), ["+", "setter", ""],
  "do not overwrite flag cells without access to the flags array");
assert.strictEqual(values[6], "manual assignee", "preserve a manually entered restricted-bug assignee");

const prior = values.slice();
responseCode = 404;
result = { error: true, code: 101, message: "Not found" };
vm.runInContext("updateActiveSheet()", context);
assert.deepStrictEqual(values, prior, "failed lookups must not rewrite cells");
assert.strictEqual(note, "Not found");
assert.deepStrictEqual(errors, [], "no per-column exceptions during refresh");
console.log("Flag refresh regression tests passed.");
