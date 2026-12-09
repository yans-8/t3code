import type { EnvironmentId } from "@t3tools/contracts";
import { msg, part, plural } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface ThreadsTitleEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connectionState: string;
}

export interface ThreadsTitleSubtitle {
  /** Whether a listed environment is connected; draws the green dot. */
  readonly connected: boolean;
  readonly text: string;
}

/**
 * The line under the large Threads title: the connected environment and how many threads run,
 * such as "Yan's M4 · 3 running". A connection problem, when there is one, takes the place of
 * the environment's name.
 */
export function resolveThreadsTitleSubtitle(
  input: {
    readonly environments: ReadonlyArray<ThreadsTitleEnvironment>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly runningCount: number;
    /** `workspaceConnectionStatusPresentation(...).label`, or null while connections are fine. */
    readonly connectionStatusLabel: string | null;
  },
  resolve: MessageResolver = m,
): ThreadsTitleSubtitle | null {
  const listed =
    input.selectedEnvironmentId === null
      ? input.environments
      : input.environments.filter(
          (environment) => environment.environmentId === input.selectedEnvironmentId,
        );
  const connected = listed.filter((environment) => environment.connectionState === "connected");
  const place =
    input.connectionStatusLabel ??
    (connected.length === 1
      ? connected[0]!.label
      : connected.length > 1
        ? resolve(
            msg`${plural(
              { count: connected.length },
              {
                one: part`${{ count: connected.length }} environment`,
                other: part`${{ count: connected.length }} environments`,
              },
            )}`,
          )
        : null);
  const running =
    input.runningCount > 0
      ? resolve(
          msg({ context: "threads title subtitle, number of running threads" })`${{
            count: input.runningCount,
          }} running`,
        )
      : null;
  const text = [place, running].filter((piece): piece is string => piece !== null).join(" · ");
  if (text === "") return null;
  return { connected: input.connectionStatusLabel === null && connected.length > 0, text };
}
