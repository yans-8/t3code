import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";

/** A coordinator can mark a published table with <!-- t3:plate -->. Older sessions use task headers. */
export interface SessionPlate {
  readonly published: boolean;
  readonly headers: string[];
  readonly rows: { readonly title: string; readonly cells: string[]; readonly identity: string }[];
  readonly before: string;
  readonly after: string;
}

function rowCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function readSessionPlate(text: string): SessionPlate | null {
  const lines = text.split(/\r?\n/);
  let fence = "";
  let latest: SessionPlate | null = null;
  for (let i = 0; i + 2 < lines.length; i++) {
    const line = lines[i]!;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence) && line.trim() === mark) fence = "";
      continue;
    }
    if (fence || !line.includes("|")) continue;
    const headers = rowCells(line);
    const delimiter = rowCells(lines[i + 1]!);
    if (
      headers.length < 2 ||
      delimiter.length !== headers.length ||
      !delimiter.every((cell) => /^:?-+:?$/.test(cell))
    )
      continue;
    const names = headers.map((h) => h.replace(/\*\*|__/g, "").toLowerCase());
    const titleIndex = names.findIndex((h) =>
      ["item", "task", "deal", "project", "work item", "brand-category-project"].includes(h),
    );
    if (titleIndex < 0) continue;
    const explicitlyPublished = lines
      .slice(0, i)
      .join("\n")
      .trimEnd()
      .endsWith("<!-- t3:plate -->");
    if (
      !explicitlyPublished &&
      !names.some((h) => ["#", "kind", "ready", "readiness", "task id"].includes(h))
    )
      continue;
    const idIndex = names.indexOf("task id");
    const rows: SessionPlate["rows"] = [];
    let end = i + 2;
    for (; end < lines.length && lines[end]!.includes("|"); end++) {
      const cells = rowCells(lines[end]!);
      const title = cells[titleIndex]?.trim();
      if (!title || cells.length !== headers.length) break;
      rows.push({ title, cells, identity: (idIndex >= 0 ? cells[idIndex] : null) || title });
    }
    if (rows.length && (explicitlyPublished || !latest?.published))
      latest = {
        published: explicitlyPublished,
        headers,
        rows,
        before: lines.slice(0, i).join("\n").replace("<!-- t3:plate -->", "").trim(),
        after: lines.slice(end).join("\n").trim(),
      };
    i = end - 1;
  }
  return latest;
}

/** One launch id per coordinator and task across client devices, row renumbering and retries. */
export function plateLaneId(coordinator: string, identity: string): string {
  const bytes = new TextEncoder().encode(
    JSON.stringify([coordinator, identity.trim().normalize("NFKC").toLowerCase()]),
  );
  return "plate-" + bytesToHex(sha256(bytes).slice(0, 16));
}
