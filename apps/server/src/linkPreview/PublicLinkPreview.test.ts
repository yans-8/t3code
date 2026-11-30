// @effect-diagnostics nodeBuiltinImport:off - Mock the native HTTP response and its compressed body.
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
