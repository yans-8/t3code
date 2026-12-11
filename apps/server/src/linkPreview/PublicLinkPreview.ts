// oxlint-disable effecttsgo/node-builtin-import -- HTTP must connect to the same addresses we validated.
import * as NodeBuffer from "node:buffer";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeZlib from "node:zlib";

import { type LinkPreview, previewableLinkSource } from "@t3tools/contracts";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import { parse } from "parse5";

import { isLocalAddress, resolveHostAddresses } from "../publicAddresses.ts";

const HTML_LIMIT = 160 * 1024;
const AMAZON_PRODUCT_HTML_LIMIT = 768 * 1024;
const OEMBED_LIMIT = 16 * 1024;
const isAmazonProduct = (url: URL) =>
  /^(?:www\.)?amazon\.com$/i.test(url.hostname) &&
  /\/(?:dp|gp\/product)\/[a-z0-9]{10}(?:\/|$)/i.test(url.pathname);
const IMAGE_LIMIT = 384 * 1024;
type DownloadKind = "html" | "image" | "json";
const CONTENT_TYPES: Record<DownloadKind, readonly string[]> = {
  html: ["text/html", "application/xhtml+xml"],
  image: ["image/jpeg", "image/png", "image/webp"],
  json: ["application/json"],
};
const IPV6_GLOBAL = new NodeNet.BlockList();
IPV6_GLOBAL.addSubnet("2000::", 3, "ipv6");
const SPECIAL_ADDRESSES = new NodeNet.BlockList();
SPECIAL_ADDRESSES.addSubnet("192.0.0.0", 24, "ipv4");
SPECIAL_ADDRESSES.addSubnet("2001::", 23, "ipv6");
SPECIAL_ADDRESSES.addSubnet("2002::", 16, "ipv6");

const isPublic = (address: string, family: number) => {
  const type = family === 6 ? "ipv6" : "ipv4";
  return (
    !isLocalAddress(address, family) &&
    !SPECIAL_ADDRESSES.check(address, type) &&
    (family !== 6 || IPV6_GLOBAL.check(address, "ipv6"))
  );
};

type PublicDownload = { url: URL; contentType: string; bytes: NodeBuffer.Buffer };

async function download(
  url: URL,
  kind: DownloadKind,
  signal: AbortSignal,
): Promise<PublicDownload | null> {
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (previewableLinkSource(url.href) !== "web" || url.port || signal.aborted) return null;
    const addresses = await resolveHostAddresses(url.hostname.replace(/^\[|\]$/g, ""));
    if (
      signal.aborted ||
      addresses.length === 0 ||
      addresses.some(({ address, family }) => !isPublic(address, family))
    )
      return null;
    const request = url.protocol === "https:" ? NodeHttps.request : NodeHttp.request;
    const response = await new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
      const req = request(
        url,
        {
          signal,
          agent: false,
          headers: {
            Accept: CONTENT_TYPES[kind].join(","),
            "User-Agent": "T3 Code Link Preview",
            "Accept-Encoding": "gzip, br, deflate",
          },
          lookup: (_host, options, callback) =>
            options.all
              ? callback(null, addresses)
              : callback(null, addresses[0]!.address, addresses[0]!.family),
        },
        resolve,
      );
      req.once("error", reject);
      req.end();
    });
    const status = response.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
      response.destroy();
      url = new URL(response.headers.location, url);
      continue;
    }
    const contentType = (response.headers["content-type"] ?? "").split(";", 1)[0]!.toLowerCase();
    if (status < 200 || status >= 300 || !CONTENT_TYPES[kind].includes(contentType)) {
      response.destroy();
      return null;
    }
    const encoding = response.headers["content-encoding"]?.toLowerCase().trim();
    const decoder =
      encoding === "gzip"
        ? NodeZlib.createGunzip()
        : encoding === "br"
          ? NodeZlib.createBrotliDecompress()
          : encoding === "deflate"
            ? NodeZlib.createInflate()
            : undefined;
    if (encoding && encoding !== "identity" && !decoder) {
      response.destroy();
      return null;
    }
    const body = decoder ? response.compose(decoder) : response;
    const limits = {
      html: isAmazonProduct(url) ? AMAZON_PRODUCT_HTML_LIMIT : HTML_LIMIT,
      image: IMAGE_LIMIT,
      json: OEMBED_LIMIT,
    };
    const limit = limits[kind];
    const chunks: NodeBuffer.Buffer[] = [];
    let length = 0;
    for await (const chunk of body as AsyncIterable<NodeBuffer.Buffer>) {
      const available = limit - length;
      if (chunk.length > available && kind !== "html") return null;
      chunks.push(chunk.subarray(0, available));
      length += Math.min(chunk.length, available);
      if (kind === "html" && length >= limit) break;
    }
    return { url, contentType, bytes: NodeBuffer.Buffer.concat(chunks, length) };
  }
  return null;
}

function metadata(html: string, amazonProduct: boolean) {
  const document = parse(html);
  const root = document.childNodes.find((node) => node.nodeName === "html" && "childNodes" in node);
  const head =
    root && "childNodes" in root
      ? root.childNodes.find((node) => node.nodeName === "head" && "childNodes" in node)
      : undefined;
  const fields = new Map<string, string>();
  let title: string | undefined;
  if (head && "childNodes" in head) {
    for (const node of head.childNodes) {
      if (node.nodeName === "title" && "childNodes" in node && title === undefined) {
        title = node.childNodes.find((child) => "value" in child)?.value;
      }
      if (node.nodeName !== "meta" || !("attrs" in node)) continue;
      const key = node.attrs
        .find((attr) => attr.name === "property" || attr.name === "name")
        ?.value.toLowerCase();
      const value = node.attrs.find((attr) => attr.name === "content")?.value.trim();
      if (key && value && !fields.has(key)) fields.set(key, value);
    }
  }
  let image =
    fields.get("og:image:secure_url") ??
    fields.get("og:image") ??
    fields.get("og:image:url") ??
    fields.get("twitter:image");
  if (image === undefined && amazonProduct) {
    type HtmlNode = (typeof document.childNodes)[number];
    const remaining: HtmlNode[] = [...document.childNodes];
    while (remaining.length > 0) {
      const node = remaining.pop()!;
      if (
        node.nodeName === "img" &&
        "attrs" in node &&
        node.attrs.some((attr) => attr.name === "id" && attr.value === "landingImage")
      ) {
        image = node.attrs.find((attr) => attr.name === "src")?.value;
        break;
      }
      if ("childNodes" in node) remaining.push(...node.childNodes);
    }
  }
  return {
    title: fields.get("og:title") ?? fields.get("twitter:title") ?? title,
    siteName: fields.get("og:site_name"),
    summary:
      fields.get("og:description") ??
      fields.get("twitter:description") ??
      fields.get("description"),
    image,
    imageAlt: fields.get("og:image:alt") ?? fields.get("twitter:image:alt"),
  };
}

async function thumbnail(page: URL, image: string, alt: string | undefined, signal: AbortSignal) {
  const url = new URL(image, page);
  if (
    /\b(?:logo|favicon)\b/i.test(alt ?? "") ||
    /(?:^|[/_.-])(?:logo|favicon|defaultPromoCrop)(?:[/_.-]|$)/i.test(url.pathname)
  )
    return undefined;
  const downloaded = await download(
    url,
    "image",
    AbortSignal.any([signal, AbortSignal.timeout(2200)]),
  );
  if (!downloaded) return undefined;
  const { bytes, contentType } = downloaded;
  const matchesType =
    (contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (contentType === "image/png" &&
      bytes.subarray(0, 8).equals(NodeBuffer.Buffer.from("89504e470d0a1a0a", "hex"))) ||
    (contentType === "image/webp" &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP");
  const dimensions = matchesType ? readImageDimensions(bytes) : null;
  if (
    !dimensions ||
    Math.min(dimensions.width, dimensions.height) < 48 ||
    dimensions.width * dimensions.height > 8_000_000
  )
    return undefined;
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

function clip(value: string | undefined, limit: number) {
  const text = value?.replace(/\s+/gu, " ").trim();
  return text && text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function youtubeOEmbedEndpoint(url: URL) {
  if (url.port || previewableLinkSource(url.href) !== "web") return null;

  const host = url.hostname.replace(/\.$/u, "");
  let videoId: string | null | undefined;
  if (host === "youtu.be") {
    videoId = /^\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  } else if (/^(?:(?:www|m|music)\.)?youtube\.com$/u.test(host)) {
    videoId =
      url.pathname === "/watch"
        ? url.searchParams.get("v")
        : /^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  } else if (/^(?:www\.)?youtube-nocookie\.com$/u.test(host)) {
    videoId = /^\/embed\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  }
  if (!videoId || !/^[\w-]{11}$/u.test(videoId)) return null;

  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  endpoint.searchParams.set("format", "json");
  return endpoint;
}

async function readYouTubeMetadata(endpoint: URL, signal: AbortSignal) {
  const response = await download(endpoint, "json", signal);
  if (!response) return null;
  const data: unknown = JSON.parse(response.bytes.toString("utf8"));
  if (
    typeof data !== "object" ||
    data === null ||
    !("title" in data) ||
    typeof data.title !== "string" ||
    !data.title.trim()
  ) {
    return null;
  }
  return {
    url: response.url,
    title: data.title,
    siteName: "YouTube",
    summary:
      "author_name" in data && typeof data.author_name === "string" ? data.author_name : undefined,
    image:
      "thumbnail_url" in data && typeof data.thumbnail_url === "string"
        ? data.thumbnail_url
        : undefined,
    imageAlt: undefined,
  };
}

async function readHtmlMetadata(url: URL, siteName: string, signal: AbortSignal) {
  const page = await download(url, "html", signal);
  if (!page || (siteName === "Instagram" && page.url.pathname.startsWith("/accounts/login"))) {
    return null;
  }
  const amazonProduct = isAmazonProduct(page.url);
  const fields = metadata(page.bytes.toString("utf8"), amazonProduct);
  if (amazonProduct && /^(?:amazon\.com|robot check)$/i.test(fields.title?.trim() ?? "")) {
    return null;
  }
  return { url: page.url, ...fields };
}

export function publicLinkFallback(rawUrl: string): LinkPreview {
  const host = new URL(rawUrl).hostname
    .toLowerCase()
    .replace(/^www\./u, "")
    .replace(/\.$/u, "");
  const siteName =
    host === "instagram.com" ? "Instagram" : host === "nytimes.com" ? "The New York Times" : host;
  return {
    url: rawUrl,
    source: "web",
    title: clip(siteName, 200) ?? host,
    siteName: clip(siteName, 80) ?? host,
    displayOnly: true,
    people: [],
    when: null,
    messages: [],
    summary: null,
  };
}

export async function readPublicLinkPreview(
  rawUrl: string,
  signal: AbortSignal,
): Promise<LinkPreview> {
  const fallback = publicLinkFallback(rawUrl);
  const url = new URL(rawUrl);
  const metadataSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const endpoint = youtubeOEmbedEndpoint(url);
  const youtube = endpoint
    ? await readYouTubeMetadata(
        endpoint,
        AbortSignal.any([metadataSignal, AbortSignal.timeout(2000)]),
      ).catch(() => null)
    : null;
  const fields =
    youtube ?? (await readHtmlMetadata(url, fallback.title, metadataSignal).catch(() => null));
  if (!fields) return fallback;
  const image = fields.image
    ? await thumbnail(fields.url, fields.image, fields.imageAlt, signal).catch(() => undefined)
    : undefined;
  const title = clip(fields.title, 200) || fallback.title;
  const summary = clip(fields.summary, 300);
  return {
    ...fallback,
    title,
    siteName: clip(fields.siteName, 80) || fallback.title,
    summary: summary && summary !== title ? summary : null,
    ...(image ? { thumbnail: image } : {}),
  };
}
