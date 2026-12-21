const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { DavJournal } = require("../electron/dav-journal.cjs");
test("WebDAV XML parser accepts namespaces/escaped paths but rejects unsafe declarations and foreign resources", async () => {
  const xml =
    '<x:multistatus xmlns:x="DAV:"><x:response><x:href>/dav/lib/v1/journal/abc&amp;test.json</x:href></x:response><x:response><x:href>https://other.invalid/dav/lib/v1/journal/foreign.json</x:href></x:response><x:response><x:href>/dav/lib/v1/journal/%2e%2e/other.json</x:href></x:response></x:multistatus>';
  let body = xml;
  const journal = new DavJournal({
    url: (relative) => "https://example.invalid/dav/lib/v1/" + relative,
    request: async () => new Response(body, { status: 207 }),
  });
  assert.deepEqual(await journal.directory(), ["abc&test.json"]);
  body = '<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///secret">]>' + xml;
  await assert.rejects(() => journal.directory(), /格式不受支持/);
  body = '<d:multistatus xmlns:d="DAV:"><d:response>';
  await assert.rejects(() => journal.directory(), /无效/);
});
