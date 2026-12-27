import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readArchive } from "../../src/installs/archive.js";

/** One plain file as a tar, whose header claims `size` bytes. */
function tar(name: string, body: string, size = body.length): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(size.toString(8).padStart(11, "0"), 124);
  header.write("0", 156);
  const content = Buffer.alloc(512);
  content.write(body);
  return gzipSync(Buffer.concat([header, content]));
}

describe("an uploaded archive", () => {
  it("reads its plain files", () => {
    expect(readArchive(tar("a.txt", "hello")).get("a.txt")?.toString()).toBe("hello");
  });

  it("refuses an entry larger than the archive instead of cutting it off (AU-1-94)", () => {
    expect(() => readArchive(tar("a.txt", "hello", 4096))).toThrow("damaged");
  });
});
