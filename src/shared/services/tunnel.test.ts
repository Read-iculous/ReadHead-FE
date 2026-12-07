import { expect, it } from "vitest";
import { tunnelHeaders } from "./config";
it("adds the ngrok warning header only for ngrok subdomains", () => {
  expect(tunnelHeaders("https://reader.ngrok-free.app")).toEqual({
    "ngrok-skip-browser-warning": "true",
  });
  expect(tunnelHeaders("https://ngrok-free.app.attacker.test")).toEqual({});
  expect(tunnelHeaders("http://127.0.0.1:8000")).toEqual({});
});
