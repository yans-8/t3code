import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Tags match by exact spelling and case after trimming. */
export const ThreadTag = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.makeFilter((value) =>
    /[\p{Cc}]/u.test(value) ? "A thread tag must be a single line of text." : true,
  ),
);
export type ThreadTag = typeof ThreadTag.Type;

/** Tags read back from storage or a peer. Lenient so a later tag rule never fails a whole thread. */
export const StoredThreadTags = Schema.Array(Schema.String).pipe(
  Schema.catchDecoding(() => Effect.succeedSome([])),
);

export const MAX_THREAD_FOLDERS = 100;

/**
 * A personal folder for threads. Membership is the thread tag `threadFolderTag(id)`, so a
 * rename only touches this record and a deleted folder's leftover tags match nothing.
 */
export const ThreadFolder = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(48)),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
});
export type ThreadFolder = typeof ThreadFolder.Type;

/** Bad entries drop alone, so a hand edit cannot reset the rest. */
export const StoredThreadFolders = Schema.Array(Schema.Unknown).pipe(
  Schema.decodeTo(
    Schema.Array(ThreadFolder),
    SchemaTransformation.transform<ReadonlyArray<ThreadFolder>, ReadonlyArray<unknown>>({
      decode: (values) => values.filter(Schema.is(ThreadFolder)).slice(0, MAX_THREAD_FOLDERS),
      encode: (values) => values,
    }),
  ),
);

const THREAD_FOLDER_TAG_PREFIX = "folder:";

export function threadFolderTag(folderId: string): string {
  return `${THREAD_FOLDER_TAG_PREFIX}${folderId}`;
}

export function threadFolderIdFromTag(tag: string): string | null {
  return tag.startsWith(THREAD_FOLDER_TAG_PREFIX)
    ? tag.slice(THREAD_FOLDER_TAG_PREFIX.length) || null
    : null;
}
