import { describe, expect, it } from "vitest";
import type { SpringContext } from "./api.ts";
import {
  basicAuth, endpointsFromSpring, exampleFromSchema, exposesOpenApi, fillPathVariables, joinUrl, mergeEndpoints,
  normalizePath, parseOpenApi, pathVariables, prettyBody, toCurl, urlFor,
} from "./endpoints.ts";

const ctx = (mappings: SpringContext["mappings"]) => ({ mappings }) as SpringContext;

describe("endpointsFromSpring", () => {
  it("expands methods and patterns, names the controller, and skips wildcards and /error", () => {
    const eps = endpointsFromSpring(ctx([
      { methods: ["GET", "HEAD"], patterns: ["/api/books/{id:\\d+}"], handler: "dev.shop.BookController#find(long)" },
      { methods: [], patterns: ["/ping"], handler: "dev.shop.Top$Health#ping()" },
      { methods: ["GET"], patterns: ["/**", "/error", "/static/*"], handler: "x.Resource#serve()" },
    ]));
    expect(eps.map((e) => e.key)).toEqual(["GET /api/books/{id}", "HEAD /api/books/{id}", "GET /ping"]);
    expect(eps[0]).toMatchObject({ group: "Book Controller", summary: "find", source: "spring" });
    expect(eps[0].params).toEqual([{ name: "id", in: "path", required: true }]);
    expect(eps[2].group).toBe("Health");
  });

  it("leaves out the OpenAPI library's own endpoints", () => {
    const eps = endpointsFromSpring(ctx([
      { methods: ["GET"], patterns: ["/v3/api-docs"], handler: "org.springdoc.webmvc.api.OpenApiWebMvcResource#openapiJson()" },
      { methods: ["GET"], patterns: ["/api/x"], handler: "dev.shop.X#x()" },
    ]));
    expect(eps.map((e) => e.path)).toEqual(["/api/x"]);
  });

  it("is empty without a context", () => expect(endpointsFromSpring(undefined)).toEqual([]));
});

describe("normalizePath", () => {
  it("drops regex constraints and a trailing slash", () => {
    expect(normalizePath("/a/{id:[0-9]+}/b/")).toBe("/a/{id}/b");
    expect(normalizePath("/")).toBe("/");
  });
});

const spec = {
  openapi: "3.0.1",
  paths: {
    "/api/books/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      get: { tags: ["books"], summary: "Find a book", parameters: [{ name: "expand", in: "query", schema: { type: "string", enum: ["author"] } }] },
      put: {
        operationId: "updateBook",
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Book" } } } },
      },
    },
    "/api/books": {
      post: {
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Book" } } } },
        parameters: [{ $ref: "#/components/parameters/Dry" }],
      },
    },
  },
  components: {
    parameters: { Dry: { name: "dryRun", in: "query", required: true, schema: { type: "boolean", default: false } } },
    schemas: {
      Book: {
        type: "object",
        properties: {
          title: { type: "string" },
          pages: { type: "integer" },
          published: { type: "string", format: "date" },
          tags: { type: "array", items: { type: "string" } },
          author: { $ref: "#/components/schemas/Author" },
          status: { type: "string", enum: ["NEW", "OLD"] },
        },
      },
      Author: { type: "object", properties: { name: { type: "string" }, books: { type: "array", items: { $ref: "#/components/schemas/Book" } } } },
    },
  },
};

describe("parseOpenApi", () => {
  const eps = parseOpenApi(spec);
  const by = (k: string) => eps.find((e) => e.key === k)!;

  it("lists every operation with its tag, summary and parameters", () => {
    expect(eps.map((e) => e.key).sort()).toEqual(["GET /api/books/{id}", "POST /api/books", "PUT /api/books/{id}"]);
    expect(by("GET /api/books/{id}")).toMatchObject({ group: "books", summary: "Find a book", source: "openapi" });
    expect(by("GET /api/books/{id}").params).toEqual([
      { name: "id", in: "path", required: true, example: undefined },
      { name: "expand", in: "query", required: false, example: "author" },
    ]);
    expect(by("PUT /api/books/{id}").summary).toBe("updateBook");
  });

  it("resolves $ref parameters", () => {
    expect(by("POST /api/books").params).toEqual([{ name: "dryRun", in: "query", required: true, example: "false" }]);
  });

  it("builds an example body from the schema, and survives a self-referencing schema", () => {
    expect(JSON.parse(by("POST /api/books").body!)).toEqual({
      title: "string", pages: 0, published: "2024-01-01", tags: ["string"], status: "NEW",
      author: { name: "string", books: [null] },
    });
  });

  it("reads a Swagger 2 body parameter", () => {
    const eps2 = parseOpenApi({
      swagger: "2.0",
      paths: { "/pets": { post: { parameters: [{ in: "body", name: "b", schema: { type: "object", properties: { name: { type: "string" } } } }] } } },
    });
    expect(JSON.parse(eps2[0].body!)).toEqual({ name: "string" });
  });

  it("returns nothing for garbage instead of throwing", () => {
    for (const bad of [null, "x", 3, [], {}, { paths: 5 }, { paths: { "/a": 5 } }]) expect(parseOpenApi(bad)).toEqual([]);
  });
});

describe("exampleFromSchema", () => {
  it("prefers example, default and enum, merges allOf, takes the first oneOf", () => {
    const root = {};
    expect(exampleFromSchema({ type: "string", example: "hi" }, root)).toBe("hi");
    expect(exampleFromSchema({ type: "integer", default: 7 }, root)).toBe(7);
    expect(exampleFromSchema({ allOf: [{ properties: { a: { type: "integer" } } }, { properties: { b: { type: "boolean" } } }] }, root)).toEqual({ a: 0, b: false });
    expect(exampleFromSchema({ oneOf: [{ type: "boolean" }, { type: "string" }] }, root)).toBe(false);
  });
});

describe("mergeEndpoints", () => {
  it("lets OpenAPI enrich Spring's list and keeps Spring-only endpoints", () => {
    const springEps = endpointsFromSpring(ctx([
      { methods: ["POST"], patterns: ["/api/books"], handler: "dev.shop.BookController#create()" },
      { methods: ["GET"], patterns: ["/internal/x"], handler: "dev.shop.Admin#x()" },
    ]));
    const merged = mergeEndpoints(springEps, parseOpenApi(spec));
    expect(merged.map((e) => e.key)).toEqual(["GET /internal/x", "PUT /api/books/{id}", "POST /api/books", "GET /api/books/{id}"]); // by group: Admin, API (untagged), Book Controller, books
    const post = merged.find((e) => e.key === "POST /api/books")!;
    expect(post.source).toBe("openapi");
    expect(post.group).toBe("Book Controller");
    expect(post.body).toBeDefined();
    expect(merged.find((e) => e.key === "GET /internal/x")!.source).toBe("spring");
    expect(merged).toHaveLength(4);
  });
});

describe("building requests", () => {
  it("finds and fills path variables, encoding the value", () => {
    expect(pathVariables("http://h/a/{id}/b/{id}/{name}?q={x}")).toEqual(["id", "name", "x"]);
    expect(fillPathVariables("http://h/a/{id}/{name}", { id: "a b", name: "" })).toBe("http://h/a/a%20b/{name}");
  });

  it("joins base and path with exactly one slash", () => {
    expect(joinUrl("http://h:8080/", "/x")).toBe("http://h:8080/x");
    expect(joinUrl("http://h:8080", "x")).toBe("http://h:8080/x");
  });

  it("adds required query parameters only", () => {
    const [post] = parseOpenApi(spec).filter((e) => e.key === "POST /api/books");
    expect(urlFor("http://h", post)).toBe("http://h/api/books?dryRun=false");
    const [get] = parseOpenApi(spec).filter((e) => e.key === "GET /api/books/{id}");
    expect(urlFor("http://h", get)).toBe("http://h/api/books/{id}");
  });

  it("writes a curl command that survives quotes", () => {
    expect(toCurl({ method: "POST", url: "http://h/x", headers: { "Content-Type": "application/json" }, body: `{"a":"it's"}` }))
      .toBe(`curl -X POST 'http://h/x' -H 'Content-Type: application/json' --data '{"a":"it'\\''s"}'`);
    expect(toCurl({ method: "GET", url: "http://h/x", headers: {}, body: "ignored" })).toBe("curl -X GET 'http://h/x'");
  });

  it("encodes basic auth as UTF-8", () => {
    expect(basicAuth("alice", "pw")).toBe("Basic YWxpY2U6cHc=");
    expect(basicAuth("é", "x")).toBe("Basic " + btoa("Ã©:x"));
  });

  it("pretty-prints JSON and leaves other text alone", () => {
    expect(prettyBody('{"a":1}', "application/json")).toBe('{\n  "a": 1\n}');
    expect(prettyBody("not json {", "application/json")).toBe("not json {");
    expect(prettyBody("plain", "text/plain")).toBe("plain");
  });

  it("spots an app that serves its own spec", () => {
    expect(exposesOpenApi(ctx([{ methods: ["GET"], patterns: ["/v3/api-docs"], handler: "org.springdoc.Api#docs()" }]))).toBe("/v3/api-docs");
    expect(exposesOpenApi(ctx([{ methods: ["GET"], patterns: ["/api/x"], handler: "dev.X#x()" }]))).toBeNull();
    expect(exposesOpenApi(undefined)).toBeNull();
  });
});
