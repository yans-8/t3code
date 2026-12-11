// oxlint-disable effecttsgo/node-builtin-import -- Mock the native HTTP response and its compressed body.
import * as NodeBuffer from "node:buffer";
import * as NodeHttps from "node:https";
import * as NodeStream from "node:stream";
import * as NodeZlib from "node:zlib";
import { expect, it, vi } from "vite-plus/test";

import { readPublicLinkPreview } from "./PublicLinkPreview.ts";

vi.mock("../publicAddresses.ts", () => ({
  isLocalAddress: () => false,
  resolveHostAddresses: () => Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
}));
vi.mock("node:https", { spy: true });

function mockResponse(
  args: unknown[],
  statusCode: number,
  contentType: string,
  body: string | NodeBuffer.Buffer,
) {
  const onResponse = args.at(-1) as (response: unknown) => void;
  const response = Object.assign(NodeStream.Readable.from([NodeBuffer.Buffer.from(body)]), {
    statusCode,
    headers: { "content-type": contentType },
  });
  return {
    once() {},
    end() {
      onResponse(response);
    },
  } as unknown as ReturnType<typeof NodeHttps.request>;
}

it.each([
  "https://www.youtube.com/watch?v=HnUtw3IWT3k&si=tracking",
  "https://youtu.be/HnUtw3IWT3k?t=30",
  "https://m.youtube.com/shorts/HnUtw3IWT3k",
  "https://www.youtube.com/live/HnUtw3IWT3k",
  "https://www.youtube-nocookie.com/embed/HnUtw3IWT3k",
])("uses YouTube's public metadata for %s", async (link) => {
  const image = NodeBuffer.Buffer.alloc(24);
  NodeBuffer.Buffer.from("89504e470d0a1a0a", "hex").copy(image);
  image.write("IHDR", 12);
  image.writeUInt32BE(128, 16);
  image.writeUInt32BE(128, 20);
  const request = vi.mocked(NodeHttps.request);
  request.mockImplementation((...args) => {
    const url = args[0] as URL;
    if (url.href === "https://i.ytimg.com/vi/HnUtw3IWT3k/hqdefault.png") {
      return mockResponse(args, 200, "image/png", image);
    }
    if (url.origin === "https://www.youtube.com" && url.pathname === "/oembed") {
      expect(url.searchParams.get("url")).toBe("https://www.youtube.com/watch?v=HnUtw3IWT3k");
      return mockResponse(
        args,
        200,
        "application/json",
        JSON.stringify({
          title: "Gemini 4 Neon beat GPT-6.2 and Claude in my 25-task AI benchmark",
          author_name: "How I AI",
          thumbnail_url: "https://i.ytimg.com/vi/HnUtw3IWT3k/hqdefault.png",
        }),
      );
    }
    return mockResponse(
      args,
      200,
      "text/html",
      " ".repeat(161 * 1024) + "<title>Too far in</title>",
    );
  });
  try {
    const preview = await readPublicLinkPreview(link, new AbortController().signal);
    expect(preview).toMatchObject({
      url: link,
      title: "Gemini 4 Neon beat GPT-6.2 and Claude in my 25-task AI benchmark",
      siteName: "YouTube",
      summary: "How I AI",
      thumbnail: `data:image/png;base64,${image.toString("base64")}`,
    });
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    request.mockRestore();
    request.mockClear();
  }
});

it("reads the watch page when YouTube's public metadata endpoint has no video preview", async () => {
  const request = vi.mocked(NodeHttps.request);
  request.mockImplementation((...args) => {
    const url = args[0] as URL;
    return url.pathname === "/oembed"
      ? mockResponse(args, 404, "application/json", "{}")
      : mockResponse(args, 200, "text/html", "<title>Archived video page</title>");
  });
  try {
    const preview = await readPublicLinkPreview(
      "https://www.youtube.com/watch?v=HnUtw3IWT3k",
      new AbortController().signal,
    );
    expect(preview.title).toBe("Archived video page");
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    request.mockRestore();
    request.mockClear();
  }
});

it("finds the main product image in compressed Amazon HTML past the normal scan limit", async () => {
  const image = NodeBuffer.Buffer.alloc(24);
  NodeBuffer.Buffer.from("89504e470d0a1a0a", "hex").copy(image);
  image.write("IHDR", 12);
  image.writeUInt32BE(128, 16);
  image.writeUInt32BE(128, 20);
  const html =
    '<title>HALO Sleepsack</title><meta name="description" content="HALO Sleepsack"><body>' +
    " ".repeat(200 * 1024) +
    '<img id="landingImage" src="https://m.media-amazon.com/images/I/sleepsack.png">';
  const request = vi.mocked(NodeHttps.request);
  request.mockImplementation((...args) => {
    const url = args[0] as URL;
    const onResponse = args.at(-1) as (response: unknown) => void;
    const imageRequest = url.hostname === "m.media-amazon.com";
    const response = Object.assign(
      NodeStream.Readable.from([imageRequest ? image : NodeZlib.gzipSync(html)]),
      {
        statusCode: 200,
        headers: imageRequest
          ? { "content-type": "image/png" }
          : { "content-type": "text/html", "content-encoding": "gzip" },
      },
    );
    return {
      once() {},
      end() {
        onResponse(response);
      },
    } as unknown as ReturnType<typeof NodeHttps.request>;
  });
  try {
    const preview = await readPublicLinkPreview(
      "https://www.amazon.com/dp/B0CPNHC9R2",
      new AbortController().signal,
    );
    expect(preview).toMatchObject({
      title: "HALO Sleepsack",
      summary: null,
      displayOnly: true,
      thumbnail: `data:image/png;base64,${image.toString("base64")}`,
    });
  } finally {
    request.mockRestore();
  }
});
