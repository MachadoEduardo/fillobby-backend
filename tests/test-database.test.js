import { describe, expect, it } from "vitest";
import { assertTestDatabase } from "./support/test-database.js";

describe("test database guard", () => {
  it.each([
    ["CI", "mongodb://127.0.0.1:27017/fillobby_test?replicaSet=rs0"],
    ["host machine", "mongodb://localhost:27017/fillobby_test?directConnection=true"],
    ["IPv6 loopback", "mongodb://[::1]:27017/fillobby_test"],
    ["Compose service", "mongodb://mongodb:27017/fillobby_test?replicaSet=rs0"],
  ])("accepts a local test database (%s)", (_name, uri) => {
    expect(() => assertTestDatabase(uri)).not.toThrow();
  });

  it.each([
    ["Atlas", "mongodb+srv://user:secret@cluster.example.net/fillobby_test"],
    ["remote host", "mongodb://db.example.net:27017/fillobby_test"],
    ["mixed hosts", "mongodb://127.0.0.1:27017,db.example.net:27017/fillobby_test"],
    ["lookalike host", "mongodb://localhost.example.net:27017/fillobby_test"],
    ["local name used as credentials", "mongodb://localhost:27017@db.example.net/fillobby_test"],
  ])("rejects a non-local address (%s)", (_name, uri) => {
    expect(() => assertTestDatabase(uri)).toThrow("endereço precisa ser local");
  });

  it.each([
    ["development database", "mongodb://127.0.0.1:27017/fillobby"],
    ["missing name", "mongodb://127.0.0.1:27017"],
    ["suffix only in the options", "mongodb://127.0.0.1:27017/fillobby?appName=x_test"],
    ["suffix in the middle", "mongodb://127.0.0.1:27017/fillobby_test_copy"],
  ])("rejects a database not named as a test one (%s)", (_name, uri) => {
    expect(() => assertTestDatabase(uri)).toThrow("terminar em _test");
  });

  it.each([
    ["remote", "mongodb+srv://user:secret@cluster.example.net/fillobby_test"],
    ["malformed", "mongodb://user:se@secret@cluster.example.net/fillobby_test"],
  ])("does not expose the address or credentials (%s)", (_name, uri) => {
    let error;
    try {
      assertTestDatabase(uri);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(`${error.stack} ${error.cause ?? ""}`).not.toMatch(/secret|cluster\.example/);
  });
});
