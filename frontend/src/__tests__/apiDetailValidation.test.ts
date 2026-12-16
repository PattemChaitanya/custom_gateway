import {
  apiErrorText,
  fillPath,
  pathParams,
  validateAuthPolicy,
  validateBackendPool,
  validateDeployment,
  validateRateLimit,
  validateSchema,
  validateTest,
} from "../pages/apiDetail/validation";

describe("API detail form validation", () => {
  test("deployment needs an environment and a full URL", () => {
    expect(validateDeployment({ envId: "", url: "/" })).toEqual({
      env: expect.any(String),
      url: expect.stringMatching(/http/),
    });
    expect(validateDeployment({ envId: "1", url: "https://x.io" })).toEqual({});
  });

  test("auth policy: name, JSON object, oauth2 URL", () => {
    expect(validateAuthPolicy({ name: "", type: "apiKey", config: "{" }).errors).toEqual({
      name: expect.any(String),
      config: expect.stringMatching(/JSON/),
    });
    expect(validateAuthPolicy({ name: "k", type: "oauth2", config: "{}" }).errors.config).toMatch(
      /token_introspection_url/,
    );
    expect(
      validateAuthPolicy({ name: "k", type: "apiKey", config: '{"header_name":"bad header"}' }).errors
        .config,
    ).toBeTruthy();
    const ok = validateAuthPolicy({ name: "k", type: "apiKey", config: '{"header_name":"X-Key"}' });
    expect(ok.errors).toEqual({});
    expect(ok.config).toEqual({ header_name: "X-Key" });
  });

  test("rate limit ranges match the backend", () => {
    expect(validateRateLimit({ name: "", limit: "0", window: "90000" })).toEqual({
      name: expect.any(String),
      limit: expect.any(String),
      window: expect.any(String),
    });
    expect(validateRateLimit({ name: "d", limit: "1.5", window: "60" }).limit).toMatch(/whole/);
    expect(validateRateLimit({ name: "d", limit: "100", window: "60" })).toEqual({});
  });

  test("schema must be a sensible JSON Schema object", () => {
    expect(validateSchema({ name: "s", definition: "[]" }).errors.definition).toBeTruthy();
    expect(validateSchema({ name: "s", definition: "{}" }).errors.definition).toMatch(/Empty/);
    expect(validateSchema({ name: "s", definition: '{"type":"obj"}' }).errors.definition).toMatch(/type/);
    expect(validateSchema({ name: "s", definition: '{"type":"object","required":["a"]}' }).errors).toEqual({});
  });

  test("backend pool: list of http(s) urls with positive weights", () => {
    expect(validateBackendPool({ name: "p", backends: "[]" }).errors.backends).toMatch(/at least one/);
    expect(
      validateBackendPool({ name: "p", backends: '[{"url":"https://","weight":1}]' }).errors.backends,
    ).toMatch(/url/);
    expect(
      validateBackendPool({ name: "p", backends: '[{"url":"https://a.io","weight":0}]' }).errors.backends,
    ).toMatch(/weight/);
    const ok = validateBackendPool({ name: "p", backends: '[{"url":"https://a.io"}]' });
    expect(ok.errors).toEqual({});
    expect(ok.backends).toEqual([{ url: "https://a.io", weight: 1, healthy: true }]);
  });
});

describe("Test via Gateway checks", () => {
  test("path params are found and filled", () => {
    expect(pathParams("/users/{id}/posts/{postId}")).toEqual(["id", "postId"]);
    expect(fillPath("/users/{id}", { id: "a b" })).toBe("/users/a%20b");
  });

  const base = {
    deployed: true,
    env: "development",
    path: "/users/{id}",
    method: "GET",
    params: { id: "2" },
    apiKeyRequired: false,
    apiKey: "",
    body: "",
    bodyRequired: false,
  };

  test("valid request passes", () => {
    expect(validateTest(base)).toEqual({});
  });

  test("missing param, key, env and bad body are reported", () => {
    expect(
      validateTest({ ...base, env: "", params: {}, apiKeyRequired: true, method: "POST", body: "{x" }),
    ).toEqual({
      env: expect.any(String),
      "param:id": expect.any(String),
      apiKey: expect.any(String),
      body: expect.stringMatching(/JSON/),
    });
  });

  test("body required only when a schema is active", () => {
    expect(validateTest({ ...base, method: "POST", bodyRequired: true }).body).toBeTruthy();
    expect(validateTest({ ...base, method: "POST" }).body).toBeUndefined();
  });

  test("not deployed blocks the test", () => {
    expect(validateTest({ ...base, deployed: false })._form).toBeTruthy();
  });

  test("422 detail lists become one line", () => {
    const err = { response: { data: { detail: [{ loc: ["body", "name"], msg: "Field required" }] } } };
    expect(apiErrorText(err)).toBe("name: Field required");
  });
});
