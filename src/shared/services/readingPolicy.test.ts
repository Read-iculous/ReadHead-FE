import { expect, it } from "vitest";
import { domainBlocked, hasSensitiveText } from "./readingPolicy";
it("uses hostname boundaries including the wildcard base, never URL path matches", () => {
  expect(
    domainBlocked("https://mail.example.com/read", ["*.example.com"]),
  ).toBe(true);
  expect(domainBlocked("https://example.com/read", ["*.example.com"])).toBe(
    true,
  );
  expect(domainBlocked("https://evil-example.com", ["*.example.com"])).toBe(
    false,
  );
  expect(domainBlocked("https://safe.com/example.com", ["example.com"])).toBe(
    false,
  );
  expect(domainBlocked("https://example.com.evil.com", ["example.com"])).toBe(
    false,
  );
  expect(domainBlocked("https://EXAMPLE.COM./", ["example.com"])).toBe(true);
});
it("blocks common credentials before automatic suggestions, allowing ordinary prose", () => {
  expect(hasSensitiveText("api_key = something-private-12345")).toBe(true);
  expect(hasSensitiveText("-----BEGIN RSA PRIVATE KEY-----")).toBe(true);
  expect(
    hasSensitiveText("Plants turn sunlight into stored chemical energy."),
  ).toBe(false);
});
