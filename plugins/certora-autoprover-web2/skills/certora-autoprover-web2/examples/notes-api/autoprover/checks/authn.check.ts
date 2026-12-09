import { describe, expect, it } from "vitest";
import { boot, routes } from "../harness/app.js";

// The finite domain here is the route table itself, so the check enumerates
// it instead of sampling. PUBLIC is the design's list of routes that take no
// token; every other route in the live router must refuse an anonymous call.
const PUBLIC = new Set(["POST /signup", "POST /login"]);

// Each case is a request that carries no valid bearer credential. The last
// two hold a live token in a shape the service must not accept.
const CASES = (token: string): Record<string, string>[] => [
  {},
  { authorization: "Bearer " },
  { authorization: "Bearer not-a-token" },
  { authorization: token },
  { authorization: "Basic  " + token },
];

describe("authn", () => {
  it("every_route_requires_a_token: every route outside the public list answers 401 without a token", async () => {
    const h = await boot(1);
    const table = routes(h.app);
    const seen = new Set(table.map((r) => `${r.method} ${r.path}`));
    for (const key of PUBLIC) expect(seen.has(key), `${key} is listed public but is not a route`).toBe(true);

    let checked = 0;
    for (const r of table) {
      if (PUBLIC.has(`${r.method} ${r.path}`)) continue;
      const path = r.path.replace(/:[A-Za-z_]+/g, "00000000-0000-0000-0000-000000000000");
      for (const headers of CASES(h.tokens[0])) {
        const res = await h.call(r.method, path, { headers, body: r.method === "GET" ? undefined : {} });
        expect(res.status, `${r.method} ${r.path} with ${JSON.stringify(headers)}`).toBe(401);
        checked++;
      }
    }
    expect(checked).toBe((table.length - PUBLIC.size) * CASES("").length);
    expect(checked).toBeGreaterThan(0);
  });
});
