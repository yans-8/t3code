import * as Schema from "effect/Schema";

import { ClientSettingsSchema } from "./settings.ts";

/** The desktop app's saved client settings on the server's host, or null when it has none. */
export const HostClientSettings = Schema.NullOr(ClientSettingsSchema);
export type HostClientSettings = typeof HostClientSettings.Type;
